import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import * as sdk from 'sdk';
import { broadcasts, broadcastSessions } from '../schema.js';
import { ADMIN_IDS, RUN_BUDGET_MS, BATCH_SIZE, TZ_OFFSET_SEC } from './config.js';
import {
  send, edit, fmt, fmtDate, nowSec, sleep, isUnreachableError, toSec, cut } from './ui.js';
import { setBotBlocked, syncOldUsers, fillName } from './users.js';
import { listChannels } from './subscription.js';
import { bannedList } from './moderation.js';

const DAY = 86400;

// Ustun qiymatini har doim unix soniyaga keltiradi (eski yozuvlar ms bo'lishi mumkin)
const TS = (col) => `(CASE WHEN ${col} > 100000000000 THEN ${col} / 1000 ELSE ${col} END)`;

function dayBounds() {
  const now = nowSec();
  const today = Math.floor((now + TZ_OFFSET_SEC) / DAY) * DAY - TZ_OFFSET_SEC;
  return {
    ':today': today,
    ':yesterday': today - DAY,
    ':week': today - 6 * DAY,
    ':month': today - 29 * DAY,
  };
}

const num = (v) => Number(v) || 0;

// ================= STATISTIKA =================

export async function collectStats() {
  await syncOldUsers();
  const p = dayBounds();

  const u = await db.get(`
    SELECT
      count(*) AS total,
      sum(CASE WHEN bot_blocked = 1 THEN 1 ELSE 0 END) AS blocked,
      sum(CASE WHEN bot_blocked = 1 AND b >= :today THEN 1 ELSE 0 END) AS blocked_today,
      sum(CASE WHEN bot_blocked = 1 AND b >= :week THEN 1 ELSE 0 END) AS blocked_week,
      sum(CASE WHEN c >= :today THEN 1 ELSE 0 END) AS new_today,
      sum(CASE WHEN c >= :yesterday AND c < :today THEN 1 ELSE 0 END) AS new_yesterday,
      sum(CASE WHEN c >= :week THEN 1 ELSE 0 END) AS new_week,
      sum(CASE WHEN c >= :month THEN 1 ELSE 0 END) AS new_month,
      sum(CASE WHEN a >= :today THEN 1 ELSE 0 END) AS active_today,
      sum(CASE WHEN a >= :week THEN 1 ELSE 0 END) AS active_week
    FROM (
      SELECT bot_blocked,
        ${TS('created_at')} AS c,
        ${TS('blocked_bot_at')} AS b,
        ${TS('last_active_at')} AS a
      FROM users
    )`, p);

  const m = await db.get(`
    SELECT
      count(*) AS total,
      sum(CASE WHEN c >= :today THEN 1 ELSE 0 END) AS today,
      sum(CASE WHEN c >= :yesterday AND c < :today THEN 1 ELSE 0 END) AS yesterday,
      sum(CASE WHEN c >= :week THEN 1 ELSE 0 END) AS week,
      sum(CASE WHEN c >= :month THEN 1 ELSE 0 END) AS month,
      sum(CASE WHEN is_reply = 1 THEN 1 ELSE 0 END) AS replies,
      sum(CASE WHEN media = 1 THEN 1 ELSE 0 END) AS media,
      count(DISTINCT sender_id) AS senders,
      count(DISTINCT recipient_id) AS recipients
    FROM (
      SELECT sender_id, recipient_id, is_reply,
        ${TS('created_at')} AS c,
        CASE
          WHEN kind <> 'text' THEN 1
          -- eski yozuvlar: "[photo] ..." ko'rinishida saqlangan
          WHEN substr(text, 1, 1) = '[' AND instr(text, ']') BETWEEN 3 AND 13 THEN 1
          ELSE 0
        END AS media
      FROM messages
    )`, p);

  const b = await db.get('SELECT count(*) AS total, count(DISTINCT blocker_id) AS blockers FROM blocks');
  const last = await db.get('SELECT * FROM broadcasts ORDER BY id DESC LIMIT 1');

  const s = await db.get(`
    SELECT
      (SELECT count(*) FROM reports WHERE status = 'new') AS new_reports,
      (SELECT count(*) FROM users WHERE banned = 1) AS banned,
      (SELECT count(*) FROM users WHERE paused = 1) AS paused,
      count(*) AS referred,
      sum(CASE WHEN ${TS('created_at')} >= :today THEN 1 ELSE 0 END) AS referred_today,
      sum(CASE WHEN ${TS('created_at')} >= :week THEN 1 ELSE 0 END) AS referred_week
    FROM users WHERE referred_by IS NOT NULL`, { ':today': p[':today'], ':week': p[':week'] });
  const top = await db.all(
    `SELECT r.first_name AS name, count(*) AS n FROM users u
     JOIN users r ON r.tg_id = u.referred_by
     GROUP BY u.referred_by ORDER BY n DESC LIMIT 5`,
  );

  return { u: u || {}, m: m || {}, b: b || {}, s: s || {}, top, last };
}

