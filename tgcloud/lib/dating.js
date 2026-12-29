// Anketali tanishuv (18+): anketa, qidiruv, layk, o'zaro moslik.
// Moslikdan keyingi yozishma oddiy xabar yetkazish yo'lidan o'tadi (flows.js),
// Telegram ID va username hech qayerda ko'rsatilmaydi.
import { api, db } from 'sdk';
import { ADMIN_IDS } from './config.js';
import { send, edit, removeMessage, nowSec, cut, fmtDate, isUnreachableError } from './ui.js';
import { tg, loadEmoji, customEmojiEntities } from './emoji.js';
import { getUser, clearPending, setBotBlocked } from './users.js';
import { setInput } from './premium.js';
import { missingChannels, showSubscribe } from './subscription.js';
import { claimAlbum } from './threads.js';
import { myMatch } from './match.js';
import { showPrompt, showHome } from './flows.js';
import { logAdmin } from './audit.js';

export const REGIONS = {
  tsh: 'Toshkent sh.', tsv: 'Toshkent vil.', and: 'Andijon', bux: 'Buxoro', fer: 'Farg‘ona',
  jiz: 'Jizzax', xor: 'Xorazm', nam: 'Namangan', nav: 'Navoiy', qas: 'Qashqadaryo',
  qor: 'Qoraqalpog‘iston', sam: 'Samarqand', sir: 'Sirdaryo', sur: 'Surxondaryo',
};
const GENDERS = { m: 'Yigit', f: 'Qiz' };
const SEEKING = { m: 'Yigitlarni', f: 'Qizlarni', any: 'Farqi yo‘q' };
const AGES = { '18-22': '18–22', '23-27': '23–27', '28-35': '28–35', '36-99': '36+' };

const NAME_MAX = 32;
const BIO_MAX = 300;
const LIKES_PER_DAY = 100;
const NOTIFY_GAP = 10 * 60; // bir odamga "yoqdingiz" xabari ko'pi bilan shu oraliqda
const REVIEW_AFTER = 3; // shuncha odam shikoyat qilsa, anketa tekshiruvgacha yashiriladi
const PAGE = 8;

// Havola va username: reklama va firibgarlikning asosiy yo'li
const CONTACT = /(https?:\/\/|t\.me\/|telegram\.me\/|www\.|@\w{4,})/i;

const b = (text, data) => ({ text, callback_data: data });
const menuRow = [b('⬅️ Tanishuv', 'd:home')];
const kb = (rows) => ({ reply_markup: { inline_keyboard: rows } });
const two = (list) => list.reduce((rows, x, i) => (i % 2 ? rows[rows.length - 1].push(x) : rows.push([x]), rows), []);

const getProfile = (userId) => db.get('SELECT * FROM profiles WHERE user_id = :u', { ':u': userId });
const getById = (id) => (Number.isSafeInteger(id) && id > 0
  ? db.get('SELECT * FROM profiles WHERE id = :id', { ':id': id }) : null);

const COLUMNS = {
  name: 'name', age: 'age', gender: 'gender', seeking: 'seeking', region: 'region', bio: 'bio',
  photo: 'photo_id', status: 'status', filterRegion: 'filter_region', filterAge: 'filter_age',
};

async function save(userId, field, value) {
  await db.run(`UPDATE profiles SET ${COLUMNS[field]} = :v, updated_at = :now WHERE user_id = :u`,
    { ':v': value, ':now': nowSec(), ':u': userId });
}

// ---------- Anketa kartasi ----------

function cardText(p, header = '') {
  return (header ? `${header}\n\n` : '') +
    `${p.name}, ${p.age}\n📍 ${REGIONS[p.region] || '—'} · ${GENDERS[p.gender] || '—'}` +
    (p.bio ? `\n\n${p.bio}` : '');
}

async function sendCard(chatId, p, { header = '', rows = [] } = {}) {
  const text = cardText(p, header);
  if (p.photo_id) {
    await loadEmoji();
    try {
      return await tg('sendPhoto', {
        chat_id: chatId, photo: p.photo_id, caption: text, caption_entities: customEmojiEntities(text), ...kb(rows),
      });
    } catch (e) {
      if (isUnreachableError(e)) throw e;
      console.error('anketa rasmi', e?.description || e?.message || e);
    }
  }
  return send(chatId, text, { link_preview_options: { is_disabled: true }, ...kb(rows) });
}

// ---------- Ro'yxatdan o'tish va tahrirlash ----------

const ORDER = ['name', 'age', 'gender', 'seeking', 'region', 'bio', 'photo'];
const value = (p, field) => p[COLUMNS[field]];
// Qiziqishlar o'tkazib yuborilishi mumkin ('' saqlanadi), rasm esa majburiy
const empty = (p, field) => (field === 'photo' ? !value(p, field) : value(p, field) == null);

