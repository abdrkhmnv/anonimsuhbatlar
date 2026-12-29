// Hisobot paneli: faqat bot egasiga. Boshqa adminlarga tugmasi ham ko'rinmaydi.
// Bot anonimlik va'da qiladi: bu yerda xabar matni ham, kim kimga yozgani ham ko'rsatilmaydi.
// Shu sababli "kimning havolasidan kirgan" va shikoyat bo'yicha cheklanganlar ro'yxati ham yo'q.
import { api, db, InputFile } from 'sdk';
import { ADMIN_IDS, TZ_OFFSET_SEC } from './config.js';
import { send, edit, fmt, fmtDate, nowSec, toSec, cut } from './ui.js';
import { clearPending, syncOldUsers, fillName } from './users.js';
import { setSession } from './admin.js';
import { PLANS, LIFETIME } from './plans.js';
import { giftTitle } from './giftsLegacy.js';
import { logAdmin } from './audit.js';

export const OWNER_ID = ADMIN_IDS[0];
export const isOwner = (id) => Number(id) === OWNER_ID;

const DAY = 86400;
const SPAM_GAP = 600; // bir odam haqida 10 daqiqada bir marta ogohlantiriladi
const num = (v) => Number(v) || 0;
const TS = (col) => `(CASE WHEN ${col} > 100000000000 THEN ${col} / 1000 ELSE ${col} END)`;
// "cheksiz", sana yoki "yo‘q"
const premiumText = (until) => (num(until) >= LIFETIME ? 'cheksiz'
  : num(until) > nowSec() ? `${fmtDate(until)} gacha` : num(until) ? `tugagan (${fmtDate(until)})` : 'yo‘q');
const planName = (id) => PLANS[id]?.label || id;
const todayStart = () => Math.floor((nowSec() + TZ_OFFSET_SEC) / DAY) * DAY - TZ_OFFSET_SEC;

const HOME = [{ text: '📊 Hisobot paneli', callback_data: 'hp:home' }];
const paint = (chatId, messageId, marked, rows) => {
  const { text, entities } = linkify(marked);
  const extra = {
    reply_markup: { inline_keyboard: rows.filter((r) => r.length) },
    link_preview_options: { is_disabled: true },
    ...(entities.length ? { entities } : {}),
  };
  return messageId ? edit(chatId, messageId, text, extra) : send(chatId, text, extra);
};
const clamp = (page, total, size) => {
  const pages = Math.max(1, Math.ceil(total / size));
  return [Math.min(Math.max(1, num(page)), pages), pages];
};
const pager = (act, page, pages) => [
  ...(page > 1 ? [{ text: '⬅️ Oldingi', callback_data: `hp:${act}:${page - 1}` }] : []),
  ...(page < pages ? [{ text: '👉 Keyingi', callback_data: `hp:${act}:${page + 1}` }] : []),
];
const count = async (sql, p) => num((await db.get(`SELECT count(*) AS n FROM ${sql}`, p))?.n);
const nameOf = (u) => cut(String(u?.first_name || '').replace(/[\u0000-\u001F]/g, '') || 'Ismsiz', 30);
// Ism bosilsa profil ochiladi: link() belgilab qo'yadi, paint() belgilarni havolaga aylantiradi
const profileUrl = (u) => (u.username ? `https://t.me/${u.username}` : `tg://user?id=${u.tg_id}`);
const link = (u) => `\u0001${profileUrl(u)}\u0002${nameOf(u)}\u0003`;
function linkify(marked) {
  const entities = [];
  let text = '';
  let last = 0;
  for (const m of marked.matchAll(/\u0001([^\u0002]*)\u0002([^\u0003]*)\u0003/g)) {
    text += marked.slice(last, m.index);
    entities.push({ type: 'text_link', offset: text.length, length: m[2].length, url: m[1] });
    text += m[2];
    last = m.index + m[0].length;
  }
  return { text: text + marked.slice(last), entities };
}
// Username'i saqlanmaganlarniki Telegram'dan olinadi — u bilan havola ishonchliroq
const withNames = (rows) => Promise.all(rows.map(async (r) => (r.username ? r : { ...r, ...(await fillName(r.tg_id)) })));
const line = (u) => `${link(u)}${u.username ? ` @${u.username}` : ''}\nID: ${u.tg_id}`;
const picks = (rows) => {
  const buttons = rows.map((u) => ({ text: `👤 ${cut(nameOf(u), 18)}`, callback_data: `hp:user:${u.tg_id}` }));
  return Array.from({ length: Math.ceil(buttons.length / 2) }, (_, i) => buttons.slice(i * 2, i * 2 + 2));
};

