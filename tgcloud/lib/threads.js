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
    return { targetId: msg.senderId, isReply: true, quoteId: msg.senderMessageId, matchId: msg.matchId || null };
  }
  if (msg.senderId === userId) {
    return {
      targetId: msg.recipientId, isReply: Number(msg.isReply) === 1, quoteId: msg.deliveredMessageId,
      matchId: msg.matchId || null,
      profile: !!msg.profileId && Number(msg.isReply) !== 1,
    };
  }
  return null;
}

export async function getAlbum(key) {
  return db.select().from(albums).where(eq(albums.key, key)).get();
}

export async function addPart(groupKey, senderId, messageId, kind, caption) {
  await db.run(`INSERT INTO album_parts (key, group_key, message_id, kind, caption, sent)
    VALUES (:k, :g, :m, :t, :c, 0) ON CONFLICT(key) DO NOTHING`,
  { ':k': `${senderId}:${messageId}`, ':g': groupKey, ':m': messageId, ':t': kind, ':c': caption || null });
}

// Yig'ilgan qismlarni oladi; ular boshqa hech qayerda yuborilmaydi
export async function takeParts(groupKey) {
  await db.run('UPDATE albums SET done = 1 WHERE key = :g', { ':g': groupKey });
  await db.run('UPDATE album_parts SET sent = 2 WHERE group_key = :g AND sent = 0', { ':g': groupKey });
  const rows = await db.all(`SELECT message_id, kind, caption FROM album_parts
    WHERE group_key = :g AND sent = 2 ORDER BY message_id`, { ':g': groupKey });
  await db.run('UPDATE album_parts SET sent = 1 WHERE group_key = :g AND sent = 2', { ':g': groupKey });
  return rows.map((r) => ({ messageId: r.message_id, kind: r.kind, caption: r.caption }));
}

// Albom yuborib bo'lingach kechikib kelgan qism: true — uni alohida yuborish kerak
export async function takeLatePart(groupKey, senderId, messageId) {
  if (!Number((await getAlbum(groupKey))?.done)) return false;
  const res = await db.run('UPDATE album_parts SET sent = 1 WHERE key = :k AND sent = 0',
    { ':k': `${senderId}:${messageId}` });
  return Number(res?.rowsAffected) > 0;
}

// true — shu so'rov albomning birinchi qismi bo'ldi
export async function claimAlbum(key, targetId, isReply, matchId = null) {
  const res = await db.insert(albums).values({ key, targetId, isReply: isReply ? 1 : 0, matchId })
    .onConflictDoNothing({ target: albums.key }).run();
  return Number(res?.rowsAffected) > 0;
}