async function ask(chatId, userId, field) {
  if (['name', 'age', 'bio', 'photo'].includes(field)) await setInput(userId, `d:${field}`);
  else await clearPending(userId);

  if (field === 'name') {
    const own = cleanName((await getUser(userId))?.firstName);
    return send(chatId, '✍️ Anketada qaysi ism tursin? Yozib yuboring.',
      kb(own ? [[b(`«${own}» bo‘lsin`, 'd:tgname')]] : []));
  }
  if (field === 'age') return send(chatId, '🎂 Yoshingiz nechada? Raqam bilan yozing.');
  if (field === 'gender') {
    return send(chatId, '👤 Jinsingiz?', kb([[b('👨 Yigit', 'd:g:m'), b('👩 Qiz', 'd:g:f')]]));
  }
  if (field === 'seeking') {
    return send(chatId, '🔍 Kimni qidiryapsiz?',
      kb([[b('👨 Yigitlarni', 'd:s:m'), b('👩 Qizlarni', 'd:s:f')], [b('Farqi yo‘q', 'd:s:any')]]));
  }
  if (field === 'region') {
    return send(chatId, '📍 Qaysi viloyatdansiz?', kb(two(Object.entries(REGIONS).map(([k, v]) => b(v, `d:rg:${k}`)))));
  }
  if (field === 'bio') {
    return send(chatId,
      `📝 Qiziqishlaringizni yozing (ixtiyoriy, ${BIO_MAX} belgigacha).`,
      kb([[b('➡️ O‘tkazib yuborish', 'd:skip:bio')]]));
  }
  return send(chatId,
    '📷 Anketa uchun rasm yuboring (majburiy). Faqat o‘zingizning yoki o‘zingiz tanlagan neytral rasm bo‘lsin.');
}

function cleanName(raw) {
  const name = cut(String(raw || '').replace(/\s+/g, ' ').trim(), NAME_MAX);
  return name.length >= 2 && !CONTACT.test(name) ? name : '';
}

// Keyingi bo'sh maydonni so'raydi; hammasi to'la bo'lsa anketani ko'rsatadi
async function advance(chatId, userId) {
  const p = await getProfile(userId);
  if (p.status === 'draft') {
    const next = ORDER.find((f) => empty(p, f));
    if (next) return ask(chatId, userId, next);
  }
  await clearPending(userId);
  return showMine(chatId, userId);
}

async function setField(chatId, userId, field, val) {
  await save(userId, field, val);
  return advance(chatId, userId);
}

async function setAge(chatId, userId, age) {
  if (age < 18) {
    await save(userId, 'age', age);
    await save(userId, 'status', 'underage');
    await clearPending(userId);
    return send(chatId, '⛔ Tanishuv bo‘limi faqat 18 yoshdan kattalar uchun. ' +
      'Anonim xabarlardan avvalgidek foydalanishingiz mumkin.');
  }
  return setField(chatId, userId, 'age', age);
}

export async function datingInput(message, user) {
  const chatId = message.chat.id;
  const userId = user.tgId;
  const field = user.inputMode.slice(2);
  const p = await getProfile(userId);
  if (!p || ['underage', 'blocked'].includes(p.status)) {
    await clearPending(userId);
    return openDating(chatId, userId);
  }
  const text = message.text?.trim() || '';

  if (field === 'photo') {
    const photo = message.photo?.[message.photo.length - 1];
    if (!photo) return send(chatId, '📷 Rasm yuboring (fayl emas) yoki /cancel ni bosing.');
    // Bir nechta rasm birga yuborilsa, faqat birinchisi olinadi
    if (message.media_group_id && !(await claimAlbum(`${userId}:${message.media_group_id}`, 0, false))) return null;
    return setField(chatId, userId, 'photo', photo.file_id);
  }
  if (!text) return send(chatId, '✍️ Matn yuboring yoki /cancel ni bosing.');
  if (field === 'name') {
    const name = cleanName(text);
    if (!name) return send(chatId, `⚠️ Ism 2–${NAME_MAX} belgi bo‘lsin, havola va username’siz.`);
    return setField(chatId, userId, 'name', name);
  }
  if (field === 'age') {
    const age = /^\d{2}$/.test(text) ? Number(text) : 0;
    if (age < 10) return send(chatId, '⚠️ Yoshingizni ikki xonali raqam bilan yozing. Masalan: 21');
    return setAge(chatId, userId, age);
  }
  if (field === 'bio') {
    if (Array.from(text).length > BIO_MAX) return send(chatId, `⚠️ Matn ${BIO_MAX} belgidan oshmasin.`);
    if (CONTACT.test(text)) return send(chatId, '⚠️ Anketaga havola yoki username yozib bo‘lmaydi.');
    return setField(chatId, userId, 'bio', text);
  }
  await clearPending(userId);
  return openDating(chatId, userId);
}