export async function showReport(chatId, messageId = null) {
  await syncOldUsers();
  const today = todayStart();
  const users = await count('users');
  const fresh = await count(`users WHERE ${TS('created_at')} >= :t`, { ':t': today });
  const messages = await count(`messages WHERE ${TS('created_at')} >= :t`, { ':t': today });
  const premium = await count('users WHERE premium_until > :n', { ':n': nowSec() });
  const actions = await count('admin_log WHERE created_at >= :t', { ':t': today });
  const alerts = await count('alerts WHERE created_at >= :w', { ':w': nowSec() - 7 * DAY });
  const banned = await count('users WHERE banned = 1 AND manual_ban = 1');
  const gone = await count('users WHERE bot_blocked = 1');
  return paint(chatId, messageId,
    '📊 HISOBOT PANELI\nFaqat sizga ko‘rinadi.\n\n' +
    `👥 Foydalanuvchilar: ${fmt(users)} (bugun +${fmt(fresh)})\n` +
    `🚫 Botni bloklagan: ${fmt(gone)}\n` +
    `💬 Bugungi xabarlar: ${fmt(messages)}\n` +
    `💎 Faol Premium: ${fmt(premium)}\n` +
    `🧾 Bugungi admin amallari: ${fmt(actions)}\n` +
    `⚠️ 7 kunda ogohlantirish: ${fmt(alerts)}`,
    [
      [{ text: '📊 To‘liq statistika', callback_data: 'hp:stats' }, { text: '👥 Foydalanuvchilar', callback_data: 'hp:users:1' }],
      [{ text: '🧾 O‘zgarishlar', callback_data: 'hp:log:1' }, { text: `⚠️ Ogohlantirishlar (${fmt(alerts)})`, callback_data: 'hp:alerts:1' }],
      [{ text: `⛔ Cheklanganlar (${fmt(banned)})`, callback_data: 'hp:banned:1' }, { text: '📄 Fayl qilib olish', callback_data: 'hp:file' }],
      [{ text: `🚫 Botni bloklaganlar (${fmt(gone)})`, callback_data: 'hp:blocked:1' }],
      [{ text: '💎 Premium mijozlar', callback_data: 'hp:buyers:1' }],
      [{ text: '⬅️ Admin panel', callback_data: 'adm:home' }],
    ]);
}

const STATUS = {
  draft: 'to‘ldirilmagan', active: 'faol', hidden: 'yashirilgan', review: 'tekshiruvda', blocked: 'yopilgan',
  underage: '18 yoshga to‘lmagan',
};