export async function panelText() {
  const { u, m, b, s, top, last } = await collectStats();
  const total = num(u.total);
  const blocked = num(u.blocked);
  const alive = total - blocked;
  const pct = (x) => (total ? ` (${Math.round((x / total) * 100)}%)` : '');

  let text =
    '📊 ADMIN PANEL\n\n' +

    '👥 FOYDALANUVCHILAR\n' +
    `├ Jami: ${fmt(total)}\n` +
    `├ Faol (botni bloklamagan): ${fmt(alive)}${pct(alive)}\n` +
    `└ Botni bloklagan: ${fmt(blocked)}${pct(blocked)}\n\n` +

    '🆕 YANGI QO‘SHILGANLAR\n' +
    `├ Bugun: ${fmt(u.new_today)}\n` +
    `├ Kecha: ${fmt(u.new_yesterday)}\n` +
    `├ Oxirgi 7 kun: ${fmt(u.new_week)}\n` +
    `└ Oxirgi 30 kun: ${fmt(u.new_month)}\n\n` +

    '⛔ BOTNI BLOKLAGANLAR\n' +
    `├ Bugun: ${fmt(u.blocked_today)}\n` +
    `├ Oxirgi 7 kun: ${fmt(u.blocked_week)}\n` +
    `└ Jami: ${fmt(blocked)}\n\n` +

    '🔥 FAOLLIK\n' +
    `├ Bugun botdan foydalangan: ${fmt(u.active_today)}\n` +
    `└ Oxirgi 7 kunda: ${fmt(u.active_week)}\n\n` +

    '💬 ANONIM XABARLAR\n' +
    `├ Jami: ${fmt(m.total)}\n` +
    `├ Bugun: ${fmt(m.today)}\n` +
    `├ Kecha: ${fmt(m.yesterday)}\n` +
    `├ Oxirgi 7 kun: ${fmt(m.week)}\n` +
    `├ Oxirgi 30 kun: ${fmt(m.month)}\n` +
    `├ Shundan javoblar: ${fmt(m.replies)}\n` +
    `├ Matn: ${fmt(num(m.total) - num(m.media))} · Media: ${fmt(m.media)}\n` +
    `├ Xabar yuborganlar: ${fmt(m.senders)} kishi\n` +
    `└ Xabar olganlar: ${fmt(m.recipients)} kishi\n\n` +

    '🚫 FOYDALANUVCHILAR O‘RTASIDAGI BLOKLAR\n' +
    `└ ${fmt(b.total)} ta blok (${fmt(b.blockers)} kishi bloklagan)\n\n`;

  text +=
    '🚩 MODERATSIYA\n' +
    `├ Yangi shikoyatlar: ${fmt(s.new_reports)}\n` +
    `├ Ban qilinganlar: ${fmt(s.banned)}\n` +
    `└ Qabulni to‘xtatganlar: ${fmt(s.paused)}\n\n` +
    '🔗 HAVOLA ORQALI QO‘SHILGANLAR\n' +
    `├ Bugun: ${fmt(s.referred_today)}\n` +
    `├ Oxirgi 7 kun: ${fmt(s.referred_week)}\n` +
    `└ Jami: ${fmt(s.referred)}\n` +
    (top.length
      ? `Eng faol taklif qiluvchilar:\n${top.map((r, i) => `${i + 1}. ${cut(r.name || '—', 30)} — ${fmt(r.n)}`).join('\n')}\n`
      : '') +
    '\n';

  if (last) {
    const statusText = {
      running: '⏳ davom etmoqda',
      done: '✅ yakunlangan',
      cancelled: '⛔ to‘xtatilgan',
    }[last.status] || last.status;
    text +=
      `📢 OXIRGI E’LON (${fmtDate(toSec(last.created_at))})\n` +
      `├ Holati: ${statusText}\n` +
      `├ Yetkazildi: ${fmt(last.sent)}\n` +
      `├ Botni bloklagan: ${fmt(last.blocked)}\n` +
      `└ Boshqa xatolik: ${fmt(last.failed)}\n\n`;
  }

  text += `🕐 Yangilandi: ${fmtDate(nowSec(), true)} (Toshkent)`;
  return text;
}

