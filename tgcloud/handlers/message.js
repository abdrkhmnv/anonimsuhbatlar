import { isAdmin, SESSION_MINUTES, plainText } from '../lib/config.js';
import { send, fmt, nowSec } from '../lib/ui.js';
import {
  touchUser, getUser, setReferrer, clearPending,
} from '../lib/users.js';
import { resolveSwipe, getAlbum, claimAlbum, addPart, takeLatePart } from '../lib/threads.js';
import {
  showHome, openStart, deliver, afterSend, queueAlbum, kindOf, BANNED_TEXT, TEXT_ONLY,
} from '../lib/flows.js';
import { questionInput, splitStart } from '../lib/questions.js';
import { sendPanel, sendChannels, getSession, setSession, aliveCount } from '../lib/admin.js';
import { missingChannels, showSubscribe, addChannel } from '../lib/subscription.js';
import { tooFast } from '../lib/moderation.js';
import { logAdmin } from '../lib/audit.js';
import { findUser, noteSpam, isOwner } from '../lib/report.js';
import { ensureBotProfile } from '../lib/profile.js';
import { refundGiftPayment } from '../lib/giftsLegacy.js';
import { openDating, dropPlaceKeyboard, datingInput } from '../lib/dating.js';
import {
  activatePayment, sendPremium, paySupport, supportReply, handleInput, resolveCode,
  TERMS,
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
  '💞 Anketali tanishuv (18+) — /tanishuv.\n' +
  '✉️ «Menga savol bering» — savol kartochkasi, /start menyusida.\n' +
  `✍️ Xabardan keyin ${SESSION_MINUTES} daqiqa ichida yozganlaringiz o‘sha odamga boradi.`;

export default async function handler(message) {
  if (!message?.chat?.id || !message.from) return;
  if (message.chat.type !== 'private') return; // guruhlarda ishlamaydi

  const chatId = message.chat.id;
  const userId = message.from.id;
  const text = message.text?.trim() || '';

  try {
    const user = await touchUser(message.from);

    if (message.successful_payment) {
      return String(message.successful_payment.invoice_payload).startsWith('gift:')
        ? refundGiftPayment(message)
        : activatePayment(message);
    }

    if (isAdmin(userId) && message.reply_to_message && await supportReply(message)) return;
    if (isAdmin(userId) && await handleAdminBroadcastInput(message, text)) return;

    if (text === '/admin') {
      if (!isAdmin(userId)) return send(chatId, '⛔ Bu buyruq faqat admin uchun.');
      await ensureBotProfile();
      return sendPanel(chatId);
    }

    // Joylashuv so'ralayotgan paytda boshqa buyruq berilsa, pastdagi tugma yopiladi
    if (user.inputMode === 'd:region' && text.startsWith('/')) await dropPlaceKeyboard(chatId);

    if (text === '/cancel') return showHome(chatId, userId);
    if (text === '/help') return send(chatId, HELP);
    if (text === '/premium') {
      await ensureBotProfile();
      return sendPremium(chatId, userId);
    }
    if (text === '/terms') return send(chatId, TERMS);
    if (text === '/tanishuv') return openDating(chatId, userId);
    if (/^\/paysupport(\s|$)/.test(text)) {
      return paySupport(message, text.slice('/paysupport'.length).trim());
    }

    const [command, code] = text.split(/\s+/);
    if (command === '/start') {
      await ensureBotProfile();
      if (user.isNew && code) {
        const { user: referrer } = await resolveCode(splitStart(code).code);
        if (referrer && referrer.tgId !== userId) await setReferrer(userId, referrer.tgId);
      }
      return openStart(chatId, userId, code);
    }

    if (text.startsWith('/')) return showHome(chatId, userId);

    if (message.pinned_message) return; // xizmat xabari

    if (user.inputMode && (!message.reply_to_message || (message.location && user.inputMode === 'd:region'))) {
      if (user.inputMode.startsWith('d:')) return datingInput(message, user);
      if (user.inputMode.startsWith('q:')) return questionInput(message, user);
      if (user.inputMode.startsWith('gift:')) return showHome(chatId, userId); // olib tashlangan bo'lim
      return handleInput(message, user);
    }

    // Xabar kimga ketadi: avval surib javob berish, keyin ochiq suhbat
    const swipe = await resolveSwipe(message, userId);
    const expired = !swipe && !!user.pendingRecipientId &&
      user.pendingExpiresAt != null && Number(user.pendingExpiresAt) < nowSec();
    let route = swipe;
    const via = swipe ? (swipe.matchId ? `m:${swipe.matchId}` : swipe.profile ? 'p' : null) : user.pendingVia;
    if (!route && user.pendingRecipientId && !expired) {
      route = {
        targetId: user.pendingRecipientId,
        isReply: Number(user.pendingReplyTo) === 1,
        quoteId: user.pendingQuoteId,
        matchId: String(user.pendingVia || '').startsWith('m:') ? Number(user.pendingVia.slice(2)) : null,
      };
    }

    // Yuborishga to'sqinlik bormi: ban, majburiy obuna, spam limiti
    let stop = null;
    let missing = [];
    if (route) {
      if (Number(user.banned) === 1) stop = 'banned';
      else if ((missing = await missingChannels(userId)).length) stop = 'subscribe';
      else if (via === 'p' && !plainText(message)) stop = 'textonly';
      else if (await tooFast(userId)) {
        stop = 'rate';
        await noteSpam(userId);
      }
    }

    // Albom: faqat birinchi qism tasdiq yoki ogohlantirish chiqaradi, qolganlari yig'iladi
    const albumKey = message.media_group_id ? `${userId}:${message.media_group_id}` : null;
    const collect = () => addPart(albumKey, userId, message.message_id, kindOf(message), message.caption);
    if (albumKey) {
      let album = await getAlbum(albumKey);
      const claimTarget = stop ? 0 : route?.targetId ?? 0;
      if (!album && !(await claimAlbum(albumKey, claimTarget, route?.isReply, route?.matchId ?? null))) {
        album = await getAlbum(albumKey);
      }
      if (album) {
        const target = (!stop && swipe) || (album.targetId
          ? { targetId: album.targetId, isReply: Number(album.isReply) === 1, matchId: album.matchId || null }
          : null);
        if (target) {
          await collect();
          if (await takeLatePart(albumKey, userId, message.message_id)) {
            await deliver({
              message, senderId: userId, targetId: target.targetId, isReply: target.isReply, follower: true,
              matchId: target.matchId ?? null,
            });
          }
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
    if (stop === 'textonly') return send(chatId, TEXT_ONLY);
    if (stop === 'subscribe') {
      return showSubscribe(chatId, missing, null, 'Xabaringiz yuborilmadi — obunadan keyin qayta yuboring.');
    }
    if (stop === 'rate') {
      return send(chatId, '⏳ Juda tez yozyapsiz. Bir daqiqadan keyin qayta yuboring.');
    }

    const { targetId, isReply, quoteId, matchId = null } = route;

    if (!(await getUser(targetId))) {
      await clearPending(userId);
      return send(chatId, '⚠️ Foydalanuvchi topilmadi. /start buyrug‘ini yuboring.');
    }

    if (albumKey) {
      await collect();
      return queueAlbum({
        key: albumKey, chatId, senderId: userId, targetId, isReply: !!isReply, quoteId: quoteId ?? null, via: via ?? null, matchId,
      });
    }

    const result = await deliver({ message, senderId: userId, targetId, isReply, quoteId, matchId, via });
    await afterSend(chatId, userId, result, { targetId, isReply, via });
  } catch (error) {
    console.error('Message handler error:', error?.description || error?.message || error);
    try {
      await send(chatId, '⚠️ Xatolik yuz berdi. Qayta urinib ko‘ring.');
    } catch (_) {}
  }
}