export async function showStats(chatId, messageId) {
  await syncOldUsers();
  const now = nowSec();
  const today = todayStart();
  const p = { ':t': today, ':w': now - 7 * DAY, ':m': now - 30 * DAY };
  const u = await db.get(`
    SELECT count(*) AS total, sum(bot_blocked) AS blocked, sum(banned) AS banned, sum(paused) AS paused,
      sum(referred_by IS NOT NULL) AS referred, sum(premium_until > :now) AS premium,
      sum(c >= :t) AS d1, sum(c >= :w) AS d7, sum(c >= :m) AS d30,
      sum(a >= :h) AS a1, sum(a >= :day) AS a24, sum(a >= :w) AS a7, sum(a >= :m) AS a30
    FROM (SELECT *, ${TS('created_at')} AS c, ${TS('last_active_at')} AS a FROM users)`,
  { ...p, ':now': now, ':h': now - 3600, ':day': now - DAY });
  const m = await db.get(`
    SELECT count(*) AS total, sum(c >= :t) AS d1, sum(c >= :w) AS d7, sum(c >= :m) AS d30
    FROM (SELECT ${TS('created_at')} AS c FROM messages)`, p);
  const pay = await db.get(`SELECT count(*) AS n, sum(stars) AS stars,
    sum(refunded) AS back, sum(CASE WHEN refunded = 1 THEN stars ELSE 0 END) AS back_stars FROM payments`);
  const gift = await db.get(`SELECT count(*) AS n, coalesce(sum(stars), 0) AS stars, coalesce(sum(refunded), 0) AS back
    FROM (SELECT CASE WHEN refunded = 1 THEN 0 ELSE stars END AS stars, refunded FROM gifts)`);
  const dating = await db.get(`SELECT count(*) AS total, sum(status = 'active') AS active,
    sum(status = 'active' AND gender = 'm') AS boys, sum(status = 'active' AND gender = 'f') AS girls,
    (SELECT count(*) FROM matches) AS pairs FROM profiles`);
  const day = (table) => db.all(
    `SELECT (${TS('created_at')} + ${TZ_OFFSET_SEC}) / ${DAY} AS d, count(*) AS n FROM ${table}
     WHERE ${TS('created_at')} >= :s GROUP BY d`, { ':s': today - 6 * DAY });
  const newUsers = await day('users');
  const sent = await day('messages');
  const todayNo = Math.floor((now + TZ_OFFSET_SEC) / DAY);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = todayNo - i;
    const of = (rows) => fmt(rows.find((r) => Number(r.d) === d)?.n);
    return `${fmtDate(d * DAY - TZ_OFFSET_SEC).slice(0, 5)}: +${of(newUsers)} odam, ${of(sent)} xabar`;
  });
  const top = await db.all(`SELECT r.tg_id, r.first_name, r.username, count(*) AS n FROM users u JOIN users r ON r.tg_id = u.referred_by
    GROUP BY u.referred_by ORDER BY n DESC LIMIT 5`);

  return paint(chatId, messageId,
    '📊 TO‘LIQ STATISTIKA\n\n' +
    `👥 FOYDALANUVCHILAR\nJami: ${fmt(u.total)}\nBugun / 7 kun / 30 kun: +${fmt(u.d1)} / +${fmt(u.d7)} / +${fmt(u.d30)}\n` +
    `Faol 1 soat / 24 soat: ${fmt(u.a1)} / ${fmt(u.a24)}\nFaol 7 kun / 30 kun: ${fmt(u.a7)} / ${fmt(u.a30)}\n` +
    `Botni bloklagan: ${fmt(u.blocked)}\nPauzada: ${fmt(u.paused)}\nCheklangan: ${fmt(u.banned)}\nHavola orqali kelgan: ${fmt(u.referred)}\n\n` +
    `💬 XABARLAR\nJami: ${fmt(m.total)}\nBugun / 7 kun / 30 kun: ${fmt(m.d1)} / ${fmt(m.d7)} / ${fmt(m.d30)}\n\n` +
    `💎 PREMIUM\nFaol: ${fmt(u.premium)}\nXaridlar: ${fmt(pay.n)} ta, ${fmt(pay.stars)} ⭐\nQaytarilgan: ${fmt(pay.back)} ta, ${fmt(pay.back_stars)} ⭐\n\n` +
    (gift.n ? `🎁 ESKI SOVG‘ALAR\nSotilgan: ${fmt(gift.n - gift.back)} ta, ${fmt(gift.stars)} ⭐\nQaytarilgan: ${fmt(gift.back)} ta\n\n` : '') +
    `💞 TANISHUV\nFaol anketalar: ${fmt(dating.active)} (yigit ${fmt(dating.boys)} · qiz ${fmt(dating.girls)})\n` +
    `Jami anketalar: ${fmt(dating.total)}\nJuftliklar: ${fmt(dating.pairs)}\n\n` +
    `📨 KUNMA-KUN\n${days.join('\n')}` +
    (top.length ? `\n\n🔗 ENG KO‘P TAKLIF QILGAN\n${top.map((r, i) => `${i + 1}. ${link(r)}: ${fmt(r.n)}`).join('\n')}` : '') +
    `\n\n🕐 ${fmtDate(now)} (Toshkent)`,
    [[{ text: '🔄 Yangilash', callback_data: 'hp:stats' }], HOME]);
}