export const panelKeyboard = {
  inline_keyboard: [
    [{ text: '🔄 Yangilash', callback_data: 'adm:home' }],
    [{ text: '🔍 Bloklaganlarni tekshirish', callback_data: 'adm:chk:0:0:0' }],
    [
      { text: '🚩 Shikoyatlar', callback_data: 'adm:reports' },
      { text: '⛔ Banlanganlar', callback_data: 'adm:banned' },
    ],
    [{ text: '📣 Majburiy obuna', callback_data: 'adm:ch' }],
    [{ text: '💎 Premium sotuvlar', callback_data: 'adm:prem' }],
    [{ text: '🎉 Logo va emojilar', callback_data: 'adm:brand' }],
    [{ text: '📢 Ommaviy e’lon yuborish', callback_data: 'bc:start' }],
    [{ text: 'ℹ️ Yordam', callback_data: 'adm:help' }],
  ],
};

const backKeyboard = {
  inline_keyboard: [[{ text: '⬅️ Admin panelga qaytish', callback_data: 'adm:home' }]],
};

async function channelsView() {
  const list = await listChannels();
  return {
    text: '📣 MAJBURIY OBUNA\n\n' + (list.length
      ? `Foydalanuvchilar shu kanallarga obuna bo‘lishi shart:\n${list.map((c) => `• ${c.username}`).join('\n')}`
      : 'Hozircha o‘chiq — kanal qo‘shilmagan.'),
    reply_markup: {
      inline_keyboard: [
        ...list.map((c) => [{ text: `🗑 ${c.username}`, callback_data: `adm:chdel:${c.id}` }]),
        [{ text: '➕ Kanal qo‘shish', callback_data: 'adm:chadd' }],
        ...backKeyboard.inline_keyboard,
      ],
    },
  };
}

export async function sendChannels(chatId) {
  const v = await channelsView();
  return send(chatId, v.text, { reply_markup: v.reply_markup });
}

export async function editChannels(chatId, messageId) {
  const v = await channelsView();
  return edit(chatId, messageId, v.text, { reply_markup: v.reply_markup });
}

export async function editBanned(chatId, messageId) {
  const list = await bannedList();
  return edit(chatId, messageId,
    '⛔ BANLANGANLAR\n\n' + (list.length
      ? 'Banni olib tashlash uchun tugmani bosing.'
      : 'Hozircha hech kim yo‘q.'),
    {
      reply_markup: {
        inline_keyboard: [
          ...list.map((r) => [{
            text: `🔓 Shikoyat #${r.report_id} (${r.n} ta)`,
            callback_data: `adm:unban:${r.report_id}`,
          }]),
          ...backKeyboard.inline_keyboard,
        ],
      },
    });
}

// Tanishuvda adashib "18 ga to'lmaganman" deganlar uchun: cheklovni faqat admin olib tashlaydi
const underageList = () => db.all(
  "SELECT id, name, age FROM profiles WHERE status = 'underage' ORDER BY updated_at DESC LIMIT 30");

