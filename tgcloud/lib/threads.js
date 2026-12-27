import { db } from 'sdk';
import { eq } from 'sdk/db';
import { messages, links, albums } from '../schema.js';

export async function getMessage(id) {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return db.select().from(messages).where(eq(messages.id, id)).get();
}

export async function addLink(chatId, messageId, msgId) {
  if (!messageId) return;
  await db.insert(links).values({ key: `${chatId}:${messageId}`, msgId })
    .onConflictDoNothing({ target: links.key }).run();
}

// Xabar surib yozilgan bo'lsa — kimga va qaysi xabarga javob ekanini topadi.
export async function resolveSwipe(message, userId) {
  const replied = message.reply_to_message;
  if (!replied) return null;

  const link = await db.select().from(links)
    .where(eq(links.key, `${userId}:${replied.message_id}`)).get();
  let id = link?.msgId;

  // Yangilanishdan oldin yetkazilgan xabarlar: raqam "Javob berish" tugmasida turadi
  if (!id) {
    const button = (replied.reply_markup?.inline_keyboard || []).flat()
      .find((b) => /^r:\d+$/.test(b.callback_data || ''));
    if (button) id = Number(button.callback_data.slice(2));
  }

  const msg = await getMessage(Number(id));
  if (!msg) return null;
  if (msg.recipientId === userId) {
    return { targetId: msg.senderId, isReply: true, quoteId: msg.senderMessageId };
  }
  if (msg.senderId === userId) {
    return { targetId: msg.recipientId, isReply: Number(msg.isReply) === 1, quoteId: msg.deliveredMessageId };
  }
  return null;
}

export async function getAlbum(key) {
  return db.select().from(albums).where(eq(albums.key, key)).get();
}

// true — shu so'rov albomning birinchi qismi bo'ldi
export async function claimAlbum(key, targetId, isReply) {
  const res = await db.insert(albums).values({ key, targetId, isReply: isReply ? 1 : 0 })
    .onConflictDoNothing({ target: albums.key }).run();
  return Number(res?.rowsAffected) > 0;
}
