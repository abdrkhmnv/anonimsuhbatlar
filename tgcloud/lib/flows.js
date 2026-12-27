import { db } from 'sdk';
import { eq } from 'sdk/db';
import { messages } from '../schema.js';
import {
  send, removeMessage, botUsername, customEmojiEntities, isUnreachableError,
} from './ui.js';
import { tg, loadEmoji } from './emoji.js';
import {
  getUser, setPending, clearPending, isBlockedBy, countBlocks, setBotBlocked, closeSession,
} from './users.js';
import { isPremium } from './plans.js';
import { resolveCode, countVisit } from './premium.js';
import { missingChannels, showSubscribe } from './subscription.js';
import { addLink } from './threads.js';

// ---------- Bosh sahifa ----------

export async function showHome(chatId, userId, warning = false) {
  const user = await getUser(userId);
  if (!user) return;

  // "Yuborildi" tasdig'i chatda qoladi, faqat "xabar yozing" oynasi o'chadi
  if (user.pendingExpiresAt == null) await removeMessage(chatId, user.pendingPromptMessageId);
  await clearPending(userId);

  const missing = await missingChannels(userId);
  if (missing.length) return showSubscribe(chatId, missing);

  const link = `https://t.me/${await botUsername()}?start=${user.publicCode}`;
  const text = warning
    ? `😅 O‘zingizga anonim xabar yubora olmaysiz!\n\n🔗 Havolangizni boshqalarga yuboring:\n${link}`
    : '🔗 Anonim xabarlarni hoziroq qabul qilishni boshlang!\n\n' +
      `Shaxsiy havolangiz:\n👉 ${link}\n\n` +
      'Ushbu havolani Telegram ● Instagram ● TikTok yoki boshqa ijtimoiy tarmoqlardagi ' +
      'profilingizga joylang va anonim xabarlarni qabul qilishni boshlang 💬';

  const paused = Number(user.paused) === 1;
  const keyboard = [[{
    text: '🔗 Ulashish',
    url: `https://t.me/share/url?url=${encodeURIComponent(link)}` +
      `&text=${encodeURIComponent('Menga anonim xabar yuboring! 💬')}`,
  }]];
  keyboard.push([paused
    ? { text: '▶️ Xabar qabul qilishni yoqish', callback_data: 'ps:0' }
    : { text: '⏸ Xabar qabul qilishni to‘xtatish', callback_data: 'ps:1' }]);
  keyboard.push([{ text: '♻️ Havolani yangilash', callback_data: 'nl:ask' }]);
  keyboard.push([{ text: '💎 Premium', callback_data: 'pm:home' }]);

  const blockedCount = await countBlocks(userId);
  if (blockedCount > 0) {
    keyboard.push([{ text: `🔓 Bloklarni tozalash (${blockedCount})`, callback_data: 'ub' }]);
  }

  return send(chatId,
    paused ? `⏸ Yangi anonim xabarlar qabul qilinmayapti.\n\n${text}` : text,
    { reply_markup: { inline_keyboard: keyboard } });
}

// ---------- /start <kod> ----------

export async function openStart(chatId, userId, code) {
  const missing = await missingChannels(userId);
  if (missing.length) return showSubscribe(chatId, missing, code);
  if (!code) return showHome(chatId, userId);

  const { user: recipient, via } = await resolveCode(code);
  if (!recipient) {
    await send(chatId, '⚠️ Bu havola yaroqsiz yoki eskirgan.');
    return showHome(chatId, userId);
  }
  if (recipient.tgId === userId) return showHome(chatId, userId, true);

  if (Number((await getUser(userId))?.banned) === 1) return send(chatId, BANNED_TEXT);
  if (Number(recipient.paused) === 1) return send(chatId, PAUSED_TEXT);
  if (await isBlockedBy(recipient.tgId, userId)) {
    return send(chatId, '🚫 Bu foydalanuvchi sizdan anonim xabar qabul qilmaydi.');
  }
  if (Number(recipient.botBlocked) === 1) {
    return send(chatId, '😔 Bu foydalanuvchi hozircha botdan foydalanmayapti — xabaringiz yetkazilmaydi.');
  }

  if (via) await countVisit(via);
  return showPrompt(chatId, userId, recipient.tgId, {
    targetName: recipient.firstName || 'Foydalanuvchi',
    greeting: isPremium(recipient) ? recipient.greeting : null,
    via,
  });
}

