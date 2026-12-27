import { api, db } from 'sdk';
import { toSec } from './ui.js';
import { eq, and } from 'sdk/db';
import { users, blocks } from '../schema.js';
import { ADMIN_IDS } from './config.js';
import { LIFETIME } from './plans.js';

export async function getUser(id) {
  return db.select().from(users).where(eq(users.tgId, id)).get();
}

function newCode(id) {
  return `${Number(id).toString(36)}${Math.random().toString(36).slice(2, 9)}`;
}

// Foydalanuvchini topadi yoki yaratadi; ismini va faollik vaqtini yangilaydi.
// Foydalanuvchi botga yozgan bo'lsa — demak botni bloklamagan.
export async function touchUser(from) {
  const name = from.first_name || 'Foydalanuvchi';
  const now = new Date();
  const user = await getUser(from.id);

  if (!user) {
    await db.insert(users).values({
      tgId: from.id,
      publicCode: newCode(from.id),
      firstName: name,
      username: from.username || null,
      pendingRecipientId: null,
      pendingReplyTo: null,
      pendingPromptMessageId: null,
      createdAt: now,
      botBlocked: 0,
      blockedBotAt: null,
      lastActiveAt: now,
      premiumUntil: Number(from.id) === ADMIN_IDS[0] ? LIFETIME : 0,
    }).onConflictDoNothing({ target: users.tgId }).run();
    return { ...(await getUser(from.id)), isNew: true };
  }

  const patch = { firstName: name, username: from.username || null, lastActiveAt: now };
  // Bot egasida Premium'ning barcha imkoniyatlari doim yoqiq
  if (Number(from.id) === ADMIN_IDS[0] && Number(user.premiumUntil) < LIFETIME) patch.premiumUntil = LIFETIME;
  if (Number(user.botBlocked) === 1) {
    patch.botBlocked = 0;
    patch.blockedBotAt = null;
  }
  await db.update(users).set(patch).where(eq(users.tgId, from.id)).run();
  return { ...user, ...patch };
}

// Statistika yuritilishidan oldin botni ishlatganlar ham hisobga kirsin: bazada yo'q bo'lsa
// xabarlar tarixidan tiklanadi, oxirgi faolligi noma'lumlarga oxirgi xabar vaqti qo'yiladi.
// Bir marta bajariladi (ko'p bo'lsa, keyingi ochilishlarda davom etadi).
const SYNC_KEY = 'old_users_synced';
const SYNC_LIMIT = 200;

export async function syncOldUsers() {
  try {
    if (await db.get('SELECT value FROM settings WHERE key = :k', { ':k': SYNC_KEY })) return;
    const missing = await db.all(`SELECT id, min(at) AS first FROM (
        SELECT sender_id AS id, created_at AS at FROM messages
        UNION ALL SELECT recipient_id, created_at FROM messages)
      WHERE id NOT IN (SELECT tg_id FROM users) GROUP BY id LIMIT ${SYNC_LIMIT}`);
    for (const row of missing) {
      await db.insert(users).values({
        tgId: row.id,
        publicCode: newCode(row.id),
        createdAt: new Date(toSec(row.first) * 1000),
        botBlocked: 0,
      }).onConflictDoNothing({ target: users.tgId }).run();
    }
    await db.run(`UPDATE users SET last_active_at = (SELECT max(created_at) FROM messages WHERE sender_id = users.tg_id)
      WHERE last_active_at IS NULL`);
    if (missing.length < SYNC_LIMIT) {
      await db.run("INSERT INTO settings (key, value) VALUES (:k, '1') ON CONFLICT(key) DO NOTHING", { ':k': SYNC_KEY });
    }
  } catch (e) {
    console.error('sync old users', e?.description || e?.message || e);
  }
}

// Ismi yoki username'i saqlanmagan eski foydalanuvchini Telegram'dan so'rab to'ldiradi
export async function fillName(id) {
  const found = {};
  try {
    const user = await getUser(id);
    if (!user || user.username) return found;
    const chat = await api.getChat({ chat_id: id });
    const patch = {};
    if (chat?.username) patch.username = found.username = chat.username;
    if (chat?.first_name) patch.firstName = found.first_name = chat.first_name;
    if (Object.keys(patch).length) await db.update(users).set(patch).where(eq(users.tgId, id)).run();
  } catch (_) { /* bloklagan yoki o'chirilgan akkaunt ma'lumot bermasligi mumkin */ }
  return found;
}

// blocked=true: botni bloklagan. `when` = null bo'lsa, sana noma'lum (tekshiruvda topilgan).
export async function setBotBlocked(id, blocked, when = new Date()) {
  if (blocked) {
    await db.update(users)
      .set({ botBlocked: 1, blockedBotAt: when })
      .where(and(eq(users.tgId, id), eq(users.botBlocked, 0)))
      .run();
  } else {
    await db.update(users)
      .set({ botBlocked: 0, blockedBotAt: null })
      .where(and(eq(users.tgId, id), eq(users.botBlocked, 1)))
      .run();
  }
}

export async function setPending(id, {
  recipientId = null, isReply = false, promptMessageId = null, expiresAt = null, quoteId = null, via = null,
} = {}) {
  await db.update(users)
    .set({
      pendingRecipientId: recipientId,
      pendingReplyTo: recipientId && isReply ? 1 : null,
      pendingPromptMessageId: promptMessageId,
      pendingExpiresAt: expiresAt,
      pendingQuoteId: quoteId,
      pendingVia: via,
      inputMode: null,
    })
    .where(eq(users.tgId, id))
    .run();
}

export async function clearPending(id) {
  return setPending(id);
}

// Boshqa odamdan xabar kelsa, ochiq suhbat oynasi yopiladi — aks holda yangi xabarga
// yozilmoqchi bo'lgan javob oldingi odamga ketib qolishi mumkin.
export async function closeSession(id, incomingFromId) {
  await db.run(
    `UPDATE users SET pending_expires_at = 0
     WHERE tg_id = :id AND pending_expires_at IS NOT NULL AND pending_recipient_id <> :from`,
    { ':id': id, ':from': incomingFromId },
  );
}

export async function setPaused(id, paused) {
  await db.update(users).set({ paused: paused ? 1 : 0 }).where(eq(users.tgId, id)).run();
}

// Eski havola ishlamay qoladi
export async function resetCode(id) {
  await db.update(users).set({ publicCode: newCode(id) }).where(eq(users.tgId, id)).run();
}

export async function getUserByCode(code) {
  return db.select().from(users).where(eq(users.publicCode, code)).get();
}

export async function setReferrer(id, referrerId) {
  await db.update(users).set({ referredBy: referrerId }).where(eq(users.tgId, id)).run();
}

// ---- Foydalanuvchilar o'rtasidagi bloklar ----

export async function isBlockedBy(blockerId, blockedId) {
  const row = await db.select().from(blocks)
    .where(and(eq(blocks.blockerId, blockerId), eq(blocks.blockedId, blockedId)))
    .get();
  return !!row;
}

export async function addBlock(blockerId, blockedId) {
  if (await isBlockedBy(blockerId, blockedId)) return;
  await db.insert(blocks).values({ blockerId, blockedId }).run();
}

export async function removeBlock(blockerId, blockedId) {
  await db.delete(blocks)
    .where(and(eq(blocks.blockerId, blockerId), eq(blocks.blockedId, blockedId)))
    .run();
}

export async function clearBlocks(blockerId) {
  await db.delete(blocks).where(eq(blocks.blockerId, blockerId)).run();
}

export async function countBlocks(blockerId) {
  return db.$count(blocks, eq(blocks.blockerId, blockerId));
}
