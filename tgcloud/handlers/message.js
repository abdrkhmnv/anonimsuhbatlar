import { isAdmin, SESSION_MINUTES } from '../lib/config.js';
import { send, removeMessage, fmt, nowSec } from '../lib/ui.js';
import {
  touchUser, getUser, setReferrer, setPending, clearPending,
} from '../lib/users.js';
import { resolveSwipe, getAlbum, claimAlbum, addLink } from '../lib/threads.js';
import {
  showHome, openStart, deliver, sentKeyboard, BANNED_TEXT, PAUSED_TEXT,
} from '../lib/flows.js';
import { sendPanel, sendChannels, getSession, setSession, aliveCount } from '../lib/admin.js';
import { missingChannels, showSubscribe, addChannel } from '../lib/subscription.js';
import { tooFast } from '../lib/moderation.js';
import { logAdmin } from '../lib/audit.js';
import { findUser, noteSpam, isOwner } from '../lib/report.js';
import { ensureBotProfile } from '../lib/profile.js';
import {
  activatePayment, sendPremium, paySupport, supportReply, handleInput, resolveCode,
  countMessage, TERMS,
} from '../lib/premium.js';

// Admin e'lon tayyorlayotgan bo'lsa — xabarni e'lon qoralamasi sifatida oladi.
// true qaytarsa, xabar shu yerda ishlov berildi.
async function handleAdminBroadcastInput(message, text) {
  const chatId = message.chat.id;
  const adminId = message.from.id;

  if (text === '/cancelbroadcast') {
    await setSession(adminId, 0, null);
    await send(chatId, '❌ E’lon tayyorlash bekor qilindi.');
    return true;
  }

  const session = await getSession(adminId);

  // 2 — majburiy obuna uchun kanal nomi kutilmoqda
  if (Number(session?.active) === 2) {
    if (text.startsWith('/')) {
      await setSession(adminId, 0, null);
      return false;
    }
    const result = await addChannel(text);
    await send(chatId, result.text);
    if (result.ok) {
      await logAdmin(adminId, `Majburiy obunaga kanal qo‘shdi: ${text}`);
      await setSession(adminId, 0, null);
      await sendChannels(chatId);
    }
    return true;
  }
  // 3 — hisobot panelida foydalanuvchi qidirilmoqda
  if (Number(session?.active) === 3) {
    if (text.startsWith('/') || !isOwner(adminId)) {
      await setSession(adminId, 0, null);
      return false;
    }
    await findUser(chatId, adminId, text);
    return true;
  }
  if (Number(session?.active) !== 1) return false;

  if (text.startsWith('/')) {
    await send(chatId, '📢 Hozir e’lon tayyorlanmoqda.\n\nE’lon xabarini yuboring yoki /cancelbroadcast bilan bekor qiling.');
    return true;
  }

  await setSession(adminId, 0, message.message_id);
  const n = await aliveCount();

  await send(chatId,
    '👆 E’lonni ko‘rib chiqing.\n\n' +
    `👥 U botni bloklamagan ${fmt(n)} ta foydalanuvchiga yuboriladi.\n\n` +
    'Yuborilsinmi?',
    {
      reply_to_message_id: message.message_id,
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ Barchaga yuborish', callback_data: `bc:send:${message.message_id}` },
          { text: '❌ Bekor qilish', callback_data: 'bc:cancel' },
        ]],
      },
    });
  return true;
}

const HELP =
  'ℹ️ BOT QANDAY ISHLAYDI\n\n' +
  '1. /start — shaxsiy havolangizni oling va uni ulashing.\n' +
  '2. Havolani ochgan odam sizga anonim xabar yozadi: ismi sizga ko‘rsatilmaydi.\n' +
  '3. Javob berish uchun «↩️ Javob berish»ni bosing yoki xabarni surib yozing.\n\n' +
  '🚫 Bloklash — shu odam sizga boshqa yoza olmaydi.\n' +
  '🚩 Shikoyat — haqorat yoki tahdid bo‘lsa, admin ko‘rib chiqadi.\n' +
  '⏸ Pauza va ♻️ yangi havola — /start menyusida.\n' +
  '💎 Qo‘shimcha imkoniyatlar — /premium, shartlari — /terms.\n' +
  `✍️ Xabardan keyin ${SESSION_MINUTES} daqiqa ichida yozganlaringiz o‘sha odamga boradi.`;