export async function showUsers(chatId, page, messageId, onlyBanned = false) {
  const where = onlyBanned ? 'WHERE banned = 1 AND manual_ban = 1' : '';
  const total = await count(`users ${where}`);
  const [pg, pages] = clamp(page, total, 10);
  const rows = await withNames(await db.all(`SELECT tg_id, first_name, username, created_at FROM users ${where}
    ORDER BY ${TS('created_at')} DESC, tg_id LIMIT 10 OFFSET ${(pg - 1) * 10}`));
  const list = rows.map((r) => `${line(r)}, ${fmtDate(toSec(r.created_at)).slice(0, 10)} dan`).join('\n\n');
  return paint(chatId, messageId,
    `${onlyBanned ? '⛔ CHEKLANGANLAR' : '👥 FOYDALANUVCHILAR'}: ${fmt(total)} ta\n\n${list || 'Hech kim yo‘q.'}` +
    (onlyBanned ? '\n\nShikoyat bo‘yicha cheklanganlar admin panelidagi «Banlanganlar»da (ismsiz).' : '') +
    (pages > 1 ? `\n\n${pg}/${pages}-sahifa` : ''),
    [...picks(rows), pager(onlyBanned ? 'banned' : 'users', pg, pages),
      onlyBanned ? [] : [{ text: '🔍 Qidirish', callback_data: 'hp:find' }], HOME]);
}

// Botni bloklaganlar: sanasi ma'lumlari birinchi, yangisi tepada
export async function showBlockers(chatId, page, messageId) {
  const total = await count('users WHERE bot_blocked = 1');
  const [pg, pages] = clamp(page, total, 10);
  const rows = await withNames(await db.all(`SELECT tg_id, first_name, username, blocked_bot_at FROM users WHERE bot_blocked = 1
    ORDER BY blocked_bot_at IS NULL, ${TS('blocked_bot_at')} DESC, tg_id LIMIT 10 OFFSET ${(pg - 1) * 10}`));
  const list = rows.map((r) => `${line(r)}\nBloklagan: ${toSec(r.blocked_bot_at) ? fmtDate(toSec(r.blocked_bot_at)) : 'sana noma’lum'}`).join('\n\n');
  return paint(chatId, messageId,
    `🚫 BOTNI BLOKLAGANLAR: ${fmt(total)} ta\n\n${list || 'Hozircha aniqlanmagan.'}\n\n` +
    'Eskilarini aniqlash uchun «Hozir tekshirish»ni bosing. Tekshiruvda topilganlarning sanasi noma’lum bo‘ladi.' +
    (pages > 1 ? `\n\n${pg}/${pages}-sahifa` : ''),
    [...picks(rows), pager('blocked', pg, pages), [{ text: '🔍 Hozir tekshirish', callback_data: 'adm:chk:0:0:0' }], HOME]);
}

// To'lov qilganlar: oxirgi xaridi yangisi birinchi
export async function showBuyers(chatId, page, messageId) {
  const total = num((await db.get('SELECT count(DISTINCT user_id) AS n FROM payments'))?.n);
  const [pg, pages] = clamp(page, total, 8);
  const rows = await withNames(await db.all(`SELECT p.user_id AS tg_id, u.first_name, u.username, u.premium_until, count(*) AS n,
      sum(CASE WHEN p.refunded = 0 THEN p.stars ELSE 0 END) AS stars, max(p.id) AS last
    FROM payments p LEFT JOIN users u ON u.tg_id = p.user_id
    GROUP BY p.user_id ORDER BY last DESC LIMIT 8 OFFSET ${(pg - 1) * 8}`));
  const list = rows.map((r) => `${line(r)}\nPremium: ${premiumText(r.premium_until)}\nXaridlar: ${fmt(r.n)} ta, ${fmt(r.stars)} ⭐`).join('\n\n');
  return paint(chatId, messageId,
    `💎 PREMIUM MIJOZLAR: ${fmt(total)} ta\n\n${list || 'Hali hech kim sotib olmagan.'}` +
    (pages > 1 ? `\n\n${pg}/${pages}-sahifa` : ''),
    [...picks(rows), pager('buyers', pg, pages), [{ text: '📄 To‘lovlar fayli', callback_data: 'hp:pays' }], HOME]);
}

