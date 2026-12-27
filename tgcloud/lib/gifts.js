// Kolleksion sovg'alar: sotib olish (Stars), yetkazish, to'plam, o'tkazish.
// Anonimlik: qabul qiluvchiga sovg'ani kim yuborgani hech qayerda ko'rsatilmaydi.
import { api, db, InputFile } from 'sdk';
import { eq } from 'sdk/db';
import { gifts, settings, users } from '../schema.js';
import { ADMIN_IDS } from './config.js';
import { GIFTS, BACKGROUNDS, SYMBOLS, roll, rarity, giftTitle } from './giftCatalog.js';
import { giftSticker } from './giftArt.js';
import { send, edit, fmtDate, nowSec, botUsername, isUnreachableError, cut } from './ui.js';
import { getUser, isBlockedBy, setBotBlocked, clearPending, closeSession } from './users.js';
import { getMessage, addLink } from './threads.js';
import { setInput, resolveCode } from './premium.js';
import { logAdmin } from './audit.js';

const PAGE = 8;
const myRow = [{ text: '🎁 To‘plamim', callback_data: 'g:my:1' }];
const reason = (e) => e?.description || e?.message || 'xatolik';

const getGift = (id) => (Number.isSafeInteger(id) ? db.select().from(gifts).where(eq(gifts.id, id)).get() : null);

// Berilgan eng katta raqam: soni cheklangan sovg'a shundan oshmaydi
async function issued(type) {
  return Number((await db.get('SELECT coalesce(max(serial), 0) AS n FROM gifts WHERE type = :t', { ':t': type }))?.n);
}

const details = (g) =>
  `Fon: ${BACKGROUNDS[g.bg]?.name} · ${rarity(BACKGROUNDS[g.bg]?.weight)}\n` +
  `Belgi: ${SYMBOLS[g.symbol]?.name} · ${rarity(SYMBOLS[g.symbol]?.weight)}`;

// ---------- Stiker ----------
// Har xil ko'rinish bir marta yuklanadi, keyin Telegram'dagi file_id ishlatiladi.
export async function sendArt(chatId, { type, bg, symbol }) {
  const key = `gift_file:${type}.${bg}.${symbol}`;
  const cached = (await db.select().from(settings).where(eq(settings.key, key)).get())?.value;
  if (cached) {
    try {
      return await api.sendSticker({ chat_id: chatId, sticker: cached });
    } catch (e) {
      if (isUnreachableError(e)) throw e;
    }
  }
  const sent = await api.sendSticker({
    chat_id: chatId,
    sticker: new InputFile(giftSticker(type, bg, symbol), 'gift.tgs', { type: 'application/x-tgsticker' }),
  });
  const value = sent?.sticker?.file_id;
  if (value) {
    await db.insert(settings).values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }
  return sent;
}

// ---------- Sotib olish ----------

// null — sotib olish mumkin, aks holda sabab
async function problem(buyerId, msg, type) {
  const buyer = await getUser(buyerId);
  if (!buyer) return 'Avval /start ni bosing.';
  if (Number(buyer.banned) === 1) return 'Hisobingiz cheklangan, sovg‘a yuborib bo‘lmaydi.';
  if (!msg || msg.senderId !== buyerId) return 'Xabar topilmadi.';
  const target = await getUser(msg.recipientId);
  if (!target) return 'Foydalanuvchi topilmadi.';
  if (Number(target.botBlocked) === 1) return 'Bu foydalanuvchi botni bloklagan.';
  if (await isBlockedBy(msg.recipientId, buyerId)) return 'Bu foydalanuvchi sizdan xabar qabul qilmaydi.';
  const { limit } = GIFTS[type];
  if (limit && (await issued(type)) >= limit) return 'Bu sovg‘a tugadi.';
  return null;
}