// ---------- Bo'lim bosh sahifasi ----------

const RULES =
  '💞 ANKETALI TANISHUV (18+)\n\n' +
  'Anketa to‘ldirasiz, boshqalarnikini ko‘rasiz. Yoqsa ❤️ bosasiz. Layk o‘zaro bo‘lsa, ' +
  'bot ichida yozishasiz.\n\n' +
  '• Anketangizdagi ism, yosh, viloyat, qiziqishlar va rasm boshqa foydalanuvchilarga ko‘rinadi.\n' +
  '• Telegram username va raqamingizni bot ko‘rsatmaydi.\n' +
  '• Rasm majburiy.\n' +
  '• Faqat 18 yoshdan kattalar. Birovning rasmi, haqorat va reklama taqiqlanadi.\n' +
  '• Bu anonim havolangizdan alohida: anonim yozganingiz anketaga bog‘lab ko‘rsatilmaydi.';

export async function openDating(chatId, userId) {
  const user = await getUser(userId);
  if (Number(user?.banned) === 1) return send(chatId, '⛔ Hisobingiz cheklangan, tanishuv yopiq.');
  const missing = await missingChannels(userId);
  if (missing.length) return showSubscribe(chatId, missing);

  const p = await getProfile(userId);
  if (!p || (p.status === 'draft' && !p.name)) {
    await clearPending(userId);
    return send(chatId, RULES, kb([[b('✅ Anketa to‘ldirish', 'd:new')]]));
  }
  if (p.status === 'underage') return send(chatId, '⛔ Tanishuv bo‘limi faqat 18 yoshdan kattalar uchun.');
  if (p.status === 'blocked') return send(chatId, '⛔ Anketangiz admin tomonidan yopilgan.');
  return advance(chatId, userId);
}

async function showMine(chatId, userId) {
  const p = await getProfile(userId);
  if (p.status === 'draft') {
    return sendCard(chatId, p, {
      header: '👀 Anketangiz shunday ko‘rinadi:',
      rows: [[b('✅ E’lon qilish', 'd:pub')], [b('✏️ Tahrirlash', 'd:edit')], [b('🗑 O‘chirish', 'd:del')]],
    });
  }
  const liked = Number((await db.get(`SELECT count(*) AS n ${LIKERS}`, { ':me': userId }))?.n);
  const state = p.status === 'hidden' ? '🙈 Anketangiz yashirilgan'
    : p.status === 'review' ? '⏳ Anketangiz tekshiruvda, hozircha ko‘rinmaydi' : '✅ Anketangiz faol';
  return sendCard(chatId, p, {
    header: state,
    rows: [
      [b('🔍 Qidirish', 'd:next'), b('⚙️ Filtr', 'd:flt')],
      [b('👥 Yosh katalogi', 'd:cats')],
      [b(liked ? `❤️ Yoqtirganlar (${liked})` : '❤️ Yoqtirganlar', 'd:likes'), b('💬 Juftliklar', 'd:matches:1')],
      [b('✏️ Tahrirlash', 'd:edit'),
        p.status === 'hidden' ? b('👁 Ko‘rsatish', 'd:show') : b('🙈 Yashirish', 'd:hide')],
      [b('🗑 Anketani o‘chirish', 'd:del')],
    ],
  });
}

const editMenu = (chatId) => send(chatId, '✏️ Nimani o‘zgartiramiz?', kb([
  [b('Ism', 'd:f:name'), b('Yosh', 'd:f:age')],
  [b('Jins', 'd:f:gender'), b('Kimni qidiraman', 'd:f:seeking')],
  [b('Viloyat', 'd:f:region'), b('Qiziqishlar', 'd:f:bio')],
  [b('Rasm', 'd:f:photo')],
  menuRow,
]));

// ---------- Qidiruv ----------

// Meni yoqtirgan, men hali javob bermagan faol anketalar
const LIKERS = `FROM profiles p
  JOIN likes l ON l.from_id = p.user_id AND l.to_id = :me AND l.action = 'like'
  JOIN users u ON u.tg_id = p.user_id
  WHERE p.status = 'active' AND u.banned = 0 AND u.bot_blocked = 0
    AND NOT EXISTS (SELECT 1 FROM likes m WHERE m.from_id = :me AND m.to_id = p.user_id)`;