// Admin sessiyasi: 3 — qidiruv matni kutilmoqda
export async function askUser(chatId, adminId) {
  await setSession(adminId, 3, null);
  return send(chatId, '🔍 Foydalanuvchining ID raqami, @username’i yoki ismini yozing.\n\nBekor qilish: /cancel');
}

export async function findUser(chatId, adminId, text) {
  const q = text.trim().replace(/^@/, '');
  const rows = /^\d{4,}$/.test(q)
    ? await db.all('SELECT tg_id, first_name, username FROM users WHERE tg_id = :v', { ':v': Number(q) })
    : await db.all(`SELECT tg_id, first_name, username FROM users
        WHERE instr(lower(coalesce(username, '')), lower(:v)) > 0 OR instr(lower(coalesce(first_name, '')), lower(:v)) > 0
        ORDER BY lower(username) = lower(:v) DESC LIMIT 10`, { ':v': q });
  if (!q || !rows.length) return send(chatId, '😔 Topilmadi. Boshqacha yozib ko‘ring yoki /cancel.');
  await setSession(adminId, 0, null);
  if (rows.length === 1) return showUser(chatId, rows[0].tg_id);
  return paint(chatId, null, `🔍 Topildi: ${rows.length} ta\n\n${rows.map(line).join('\n\n')}`, [...picks(rows), HOME]);
}

export async function showUser(chatId, id, messageId = null) {
  await fillName(id);
  const u = await db.get('SELECT * FROM users WHERE tg_id = :u', { ':u': id });
  if (!u) return paint(chatId, messageId, '😔 Foydalanuvchi topilmadi.', [HOME]);
  const p = { ':u': id };
  const sent = await count('messages WHERE sender_id = :u', p);
  const got = await count('messages WHERE recipient_id = :u', p);
  const invited = await count('users WHERE referred_by = :u', p);
  const admin = ADMIN_IDS.includes(Number(id));
  const banned = Number(u.banned) === 1;
  const status = admin ? 'admin' : banned ? '⛔ cheklangan' : Number(u.bot_blocked) === 1 ? 'botni bloklagan' : '✅ faol';
  const pays = await db.all('SELECT id, plan, stars, paid_at, refunded, charge_id FROM payments WHERE user_id = :u ORDER BY id DESC', p);
  const spent = pays.reduce((sum, x) => sum + (Number(x.refunded) === 1 ? 0 : num(x.stars)), 0);
  const history = pays.slice(0, 8).map((x) => `#${x.id} · ${fmtDate(x.paid_at)}\n${planName(x.plan)}, ${x.stars} ⭐` +
    `${Number(x.refunded) === 1 ? ' · ↩️ qaytarilgan' : ''}\nTranzaksiya: ${x.charge_id}`).join('\n\n');
  // Faqat xaridlar: sovg'a kimga ketgani ko'rsatilmaydi
  const bought = await db.all('SELECT type, serial, stars, created_at, refunded, charge_id FROM gifts WHERE buyer_id = :u ORDER BY id DESC', p);
  const giftStars = bought.reduce((sum, x) => sum + (Number(x.refunded) === 1 ? 0 : num(x.stars)), 0);
  const giftList = bought.slice(0, 5).map((x) => `${giftTitle(x.type, x.serial)}, ${x.stars} ⭐ · ${fmtDate(x.created_at)}` +
    `${Number(x.refunded) === 1 ? ' · ↩️ qaytarilgan' : ''}\nTranzaksiya: ${x.charge_id}`).join('\n\n');
  const anketa = await db.get('SELECT name, age, status FROM profiles WHERE user_id = :u', p);
  const card = (rows) => paint(chatId, messageId,
    `👤 ${line(u)}\n\n` +
    `Holati: ${status}\n` +
    `Qo‘shilgan: ${fmtDate(toSec(u.created_at))}\n` +
    `Oxirgi faollik: ${fmtDate(toSec(u.last_active_at))}\n` +
    `Yuborgan xabarlari: ${fmt(sent)}\nOlgan xabarlari: ${fmt(got)}\nTaklif qilgan: ${fmt(invited)} kishi\n` +
    `\n💞 Anketa: ${anketa ? `${anketa.name || '—'}, ${anketa.age || '—'} (${STATUS[anketa.status]})` : 'yo‘q'}` +
    `\n💎 Premium: ${premiumText(u.premium_until)}` +
    (pays.length ? `\nXaridlar: ${fmt(pays.length)} ta, to‘lagani ${fmt(spent)} ⭐\n\n${history}` : '\nXaridlar: yo‘q') +
    (pays.length > 8 ? '\n\nHammasi «To‘lovlar fayli»da.' : '') +
    (bought.length ? `\n\n🎁 Sovg‘a xaridlari: ${fmt(bought.length)} ta, ${fmt(giftStars)} ⭐\n\n${giftList}` : ''),
    rows);
  const rows = [
    admin ? [] : [banned
      ? { text: '🔓 Cheklovni olib tashlash', callback_data: `hp:unban:${id}` }
      : { text: '⛔ Cheklash', callback_data: `hp:ban:${id}` }],
    [{ text: '👥 Foydalanuvchilar', callback_data: 'hp:users:1' }],
    HOME,
  ];
  try {
    return await card([[{ text: '💬 Profilni ochish', url: profileUrl(u) }], ...rows]);
  } catch (e) {
    // Maxfiylik sozlamasi yopiq bo'lsa, Telegram bunday tugmani rad etadi
    if (!/BUTTON_USER/.test(String(e?.description))) throw e;
    return card(rows);
  }
}