const invoice = (userId, type, msgId) => {
  const g = GIFTS[type];
  return {
    title: `Sovg‘a: ${g.name}`,
    description: 'Xabaringiz egasiga anonim boradi. Fon va belgi tasodifiy. Yetkazilgach, to‘lov qaytarilmaydi: /terms',
    payload: `gift:${type}:${msgId}:${userId}`,
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: g.name, amount: g.stars }],
  };
};

export async function sendCatalog(chatId, userId, msgId) {
  const msg = await getMessage(msgId);
  if (!msg || msg.senderId !== userId) return send(chatId, '⚠️ Xabar topilmadi.');
  const buttons = await Promise.all(Object.entries(GIFTS).map(async ([type, g]) => {
    const left = g.limit ? g.limit - (await issued(type)) : null;
    if (left !== null && left <= 0) return null;
    const text = `${g.emoji} ${g.name} — ${g.stars} ⭐${left === null ? '' : ` (qoldi: ${left})`}`;
    try {
      return { text, url: await api.createInvoiceLink(invoice(userId, type, msgId)) };
    } catch (e) {
      console.error('gift link', reason(e));
      return { text, callback_data: `g:buy:${type}:${msgId}` };
    }
  }));
  return send(chatId,
    '🎁 SOVG‘A YUBORISH\n\nSovg‘a xabaringiz egasiga boradi, ismingiz ko‘rsatilmaydi. ' +
    'Har biri raqamli, foni va belgisi tasodifiy.\n\nTo‘lov qilsangiz, shartlarga (/terms) rozi bo‘lasiz.',
    { reply_markup: { inline_keyboard: buttons.filter(Boolean).map((b) => [b]) } });
}

export async function sendGiftInvoice(chatId, userId, type, msgId) {
  if (!GIFTS[type]) return null;
  return api.sendInvoice({ chat_id: chatId, ...invoice(userId, type, msgId) });
}

export async function giftCheckoutError(query) {
  const [, type, msgId, buyer] = String(query.invoice_payload).split(':');
  const gift = GIFTS[type];
  if (!gift || query.currency !== 'XTR' || query.total_amount !== gift.stars) {
    return 'Sovg‘a narxi o‘zgargan. Qaytadan tanlang.';
  }
  if (Number(buyer) !== query.from.id) return 'Bu to‘lov boshqa foydalanuvchi uchun.';
  return problem(query.from.id, await getMessage(Number(msgId)), type);
}

// To'lov o'tdi, lekin sovg'a yetib bormadi — Stars darhol qaytariladi
async function giveBack(row, why) {
  let returned = true;
  try {
    await api.refundStarPayment({ user_id: row.buyerId, telegram_payment_charge_id: row.chargeId });
    await db.run('UPDATE gifts SET refunded = 1, serial = 0 WHERE id = :id', { ':id': row.id });
  } catch (e) {
    returned = false;
    console.error('gift refund', reason(e));
  }
  try {
    await send(row.buyerId, returned
      ? `⚠️ Sovg‘a yetkazilmadi: ${why}\n↩️ ${row.stars} ⭐ sizga qaytarildi.`
      : `⚠️ Sovg‘a yetkazilmadi: ${why}\nStars o‘zi qaytmadi — /paysupport orqali yozing.`);
  } catch (_) {}
  for (const adminId of ADMIN_IDS) {
    try {
      await send(adminId, `⚠️ Sovg‘a yetkazilmadi (${giftTitle(row.type)}, ${row.stars} ⭐): ${cut(why, 300)}\n` +
        (returned ? 'Stars qaytarildi.' : `❌ Stars QAYTMADI. Xaridor ID: ${row.buyerId}`));
    } catch (_) {}
  }
}