export const BANNED_TEXT = '⛔ Qoidabuzarlik sababli anonim xabar yuborishingiz cheklangan.';
export const PAUSED_TEXT = '⏸ Bu foydalanuvchi hozir yangi anonim xabar qabul qilmayapti.';

// ---------- "Xabar yozing" oynasi ----------

export async function showPrompt(chatId, userId, targetId, {
  isReply = false, targetName = null, quoteId = null, greeting = null, via = null,
} = {}) {
  const user = await getUser(userId);
  if (user?.pendingExpiresAt == null) await removeMessage(chatId, user?.pendingPromptMessageId);

  let text;
  if (isReply) {
    text = '✍️ Javobingizni yozing — matn, rasm, video, ovozli xabar, stiker.\n\n' +
      'Bekor qilish uchun /cancel';
  } else if (targetName) {
    text = `👤 ${targetName} ga anonim xabar yozing!\n\n` +
      (greeting ? `💬 ${targetName}: ${greeting}\n\n` : '') +
      '✍️ Matn, rasm, video, ovozli xabar, stiker — istalgan narsa.\n\n' +
      'Bekor qilish uchun /cancel';
  } else {
    text = '✍️ Anonim xabaringizni shu yerga yozing!\n\nBekor qilish uchun /cancel';
  }

  const prompt = await send(chatId, text, {
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[{ text: '❌ Bekor qilish', callback_data: 'cancel' }]] },
  });

  await setPending(userId, {
    recipientId: targetId,
    isReply,
    promptMessageId: prompt.message_id,
    quoteId,
    via,
  });
}

// ---------- Xabar turini aniqlash ----------

const CAPTION_KINDS = new Set(['photo', 'video', 'animation', 'audio', 'document', 'voice']);
const COPY_KINDS = new Set(['sticker', 'video_note', 'poll', 'location', 'venue', 'contact', 'dice']);

export function kindOf(m) {
  if (m.text) return 'text';
  if (m.photo?.length) return 'photo';
  if (m.video) return 'video';
  if (m.animation) return 'animation';
  if (m.sticker) return 'sticker';
  if (m.voice) return 'voice';
  if (m.audio) return 'audio';
  if (m.document) return 'document';
  if (m.video_note) return 'video_note';
  if (m.poll) return 'poll';
  if (m.venue) return 'venue';
  if (m.location) return 'location';
  if (m.contact) return 'contact';
  if (m.dice) return 'dice';
  return null;
}

// Javob tugmalari: ichida faqat xabar raqami bor, yuboruvchi ID'si YO'Q.
export function deliveredKeyboard(msgId, blocked = false) {
  return {
    inline_keyboard: [[
      { text: '↩️ Javob berish', callback_data: `r:${msgId}` },
      blocked
        ? { text: '🔓 Blokdan chiqarish', callback_data: `u:${msgId}` }
        : { text: '🚫 Bloklash', callback_data: `b:${msgId}` },
    ], [
      { text: '🚩 Shikoyat qilish', callback_data: `rp:${msgId}` },
    ]],
  };
}

// Yuboruvchiga chiqadigan "yuborildi" xabarining tugmalari
export function sentKeyboard(msgId, open = true) {
  const row = [{ text: '✉️ Yana xabar yuborish', callback_data: `a:${msgId}` }];
  if (open) row.push({ text: '✅ Tugatish', callback_data: `end:${msgId}` });
  return { inline_keyboard: [row] };
}

// ---------- Anonim xabarni yetkazish ----------
// quoteId — qabul qiluvchi chatidagi qaysi xabarga javob ekani.
// follower — albomning keyingi qismi (sarlavhasiz).
// Natija: { ok: true, msgId } yoki { ok: false, reason: 'unsupported' | 'blocked_by_user' | 'bot_blocked' }

