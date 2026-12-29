// Tanishuv juftliklari. Alohida fayl: xabar yetkazish (flows.js) ham shundan foydalanadi.
import { db } from 'sdk';

export async function myMatch(userId, id) {
  if (!Number.isSafeInteger(id)) return null;
  const m = await db.get('SELECT * FROM matches WHERE id = :id AND (user_a = :u OR user_b = :u)',
    { ':id': id, ':u': userId });
  if (!m) return null;
  return { id: m.id, peerId: Number(m.user_a) === Number(userId) ? m.user_b : m.user_a };
}

// Xabar yetkazishdan oldin: ikkalasi shu juftlikdami va yozishma ochiqmi.
// Natija — yuboruvchining anketadagi ismi.
export async function matchSender(matchId, senderId, targetId) {
  const m = await myMatch(senderId, Number(matchId));
  if (!m || Number(m.peerId) !== Number(targetId)) return null;
  const rows = await db.all('SELECT user_id, name, age, status FROM profiles WHERE user_id IN (:a, :c)',
    { ':a': senderId, ':c': targetId });
  if (rows.length !== 2 || rows.some((r) => r.status === 'blocked')) return null;
  const sender = rows.find((r) => Number(r.user_id) === Number(senderId));
  return `${sender.name}, ${sender.age}`;
}

// Anketadan juftliksiz yozish: ikkala anketa faol va qabul qiluvchi yuboruvchini yopmagan bo‘lsa —
// yuboruvchining anketasi qaytadi.
export async function profileSender(senderId, targetId) {
  const rows = await db.all('SELECT id, user_id, status FROM profiles WHERE user_id IN (:a, :c)',
    { ':a': senderId, ':c': targetId });
  if (rows.length !== 2 || rows.some((r) => r.status !== 'active')) return null;
  const blocked = await db.get(`SELECT 1 AS x FROM likes WHERE from_id = :f AND to_id = :t AND action = 'block'`,
    { ':f': targetId, ':t': senderId });
  return blocked ? null : rows.find((r) => Number(r.user_id) === Number(senderId));
}