export async function deliverGift(message) {
  const pay = message.successful_payment;
  const [, type, msgId] = String(pay.invoice_payload).split(':');
  const buyerId = message.from.id;
  const chargeId = pay.telegram_payment_charge_id;
  const msg = await getMessage(Number(msgId));
  let why = GIFTS[type] ? await problem(buyerId, msg, type) : 'Sovg‘a topilmadi.';

  const values = {
    ':c': chargeId, ':t': type, ':b': roll(BACKGROUNDS), ':s': roll(SYMBOLS), ':u': buyerId,
    ':o': msg?.recipientId ?? buyerId, ':m': Number(msgId) || 0, ':st': pay.total_amount,
    ':at': message.date || nowSec(),
  };
  // Raqam bitta so'rovda beriladi: ikki xarid bir raqamni ololmaydi, limitdan oshmaydi.
  // Takror kelgan yangilanish (charge_id) hech narsa qo'shmaydi.
  const insert = (limit) => db.run(`INSERT INTO gifts
      (charge_id, type, serial, bg, symbol, buyer_id, owner_id, msg_id, stars, created_at, refunded)
    SELECT :c, :t, n + 1, :b, :s, :u, :o, :m, :st, :at, 0
    FROM (SELECT coalesce(max(serial), 0) AS n FROM gifts WHERE type = :t) WHERE n < :lim
    ON CONFLICT(charge_id) DO NOTHING`, { ...values, ':lim': limit });

  const stored = () => db.select().from(gifts).where(eq(gifts.chargeId, chargeId)).get();
  if (await stored()) return;
  let res = await insert(why ? 1e9 : GIFTS[type].limit || 1e9);
  if (!(Number(res?.rowsAffected) > 0)) {
    if (await stored()) return;
    why = 'Bu sovg‘a tugadi.';
    res = await insert(1e9);
    if (!(Number(res?.rowsAffected) > 0)) return;
  }
  const row = await stored();
  if (why) return giveBack(row, why);

  const ownerId = msg.recipientId;
  try {
    const sticker = await sendArt(ownerId, row);
    const card = await send(ownerId,
      `🎁 Kimdir sizga anonim sovg‘a yubordi!\n\n${giftTitle(row.type, row.serial)}\n${details(row)}`,
      {
        reply_markup: {
          inline_keyboard: [[{ text: '↩️ Javob berish', callback_data: `r:${msg.id}` }, ...myRow]],
        },
      });
    // Stiker yoki kartani surib javob yozsa — sovg'a yuborgan odamga boradi
    await addLink(ownerId, sticker?.message_id, msg.id);
    await addLink(ownerId, card?.message_id, msg.id);
    await closeSession(ownerId, buyerId);
  } catch (e) {
    console.error('gift deliver', reason(e));
    if (isUnreachableError(e)) {
      await setBotBlocked(ownerId, true);
      return giveBack(row, 'Bu foydalanuvchi botni bloklagan.');
    }
    return giveBack(row, reason(e));
  }

  await send(message.chat.id, `✅ Sovg‘angiz yetkazildi!\n\n${giftTitle(row.type, row.serial)}\n${details(row)}`);
  for (const adminId of ADMIN_IDS) {
    try {
      await send(adminId, `🎁 Yangi sovg‘a sotildi: ${giftTitle(row.type, row.serial)} — ${row.stars} ⭐`);
    } catch (_) {}
  }
}

// ---------- To'plam ----------