export async function setUserBan(adminId, id, ban) {
  if (!Number.isSafeInteger(id) || ADMIN_IDS.includes(id)) return false;
  await db.run('UPDATE users SET banned = :b, manual_ban = :b WHERE tg_id = :u', { ':b': ban ? 1 : 0, ':u': id });
  if (ban) await clearPending(id);
  await logAdmin(adminId, `${ban ? 'Foydalanuvchini chekladi' : 'Cheklovni olib tashladi'}: ${id}`);
  return true;
}

export async function showLog(chatId, page, messageId) {
  const total = await count('admin_log');
  const [pg, pages] = clamp(page, total, 12);
  const rows = await db.all(`SELECT l.action, l.created_at, l.admin_id, u.first_name FROM admin_log l
    LEFT JOIN users u ON u.tg_id = l.admin_id ORDER BY l.id DESC LIMIT 12 OFFSET ${(pg - 1) * 12}`);
  const list = rows.map((r) => `${fmtDate(r.created_at)}, ${isOwner(r.admin_id) ? 'Siz' : nameOf(r)}\n${r.action}`).join('\n\n');
  return paint(chatId, messageId,
    `🧾 O‘ZGARISHLAR: ${fmt(total)} ta\n\n${list || 'Hali yozuv yo‘q. Bundan keyingi amallar shu yerga yoziladi.'}` +
    (pages > 1 ? `\n\n${pg}/${pages}-sahifa` : ''),
    [pager('log', pg, pages), HOME]);
}

// Bir daqiqalik limitga urilganlar. Egasiga ham darhol xabar boradi.
export async function noteSpam(userId) {
  try {
    const recent = await count('alerts WHERE user_id = :u AND created_at > :s', { ':u': userId, ':s': nowSec() - SPAM_GAP });
    if (recent) return;
    await db.run("INSERT INTO alerts (user_id, kind, created_at) VALUES (:u, 'spam', :now)", { ':u': userId, ':now': nowSec() });
    const u = await db.get('SELECT tg_id, first_name, username FROM users WHERE tg_id = :u', { ':u': userId });
    await paint(OWNER_ID, null, `⚠️ Spamga o‘xshash holat: juda tez xabar yuboryapti.\n\n${line(u)}`,
      [[{ text: '👤 Ko‘rish', callback_data: `hp:user:${userId}` }]]);
  } catch (e) {
    console.error('spam', e?.description || e?.message || e);
  }
}

