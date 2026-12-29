import * as sdk from 'sdk';
import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { messages } from '../schema.js';
import {
  send, removeMessage, botUsername, customEmojiEntities, isUnreachableError, nowSec,
} from './ui.js';
import { tg, loadEmoji } from './emoji.js';
import {
  getUser, setPending, clearPending, isBlockedBy, countBlocks, setBotBlocked, closeSession,
} from './users.js';
import { isPremium } from './plans.js';
import { resolveCode, countVisit, countMessage } from './premium.js';
import { missingChannels, showSubscribe } from './subscription.js';
import { addLink, takeParts } from './threads.js';
import { SESSION_MINUTES, plainText } from './config.js';
import { matchSender, profileSender } from './match.js';
import { splitStart, questionText } from './questions.js';

const ALBUM_DELAY_SEC = 2; // albomning hamma qismi kelib bo'lishi uchun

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
    style: 'success',
  }]];
  keyboard.push([{ text: '✉️ Menga savol bering', callback_data: 'q:list', style: 'primary' }]);
  keyboard.push([{ text: '💞 Tanishuv', callback_data: 'd:home', style: 'danger' }]);
  keyboard.push([
    paused
      ? { text: '▶️ Qabulni yoqish', callback_data: 'ps:0' }
      : { text: '⏸ To‘xtatish', callback_data: 'ps:1' },
    { text: '♻️ Yangi havola', callback_data: 'nl:ask' },
  ]);
  keyboard.push([{ text: '💎 Premium', callback_data: 'pm:home', style: 'primary' }]);

  const blockedCount = await countBlocks(userId);
  if (blockedCount > 0) {
    keyboard.push([{ text: `🔓 Bloklarni tozalash (${blockedCount})`, callback_data: 'ub' }]);
  }

  return send(chatId,
    paused ? `⏸ Yangi anonim xabarlar qabul qilinmayapti.\n\n${text}` : text,
    { reply_markup: { inline_keyboard: keyboard } });
}

// ---------- /start <kod> ----------

export async function openStart(chatId, userId, payload) {
  const missing = await missingChannels(userId);
  if (missing.length) return showSubscribe(chatId, missing, payload);
  if (!payload) return showHome(chatId, userId);

  const { code, ref } = splitStart(payload);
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
  const question = await questionText(ref, recipient.tgId);
  return showPrompt(chatId, userId, recipient.tgId, {
    targetName: recipient.firstName || 'Foydalanuvchi',
    question,
    via: question ? `${via || ''}#${ref}` : via,
  });
}

// pendingVia: havola nomi | 'm:<juftlik>' | 'p' (anketadan) | '<havola>#q1', '#c5' (savolga javob)
export function parseVia(via) {
  const [base, question = null] = String(via || '').split('#');
  return {
    base: base || null,
    profile: base === 'p',
    alias: base && base !== 'p' && !base.startsWith('m:') ? base : null,
    question,
  };
}

export const BANNED_TEXT = '⛔ Qoidabuzarlik sababli anonim xabar yuborishingiz cheklangan.';
export const PAUSED_TEXT = '⏸ Bu foydalanuvchi hozir yangi anonim xabar qabul qilmayapti.';
export const TEXT_ONLY = '⚠️ Anketadan faqat oddiy matn yuboriladi: rasm, havola va username mumkin emas.';
export const CLOSED_PROFILE = '⚠️ Bu anketaga hozir xabar yuborib bo‘lmaydi.';

// ---------- "Xabar yozing" oynasi ----------