export async function editUnderage(chatId, messageId) {
  const list = await underageList();
  return edit(chatId, messageId,
    '🔓 18 YOSH CHEKLOVI\n\n' + (list.length
      ? 'Faqat 18 yoshdan kattaligiga ishonsangiz cheklovni olib tashlang. ' +
        'Bosilgach, odam yoshini qaytadan tanlaydi.'
      : 'Hozircha hech kim yo‘q.'),
    {
      reply_markup: {
        inline_keyboard: [
          ...list.map((p) => [{ text: `🔓 ${cut(p.name || 'Ismsiz', 30)} (${p.age} yosh)`, callback_data: `adm:age:${p.id}` }]),
          ...backKeyboard.inline_keyboard,
        ],
      },
    });
}

// Telegram ID callback_data’ga yozilmaydi: anketa raqami ishlatiladi
export async function liftUnderage(profileId) {
  const p = await db.get("SELECT user_id FROM profiles WHERE id = :id AND status = 'underage'", { ':id': Number(profileId) || 0 });
  if (!p) return false;
  await db.run("UPDATE profiles SET status = 'draft', age = NULL WHERE id = :id", { ':id': Number(profileId) });
  try {
    await send(p.user_id, '🔓 Tanishuvdagi yosh cheklovi olib tashlandi. /tanishuv ni bosing.');
  } catch (e) {
    if (!isUnreachableError(e)) throw e;
  }
  return true;
}

// Tugamagan e'lon bo'lsa, uni panelning o'zidan davom ettirish mumkin
// Hisobot paneli tugmasi faqat bot egasiga ko'rinadi (shaxsiy chatda chat id = user id)
async function panelMarkup(chatId) {
  const rows = [...panelKeyboard.inline_keyboard];
  if (Number(chatId) === ADMIN_IDS[0]) rows.splice(1, 0, [{ text: '📊 Hisobot paneli', callback_data: 'hp:home' }]);
  if (Number((await db.get('SELECT count(*) AS n FROM gifts WHERE refunded = 0'))?.n)) {
    rows.splice(-2, 0, [{ text: '🎁 Eski sovg‘a xaridlari', callback_data: 'adm:gifts' }]);
  }
  if ((await underageList()).length) rows.splice(-2, 0, [{ text: '🔓 18 yosh cheklovi', callback_data: 'adm:age' }]);
  const last = await db.get('SELECT id, status FROM broadcasts ORDER BY id DESC LIMIT 1');
  if (last?.status === 'running') rows.unshift([{ text: '▶️ E’lonni davom ettirish', callback_data: `bc:cont:${last.id}` }]);
  return { inline_keyboard: rows };
}

export async function sendPanel(chatId) {
  return send(chatId, await panelText(), { reply_markup: await panelMarkup(chatId) });
}

export async function editPanel(chatId, messageId) {
  return edit(chatId, messageId, await panelText(), { reply_markup: await panelMarkup(chatId) });
}

