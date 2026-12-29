// Anketali tanishuv (18+): anketa, qidiruv, layk, o'zaro moslik.
// Moslikdan keyingi yozishma oddiy xabar yetkazish yo'lidan o'tadi (flows.js),
// Telegram ID va username hech qayerda ko'rsatilmaydi.
import { api, db } from 'sdk';
import { ADMIN_IDS, CONTACT } from './config.js';
import { send, edit, removeMessage, nowSec, cut, fmtDate, isUnreachableError } from './ui.js';
import { tg, loadEmoji, customEmojiEntities } from './emoji.js';
import { getUser, clearPending, setBotBlocked, isBlockedBy } from './users.js';
import { setInput } from './premium.js';
import { missingChannels, showSubscribe } from './subscription.js';
import { claimAlbum, getMessage } from './threads.js';
import { myMatch, profileSender } from './match.js';
import { CITIES, cityByKey, coords, distanceText, locate } from './geo.js';
import { isPremium } from './plans.js';
import { showPrompt, showHome, CLOSED_PROFILE } from './flows.js';
import { logAdmin } from './audit.js';

// Tartib: poytaxt, Qoraqalpog‘iston, so‘ng viloyatlar
export const REGIONS = {
  tsh: 'Toshkent shahri', qor: 'Qoraqalpog‘iston Respublikasi',
  and: 'Andijon', bux: 'Buxoro', fer: 'Farg‘ona', jiz: 'Jizzax', xor: 'Xorazm', nam: 'Namangan',
  nav: 'Navoiy', qas: 'Qashqadaryo', sam: 'Samarqand', sir: 'Sirdaryo', sur: 'Surxondaryo', tsv: 'Toshkent vil.',
};
const regionFull = (code) => (!REGIONS[code] ? '—'
  : code === 'tsh' || code === 'qor' ? REGIONS[code]
    : code === 'tsv' ? 'Toshkent viloyati' : `${REGIONS[code]} viloyati`);
const GENDERS = { m: 'Yigit', f: 'Qiz' };
// Anketada yosh: avval guruh, keyin aniq yosh
const AGES = { '18-22': '18–22', '23-27': '23–27', '28-35': '28–35', '36-99': '36+' };
const AGE_BUTTONS_MAX = 59; // bundan kattasi raqam bilan yoziladi

const NAME_MAX = 32;
const BIO_MAX = 300;
const LIKES_PER_DAY = 100;
const NOTIFY_GAP = 10 * 60; // bir odamga "yoqdingiz" xabari ko'pi bilan shu oraliqda
const REVIEW_AFTER = 3; // shuncha odam shikoyat qilsa, anketa tekshiruvgacha yashiriladi
const PAGE = 8;

const CONTACTS_PER_DAY = 20; // juftliksiz yozish: bir kunda shuncha yangi anketaga

const b = (text, data, style) => ({ text, callback_data: data, ...(style ? { style } : {}) });
const menuRow = [b('⬅️ Tanishuv', 'd:home')];
const kb = (rows) => ({ reply_markup: { inline_keyboard: rows } });
const chunk = (list, size) => list.reduce((rows, x, i) => (i % size ? rows[rows.length - 1].push(x) : rows.push([x]), rows), []);
const two = (list) => chunk(list, 2);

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

// Aniq joylashuv yuborganda faqat viloyat, ro‘yxatdan tanlaganda shahar ham ko‘rinadi
function placeText(p) {
  const city = Number(p.geo_exact) !== 1 && p.region !== 'tsh' && cityByKey(p.city);
  return city ? `${city.name}, ${regionFull(p.region)}` : regionFull(p.region);
}

function cardText(p, header = '', viewer = null) {
  const distance = viewer ? distanceText(viewer, p) : '';
  return (header ? `${header}\n\n` : '') +
    `${p.name}, ${p.age} · ${GENDERS[p.gender] || '—'}\n📍 ${placeText(p)}` +
    (distance ? `\n🌍 ${distance}` : '') +
    (p.bio ? `\n\n${p.bio}` : '');
}