export async function deliver({ message, senderId, targetId, isReply, quoteId = null, follower = false }) {
  const kind = kindOf(message);
  if (!kind) return { ok: false, reason: 'unsupported' };

  if (Number((await getUser(senderId))?.banned) === 1) return { ok: false, reason: 'banned' };
  // Pauza faqat yangi xabarlarga: o'zi yozgan odamdan javob kelaveradi
  if (!isReply && Number((await getUser(targetId))?.paused) === 1) return { ok: false, reason: 'paused' };
  if (await isBlockedBy(targetId, senderId)) {
    return { ok: false, reason: 'blocked_by_user' };
  }

  const saved = message.text || `[${kind}] ${message.caption || ''}`.trim();
  const [row] = await db.insert(messages).values({
    senderId,
    recipientId: targetId,
    text: saved,
    createdAt: new Date(),
    kind,
    isReply: isReply ? 1 : 0,
    senderMessageId: message.message_id,
  }).returning({ id: messages.id });

  const msgId = row.id;
  const markup = deliveredKeyboard(msgId);
  const header = isReply ? '↩️ Sizga javob keldi!\n\n' : '📨 Sizda yangi anonim xabar bor!\n\n';
  await loadEmoji();
  const headerEntities = customEmojiEntities(header);
  // Asl xabar o'chirilgan bo'lsa ham yuboriladi
  const quote = quoteId
    ? { reply_parameters: { message_id: quoteId, allow_sending_without_reply: true } }
    : {};

  const sent = []; // qabul qiluvchi chatidagi xabar raqamlari, oxirgisi — asosiy
  const copy = async (extra = {}) => {
    const r = await tg('copyMessage', {
      chat_id: targetId,
      from_chat_id: senderId,
      message_id: message.message_id,
      ...extra,
    });
    sent.push(r?.message_id);
  };

  // Sarlavha alohida xabar bo'lib ketadi, keyin asl xabar nusxasi (copyMessage
  // "kimdan yuborilgan" yozuvini ko'rsatmaydi).
  const sendSeparately = async () => {
    const head = await send(targetId, header.trim(), quote);
    sent.push(head?.message_id);
    await copy({ reply_markup: markup });
  };

  try {
    if (follower) {
      await copy({ reply_markup: markup });
    } else if (kind === 'text') {
      const full = header + message.text;
      if (full.length <= 4096) {
        const r = await tg('sendMessage', {
          chat_id: targetId,
          text: full,
          entities: [
            ...headerEntities,
            ...(message.entities || []).map((e) => ({ ...e, offset: e.offset + header.length })),
          ],
          reply_markup: markup,
          ...quote,
        });
        sent.push(r?.message_id);
      } else {
        await sendSeparately();
      }
    } else if (CAPTION_KINDS.has(kind)) {
      const caption = header + (message.caption || '');
      if (caption.length <= 1024) {
        await copy({
          caption,
          caption_entities: [
            ...headerEntities,
            ...(message.caption_entities || []).map((e) => ({ ...e, offset: e.offset + header.length })),
          ],
          reply_markup: markup,
          ...quote,
        });
      } else {
        await sendSeparately();
      }
    } else if (COPY_KINDS.has(kind)) {
      await sendSeparately();
    }
  } catch (e) {
    await db.delete(messages).where(eq(messages.id, msgId)).run();
    if (isUnreachableError(e)) {
      await setBotBlocked(targetId, true);
      return { ok: false, reason: 'bot_blocked' };
    }
    throw e;
  }

  await db.update(messages)
    .set({ deliveredMessageId: sent[sent.length - 1] ?? null })
    .where(eq(messages.id, msgId))
    .run();
  for (const id of sent) await addLink(targetId, id, msgId);
  await addLink(senderId, message.message_id, msgId);
  await closeSession(targetId, senderId);

  return { ok: true, msgId };
}