// Menga ko'rsatilishi mumkin bo'lgan anketalar: qidiruv va yosh katalogi bir xil shartda
const CANDIDATES = `FROM profiles p JOIN users u ON u.tg_id = p.user_id
  WHERE p.user_id <> :me AND p.status = 'active' AND u.banned = 0 AND u.bot_blocked = 0
    AND (:seek = 'any' OR p.gender = :seek) AND (p.seeking = 'any' OR p.seeking = :gender)
    AND (:region = '' OR p.region = :region)
    AND NOT EXISTS (SELECT 1 FROM likes l WHERE l.from_id = :me AND l.to_id = p.user_id)
    AND NOT EXISTS (SELECT 1 FROM likes l WHERE l.from_id = p.user_id AND l.to_id = :me AND l.action = 'block')`;

const candidateParams = (me) => ({
  ':me': me.user_id, ':seek': me.seeking, ':gender': me.gender, ':region': me.filter_region || '',
});
const ageRange = (key) => String(key || '18-99').split('-').map(Number);
// Filtr guruh ('18-22') yoki aniq yosh ('19-19') bo'lishi mumkin
function ageLabel(key) {
  if (AGES[key]) return AGES[key];
  const [min, max] = ageRange(key);
  return key && min === max ? String(min) : '';
}

async function findNext(me) {
  const [min, max] = ageRange(me.filter_age);
  return db.get(`SELECT p.* ${CANDIDATES} AND p.age BETWEEN :min AND :max
    ORDER BY EXISTS (SELECT 1 FROM likes l WHERE l.from_id = p.user_id AND l.to_id = :me AND l.action = 'like') DESC,
      (p.region = :home) DESC, abs(p.age - :age), p.updated_at DESC, p.id
    LIMIT 1`, { ...candidateParams(me), ':min': min, ':max': max, ':home': me.region, ':age': me.age });
}

// Qidirish faqat e'lon qilingan anketasi borlarga
async function member(chatId, userId) {
  const user = await getUser(userId);
  const p = await getProfile(userId);
  if (Number(user?.banned) !== 1 && p && ['active', 'hidden'].includes(p.status)) {
    const missing = await missingChannels(userId);
    if (!missing.length) return p;
  }
  await openDating(chatId, userId);
  return null;
}

const actions = (id, from) => [
  [b('❤️ Yoqdi', `d:like:${id}${from}`), b('👎 Keyingisi', `d:pass:${id}${from}`)],
  [b('🚩 Shikoyat', `d:rep:${id}${from}`), ...menuRow],
];

async function showNext(chatId, userId) {
  const me = await member(chatId, userId);
  if (!me) return null;
  if (me.status !== 'active') {
    return send(chatId, '🙈 Qidirish uchun anketangiz ko‘rinib turishi kerak.', kb([menuRow]));
  }
  const p = await findNext(me);
  const age = ageLabel(me.filter_age);
  const header = age ? `👥 ${age} yosh` : '';
  if (p) return sendCard(chatId, p, { header, rows: actions(p.id, '') });
  return send(chatId,
    `🔍 ${age ? `${age} yosh bo‘yicha h` : 'H'}ozircha sizga mos yangi anketa yo‘q. ` +
      'Boshqa yoshni tanlang yoki birozdan keyin qarang.',
    kb([[b('👥 Yosh katalogi', 'd:cats')], [b('🔁 O‘tkazilganlarni qayta ko‘rish', 'd:again')],
      [b('⚙️ Filtr', 'd:flt')], menuRow]));
}

// Tugma bosilgan xabarni yangilaydi; u rasmli karta bo'lsa, yangi xabar ochadi
async function replace(chatId, messageId, text, extra) {
  if (messageId) {
    try {
      return await edit(chatId, messageId, text, extra);
    } catch (_) {}
  }
  return send(chatId, text, extra);
}

async function catalogMember(chatId, userId) {
  const me = await member(chatId, userId);
  if (!me) return null;
  if (me.status !== 'active') {
    await send(chatId, '🙈 Qidirish uchun anketangiz ko‘rinib turishi kerak.', kb([menuRow]));
    return null;
  }
  return me;
}

// Har bir yosh guruhida nechta yangi anketa borligi
async function showCatalog(chatId, userId, messageId) {
  const me = await catalogMember(chatId, userId);
  if (!me) return null;
  const keys = Object.keys(AGES);
  const sums = keys.map((key, i) => {
    const [min, max] = ageRange(key);
    return `sum(p.age BETWEEN ${min} AND ${max}) AS g${i}`;
  }).join(', ');
  const row = await db.get(`SELECT count(*) AS total, ${sums} ${CANDIDATES}`, candidateParams(me));
  const rows = two(keys.map((key, i) => b(`${AGES[key]} yosh · ${Number(row?.[`g${i}`]) || 0}`, `d:cat:${key}`)));
  rows.push([b(`Barcha yoshlar · ${Number(row?.total) || 0}`, 'd:cat:any')], [b('⚙️ Filtr', 'd:flt'), ...menuRow]);
  return replace(chatId, messageId,
    `👥 YOSH KATALOGI\n\n📍 Viloyat: ${REGIONS[me.filter_region] || 'Hammasi'}\n` +
      'Yosh guruhini tanlang. Yonidagi son — siz hali ko‘rmagan anketalar.',
    kb(rows));
}