async function sendCard(chatId, p, { header = '', rows = [], viewer = null } = {}) {
  const text = cardText(p, header, viewer);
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

const ORDER = ['name', 'age', 'gender', 'region', 'bio', 'photo'];
const value = (p, field) => p[COLUMNS[field]];
// Qiziqishlar o'tkazib yuborilishi mumkin ('' saqlanadi), rasm esa majburiy
const empty = (p, field) => (field === 'photo' ? !value(p, field) : value(p, field) == null);

async function ask(chatId, userId, field) {
  if (['name', 'age', 'region', 'bio', 'photo'].includes(field)) await setInput(userId, `d:${field}`);
  else await clearPending(userId);

  if (field === 'name') {
    const own = cleanName((await getUser(userId))?.firstName);
    return send(chatId, '✍️ Anketada qaysi ism tursin? Yozib yuboring.',
      kb(own ? [[b(`«${own}» bo‘lsin`, 'd:tgname')]] : []));
  }
  if (field === 'age') return send(chatId, AGE_ASK, kb(ageGroupRows()));
  if (field === 'gender') {
    return send(chatId, '👤 Jinsingiz?', kb([[b('👨 Yigit', 'd:g:m'), b('👩 Qiz', 'd:g:f')]]));
  }
  if (field === 'region') return askPlace(chatId);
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

// ---------- Yosh ----------

const AGE_ASK = '🎂 Yoshingiz nechada? Avval guruhni tanlang.';
const ageRange = (key) => key.split('-').map(Number);

const ageGroupRows = () => [
  ...two(Object.entries(AGES).map(([k, v]) => b(`${v} yosh`, `d:ag:${k}`))),
  [b('18 yoshga to‘lmaganman', 'd:minor')],
];

function exactAgeKeyboard(key) {
  const [min, max] = ageRange(key);
  const last = Math.min(max, AGE_BUTTONS_MAX);
  const ages = Array.from({ length: last - min + 1 }, (_, i) => b(String(min + i), `d:a:${min + i}`));
  return [...chunk(ages, 5), [b('⬅️ Orqaga', 'd:ags')]];
}

// ---------- Joylashuv ----------

async function askPlace(chatId) {
  await send(chatId,
    '📍 Qayerdasiz? Tugma orqali joylashuvingizni yuborsangiz, masofa aniqroq chiqadi.\n\n' +
      'Aniq manzilingiz hech kimga ko‘rsatilmaydi va saqlanmaydi: faqat taxminiy masofa ko‘rinadi.',
    { reply_markup: {
      keyboard: [[{ text: '📍 Joylashuvni yuborish', request_location: true }]],
      resize_keyboard: true, one_time_keyboard: true,
    } });
  return send(chatId, 'Yoki ro‘yxatdan tanlang:', kb(regionRows()));
}

// Poytaxt va Qoraqalpog‘iston alohida qatorda, viloyatlar ikkitadan
function regionRows() {
  const all = Object.entries(REGIONS).map(([k, v]) => b(v, `d:rg:${k}`));
  return [[all[0]], [all[1]], ...two(all.slice(2))];
}

// «Joylashuvni yuborish» tugmasi osilib qolmasin: keyin adashib bosilsa,
// joylashuv anonim suhbatdoshga ketib qolishi mumkin
export async function dropPlaceKeyboard(chatId) {
  try {
    const sent = await send(chatId, '📍', { reply_markup: { remove_keyboard: true } });
    await removeMessage(chatId, sent?.message_id);
  } catch (e) {
    console.error('tugmani yopish', e?.description || e?.message || e);
  }
}

async function savePlace(chatId, userId, place, exact) {
  await db.run(`UPDATE profiles SET region = :r, city = :c, lat_e2 = :lat, lon_e2 = :lon, geo_exact = :x,
    updated_at = :now WHERE user_id = :u`,
  { ':r': place.region, ':c': place.city, ':lat': place.lat, ':lon': place.lon, ':x': exact ? 1 : 0,
    ':now': nowSec(), ':u': userId });
  const p = await getProfile(userId);
  await send(chatId, exact ? '✅ Joylashuv qabul qilindi.' : `✅ ${placeText(p)}`,
    { reply_markup: { remove_keyboard: true } });
  return advance(chatId, userId);
}

const chooseCity = (chatId, userId, key) => {
  const city = cityByKey(key);
  return savePlace(chatId, userId, { region: city.region, city: city.key, lat: city.lat, lon: city.lon }, false);
};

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

  if (field === 'region') {
    const point = message.location;
    if (!point) return send(chatId, '📍 Joylashuvni tugma orqali yuboring yoki ro‘yxatdan tanlang.');
    const place = locate(point.latitude, point.longitude);
    if (!place) {
      return send(chatId, '⚠️ Bu joylashuv O‘zbekistondan tashqarida ko‘rinyapti. Ro‘yxatdan tanlang.');
    }
    return savePlace(chatId, userId, place, true);
  }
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
  '• Siz ❤️ bosgan odam Premium’da buni ko‘rishi mumkin.\n' +
  '• Rasm majburiy.\n' +
  '• Faqat 18 yoshdan kattalar. Birovning rasmi, haqorat va reklama taqiqlanadi.\n' +
  '• Anketadan anonim xabar yozsangiz, qabul qiluvchi Premium’da anketangizni ko‘rishi mumkin.\n' +
  '• Havola orqali yozgan anonim xabaringiz anketangizga bog‘lab ko‘rsatilmaydi.';

const TERMS_18 =
  '📄 TANISHUV SHARTLARI\n\n' +
  '1. Faqat 18 yoshdan kattalar.\n' +
  '2. Faqat o‘zingizning yoki o‘zingiz tanlagan neytral rasm. Yalang‘och va begona rasm taqiqlanadi.\n' +
  '3. Haqorat, tahdid, firibgarlik va reklama taqiqlanadi.\n' +
  '4. Rasm, ism, yosh, hudud va taxminiy masofa boshqalarga ko‘rinadi.\n' +
  '5. Like bossangiz yoki xabar yozsangiz, qabul qiluvchi anketangizni ko‘rishi mumkin.\n' +
  '6. Qoidani buzgan hisob yopiladi.';

export const profileName = async (userId) => (await getProfile(userId))?.name || 'Foydalanuvchi';

export async function openDating(chatId, userId) {
  const user = await getUser(userId);
  if (Number(user?.banned) === 1) return send(chatId, '⛔ Hisobingiz cheklangan, tanishuv yopiq.');
  const missing = await missingChannels(userId);
  if (missing.length) return showSubscribe(chatId, missing);

  const p = await getProfile(userId);
  if (!p || (p.status === 'draft' && !p.name)) {
    await clearPending(userId);
    return send(chatId, RULES, kb([[b('✅ Anketa to‘ldirish', 'd:terms', 'success')]]));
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
  const lock = (await premium(userId)) ? '' : ' 💎';
  const state = p.status === 'hidden' ? '🙈 Anketangiz yashirilgan'
    : p.status === 'review' ? '⏳ Anketangiz tekshiruvda, hozircha ko‘rinmaydi' : '✅ Anketangiz faol';
  return sendCard(chatId, p, {
    header: state,
    rows: [
      [b('🔍 Qidirish', 'd:find:any', 'success')],
      [b(`👩 Qiz qidirish${lock}`, 'd:find:f', 'primary'), b(`👨 Yigit qidirish${lock}`, 'd:find:m', 'primary')],
      [b(`⚙️ Filtr${lock}`, 'd:flt')],
      [b(`❤️ Yoqtirganlar${liked ? ` (${liked})` : ''}${lock}`, 'd:likes'), b('💬 Juftliklar', 'd:matches:1')],
      [b('✏️ Tahrirlash', 'd:edit'),
        p.status === 'hidden' ? b('👁 Ko‘rsatish', 'd:show') : b('🙈 Yashirish', 'd:hide')],
      [b('📄 Foydalanish shartlari', 'd:terms')],
      [b('🗑 Anketani o‘chirish', 'd:del')],
    ],
  });
}

const editMenu = (chatId) => send(chatId, '✏️ Nimani o‘zgartiramiz?', kb([
  [b('Ism', 'd:f:name'), b('Yosh', 'd:f:age')],
  [b('Jins', 'd:f:gender')],
  [b('Joylashuv', 'd:f:region'), b('Qiziqishlar', 'd:f:bio')],
  [b('Rasm', 'd:f:photo')],
  menuRow,
]));

// ---------- Premium ----------

const premium = async (userId) => isPremium(await getUser(userId));

const offer = (chatId, text) => send(chatId, `💎 ${text}\n\nBu Premium imkoniyati.`,
  kb([[b('💎 Premium', 'pm:home')], menuRow]));

// ---------- Qidiruv ----------

// Meni yoqtirgan, men hali javob bermagan faol anketalar
const LIKERS = `FROM profiles p
  JOIN likes l ON l.from_id = p.user_id AND l.to_id = :me AND l.action = 'like'
  JOIN users u ON u.tg_id = p.user_id
  WHERE p.status = 'active' AND u.banned = 0 AND u.bot_blocked = 0
    AND NOT EXISTS (SELECT 1 FROM likes m WHERE m.from_id = :me AND m.to_id = p.user_id)`;

async function findNext(me) {
  const vip = await premium(me.user_id);
  const [lat, lon] = coords(me) || [null, null];
  const [min, max] = ageRange((vip && me.filter_age) || '18-99');
  return db.get(`SELECT p.* FROM profiles p JOIN users u ON u.tg_id = p.user_id
    WHERE p.user_id <> :me AND p.status = 'active' AND u.banned = 0 AND u.bot_blocked = 0
      AND (:gender = 'any' OR p.gender = :gender) AND (:region = '' OR p.region = :region)
      AND p.age BETWEEN :min AND :max
      AND NOT EXISTS (SELECT 1 FROM likes l WHERE l.from_id = :me AND l.to_id = p.user_id)
      AND NOT EXISTS (SELECT 1 FROM likes l WHERE l.from_id = p.user_id AND l.to_id = :me AND l.action = 'block')
    ORDER BY (p.lat_e2 IS NULL),
      (p.lat_e2 - :lat) * (p.lat_e2 - :lat) + 0.57 * (p.lon_e2 - :lon) * (p.lon_e2 - :lon),
      abs(p.age - :age), p.updated_at DESC, p.id
    LIMIT 1`, {
    ':me': me.user_id, ':gender': (vip && me.seeking) || 'any', ':region': (vip && me.filter_region) || '',
    ':min': min, ':max': max, ':lat': lat, ':lon': lon, ':age': me.age,
  });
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

const actions = (id, from, liked = false) => [
  [liked ? b('✅ Like bosilgan', 'd:liked') : b('❤️ Yoqdi', `d:like:${id}${from}`, 'danger'),
    b('👎 Keyingisi', `d:pass:${id}${from}`, 'success')],
  [b('✉️ Anonim xabar yuborish', `d:msg:${id}`, 'primary')],
  [b('🚩 Shikoyat', `d:rep:${id}${from}`), ...menuRow],
];

const myAction = async (fromId, toId) => (await db.get('SELECT action FROM likes WHERE from_id = :f AND to_id = :t',
  { ':f': fromId, ':t': toId }))?.action;

// Juftliksiz anonim xabar: kartadan yozish oynasi ochiladi
async function writeTo(chatId, userId, profileId, answer) {
  const me = await member(chatId, userId);
  if (!me) return answer();
  const target = await getById(profileId);
  if (me.status !== 'active') return answer('🙈 Yozish uchun anketangiz ko‘rinib turishi kerak.', true);
  if (!target || Number(target.user_id) === Number(userId) || !(await profileSender(userId, target.user_id)) ||
    (await isBlockedBy(target.user_id, userId)) || Number((await getUser(target.user_id))?.paused) === 1) {
    return answer(CLOSED_PROFILE, true);
  }
  const day = await db.all(`SELECT DISTINCT recipient_id AS id FROM messages
    WHERE sender_id = :u AND profile_id IS NOT NULL
      AND (CASE WHEN created_at > 100000000000 THEN created_at / 1000 ELSE created_at END) > :s`,
  { ':u': userId, ':s': nowSec() - 86400 });
  if (day.length >= CONTACTS_PER_DAY && !day.some((r) => Number(r.id) === Number(target.user_id))) {
    return answer(`Bir kunda ${CONTACTS_PER_DAY} tadan ortiq yangi anketaga yozib bo‘lmaydi.`, true);
  }
  await answer();
  return showPrompt(chatId, userId, target.user_id, { profileName: target.name, via: 'p' });
}

// Anketadan yozgan odamning anketasi (Premium)
async function showWriter(chatId, userId, msgId, answer) {
  const msg = await getMessage(msgId);
  if (!msg?.profileId || Number(msg.recipientId) !== Number(userId)) return answer('⚠️ Xabar topilmadi.', true);
  await answer();
  const me = await member(chatId, userId);
  if (!me) return null;
  if (!(await premium(userId))) return offer(chatId, 'Sizga yozgan odamning anketasini ko‘rish.');
  const p = await getById(msg.profileId);
  if (!p || Number(p.user_id) !== Number(msg.senderId) || ['blocked', 'underage'].includes(p.status)) {
    return send(chatId, '⚠️ Bu anketa yopilgan.', kb([menuRow]));
  }
  const liked = (await myAction(userId, p.user_id)) === 'like';
  return sendCard(chatId, p, { header: '✉️ Sizga yozgan anketa:', rows: actions(p.id, '', liked), viewer: me });
}

async function showNext(chatId, userId) {
  const me = await member(chatId, userId);
  if (!me) return null;
  if (me.status !== 'active') {
    return send(chatId, '🙈 Qidirish uchun anketangiz ko‘rinib turishi kerak.', kb([menuRow]));
  }
  const p = await findNext(me);
  if (p) return sendCard(chatId, p, { rows: actions(p.id, ''), viewer: me });
  return send(chatId,
    '🔍 Hozircha yangi anketa yo‘q. Birozdan keyin qarang.',
    kb([[b('🔁 O‘tkazilganlarni qayta ko‘rish', 'd:again')], menuRow]));
}

async function showLikers(chatId, userId) {
  const me = await member(chatId, userId);
  if (!me) return null;
  if (!(await premium(userId))) {
    const n = Number((await db.get(`SELECT count(*) AS n ${LIKERS}`, { ':me': userId }))?.n);
    if (n) return offer(chatId, `Sizni ${n} kishi yoqtirdi. Kimligini Premium bilan ko‘rasiz.`);
    return offer(chatId, 'Hozircha yangi layk yo‘q. Kim ❤️ bosganini Premium bilan ko‘rasiz.');
  }
  const p = await db.get(`SELECT p.* ${LIKERS} ORDER BY l.created_at LIMIT 1`, { ':me': userId });
  if (p) return sendCard(chatId, p, { header: '❤️ Sizni yoqtirdi:', rows: actions(p.id, ':l'), viewer: me });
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
    for (const [to, other, viewer] of [[target.user_id, me, target], [me.user_id, target, me]]) {
      await notify(to, () => sendCard(to, other, { header: '💞 Bir-biringizga yoqdingiz!', rows, viewer }));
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
  const rows = list.map((m) => [b(`💬 ${m.name}, ${m.age}`, `d:chat:${m.id}`), b('👤', `d:prof:${m.id}`), b('💔', `d:unm:${m.id}`)]);
  if (pages > 1) {
    rows.push([b('⬅️', `d:matches:${pg > 1 ? pg - 1 : pages}`), b('➡️', `d:matches:${pg < pages ? pg + 1 : 1}`)]);
  }
  rows.push(menuRow);
  const text = total
    ? `💬 JUFTLIKLAR: ${total} ta\n\nYozish uchun ismni bosing. 👤 — anketasi (💎), 💔 — juftlikni bekor qilish.`
    : '💬 Hozircha juftlik yo‘q. «Qidirish» orqali yoqqan anketalarga ❤️ bosing.';
  if (messageId) return edit(chatId, messageId, text, kb(rows));
  return send(chatId, text, kb(rows));
}

// ---------- Filtr ----------

const MODES = { any: 'Hammasi', f: 'Qizlar', m: 'Yigitlar' };

async function showFilter(chatId, userId, messageId) {
  const p = await member(chatId, userId);
  if (!p) return null;
  if (!(await premium(userId))) return offer(chatId, 'Filtrlar: jins, viloyat va yosh bo‘yicha qidirish.');
  const mark = (on) => (on ? '✅ ' : '');
  const text = '⚙️ QIDIRUV FILTRI\n\n' +
    `🔍 Kimni: ${MODES[p.seeking] || MODES.any}\n` +
    `📍 Viloyat: ${REGIONS[p.filter_region] || 'Hammasi'}\n` +
    `🎂 Yosh: ${AGES[p.filter_age] || 'Hammasi'}`;
  const rows = [
    Object.entries(MODES).map(([k, v]) => b(`${mark((p.seeking || 'any') === k)}${v}`, `d:fg:${k}`)),
    [b('📍 Viloyat', 'd:frs')],
    Object.entries(AGES).map(([k, v]) => b(`${mark(p.filter_age === k)}${v}`, `d:fa:${k}`)),
    [b('Har qanday yosh', 'd:fa:any')],
    [b('🔍 Qidirish', 'd:next'), ...menuRow],
  ];
  if (messageId) {
    try {
      return await edit(chatId, messageId, text, kb(rows));
    } catch (_) { /* rasmli karta ostidan bosilgan — yangi xabar ochiladi */ }
  }
  return send(chatId, text, kb(rows));
}

// Juftning anketasini qayta ochish (Premium)
async function showPeer(chatId, userId, match) {
  const me = await member(chatId, userId);
  if (!me) return null;
  if (!(await premium(userId))) return offer(chatId, 'Juftingizning anketasini istalgan payt qayta ochish.');
  const peer = await getProfile(match.peerId);
  if (!peer || ['blocked', 'underage'].includes(peer.status)) return send(chatId, '⚠️ Bu anketa yopilgan.', kb([menuRow]));
  return sendCard(chatId, peer, { viewer: me, rows: [[b('💬 Yozish', `d:chat:${match.id}`)]] });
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
  if (sub === 'terms') {
    await answer();
    const mine = await getProfile(userId);
    return send(chatId, TERMS_18, kb([
      ...(mine?.name ? [] : [[b('✅ Roziman', 'd:new', 'success')]]), menuRow,
    ]));
  }
  if (sub === 'liked') return answer('✅ Like allaqachon bosilgan');
  if (sub === 'new') {
    await answer();
    const user = await getUser(userId);
    if (Number(user?.banned) === 1) return openDating(chatId, userId);
    await db.run(`INSERT INTO profiles (user_id, status, seeking, created_at, updated_at, notified_at)
      VALUES (:u, 'draft', 'any', :now, :now, 0) ON CONFLICT(user_id) DO NOTHING`, { ':u': userId, ':now': nowSec() });
    await removeMessage(chatId, messageId);
    const p = await getProfile(userId);
    return p.status === 'draft' && !p.name ? ask(chatId, userId, 'name') : openDating(chatId, userId);
  }

  const p = await getProfile(userId);
  if (!p || ['underage', 'blocked'].includes(p.status)) { await answer(); return openDating(chatId, userId); }

  // Anketa maydonlari
  const field = { tgname: 'name', g: 'gender' }[sub];
  if (field) {
    const val = sub === 'tgname' ? cleanName((await getUser(userId))?.firstName) : args[0];
    const allowed = { gender: GENDERS }[field];
    if (!val || (allowed && !Object.hasOwn(allowed, val))) return answer();
    await answer();
    await removeMessage(chatId, messageId);
    return setField(chatId, userId, field, val);
  }
  // Yosh: guruh → aniq yosh
  if (sub === 'ag') {
    if (!Object.hasOwn(AGES, args[0])) return answer();
    await answer();
    return edit(chatId, messageId, `🎂 ${AGES[args[0]]}: aniq yoshingizni tanlang` +
      (args[0] === '36-99' ? ' yoki raqam bilan yozing.' : '.'), kb(exactAgeKeyboard(args[0])));
  }
  if (sub === 'ags') { await answer(); return edit(chatId, messageId, AGE_ASK, kb(ageGroupRows())); }
  if (sub === 'a') {
    const age = /^\d{2}$/.test(args[0] || '') ? Number(args[0]) : 0;
    if (age < 18) return answer();
    await answer();
    await removeMessage(chatId, messageId);
    return setAge(chatId, userId, age);
  }
  if (sub === 'minor') { await answer(); await removeMessage(chatId, messageId); return setAge(chatId, userId, 17); }

  // Joylashuv: viloyat → shahar
  if (sub === 'rg') {
    if (!Object.hasOwn(REGIONS, args[0])) return answer();
    await answer();
    if (CITIES[args[0]].length === 1) {
      await removeMessage(chatId, messageId);
      return chooseCity(chatId, userId, CITIES[args[0]][0][0]);
    }
    return edit(chatId, messageId, `📍 ${regionFull(args[0])}: shahar yoki tumanni tanlang.`,
      kb([...two(CITIES[args[0]].map(([key, name]) => b(name, `d:ct:${key}`))), [b('⬅️ Orqaga', 'd:rgs')]]));
  }
  if (sub === 'rgs') { await answer(); return edit(chatId, messageId, 'Yoki ro‘yxatdan tanlang:', kb(regionRows())); }
  if (sub === 'ct') {
    if (!cityByKey(args[0])) return answer();
    await answer();
    await removeMessage(chatId, messageId);
    return chooseCity(chatId, userId, args[0]);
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
  if (sub === 'next') { await answer(); await clearPending(userId); return showNext(chatId, userId); }
  if (sub === 'msg') return writeTo(chatId, userId, Number(args[0]), answer);
  if (sub === 'pm') return showWriter(chatId, userId, Number(args[0]), answer);
  if (sub === 'find') {
    if (!Object.hasOwn(MODES, args[0])) return answer();
    await answer();
    const me = await member(chatId, userId);
    if (!me) return null;
    if (args[0] !== 'any' && !(await premium(userId))) {
      return offer(chatId, args[0] === 'f' ? 'Faqat qizlarni qidirish.' : 'Faqat yigitlarni qidirish.');
    }
    await save(userId, 'seeking', args[0]);
    return showNext(chatId, userId);
  }
  // Olib tashlangan yosh katalogining eski tugmalari
  if (['cats', 'cat', 'all', 'age'].includes(sub)) { await answer(); return openDating(chatId, userId); }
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
      await answer('❤️ Like bosildi');
      // Karta qoladi: tugma «Like bosilgan»ga o‘zgaradi, keyingisiga o‘zingiz o‘tasiz
      try {
        await tg('editMessageReplyMarkup', {
          chat_id: chatId,
          message_id: messageId,
          reply_markup: { inline_keyboard: actions(target.id, args[1] === 'l' ? ':l' : '', true) },
        });
      } catch (_) {}
      return like(me, target);
    } else {
      // Like bosilgan anketadan o‘tish like’ni bekor qilmaydi
      if ((await myAction(userId, target.user_id)) !== 'like') await mark(userId, target.user_id, 'pass');
      await answer();
    }
    await clear();
    return back();
  }

  // Juftliklar
  if (sub === 'matches') { await answer(); return showMatches(chatId, userId, args[0], null); }
  if (sub === 'chat' || sub === 'prof' || sub === 'unm' || sub === 'unmy') {
    const match = await myMatch(userId, Number(args[0]));
    if (!match) return answer('⚠️ Juftlik topilmadi.', true);
    const peer = await getProfile(match.peerId);
    if (!peer) return answer('⚠️ Juftlik topilmadi.', true);
    await answer();
    if (sub === 'prof') return showPeer(chatId, userId, match);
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
  if (['frs', 'fr', 'fa', 'fg'].includes(sub) && !(await premium(userId))) {
    await answer();
    return showFilter(chatId, userId, null);
  }
  if (sub === 'frs') {
    await answer();
    return edit(chatId, messageId, '📍 Qaysi viloyatdan qidiramiz?', kb([
      [b('🌍 Hammasi', 'd:fr:any')],
      ...two(Object.entries(REGIONS).map(([k, v]) => b(v, `d:fr:${k}`))),
    ]));
  }
  if (sub === 'fr' || sub === 'fa' || sub === 'fg') {
    const table = { fr: REGIONS, fa: AGES, fg: MODES }[sub];
    if (args[0] !== 'any' && !Object.hasOwn(table, args[0])) return answer();
    if (sub === 'fg') await save(userId, 'seeking', args[0]);
    else await save(userId, sub === 'fr' ? 'filterRegion' : 'filterAge', args[0] === 'any' ? null : args[0]);
    await answer('✅ Saqlandi');
    return showFilter(chatId, userId, messageId);
  }
  return answer();
}