export async function showCollection(chatId, userId, page = 1, messageId = null) {
  const total = Number((await db.get('SELECT count(*) AS n FROM gifts WHERE owner_id = :u AND refunded = 0',
    { ':u': userId }))?.n);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const pg = Math.min(Math.max(1, Number(page) || 1), pages);
  const rows = await db.all(`SELECT id, type, serial FROM gifts WHERE owner_id = :u AND refunded = 0
    ORDER BY id DESC LIMIT ${PAGE} OFFSET ${(pg - 1) * PAGE}`, { ':u': userId });
  const keyboard = rows.map((g) => [{ text: giftTitle(g.type, g.serial), callback_data: `g:v:${g.id}` }]);
  const nav = [
    ...(pg > 1 ? [{ text: '⬅️ Oldingi', callback_data: `g:my:${pg - 1}` }] : []),
    ...(pg < pages ? [{ text: '👉 Keyingi', callback_data: `g:my:${pg + 1}` }] : []),
  ];
  if (nav.length) keyboard.push(nav);
  const text = total
    ? `🎁 TO‘PLAMIM: ${total} ta sovg‘a\n\nKo‘rish uchun bosing.`
    : '🎁 TO‘PLAMIM\n\nHozircha sovg‘a yo‘q. Havolangizni ulashing — sizga anonim sovg‘a ham yuborishlari mumkin.';
  const extra = { reply_markup: { inline_keyboard: keyboard } };
  return messageId ? edit(chatId, messageId, text, extra) : send(chatId, text, extra);
}

const owned = async (userId, id) => {
  const g = await getGift(id);
  return g && g.ownerId === userId && Number(g.refunded) !== 1 ? g : null;
};