// Guruh ichida aniq yosh
async function showAges(chatId, userId, key, messageId) {
  const me = await catalogMember(chatId, userId);
  if (!me) return null;
  const [min, max] = ageRange(key);
  const found = await db.all(`SELECT p.age AS age, count(*) AS n ${CANDIDATES}
    AND p.age BETWEEN :min AND :max GROUP BY p.age ORDER BY p.age`, { ...candidateParams(me), ':min': min, ':max': max });
  const counts = new Map(found.map((r) => [Number(r.age), Number(r.n)]));
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  // 36+ guruhida yoshlar juda ko'p: faqat anketasi borlari chiqadi
  const ages = max - min > 10 ? [...counts.keys()] : Array.from({ length: max - min + 1 }, (_, i) => min + i);
  const buttons = ages.map((age) => b(`${age} yosh · ${counts.get(age) || 0}`, `d:age:${age}`));
  const rows = buttons.reduce((list, x, i) => (i % 3 ? list[list.length - 1].push(x) : list.push([x]), list), []);
  rows.push([b(`${AGES[key]} hammasi · ${total}`, `d:all:${key}`)], [b('⬅️ Yoshlar', 'd:cats'), ...menuRow]);
  return replace(chatId, messageId,
    `🎂 ${AGES[key]} YOSH\n\n` + (ages.length
      ? 'Aniq yoshni tanlang. Yonidagi son — siz hali ko‘rmagan anketalar.'
      : 'Bu guruhda hozircha yangi anketa yo‘q.'),
    kb(rows));
}

async function browseAge(chatId, userId, filter) {
  await save(userId, 'filterAge', filter);
  return showNext(chatId, userId);
}

async function showLikers(chatId, userId) {
  if (!(await member(chatId, userId))) return null;
  const p = await db.get(`SELECT p.* ${LIKERS} ORDER BY l.created_at LIMIT 1`, { ':me': userId });
  if (p) return sendCard(chatId, p, { header: '❤️ Sizni yoqtirdi:', rows: actions(p.id, ':l') });
  return send(chatId, '❤️ Hozircha yangi layk yo‘q.', kb([[b('🔍 Qidirish', 'd:next')], menuRow]));
}

// ---------- Layk va moslik ----------

async function mark(fromId, toId, action) {
  await db.run(`INSERT INTO likes (key, from_id, to_id, action, created_at) VALUES (:k, :f, :t, :a, :now)
    ON CONFLICT(key) DO UPDATE SET action = :a, created_at = :now WHERE likes.action <> 'block'`,
  { ':k': `${fromId}:${toId}`, ':f': fromId, ':t': toId, ':a': action, ':now': nowSec() });
}

const pairKey = (a, c) => (a < c ? `${a}:${c}` : `${c}:${a}`);

async function notify(userId, fn) {
  try {
    await fn();
  } catch (e) {
    if (isUnreachableError(e)) await setBotBlocked(userId, true);
    console.error('tanishuv xabari', e?.description || e?.message || e);
  }
}

async function like(me, target) {
  await mark(me.user_id, target.user_id, 'like');
  const back = await db.get('SELECT action FROM likes WHERE from_id = :f AND to_id = :t',
    { ':f': target.user_id, ':t': me.user_id });

  if (back?.action === 'like') {
    const key = pairKey(me.user_id, target.user_id);
    const res = await db.run(`INSERT INTO matches (pair_key, user_a, user_b, created_at) VALUES (:k, :a, :c, :now)
      ON CONFLICT(pair_key) DO NOTHING`, { ':k': key, ':a': me.user_id, ':c': target.user_id, ':now': nowSec() });
    if (!(Number(res?.rowsAffected) > 0)) return;
    const match = await db.get('SELECT id FROM matches WHERE pair_key = :k', { ':k': key });
    const rows = [[b('💬 Yozish', `d:chat:${match.id}`)], menuRow];
    for (const [to, other] of [[target.user_id, me], [me.user_id, target]]) {
      await notify(to, () => sendCard(to, other, { header: '💞 Bir-biringizga yoqdingiz!', rows }));
    }
    return;
  }

  if (back || nowSec() - Number(target.notified_at) < NOTIFY_GAP) return;
  await db.run('UPDATE profiles SET notified_at = :now WHERE id = :id', { ':now': nowSec(), ':id': target.id });
  await notify(target.user_id, () => send(target.user_id, '❤️ Anketangiz kimgadir yoqdi!',
    kb([[b('👀 Ko‘rish', 'd:likes')]])));
}

// ---------- Juftliklar va yozishma ----------