export const HELP_TEXT =
  'ℹ️ ADMIN PANEL — YORDAM\n\n' +
  'BUYRUQLAR\n' +
  '/admin — admin panelni ochish\n' +
  '/cancelbroadcast — tayyorlanayotgan e’lonni bekor qilish\n\n' +
  'TUGMALAR\n' +
  '🔄 Yangilash — statistikani hozirgi holatga yangilaydi.\n\n' +
  '🔍 Bloklaganlarni tekshirish — har bir foydalanuvchini tekshirib, botni kim bloklaganini ' +
  'aniqlaydi. Foydalanuvchilarga xabar yuborilmaydi, ularda bir lahza "yozmoqda..." ' +
  'ko‘rinadi xolos. Yangilanishdan keyin bir marta bosish tavsiya etiladi.\n\n' +
  '📢 Ommaviy e’lon — botni bloklamagan barcha foydalanuvchilarga xabar yuboradi. ' +
  'Matn, rasm, video, GIF, stiker, audio, ovozli xabar bo‘lishi mumkin. Avval ko‘rib ' +
  'chiqasiz, keyin tasdiqlaysiz.\n\n' +
  '🚩 Shikoyatlar — ko‘rilmagan shikoyatlar; har birini «Ban» yoki «Rad etish» bilan yoping.\n' +
  '⛔ Banlanganlar — banni olib tashlash.\n' +
  '🔓 18 yosh cheklovi — adashib yoshini noto‘g‘ri belgilaganlarga anketani qayta ochish.\n' +
  '📣 Majburiy obuna — kanal qo‘shish yoki olib tashlash (bot kanalda admin bo‘lishi kerak).\n\n' +
  '💎 Premium sotuvlar — xaridlar; istisno holatda Stars qaytarish. To‘lov murojaatiga xabarni surib javob yozasiz.\n\n' +
  '🎉 Logo va emojilar — botning rasmini va animatsiyali emojilarini o‘rnatish.\n\n' +
  'STATISTIKA NIMANI BILDIRADI\n' +
  '• Botni bloklagan — botni bloklagan yoki akkauntini o‘chirgan foydalanuvchilar. ' +
  'Bot bloklanishi bilan avtomatik qayd etiladi. Foydalanuvchi qayta /start bossa, ' +
  'ro‘yxatdan chiqadi.\n' +
  '• "Bugun / 7 kun" bloklaganlar — aniq sanasi ma’lum bo‘lganlar. Tekshiruv orqali ' +
  'topilganlarning sanasi noma’lum, ular faqat "Jami"da ko‘rinadi.\n' +
  '• Faollik — botga xabar yozgan yoki tugma bosgan foydalanuvchilar.\n' +
  '• Javoblar — anonim xabarga "↩️ Javob berish" orqali yozilgan xabarlar.\n' +
  '• Foydalanuvchilar o‘rtasidagi bloklar — kimdir "🚫 Bloklash" tugmasi bilan ' +
  'yuboruvchini bloklagan holatlar.\n\n' +
  'Vaqt — Toshkent (UTC+5).';

export async function editHelp(chatId, messageId) {
  return edit(chatId, messageId, HELP_TEXT, { reply_markup: backKeyboard });
}

// ================= BLOKLAGANLARNI TEKSHIRISH =================

export async function runCheck(chatId, messageId, startCursor, alive0, dead0) {
  const started = Date.now();
  let cursor = Number(startCursor) || 0;
  let alive = Number(alive0) || 0;
  let dead = Number(dead0) || 0;
  let finished = false;

  const total = num((await db.get('SELECT count(*) AS n FROM users'))?.n);

  while (Date.now() - started < RUN_BUDGET_MS) {
    const batch = await db.all(
      'SELECT tg_id FROM users WHERE tg_id > :c ORDER BY tg_id LIMIT :l',
      { ':c': cursor, ':l': BATCH_SIZE },
    );
    if (!batch.length) { finished = true; break; }

    const results = await Promise.allSettled(
      batch.map((r) => api.sendChatAction({ chat_id: r.tg_id, action: 'typing' })),
    );

    for (let i = 0; i < batch.length; i++) {
      const id = batch[i].tg_id;
      const r = results[i];
      if (r.status === 'fulfilled') {
        alive++;
        await setBotBlocked(id, false);
      } else if (isUnreachableError(r.reason)) {
        dead++;
        await setBotBlocked(id, true, null);
        await fillName(id);
      } else {
        alive++; // boshqa xatolik (masalan, 429) — bloklagan deb hisoblamaymiz
      }
    }

    cursor = batch[batch.length - 1].tg_id;
    await sleep(1000);
  }

  const done = alive + dead;
  if (finished) {
    return edit(chatId, messageId,
      '✅ TEKSHIRUV YAKUNLANDI\n\n' +
      `👥 Tekshirildi: ${fmt(done)}\n` +
      `🟢 Botdan foydalanmoqda: ${fmt(alive)}\n` +
      `⛔ Botni bloklagan / o‘chirilgan: ${fmt(dead)}`,
      {
        reply_markup: {
          inline_keyboard: [
            ...(Number(chatId) === ADMIN_IDS[0] ? [[{ text: '🚫 Kim bloklaganini ko‘rish', callback_data: 'hp:blocked:1' }]] : []),
            ...backKeyboard.inline_keyboard,
          ],
        },
      });
  }

  const shown = await edit(chatId, messageId,
    '🔍 TEKSHIRUV DAVOM ETMOQDA\n\n' +
    `Tekshirildi: ${fmt(done)} / ${fmt(total)}\n` +
    `🟢 Faol: ${fmt(alive)}\n` +
    `⛔ Bloklagan: ${fmt(dead)}\n\n` +
    'O‘zi davom etadi. To‘xtab qolsa, “Davom ettirish”ni bosing.',
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '▶️ Davom ettirish', callback_data: `adm:chk:${cursor}:${alive}:${dead}` }],
          [{ text: '⬅️ Admin panelga qaytish', callback_data: 'adm:home' }],
        ],
      },
    });
  try {
    await sdk.tasks.enqueue('check', { chatId, messageId, cursor, alive, dead });
  } catch (e) {
    console.error('check enqueue', e?.description || e?.message || e);
  }
  return shown;
}