export default async function handler(message) {
  if (!message?.chat?.id || !message.from) return;
  if (message.chat.type !== 'private') return; // guruhlarda ishlamaydi

  const chatId = message.chat.id;
  const userId = message.from.id;
  const text = message.text?.trim() || '';

  try {
    const user = await touchUser(message.from);

    if (message.successful_payment) return activatePayment(message);

    if (isAdmin(userId) && message.reply_to_message && await supportReply(message)) return;
    if (isAdmin(userId) && await handleAdminBroadcastInput(message, text)) return;

    if (text === '/admin') {
      if (!isAdmin(userId)) return send(chatId, '⛔ Bu buyruq faqat admin uchun.');
      await ensureBotProfile();
      return sendPanel(chatId);
    }

    if (text === '/cancel') return showHome(chatId, userId);
    if (text === '/help') return send(chatId, HELP);
    if (text === '/premium') {
      await ensureBotProfile();
      return sendPremium(chatId, userId);
    }
    if (text === '/terms') return send(chatId, TERMS);
    if (/^\/paysupport(\s|$)/.test(text)) {
      return paySupport(message, text.slice('/paysupport'.length).trim());
    }

    const [command, code] = text.split(/\s+/);
    if (command === '/start') {
      await ensureBotProfile();
      if (user.isNew && code) {
        const { user: referrer } = await resolveCode(code);
        if (referrer && referrer.tgId !== userId) await setReferrer(userId, referrer.tgId);
      }
      return openStart(chatId, userId, code);
    }

    if (text.startsWith('/')) return showHome(chatId, userId);

    if (message.pinned_message) return; // xizmat xabari

    if (user.inputMode && !message.reply_to_message) return handleInput(message, user);

    // Xabar kimga ketadi: avval surib javob berish, keyin ochiq suhbat
    const swipe = await resolveSwipe(message, userId);
    const expired = !swipe && !!user.pendingRecipientId &&
      user.pendingExpiresAt != null && Number(user.pendingExpiresAt) < nowSec();
    let route = swipe;
    const via = swipe ? null : user.pendingVia;
    if (!route && user.pendingRecipientId && !expired) {
      route = {
        targetId: user.pendingRecipientId,
        isReply: Number(user.pendingReplyTo) === 1,
        quoteId: user.pendingQuoteId,
      };
    }

    // Yuborishga to'sqinlik bormi: ban, majburiy obuna, spam limiti
    let stop = null;
    let missing = [];
    if (route) {
      if (Number(user.banned) === 1) stop = 'banned';
      else if ((missing = await missingChannels(userId)).length) stop = 'subscribe';
      else if (await tooFast(userId)) {
        stop = 'rate';
        await noteSpam(userId);
      }
    }

    // Albom: faqat birinchi qism tasdiq yoki ogohlantirish chiqaradi
    if (message.media_group_id) {
      const key = `${userId}:${message.media_group_id}`;
      let album = await getAlbum(key);
      const claimTarget = stop ? 0 : route?.targetId ?? 0;
      if (!album && !(await claimAlbum(key, claimTarget, route?.isReply))) {
        album = await getAlbum(key);
      }
      if (album) {
        const target = (!stop && swipe) || (album.targetId
          ? { targetId: album.targetId, isReply: Number(album.isReply) === 1 }
          : null);
        if (target) {
          await deliver({
            message, senderId: userId, targetId: target.targetId, isReply: target.isReply, follower: true,
          });
        }
        return;
      }
    }

    if (!route) {
      if (!expired) return showHome(chatId, userId);
      await clearPending(userId);
      return send(chatId,
        '⌛ Suhbat yopilgan, bu xabar yuborilmadi.\n\n' +
        'Kerakli xabarni surib javob yozing yoki «↩️ Javob berish» tugmasini bosing.');
    }

    if (stop === 'banned') {
      await clearPending(userId);
      return send(chatId, BANNED_TEXT);
    }
    if (stop === 'subscribe') {
      return showSubscribe(chatId, missing, null, 'Xabaringiz yuborilmadi — obunadan keyin qayta yuboring.');
    }
    if (stop === 'rate') {
      return send(chatId, '⏳ Juda tez yozyapsiz. Bir daqiqadan keyin qayta yuboring.');
    }

    const { targetId, isReply, quoteId } = route;

    if (!(await getUser(targetId))) {
      await clearPending(userId);
      return send(chatId, '⚠️ Foydalanuvchi topilmadi. /start buyrug‘ini yuboring.');
    }

    const result = await deliver({ message, senderId: userId, targetId, isReply, quoteId });

    if (!result.ok) {
      if (result.reason === 'unsupported') {
        return send(chatId,
          '⚠️ Bu turdagi xabarni yuborib bo‘lmaydi.\n\n' +
          'Matn, rasm, video, GIF, stiker, ovozli yoki video xabar yuboring.');
      }
      // Surib yozilgan bo'lsa, boshqa odam bilan ochiq suhbatga tegmaydi
      if (targetId === user.pendingRecipientId) {
        await removeMessage(chatId, user.pendingPromptMessageId);
        await clearPending(userId);
      }
      if (result.reason === 'banned') return send(chatId, BANNED_TEXT);
      if (result.reason === 'paused') return send(chatId, PAUSED_TEXT);
      if (result.reason === 'blocked_by_user') {
        return send(chatId, '🚫 Bu foydalanuvchi sizdan anonim xabar qabul qilmaydi.');
      }
      return send(chatId, '😔 Xabar yetkazilmadi: bu foydalanuvchi botni bloklagan.');
    }

    // "Xabar yozing" oynasini yoki shu odam bo'yicha oldingi tasdiqni olib tashlaydi
    if (user.pendingExpiresAt == null || user.pendingRecipientId === targetId) {
      await removeMessage(chatId, user.pendingPromptMessageId);
    }

    const done = await send(chatId,
      (isReply ? '✅ Javobingiz yuborildi!' : '✅ Xabaringiz yuborildi!') +
      `\n\nYana yozsangiz, ${SESSION_MINUTES} daqiqa ichida shu odamga boradi.`,
      { reply_markup: sentKeyboard(result.msgId) });

    if (via) await countMessage(via);
    await addLink(chatId, done.message_id, result.msgId);
    await setPending(userId, {
      recipientId: targetId,
      isReply,
      promptMessageId: done.message_id,
      expiresAt: nowSec() + SESSION_MINUTES * 60,
      via,
    });
  } catch (error) {
    console.error('Message handler error:', error?.description || error?.message || error);
    try {
      await send(chatId, '⚠️ Xatolik yuz berdi. Qayta urinib ko‘ring.');
    } catch (_) {}
  }
}