export async function showAlerts(chatId, page, messageId) {
  const total = await count('alerts');
  const [pg, pages] = clamp(page, total, 8);
  const rows = await withNames(await db.all(`SELECT a.created_at AS at, a.user_id AS tg_id, u.first_name, u.username FROM alerts a
    LEFT JOIN users u ON u.tg_id = a.user_id ORDER BY a.id DESC LIMIT 8 OFFSET ${(pg - 1) * 8}`));
  const unique = [...new Map(rows.map((r) => [r.tg_id, r])).values()];
  return paint(chatId, messageId,
    `⚠️ OGOHLANTIRISHLAR: ${fmt(total)} ta\n\n` +
    (rows.map((r) => `${fmtDate(r.at)}, juda tez yozdi\n${line(r)}`).join('\n\n') || 'Hozircha shubhali holat yo‘q.') +
    (pages > 1 ? `\n\n${pg}/${pages}-sahifa` : ''),
    [...picks(unique), pager('alerts', pg, pages), HOME]);
}

// CSV: Google Sheets yoki Excelda ochiladi
const cell = (v) => {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  return `"${/^[=+\-@]/.test(s) ? "'" : ''}${s.replace(/"/g, '""')}"`; // formula bo'lib ishlab ketmasin
};

export async function sendFile(chatId) {
  await syncOldUsers();
  const rows = await db.all(`SELECT tg_id, username, first_name, created_at, last_active_at, bot_blocked, blocked_bot_at, premium_until
    FROM users ORDER BY ${TS('created_at')}, tg_id`);
  const premiumCell = (v) => (num(v) >= LIFETIME ? 'cheksiz' : when(v));
  const when = (v) => (toSec(v) ? fmtDate(toSec(v)) : '');
  const body = ['ID,Username,Ism,Qoshilgan,Oxirgi faollik,Botni bloklagan,Premium gacha']
    .concat(rows.map((r) => [r.tg_id, cell(r.username), cell(r.first_name), when(r.created_at), when(r.last_active_at),
      Number(r.bot_blocked) === 1 ? `ha ${when(r.blocked_bot_at)}`.trim() : '', num(r.premium_until) > nowSec() ? premiumCell(r.premium_until) : ''].join(',')))
    .join('\n');
  return api.sendDocument({
    chat_id: chatId,
    document: new InputFile(new TextEncoder().encode(`\uFEFF${body}`), 'foydalanuvchilar.csv', { type: 'text/csv' }),
    caption: `${fmt(rows.length)} ta foydalanuvchi.`,
  });
}

// Nizo chiqsa dalil bo'ladigan to'liq to'lovlar ro'yxati
export async function sendPaymentsFile(chatId) {
  const rows = await db.all(`SELECT p.id, p.user_id, u.username, u.first_name, p.plan, p.stars, p.paid_at, p.refunded,
    p.charge_id, u.premium_until FROM payments p LEFT JOIN users u ON u.tg_id = p.user_id ORDER BY p.id`);
  const bought = await db.all(`SELECT g.id, g.buyer_id, u.username, u.first_name, g.type, g.serial, g.stars, g.created_at,
    g.refunded, g.charge_id, u.premium_until FROM gifts g LEFT JOIN users u ON u.tg_id = g.buyer_id ORDER BY g.id`);
  const giftRows = bought.map((r) => [`G${r.id}`, r.buyer_id, cell(r.username), cell(r.first_name),
    cell(`Sovg‘a: ${giftTitle(r.type, r.serial)}`), r.stars, fmtDate(r.created_at, true),
    Number(r.refunded) === 1 ? 'ha' : '', cell(r.charge_id), cell(premiumText(r.premium_until))].join(','));
  const body = ['Xarid,ID,Username,Ism,Tarif,Stars,Sana (Toshkent),Qaytarilgan,Tranzaksiya ID,Premium holati']
    .concat(rows.map((r) => [r.id, r.user_id, cell(r.username), cell(r.first_name), cell(planName(r.plan)), r.stars,
      fmtDate(r.paid_at, true), Number(r.refunded) === 1 ? 'ha' : '', cell(r.charge_id), cell(premiumText(r.premium_until))].join(',')))
    .concat(giftRows)
    .join('\n');
  return api.sendDocument({
    chat_id: chatId,
    document: new InputFile(new TextEncoder().encode(`\uFEFF${body}`), 'tolovlar.csv', { type: 'text/csv' }),
    caption: `${fmt(rows.length + bought.length)} ta to‘lov.`,
  });
}