// ================= OMMAVIY E'LON =================

export async function getSession(adminId) {
  return db.select().from(broadcastSessions).where(eq(broadcastSessions.adminId, adminId)).get();
}

export async function setSession(adminId, active, draftMessageId = null) {
  const existing = await getSession(adminId);
  if (existing) {
    await db.update(broadcastSessions)
      .set({ active, draftMessageId })
      .where(eq(broadcastSessions.adminId, adminId))
      .run();
  } else {
    await db.insert(broadcastSessions).values({ adminId, active, draftMessageId }).run();
  }
}

export async function aliveCount() {
  return num((await db.get('SELECT count(*) AS n FROM users WHERE bot_blocked = 0'))?.n);
}

export async function createBroadcast(adminId, fromChatId, messageId) {
  const total = await aliveCount();
  const [row] = await db.insert(broadcasts).values({
    adminId,
    fromChatId,
    messageId,
    status: 'running',
    lastTgId: 0,
    total,
    sent: 0,
    blocked: 0,
    failed: 0,
    lockedUntil: 0,
    createdAt: new Date(),
    finishedAt: null,
  }).returning({ id: broadcasts.id });
  return row.id;
}

function progressText(b, finished) {
  const processed = num(b.sent) + num(b.blocked) + num(b.failed);
  if (finished) {
    return '📊 E’LON TARQATISH YAKUNLANDI!\n\n' +
      `✅ Yetkazildi: ${fmt(b.sent)}\n` +
      `⛔ Botni bloklagan: ${fmt(b.blocked)}\n` +
      `❌ Boshqa xatolik: ${fmt(b.failed)}\n` +
      `👥 Jami: ${fmt(processed)}`;
  }
  return '⏳ E’LON TARQATILMOQDA\n\n' +
    `Yuborildi: ${fmt(processed)} / ${fmt(b.total)}\n` +
    `✅ Yetkazildi: ${fmt(b.sent)}\n` +
    `⛔ Bloklagan: ${fmt(b.blocked)}\n` +
    `❌ Xatolik: ${fmt(b.failed)}\n\n` +
    'O‘zi davom etadi. To‘xtab qolsa, “Davom ettirish”ni bosing.';
}

async function copyTo(b, tgId) {
  return api.copyMessage({ chat_id: tgId, from_chat_id: b.from_chat_id, message_id: b.message_id });
}

