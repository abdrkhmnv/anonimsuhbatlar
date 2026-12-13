import { db } from 'sdk';
import { eq } from 'sdk/db';
import { users } from '../schema.js';
import { isAdmin } from '../lib/config.js';
import { send, removeMessage, fmt } from '../lib/ui.js';
import { touchUser, getUser, clearPending, isBlockedBy } from '../lib/users.js';
import { showHome, showPrompt, deliver } from '../lib/flows.js';
import { sendPanel, getSession, setSession, aliveCount } from '../lib/admin.js';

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

export default async function handler(message) {
  if (!message?.chat?.id || !message.from) return;
  if (message.chat.type !== 'private') return; // guruhlarda ishlamaydi

  const chatId = message.chat.id;
  const userId = message.from.id;
  const text = message.text?.trim() || '';

  try {
    const user = await touchUser(message.from);

    if (isAdmin(userId) && await handleAdminBroadcastInput(message, text)) return;

    if (text === '/admin') {
      if (!isAdmin(userId)) return send(chatId, '⛔ Bu buyruq faqat admin uchun.');
      return sendPanel(chatId);
    }

    if (text === '/cancel') {
      return showHome(chatId, userId);
    }

    const [command, code] = text.split(/\s+/);
    if (command === '/start') {
      if (!code) return showHome(chatId, userId);

      const recipient = await db.select().from(users).where(eq(users.publicCode, code)).get();
      if (!recipient) {
        await send(chatId, '⚠️ Bu havola yaroqsiz yoki eskirgan.');
        return showHome(chatId, userId);
      }
      if (recipient.tgId === userId) return showHome(chatId, userId, true);

      if (await isBlockedBy(recipient.tgId, userId)) {
        return send(chatId, '🚫 Bu foydalanuvchi sizdan anonim xabar qabul qilmaydi.');
      }
      if (Number(recipient.botBlocked) === 1) {
        return send(chatId, '😔 Bu foydalanuvchi hozircha botdan foydalanmayapti — xabaringiz yetkazilmaydi.');
      }

      return showPrompt(chatId, userId, recipient.tgId, {
        targetName: recipient.firstName || 'Foydalanuvchi',
      });
    }

    if (text.startsWith('/')) return showHome(chatId, userId);

    if (!user.pendingRecipientId) return showHome(chatId, userId);

    const targetId = user.pendingRecipientId;
    const isReply = Number(user.pendingReplyTo) === 1;

    if (!(await getUser(targetId))) {
      await clearPending(userId);
      return send(chatId, '⚠️ Foydalanuvchi topilmadi. /start buyrug‘ini yuboring.');
    }

    const result = await deliver({ message, senderId: userId, targetId, isReply });

    if (!result.ok) {
      if (result.reason === 'unsupported') {
        return send(chatId,
          '⚠️ Bu turdagi xabarni yuborib bo‘lmaydi.\n\n' +
          'Matn, rasm, video, GIF, stiker, ovozli yoki video xabar yuboring.');
      }
      await removeMessage(chatId, user.pendingPromptMessageId);
      await clearPending(userId);
      if (result.reason === 'blocked_by_user') {
        return send(chatId, '🚫 Bu foydalanuvchi sizdan anonim xabar qabul qilmaydi.');
      }
      return send(chatId, '😔 Xabar yetkazilmadi: bu foydalanuvchi botni bloklagan.');
    }

    await removeMessage(chatId, user.pendingPromptMessageId);
    await clearPending(userId);

    await send(chatId, isReply ? '✅ Javobingiz yuborildi!' : '✅ Xabaringiz yuborildi!', {
      reply_markup: {
        inline_keyboard: [[{ text: '✉️ Yana xabar yuborish', callback_data: `a:${result.msgId}` }]],
      },
    });
  } catch (error) {
    console.error('Message handler error:', error?.description || error?.message || error);
    try {
      await send(chatId, '⚠️ Xatolik yuz berdi. Qayta urinib ko‘ring.');
    } catch (_) {}
  }
}