async function showMatches(chatId, userId, page, messageId) {
  if (!(await member(chatId, userId))) return null;
  const from = `FROM matches m JOIN profiles p
    ON p.user_id = CASE WHEN m.user_a = :u THEN m.user_b ELSE m.user_a END
    WHERE (m.user_a = :u OR m.user_b = :u) AND p.status <> 'blocked'`;
  const total = Number((await db.get(`SELECT count(*) AS n ${from}`, { ':u': userId }))?.n);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const pg = Math.min(Math.max(Number(page) || 1, 1), pages);
  const list = await db.all(`SELECT m.id, p.name, p.age ${from} ORDER BY m.id DESC
    LIMIT ${PAGE} OFFSET ${(pg - 1) * PAGE}`, { ':u': userId });
  const rows = list.map((m) => [b(`💬 ${m.name}, ${m.age}`, `d:chat:${m.id}`), b('💔', `d:unm:${m.id}`)]);
  if (pages > 1) {
    rows.push([b('⬅️', `d:matches:${pg > 1 ? pg - 1 : pages}`), b('➡️', `d:matches:${pg < pages ? pg + 1 : 1}`)]);
  }
  rows.push(menuRow);
  const text = total
    ? `💬 JUFTLIKLAR: ${total} ta\n\nYozish uchun ismni bosing. 💔 — juftlikni bekor qilish.`
    : '💬 Hozircha juftlik yo‘q. «Qidirish» orqali yoqqan anketalarga ❤️ bosing.';
  if (messageId) return edit(chatId, messageId, text, kb(rows));
  return send(chatId, text, kb(rows));
}

// ---------- Filtr ----------

async function showFilter(chatId, userId, messageId) {
  const p = await member(chatId, userId);
  if (!p) return null;
  const text = '⚙️ QIDIRUV FILTRI\n\n' +
    `📍 Viloyat: ${REGIONS[p.filter_region] || 'Hammasi'}\n` +
    `🎂 Yosh: ${ageLabel(p.filter_age) || 'Hammasi'}\n` +
    `🔍 Kimni: ${SEEKING[p.seeking]}`;
  const rows = [
    [b('📍 Viloyat', 'd:frs')],
    two(Object.entries(AGES).map(([k, v]) => b(v, `d:fa:${k}`))).flat(),
    [b('Har qanday yosh', 'd:fa:any'), b('Kimni qidiraman', 'd:f:seeking')],
    [b('🔍 Qidirish', 'd:next'), ...menuRow],
  ];
  if (messageId) {
    try {
      return await edit(chatId, messageId, text, kb(rows));
    } catch (_) { /* rasmli karta ostidan bosilgan — yangi xabar ochiladi */ }
  }
  return send(chatId, text, kb(rows));
}

// ---------- Shikoyat ----------

async function reportProfile(reporterId, target) {
  const res = await db.run(`INSERT INTO profile_reports (key, reporter_id, target_id, status, created_at)
    VALUES (:k, :r, :t, 'new', :now) ON CONFLICT(key) DO NOTHING`,
  { ':k': `${reporterId}:${target.id}`, ':r': reporterId, ':t': target.id, ':now': nowSec() });
  await mark(reporterId, target.user_id, 'block');
  if (!(Number(res?.rowsAffected) > 0)) return;

  const n = Number((await db.get(`SELECT count(*) AS n FROM profile_reports WHERE target_id = :t AND status = 'new'`,
    { ':t': target.id }))?.n);
  if (n >= REVIEW_AFTER && ['active', 'hidden'].includes(target.status)) {
    await save(target.user_id, 'status', 'review');
  }
  const report = await db.get('SELECT id FROM profile_reports WHERE key = :k', { ':k': `${reporterId}:${target.id}` });
  for (const adminId of ADMIN_IDS) {
    await notify(adminId, () => sendProfileReport(adminId, report.id));
  }
}

export async function sendProfileReport(adminId, reportId) {
  const r = await db.get('SELECT * FROM profile_reports WHERE id = :id', { ':id': reportId });
  const p = r && await getById(r.target_id);
  if (!p) return null;
  const n = Number((await db.get('SELECT count(*) AS n FROM profile_reports WHERE target_id = :t', { ':t': p.id }))?.n);
  return sendCard(adminId, p, {
    header: `🚩 Anketa shikoyati #${r.id} (jami ${n} ta) · ${fmtDate(r.created_at)}`,
    rows: [[b('⛔ Anketani yopish', `adm:dban:${r.id}`), b('✅ Rad etish', `adm:drej:${r.id}`)]],
  });
}

export async function newProfileReports(limit = 5) {
  return db.all(`SELECT max(id) AS id FROM profile_reports WHERE status = 'new' GROUP BY target_id LIMIT ${limit}`);
}