// Bir ishga tushishda RUN_BUDGET_MS davomida yuboradi; tugamasa o'zini fon vazifasi sifatida
// navbatga qo'yadi. Vazifa ishlamay qolsa, "Davom ettirish" tugmasi zaxira bo'lib qoladi.
export async function runBroadcast(broadcastId, chatId, messageId) {
  const now = nowSec();
  // Qulf: bir vaqtda ikki marta ishga tushib, ikki marta yubormasligi uchun
  const lock = await db.run(
    `UPDATE broadcasts SET locked_until = :until
     WHERE id = :id AND status = 'running' AND locked_until < :now`,
    { ':until': now + Math.ceil(RUN_BUDGET_MS / 1000) + 30, ':id': broadcastId, ':now': now },
  );
  if (!lock?.rowsAffected) return null;

  let b = await db.get('SELECT * FROM broadcasts WHERE id = :id', { ':id': broadcastId });
  const started = Date.now();
  let finished = false;

  while (Date.now() - started < RUN_BUDGET_MS) {
    const batch = await db.all(
      `SELECT tg_id FROM users WHERE tg_id > :c AND bot_blocked = 0
       ORDER BY tg_id LIMIT :l`,
      { ':c': b.last_tg_id, ':l': BATCH_SIZE },
    );
    if (!batch.length) { finished = true; break; }

    const results = await Promise.allSettled(batch.map((r) => copyTo(b, r.tg_id)));
    let sent = 0; let blocked = 0; let failed = 0;
    const retry = [];

    for (let i = 0; i < batch.length; i++) {
      const r = results[i];
      if (r.status === 'fulfilled') sent++;
      else if (isUnreachableError(r.reason)) {
        blocked++;
        await setBotBlocked(batch[i].tg_id, true);
      } else if (r.reason?.code === 429) retry.push(batch[i].tg_id);
      else {
        failed++;
        console.log('Broadcast failed:', batch[i].tg_id, r.reason?.description || r.reason);
      }
    }

    // 429 (juda tez) bo'lsa — kutib, bir marta qayta urinadi
    for (const id of retry) {
      try {
        await copyTo(b, id);
        sent++;
      } catch (e) {
        if (e?.code === 429) {
          await sleep((Number(e.parameters?.retry_after) || 1) * 1000);
          try { await copyTo(b, id); sent++; } catch (_) { failed++; }
        } else if (isUnreachableError(e)) {
          blocked++;
          await setBotBlocked(id, true);
        } else failed++;
      }
    }

    await db.run(
      `UPDATE broadcasts SET sent = sent + :s, blocked = blocked + :b, failed = failed + :f,
       last_tg_id = :c WHERE id = :id`,
      { ':s': sent, ':b': blocked, ':f': failed, ':c': batch[batch.length - 1].tg_id, ':id': broadcastId },
    );
    b = await db.get('SELECT * FROM broadcasts WHERE id = :id', { ':id': broadcastId });
    if (b.status !== 'running') break; // admin "To'xtatish"ni bosgan
    await sleep(1000);
  }

  if (b.status === 'cancelled') {
    await db.run('UPDATE broadcasts SET locked_until = 0 WHERE id = :id', { ':id': broadcastId });
    return edit(chatId, messageId, '⛔ E’lon to‘xtatildi.\n\n' + progressText(b, true).split('\n\n')[1],
      { reply_markup: backKeyboard });
  }

  if (finished) {
    await db.run(
      `UPDATE broadcasts SET status = 'done', finished_at = :now, locked_until = 0 WHERE id = :id`,
      { ':now': nowSec(), ':id': broadcastId },
    );
  } else {
    await db.run('UPDATE broadcasts SET locked_until = 0 WHERE id = :id', { ':id': broadcastId });
  }

  const keyboard = finished
    ? backKeyboard
    : {
      inline_keyboard: [
        [{ text: '▶️ Davom ettirish', callback_data: `bc:cont:${broadcastId}` }],
        [{ text: '⛔ To‘xtatish', callback_data: `bc:stop:${broadcastId}` }],
      ],
    };

  const shown = await edit(chatId, messageId, progressText(b, finished), { reply_markup: keyboard });
  if (!finished) {
    try {
      await sdk.tasks.enqueue('broadcast', { id: broadcastId, chatId, messageId });
    } catch (e) {
      console.error('broadcast enqueue', e?.description || e?.message || e);
    }
  }
  return shown;
}

export async function stopBroadcast(broadcastId) {
  await db.run(
    `UPDATE broadcasts SET status = 'cancelled', finished_at = :now WHERE id = :id AND status = 'running'`,
    { ':now': nowSec(), ':id': broadcastId },
  );
  return db.get('SELECT * FROM broadcasts WHERE id = :id', { ':id': broadcastId });
}

export { progressText };
