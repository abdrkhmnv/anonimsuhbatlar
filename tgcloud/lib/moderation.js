import { api, db } from 'sdk';
import { eq, and } from 'sdk/db';
import { users, reports } from '../schema.js';
import { ADMIN_IDS, RATE_LIMIT_PER_MIN, isAdmin } from './config.js';
import { send, nowSec, cut } from './ui.js';
import { clearPending } from './users.js';
import { getMessage } from './threads.js';

export async function tooFast(senderId) {
  const row = await db.get(
    `SELECT count(*) AS n FROM messages WHERE sender_id = :s
     AND (CASE WHEN created_at > 100000000000 THEN created_at / 1000 ELSE created_at END) > :since`,
    { ':s': senderId, ':since': nowSec() - 60 },
  );
  return Number(row?.n) >= RATE_LIMIT_PER_MIN;
}

async function getReport(id) {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return db.select().from(reports).where(eq(reports.id, id)).get();
}

// Adminga shikoyat kartasi. Yuboruvchining kimligi ko'rsatilmaydi.
export async function sendReportCard(adminId, report) {
  const msg = await getMessage(report.msgId);
  try {
    const source = { chat_id: adminId, from_chat_id: report.senderId };
    if (msg.albumIds) await api.copyMessages({ ...source, message_ids: JSON.parse(msg.albumIds) });
    else await api.copyMessage({ ...source, message_id: msg.senderMessageId });
  } catch (_) {
    await send(adminId, `Xabar: ${cut(msg?.text || '—', 3000)}`);
  }
  const count = await db.$count(reports, eq(reports.senderId, report.senderId));
  await send(adminId,
    `🚩 Shikoyat #${report.id} (yuqoridagi xabar)\nShu yuboruvchi ustidan jami: ${count} ta`,
    {
      reply_markup: {
        inline_keyboard: [[
          { text: '⛔ Ban qilish', callback_data: `adm:ban:${report.id}` },
          { text: '✅ Rad etish', callback_data: `adm:rej:${report.id}` },
        ]],
      },
    });
}

// Natija: false — bu xabar ustidan allaqachon shikoyat qilingan
export async function createReport(msg, reporterId) {
  const res = await db.insert(reports).values({
    msgId: msg.id, reporterId, senderId: msg.senderId, status: 'new', createdAt: new Date(),
  }).onConflictDoNothing({ target: reports.msgId }).run();
  if (!(Number(res?.rowsAffected) > 0)) return false;

  const report = await db.select().from(reports).where(eq(reports.msgId, msg.id)).get();
  for (const adminId of ADMIN_IDS) {
    try { await sendReportCard(adminId, report); } catch (e) {
      console.error('Shikoyat adminga yuborilmadi:', e?.description || e);
    }
  }
  return true;
}

export async function newReports(limit = 5) {
  return db.all("SELECT id, msg_id, sender_id FROM reports WHERE status = 'new' ORDER BY id LIMIT :l",
    { ':l': limit })
    .then((rows) => rows.map((r) => ({ id: r.id, msgId: r.msg_id, senderId: r.sender_id })));
}

export async function banByReport(reportId) {
  const report = await getReport(reportId);
  if (!report) return '⚠️ Shikoyat topilmadi.';
  if (isAdmin(report.senderId)) return '⚠️ Adminni ban qilib bo‘lmaydi.';
  await db.update(users).set({ banned: 1 }).where(eq(users.tgId, report.senderId)).run();
  await clearPending(report.senderId);
  await db.update(reports).set({ status: 'banned' })
    .where(and(eq(reports.senderId, report.senderId), eq(reports.status, 'new'))).run();
  return '⛔ Yuboruvchi ban qilindi. U endi anonim xabar yubora olmaydi.';
}

export async function rejectReport(reportId) {
  await db.update(reports).set({ status: 'rejected' })
    .where(and(eq(reports.id, reportId), eq(reports.status, 'new'))).run();
  return '✅ Shikoyat rad etildi.';
}

export async function unbanByReport(reportId) {
  const report = await getReport(reportId);
  if (report) await db.update(users).set({ banned: 0, manualBan: 0 }).where(eq(users.tgId, report.senderId)).run();
}

// Banlanganlar: har biri oxirgi shikoyat raqami bilan
export async function bannedList() {
  return db.all(
    `SELECT max(r.id) AS report_id, count(r.id) AS n FROM users u
     JOIN reports r ON r.sender_id = u.tg_id WHERE u.banned = 1
     GROUP BY u.tg_id ORDER BY report_id DESC LIMIT 20`,
  );
}
