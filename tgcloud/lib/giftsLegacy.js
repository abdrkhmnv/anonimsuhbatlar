// Sovg'alar botdan olib tashlangan. Bu yerda faqat eski xaridlar tarixi va Stars qaytarish qoldi.
import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { gifts } from '../schema.js';
import { send, edit, fmtDate } from './ui.js';
import { logAdmin } from './audit.js';

const NAMES = {
  rose: 'Yashirin atirgul', letter: 'Maxfiy maktub', fox: 'Sirli tulki', heart: 'Olmos yurak', crown: 'Toj',
};
export const giftTitle = (type, serial) => `${NAMES[type] || type}${serial ? ` №${serial}` : ''}`;

// Eski hisob-faktura baribir to'lansa — Stars darhol qaytariladi
export async function refundGiftPayment(message) {
  const p = message.successful_payment;
  try {
    await api.refundStarPayment({ user_id: message.from.id, telegram_payment_charge_id: p.telegram_payment_charge_id });
  } catch (e) {
    console.error('gift refund', e?.description || e?.message || e);
    return send(message.chat.id, '⚠️ Sovg‘alar endi sotilmaydi. Stars o‘zi qaytmadi — /paysupport orqali yozing.');
  }
  return send(message.chat.id, `↩️ Sovg‘alar endi sotilmaydi, ${p.total_amount} ⭐ sizga qaytarildi.`);
}

export async function editGiftAdmin(chatId, messageId) {
  const last = await db.all(`SELECT id, type, serial, stars, created_at FROM gifts WHERE refunded = 0
    ORDER BY id DESC LIMIT 8`);
  const rows = last.map((g) => [{ text: `↩️ G${g.id}: ${g.stars} ⭐ qaytarish`, callback_data: `adm:grfask:${g.id}` }]);
  rows.push([{ text: '⬅️ Admin panelga qaytish', callback_data: 'adm:home' }]);
  return edit(chatId, messageId,
    '🎁 ESKI SOVG‘A XARIDLARI (qaytarilmaganlari)\n\n' + (last.length ? last.map((g) =>
      `G${g.id} · ${giftTitle(g.type, g.serial)} · ${g.stars} ⭐ · ${fmtDate(g.created_at)}`).join('\n') : 'Yo‘q.'),
    { reply_markup: { inline_keyboard: rows } });
}

export async function confirmGiftRefund(chatId, messageId, id) {
  return edit(chatId, messageId,
    `↩️ G${id} sovg‘a uchun Stars qaytarilsinmi? Bu amalni ortga qaytarib bo‘lmaydi.`,
    {
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ Ha, qaytarish', callback_data: `adm:grf:${id}` },
          { text: '❌ Yo‘q', callback_data: 'adm:gifts' },
        ]],
      },
    });
}

export async function refundGift(adminId, id) {
  const g = Number.isSafeInteger(id) ? await db.select().from(gifts).where(eq(gifts.id, id)).get() : null;
  if (!g || Number(g.refunded) === 1) return '⚠️ Xarid topilmadi yoki allaqachon qaytarilgan.';
  try {
    await api.refundStarPayment({ user_id: g.buyerId, telegram_payment_charge_id: g.chargeId });
  } catch (e) {
    return `⚠️ Qaytarilmadi: ${e?.description || 'xatolik'}`;
  }
  await db.update(gifts).set({ refunded: 1 }).where(eq(gifts.id, id)).run();
  await logAdmin(adminId, `Sovg‘a G${id}: Stars qaytardi`);
  try { await send(g.buyerId, `↩️ ${g.stars} ⭐ sizga qaytarildi.`); } catch (_) {}
  return '✅ Qaytarildi.';
}