export async function judgeProfile(adminId, reportId, ban) {
  const r = await db.get('SELECT * FROM profile_reports WHERE id = :id', { ':id': reportId });
  const p = r && await getById(r.target_id);
  if (!p) return '⚠️ Anketa topilmadi (egasi o‘chirgan bo‘lishi mumkin).';
  if (ban) await save(p.user_id, 'status', 'blocked');
  else if (p.status === 'review') await save(p.user_id, 'status', 'active');
  await db.run(`UPDATE profile_reports SET status = :s WHERE target_id = :t AND status = 'new'`,
    { ':s': ban ? 'banned' : 'rejected', ':t': p.id });
  await logAdmin(adminId, `Anketa shikoyati #${reportId}: ${ban ? 'anketani yopdi' : 'rad etdi'}`);
  return ban ? '⛔ Anketa yopildi.' : '✅ Shikoyat rad etildi.';
}

// ---------- Tugmalar: d:<amal>:<qiymat> ----------

export async function datingButton({ chatId, messageId, userId, sub, args, answer }) {
  const clear = async () => {
    try {
      await api.editMessageReplyMarkup({ chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
    } catch (_) {}
  };

  if (sub === 'home') { await answer(); await clearPending(userId); return openDating(chatId, userId); }
  if (sub === 'new') {
    await answer();
    const user = await getUser(userId);
    if (Number(user?.banned) === 1) return openDating(chatId, userId);
    await db.run(`INSERT INTO profiles (user_id, status, created_at, updated_at, notified_at)
      VALUES (:u, 'draft', :now, :now, 0) ON CONFLICT(user_id) DO NOTHING`, { ':u': userId, ':now': nowSec() });
    await removeMessage(chatId, messageId);
    const p = await getProfile(userId);
    return p.status === 'draft' && !p.name ? ask(chatId, userId, 'name') : openDating(chatId, userId);
  }

  const p = await getProfile(userId);
  if (!p || ['underage', 'blocked'].includes(p.status)) { await answer(); return openDating(chatId, userId); }

  // Anketa maydonlari
  const field = { tgname: 'name', g: 'gender', s: 'seeking', rg: 'region' }[sub];
  if (field) {
    const val = sub === 'tgname' ? cleanName((await getUser(userId))?.firstName) : args[0];
    const allowed = { gender: GENDERS, seeking: SEEKING, region: REGIONS }[field];
    if (!val || (allowed && !Object.hasOwn(allowed, val))) return answer();
    await answer();
    await removeMessage(chatId, messageId);
    return setField(chatId, userId, field, val);
  }
  if (sub === 'skip' && args[0] === 'bio') {
    await answer();
    await removeMessage(chatId, messageId);
    return setField(chatId, userId, args[0], '');
  }
  if (sub === 'edit') { await answer(); return editMenu(chatId); }
  if (sub === 'f' && ORDER.includes(args[0])) { await answer(); return ask(chatId, userId, args[0]); }
  if (sub === 'pub') {
    if (p.status !== 'draft') { await answer(); return openDating(chatId, userId); }
    if (ORDER.some((f) => empty(p, f))) { await answer(); return advance(chatId, userId); }
    await save(userId, 'status', 'active');
    await answer('✅ Anketangiz e’lon qilindi');
    await clear();
    return showNext(chatId, userId);
  }
  if (sub === 'del') {
    await answer();
    return send(chatId, '🗑 Anketa, laykalar va juftliklar o‘chirilsinmi? Ortga qaytarib bo‘lmaydi.',
      kb([[b('✅ Ha, o‘chirish', 'd:dely'), b('❌ Yo‘q', 'd:home')]]));
  }
  if (sub === 'dely') {
    await db.run('DELETE FROM likes WHERE from_id = :u OR (to_id = :u AND action <> \'block\')', { ':u': userId });
    await db.run('DELETE FROM matches WHERE user_a = :u OR user_b = :u', { ':u': userId });
    await db.run('DELETE FROM profiles WHERE user_id = :u', { ':u': userId });
    await clearPending(userId);
    await answer('🗑 Anketa o‘chirildi', true);
    await removeMessage(chatId, messageId);
    return showHome(chatId, userId);
  }
  if (sub === 'hide' || sub === 'show') {
    const [from, to] = sub === 'hide' ? ['active', 'hidden'] : ['hidden', 'active'];
    if (p.status === from) await save(userId, 'status', to);
    await answer(sub === 'hide' ? '🙈 Yashirildi' : '✅ Ko‘rinadigan bo‘ldi');
    await removeMessage(chatId, messageId);
    return openDating(chatId, userId);
  }

  // Qidiruv
  if (sub === 'next') { await answer(); return showNext(chatId, userId); }
  if (sub === 'cats') { await answer(); return showCatalog(chatId, userId, messageId); }
  if (sub === 'cat') {
    if (args[0] === 'any') { await answer(); return browseAge(chatId, userId, null); }
    if (!Object.hasOwn(AGES, args[0])) return answer();
    await answer();
    return showAges(chatId, userId, args[0], messageId);
  }
  if (sub === 'all') {
    if (!Object.hasOwn(AGES, args[0])) return answer();
    await answer();
    return browseAge(chatId, userId, args[0]);
  }
  if (sub === 'age') {
    const age = /^\d{2}$/.test(args[0] || '') ? Number(args[0]) : 0;
    if (age < 18) return answer();
    await answer();
    return browseAge(chatId, userId, `${age}-${age}`);
  }
  if (sub === 'likes') { await answer(); return showLikers(chatId, userId); }
  if (sub === 'again') {
    await db.run(`DELETE FROM likes WHERE from_id = :u AND action = 'pass'`, { ':u': userId });
    await answer();
    return showNext(chatId, userId);
  }
  if (sub === 'like' || sub === 'pass' || sub === 'rep') {
    const target = await getById(Number(args[0]));
    const me = await member(chatId, userId);
    if (!me) return answer();
    const back = () => (args[1] === 'l' ? showLikers(chatId, userId) : showNext(chatId, userId));
    if (!target || Number(target.user_id) === Number(userId) || me.status !== 'active') {
      await answer('⚠️ Anketa topilmadi.');
      await clear();
      return back();
    }
    if (sub === 'rep') {
      await answer('🚩 Shikoyat adminga yuborildi. Bu anketa sizga boshqa ko‘rsatilmaydi.', true);
      await clear();
      await reportProfile(userId, target);
      return back();
    }
    if (target.status !== 'active') {
      await answer('Bu anketa hozir yopiq.');
    } else if (sub === 'like') {
      const n = Number((await db.get(`SELECT count(*) AS n FROM likes
        WHERE from_id = :u AND action = 'like' AND created_at > :s`, { ':u': userId, ':s': nowSec() - 86400 }))?.n);
      if (n >= LIKES_PER_DAY) return answer(`Bir kunda ${LIKES_PER_DAY} tadan ortiq ❤️ bosib bo‘lmaydi.`, true);
      await answer('❤️');
      await clear();
      await like(me, target);
      return back();
    } else {
      await mark(userId, target.user_id, 'pass');
      await answer();
    }
    await clear();
    return back();
  }

  // Juftliklar
  if (sub === 'matches') { await answer(); return showMatches(chatId, userId, args[0], null); }
  if (sub === 'chat' || sub === 'unm' || sub === 'unmy') {
    const match = await myMatch(userId, Number(args[0]));
    if (!match) return answer('⚠️ Juftlik topilmadi.', true);
    const peer = await getProfile(match.peerId);
    if (!peer) return answer('⚠️ Juftlik topilmadi.', true);
    await answer();
    if (sub === 'chat') {
      if (!(await member(chatId, userId))) return null;
      return showPrompt(chatId, userId, match.peerId, {
        isReply: true, via: `m:${match.id}`, matchName: `${peer.name}, ${peer.age}`,
      });
    }
    if (sub === 'unm') {
      return send(chatId, `💔 ${peer.name} bilan juftlik bekor qilinsinmi? Ortga qaytarib bo‘lmaydi.`,
        kb([[b('✅ Ha', `d:unmy:${match.id}`), b('❌ Yo‘q', 'd:home')]]));
    }
    await db.run('DELETE FROM matches WHERE id = :id', { ':id': match.id });
    await db.run('DELETE FROM likes WHERE from_id = :f AND to_id = :t', { ':f': match.peerId, ':t': userId });
    await mark(userId, match.peerId, 'block');
    await removeMessage(chatId, messageId);
    return send(chatId, '💔 Juftlik bekor qilindi.', kb([menuRow]));
  }

  // Filtr
  if (sub === 'flt') { await answer(); return showFilter(chatId, userId, null); }
  if (sub === 'frs') {
    await answer();
    return edit(chatId, messageId, '📍 Qaysi viloyatdan qidiramiz?', kb([
      [b('🌍 Hammasi', 'd:fr:any')],
      ...two(Object.entries(REGIONS).map(([k, v]) => b(v, `d:fr:${k}`))),
    ]));
  }
  if (sub === 'fr' || sub === 'fa') {
    const table = sub === 'fr' ? REGIONS : AGES;
    if (args[0] !== 'any' && !Object.hasOwn(table, args[0])) return answer();
    await save(userId, sub === 'fr' ? 'filterRegion' : 'filterAge', args[0] === 'any' ? null : args[0]);
    await answer('✅ Saqlandi');
    return showFilter(chatId, userId, messageId);
  }
  return answer();
}