export async function showPrompt(chatId, userId, targetId, {
  isReply = false, targetName = null, quoteId = null, via = null, matchName = null,
  profileName = null, question = null,
} = {}) {
  const user = await getUser(userId);
  if (user?.pendingExpiresAt == null) await removeMessage(chatId, user?.pendingPromptMessageId);

  let text;
  if (question) {
    text = `💬 ${question}\n\n✍️ Javobingizni yozing. U anonim boradi.\n\nBekor qilish uchun /cancel`;
  } else if (profileName) {
    text = `✍️ ${profileName} ga anonim xabar yozing.\n\n` +
      'Faqat matn, havola va username mumkin emas. U Premium bilan anketangizni ko‘rishi mumkin.\n\n' +
      'Bekor qilish uchun /cancel';
  } else if (matchName) {
    text = `💞 ${matchName} ga yozing — matn, rasm, video, ovozli xabar, stiker.\n\n` +
      'Bekor qilish uchun /cancel';
  } else if (isReply) {
    text = '✍️ Javobingizni yozing — matn, rasm, video, ovozli xabar, stiker.\n\n' +
      'Bekor qilish uchun /cancel';
  } else if (targetName) {
    text = `👤 ${targetName} ga anonim xabar yozing!\n\n` +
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
export function deliveredKeyboard(msgId, blocked = false, matchId = null, fromProfile = false) {
  const color = (style) => (fromProfile ? { style } : {});
  const profile = matchId ? `d:prof:${matchId}` : fromProfile ? `d:pm:${msgId}` : null;
  return {
    inline_keyboard: [
      // Juftlik va anketa xabarida anketani ochish (Premium). Havola orqali kelgan xabarda bu tugma yo'q.
      ...(profile ? [[{ text: '👤 Anketasini ko‘rish 💎', callback_data: profile }]] : []),
      [
        { text: '↩️ Javob berish', callback_data: `r:${msgId}`, ...color('primary') },
        blocked
          ? { text: '🔓 Blokdan chiqarish', callback_data: `u:${msgId}` }
          : { text: '🚫 Bloklash', callback_data: `b:${msgId}`, ...color('danger') },
      ],
      [{ text: '🚩 Shikoyat qilish', callback_data: `rp:${msgId}` }],
    ],
  };
}

// Yuboruvchiga chiqadigan "yuborildi" xabarining tugmalari
export function sentKeyboard(msgId, open = true) {
  const row = [{ text: '✉️ Yana xabar yuborish', callback_data: `a:${msgId}` }];
  if (open) row.push({ text: '✅ Tugatish', callback_data: `end:${msgId}` });
  return { inline_keyboard: [row] };
}

async function refusal(senderId, targetId, isReply) {
  if (Number((await getUser(senderId))?.banned) === 1) return 'banned';
  // Pauza faqat yangi xabarlarga: o'zi yozgan odamdan javob kelaveradi
  if (!isReply && Number((await getUser(targetId))?.paused) === 1) return 'paused';
  if (await isBlockedBy(targetId, senderId)) return 'blocked_by_user';
  return null;
}

// ---------- Anonim xabarni yetkazish ----------
// quoteId — qabul qiluvchi chatidagi qaysi xabarga javob ekani.
// follower — albomning keyingi qismi (sarlavhasiz).
// Natija: { ok: true, msgId } yoki { ok: false, reason: 'unsupported' | 'blocked_by_user' | 'bot_blocked' }

export async function deliver({
  message, senderId, targetId, isReply, quoteId = null, follower = false, matchId = null, via = null,
}) {
  const kind = kindOf(message);
  if (!kind) return { ok: false, reason: 'unsupported' };

  const { profile, question } = parseVia(via);
  const reason = await refusal(senderId, targetId, isReply);
  // Anketadan yozishda sabab aytilmaydi: aks holda kim bloklaganini anketalardan topib olish mumkin
  let from = null;
  if (profile) {
    if (reason === 'banned') return { ok: false, reason };
    from = reason ? null : await profileSender(senderId, targetId);
    if (!from) return { ok: false, reason: 'closed' };
    if (!plainText(message)) return { ok: false, reason: 'text_only' };
  }
  if (reason) return { ok: false, reason };
  // Juftlik xabarida yuboruvchining anketadagi ismi ko'rinadi
  const partner = matchId ? await matchSender(matchId, senderId, targetId) : null;
  if (matchId && !partner) return { ok: false, reason: 'unmatched' };

  const saved = message.text || `[${kind}] ${message.caption || ''}`.trim();
  const [row] = await db.insert(messages).values({
    senderId,
    recipientId: targetId,
    text: saved,
    createdAt: new Date(),
    kind,
    isReply: isReply ? 1 : 0,
    senderMessageId: message.message_id,
    matchId,
    profileId: from?.id ?? null,
  }).returning({ id: messages.id });

  const msgId = row.id;
  const markup = deliveredKeyboard(msgId, false, matchId, !!from);
  const asked = await questionText(question, targetId);
  const header = partner ? `💞 ${partner}:\n\n`
    : from ? '✉️ Anketangizga anonim xabar:\n\n'
    : asked ? `💬 Savolingizga javob: ${asked}\n\n`
    : isReply ? '↩️ Sizga javob keldi!\n\n' : '📨 Sizda yangi anonim xabar bor!\n\n';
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
          ...(from ? { link_preview_options: { is_disabled: true } } : {}),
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

// ---------- Albom ----------
// Har bir rasm/video alohida yangilanish bo'lib keladi. Birinchisi 'album' vazifasini navbatga
// qo'yadi, vazifa yig'ilgan qismlarni copyMessages bilan bitta albom qilib yuboradi.

async function deliverAlbum({ senderId, targetId, isReply, quoteId, parts, matchId = null, via = null }) {
  const { profile, question } = parseVia(via);
  if (profile) return { ok: false, reason: 'text_only' };
  const reason = await refusal(senderId, targetId, isReply);
  if (reason) return { ok: false, reason };
  const partner = matchId ? await matchSender(matchId, senderId, targetId) : null;
  if (matchId && !partner) return { ok: false, reason: 'unmatched' };

  const ids = parts.map((p) => p.messageId);
  const { kind } = parts[0];
  const caption = parts.find((p) => p.caption)?.caption || '';
  const [row] = await db.insert(messages).values({
    senderId,
    recipientId: targetId,
    text: `[${kind}] ${caption}`.trim(),
    createdAt: new Date(),
    kind,
    isReply: isReply ? 1 : 0,
    senderMessageId: ids[0],
    albumIds: JSON.stringify(ids),
    matchId,
  }).returning({ id: messages.id });
  const msgId = row.id;

  let copies;
  let head;
  try {
    // copyMessages albom ko'rinishini va sarlavhani saqlaydi, "kimdan" yozuvi chiqmaydi
    copies = (await api.copyMessages({ chat_id: targetId, from_chat_id: senderId, message_ids: ids }))
      .map((c) => c.message_id);
    // Albomga tugma qo'yib bo'lmaydi — tugmalar ostidagi alohida xabarda
    const asked = await questionText(question, targetId);
    const title = partner ? `💞 ${partner}` : asked ? `💬 Savolingizga javob: ${asked}` : isReply ? '↩️ Sizga javob keldi!' : '📨 Sizda yangi anonim xabar bor!';
    head = await send(targetId, title, {
      reply_markup: deliveredKeyboard(msgId, false, matchId),
      reply_parameters: { message_id: quoteId || copies[0], allow_sending_without_reply: true },
    });
  } catch (e) {
    await db.delete(messages).where(eq(messages.id, msgId)).run();
    if (isUnreachableError(e)) {
      await setBotBlocked(targetId, true);
      return { ok: false, reason: 'bot_blocked' };
    }
    throw e;
  }

  await db.update(messages).set({ deliveredMessageId: copies[0] ?? null }).where(eq(messages.id, msgId)).run();
  for (const id of [...copies, head.message_id]) await addLink(targetId, id, msgId);
  for (const id of ids) await addLink(senderId, id, msgId);
  await closeSession(targetId, senderId);
  return { ok: true, msgId };
}

export async function flushAlbum({
  key, chatId, senderId, targetId, isReply, quoteId = null, via = null, matchId = null,
}) {
  try {
    const parts = await takeParts(key);
    if (!parts.length) return null;
    const result = await deliverAlbum({ senderId, targetId, isReply, quoteId, parts, matchId, via });
    return await afterSend(chatId, senderId, result, { targetId, isReply, via });
  } catch (e) {
    console.error('album', e?.description || e?.message || e);
    return send(chatId, '⚠️ Albom yuborilmadi. Qayta yuborib ko‘ring.');
  }
}

export async function queueAlbum(input) {
  try {
    await sdk.tasks.enqueue('album', input, { delay: ALBUM_DELAY_SEC });
  } catch (e) {
    console.error('album enqueue', e?.description || e?.message || e);
    await flushAlbum(input);
  }
}

// ---------- Yuborgandan keyin yuboruvchiga javob ----------

export async function afterSend(chatId, userId, result, { targetId, isReply, via = null }) {
  const user = await getUser(userId);
  const { base, profile, alias, question } = parseVia(via);

  if (!result.ok) {
    if (result.reason === 'text_only') return send(chatId, TEXT_ONLY);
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
    if (result.reason === 'closed') return send(chatId, CLOSED_PROFILE);
    if (result.reason === 'unmatched') return send(chatId, '💔 Bu juftlik yopilgan, xabar yuborilmadi.');
    if (result.reason === 'blocked_by_user') {
      return send(chatId, '🚫 Bu foydalanuvchi sizdan anonim xabar qabul qilmaydi.');
    }
    return send(chatId, '😔 Xabar yetkazilmadi: bu foydalanuvchi botni bloklagan.');
  }

  // "Xabar yozing" oynasini yoki shu odam bo'yicha oldingi tasdiqni olib tashlaydi
  if (user.pendingExpiresAt == null || user.pendingRecipientId === targetId) {
    await removeMessage(chatId, user.pendingPromptMessageId);
  }

  let markup = sentKeyboard(result.msgId);
  if (profile) {
    markup = { inline_keyboard: [[
      { text: '✉️ Yana yozish', callback_data: `a:${result.msgId}`, style: 'primary' },
      { text: '🔍 Keyingi anketa', callback_data: 'd:next', style: 'success' },
    ]] };
  } else if (question) {
    markup.inline_keyboard.push([{ text: '🔗 O‘z havolamni olish', callback_data: 'me', style: 'success' }]);
  }
  const done = await send(chatId,
    (isReply || question ? '✅ Javobingiz yuborildi!' : '✅ Xabaringiz yuborildi!') +
    `\n\nYana yozsangiz, ${SESSION_MINUTES} daqiqa ichida shu odamga boradi.`,
    { reply_markup: markup });

  if (alias) await countMessage(alias);
  await addLink(chatId, done.message_id, result.msgId);
  await setPending(userId, {
    recipientId: targetId,
    isReply,
    promptMessageId: done.message_id,
    expiresAt: nowSec() + SESSION_MINUTES * 60,
    via: base, // savol sarlavhasi faqat birinchi javobda
  });
  // Avto javobda Telegram ismi bor — anketadan yozganga u ko'rsatilmaydi
  if (!isReply && !profile) await autoReply(chatId, userId, targetId, result.msgId);
  return done;
}

// Premium avto javob: xabar yozgan odamga havola egasining matni javob bo'lib boradi.
// Bir suhbatda bir marta — ketma-ket yozilgan xabarlarga takrorlanmaydi.
async function autoReply(chatId, senderId, targetId, msgId) {
  try {
    const owner = await getUser(targetId);
    if (!owner?.greeting || !isPremium(owner)) return;
    const recent = await db.get(
      `SELECT count(*) AS n FROM messages WHERE sender_id = :s AND recipient_id = :r AND id < :id
       AND (CASE WHEN created_at > 100000000000 THEN created_at / 1000 ELSE created_at END) > :since`,
      { ':s': senderId, ':r': targetId, ':id': msgId, ':since': nowSec() - SESSION_MINUTES * 60 },
    );
    if (Number(recent?.n)) return;
    const reply = await send(chatId, `💬 ${owner.firstName || 'Foydalanuvchi'} (avto javob):\n\n${owner.greeting}`,
      { link_preview_options: { is_disabled: true } });
    await addLink(chatId, reply.message_id, msgId); // surib javob yozsa, shu odamga boradi
  } catch (e) {
    console.error('avto javob', e?.description || e?.message || e); // xabar baribir yetkazilgan
  }
}