export async function showGift(chatId, userId, id) {
  const g = await owned(userId, id);
  if (!g) return send(chatId, '⚠️ Sovg‘a topilmadi.');
  await sendArt(chatId, g);
  const link = `https://t.me/${await botUsername()}?start=${(await getUser(userId)).publicCode}`;
  const boast = `Menda ${giftTitle(g.type, g.serial)} bor! Menga ham anonim xabar yozing 💬`;
  return send(chatId, `${giftTitle(g.type, g.serial)}\n${details(g)}\nSana: ${fmtDate(g.createdAt)}`, {
    reply_markup: {
      inline_keyboard: [
        [{ text: '🔗 Ulashish', url: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(boast)}` }],
        [{ text: '📤 Boshqaga o‘tkazish', callback_data: `g:tr:${g.id}` }],
        myRow,
      ],
    },
  });
}

// ---------- O'tkazish ----------

export async function askTransfer(chatId, userId, id) {
  const g = await owned(userId, id);
  if (!g) return send(chatId, '⚠️ Sovg‘a topilmadi.');
  await setInput(userId, `gift:${g.id}`);
  return send(chatId,
    `📤 ${giftTitle(g.type, g.serial)}\n\nKimga o‘tkazasiz? O‘sha odamning anonim havolasini yuboring.\n\n` +
    'Bekor qilish: /cancel');
}

// null — o'tkazish mumkin, aks holda sabab
async function transferProblem(userId, target) {
  if (!target) return 'Havola topilmadi.';
  if (target.tgId === userId) return 'O‘zingizga o‘tkazib bo‘lmaydi.';
  if (Number((await getUser(userId))?.banned) === 1) return 'Hisobingiz cheklangan.';
  if (Number(target.botBlocked) === 1) return 'Bu foydalanuvchi botni bloklagan.';
  if (await isBlockedBy(target.tgId, userId)) return 'Bu foydalanuvchi sizdan hech narsa qabul qilmaydi.';
  return null;
}

export async function handleGiftInput(message, user) {
  const chatId = message.chat.id;
  const g = await owned(user.tgId, Number(user.inputMode.split(':')[1]));
  if (!g) {
    await clearPending(user.tgId);
    return send(chatId, '⚠️ Sovg‘a topilmadi.');
  }
  const code = String(message.text || '').match(/[?&]start=([A-Za-z0-9_]+)/)?.[1];
  const target = code ? (await resolveCode(code)).user : null;
  const why = await transferProblem(user.tgId, target);
  if (why) return send(chatId, `⚠️ ${why}\n\nAnonim havolani yuboring yoki /cancel ni bosing.`);
  await clearPending(user.tgId);
  return send(chatId,
    `${giftTitle(g.type, g.serial)} — ${target.firstName || 'Foydalanuvchi'} ga o‘tkazilsinmi? Ortga qaytarib bo‘lmaydi.`,
    {
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ Ha, o‘tkazish', callback_data: `g:mv:${g.id}:${code}` },
          { text: '❌ Yo‘q', callback_data: 'g:my:1' },
        ]],
      },
    });
}

export async function transfer(chatId, userId, id, code) {
  const g = await owned(userId, id);
  if (!g) return send(chatId, '⚠️ Sovg‘a topilmadi.');
  const { user: target } = await resolveCode(code);
  const why = await transferProblem(userId, target);
  if (why) return send(chatId, `⚠️ ${why}`);

  const move = (from, to) => db.run(
    'UPDATE gifts SET owner_id = :to WHERE id = :id AND owner_id = :from AND refunded = 0',
    { ':to': to, ':id': g.id, ':from': from });
  if (!(Number((await move(userId, target.tgId))?.rowsAffected) > 0)) return send(chatId, '⚠️ Sovg‘a topilmadi.');
  try {
    await sendArt(target.tgId, g);
    await send(target.tgId, `🎁 Sizga anonim sovg‘a o‘tkazildi!\n\n${giftTitle(g.type, g.serial)}\n${details(g)}`,
      { reply_markup: { inline_keyboard: [myRow] } });
  } catch (e) {
    await move(target.tgId, userId);
    if (isUnreachableError(e)) await setBotBlocked(target.tgId, true);
    console.error('gift transfer', reason(e));
    return send(chatId, '⚠️ O‘tkazib bo‘lmadi, sovg‘a sizda qoldi.');
  }
  return send(chatId, `✅ ${giftTitle(g.type, g.serial)} o‘tkazildi.`, { reply_markup: { inline_keyboard: [myRow] } });
}

// ---------- Admin ----------

const back = [{ text: '⬅️ Admin panelga qaytish', callback_data: 'adm:home' }];

export async function editGiftAdmin(chatId, messageId) {
  const s = await db.get(`SELECT count(*) AS n, coalesce(sum(stars), 0) AS stars FROM gifts WHERE refunded = 0`);
  const last = await db.all('SELECT id, type, serial, stars, created_at, refunded FROM gifts ORDER BY id DESC LIMIT 6');
  const rows = Object.entries(GIFTS).map(([type, g]) => [{ text: `${g.emoji} Namuna: ${g.name}`, callback_data: `adm:gp:${type}` }]);
  for (const p of last.filter((x) => !x.refunded)) {
    rows.push([{ text: `↩️ G${p.id}: ${p.stars} ⭐ qaytarish`, callback_data: `adm:grfask:${p.id}` }]);
  }
  rows.push(back);
  return edit(chatId, messageId,
    `🎁 SOVG‘ALAR\n\nSotilgan: ${s.n} ta\nTushum: ${s.stars} ⭐` +
    (last.length ? '\n\nOxirgilari:\n' + last.map((p) =>
      `G${p.id} · ${giftTitle(p.type, p.serial)} · ${p.stars} ⭐ · ${fmtDate(p.created_at)}${p.refunded ? ' · qaytarilgan' : ''}`).join('\n') : '') +
    '\n\n«Namuna» tugmasi stikerni faqat sizga yuboradi (to‘lovsiz).',
    { reply_markup: { inline_keyboard: rows } });
}

export async function previewGift(chatId, type) {
  if (!GIFTS[type]) return null;
  try {
    await sendArt(chatId, { type, bg: roll(BACKGROUNDS), symbol: roll(SYMBOLS) });
  } catch (e) {
    return send(chatId, `⚠️ Stiker yuborilmadi: ${cut(reason(e), 300)}`);
  }
  return null;
}

export async function confirmGiftRefund(chatId, messageId, id) {
  return edit(chatId, messageId,
    `↩️ G${id} sovg‘a uchun Stars qaytarilsinmi? Sovg‘a to‘plamdan olib tashlanadi. Bu amalni ortga qaytarib bo‘lmaydi.`,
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
  const g = await getGift(id);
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
