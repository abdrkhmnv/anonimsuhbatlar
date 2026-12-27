// Botning o'z logosi va animatsiyali emoji to'plami — admin panelidan bitta tugma bilan o'rnatiladi.
import * as sdk from 'sdk';
import { api, db, InputFile } from 'sdk';
import { eq } from 'sdk/db';
import { settings } from '../schema.js';
import { ADMIN_IDS } from './config.js';
import { EMOJI, LOGO_JPG } from './emoji_assets.js';
import { loadEmoji } from './emoji.js';
import { edit, botUsername } from './ui.js';

const TITLE = 'Anonim Suhbatlar';
const TASK = 'installBrand';
const LOCK_SECONDS = 90;
const setName = async () => `anonim_minimal_by_${await botUsername()}`;

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function decode(base64) {
  const clean = base64.replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let n = 0;
  for (const ch of clean) {
    value = ((value << 6) | ABC.indexOf(ch)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[n++] = (value >> bits) & 0xff;
    }
  }
  return bytes;
}

async function findSet(name) {
  try {
    return await api.getStickerSet({ name });
  } catch (e) {
    if (e?.code === 400) return null;
    throw e;
  }
}

// Serverless bir ishga tushishda cheklangan sonda fayl yuklaydi ("Upload: too many files"),
// shuning uchun to'plam bitta emojidan boshlanadi va qolganlari bittalab qo'shiladi.
const tooManyFiles = (e) => /too many files/i.test(e?.description || e?.message || '');
const sticker = (i) => ({
  sticker: new InputFile(decode(EMOJI[i][1]), `e${i}.tgs`, { type: 'application/x-tgsticker' }),
  format: 'animated',
  emoji_list: [EMOJI[i][0]],
});

// Telegram to‘plam ro‘yxatini kechroq yangilashi mumkin: o‘zimiz sanagan son ham hisobga olinadi
async function uploaded() {
  const row = await db.select().from(settings).where(eq(settings.key, 'brand_count')).get();
  return Number(row?.value || 0);
}

async function setUploaded(n) {
  const value = String(n);
  await db.insert(settings).values({ key: 'brand_count', value })
    .onConflictDoUpdate({ target: settings.key, set: { value } }).run();
}

async function saveEmoji(name) {
  const stickers = (await findSet(name))?.stickers || [];
  if (stickers.length < EMOJI.length || stickers.some((s) => !s.custom_emoji_id)) {
    throw new Error('to‘plam to‘liq emas');
  }
  const value = JSON.stringify(Object.fromEntries(EMOJI.map(([emoji], i) => [emoji, stickers[i].custom_emoji_id])));
  await db.insert(settings).values({ key: 'emoji', value })
    .onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  await loadEmoji(true);
}

// Sig'ganicha yuklaydi. { done, count, added, error } qaytaradi.
async function uploadEmoji() {
  let count = 0;
  let added = 0;
  try {
    const name = await setName();
    const set = await findSet(name);
    count = set ? Math.max(set.stickers?.length || 0, await uploaded()) : 0;
    if (!set) {
      await api.createNewStickerSet({
        user_id: ADMIN_IDS[0],
        name,
        title: TITLE,
        sticker_type: 'custom_emoji',
        needs_repainting: true, // Telegram emojini matn rangiga bo'yaydi
        stickers: [sticker(0)],
      });
      count = 1;
      added = 1;
      await setUploaded(count);
    }
    while (count < EMOJI.length) {
      await api.addStickerToSet({ user_id: ADMIN_IDS[0], name, sticker: sticker(count) });
      count++;
      added++;
      await setUploaded(count);
    }
    await saveEmoji(name);
    return { done: true, count, added };
  } catch (error) {
    return { done: false, count, added, error };
  }
}

async function installLogo() {
  await api.setMyProfilePhoto({
    photo: { type: 'static', photo: new InputFile(decode(LOGO_JPG), 'logo.jpg', { type: 'image/jpeg' }) },
  });
}

export async function editBrand(chatId, messageId, note = '') {
  await loadEmoji(true);
  const row = await db.select().from(settings).where(eq(settings.key, 'emoji')).get();
  const on = !!row?.value && row.value !== '{}';
  const rows = [[{ text: '🆕 Logo va emojilarni o‘rnatish', callback_data: 'adm:brset' }]];
  if (on) {
    rows.push([{ text: '🔗 Emoji to‘plamini ochish', url: `https://t.me/addemoji/${await setName()}` }]);
    rows.push([{ text: '↩️ Oddiy emojilarga qaytarish', callback_data: 'adm:broff' }]);
  }
  rows.push([{ text: '⬅️ Admin panelga qaytish', callback_data: 'adm:home' }]);
  return edit(chatId, messageId,
    '🎉 LOGO VA EMOJILAR\n\n' +
    (on ? '🟢 Animatsiyali emojilar yoqilgan.' : 'ℹ️ Hozir oddiy emojilar ishlayapti.') +
    `\nTo‘plamda ${EMOJI.length} ta emoji.` +
    '\n\nAnimatsiya ko‘rinishi uchun bot egasida Telegram Premium bo‘lishi kerak.' +
    (note ? `\n\n${note}` : ''),
    { reply_markup: { inline_keyboard: rows } });
}

const reason = (e) => e?.description || e?.message || 'xatolik';
const now = () => Math.floor(Date.now() / 1000);

async function setLock(until) {
  const value = String(until);
  await db.insert(settings).values({ key: 'brand_lock', value })
    .onConflictDoUpdate({ target: settings.key, set: { value } }).run();
}

async function locked() {
  const row = await db.select().from(settings).where(eq(settings.key, 'brand_lock')).get();
  return Number(row?.value || 0) > now();
}

// Fon vazifasini navbatga qo'yadi; platforma rad etsa false
async function enqueue(input, delay = 0) {
  try {
    await setLock(now() + delay + LOCK_SECONDS);
    await sdk.tasks.enqueue(TASK, input, delay ? { delay } : {});
    return true;
  } catch (e) {
    console.error('brand enqueue', reason(e));
    await setLock(0);
    return false;
  }
}

async function logoLine() {
  try {
    await installLogo();
    return '✅ Logo o‘rnatildi.';
  } catch (e) {
    console.error('brand logo', reason(e));
    return `⚠️ Logo: ${reason(e)}`;
  }
}

function emojiLine({ done, count, error }) {
  if (done) return `✅ ${count} ta emoji o‘rnatildi.`;
  const wait = error?.parameters?.retry_after;
  const why = tooManyFiles(error) ? 'tugmani yana bosing, davom etadi.'
    : wait ? `${wait} soniyadan keyin qayta bosing.` : reason(error);
  return `⚠️ Emojilar: ${count}/${EMOJI.length} yuklandi — ${why}`;
}

// Fon vazifasining bitta qadami: avval logo, keyin emojilar bo'lak-bo'lak
export async function brandStep({ chatId, step }) {
  const report = (text) => api.sendMessage({ chat_id: chatId, text });
  if (step === 'logo') {
    await report(await logoLine());
    if (!(await enqueue({ chatId, step: 'emoji' }))) {
      await report('⚠️ Emojilar: fon vazifasi ishlamadi, admin paneldan tugmani yana bosing.');
    }
    return;
  }
  const result = await uploadEmoji();
  if (!result.done) {
    const wait = result.error?.parameters?.retry_after;
    const again = wait || (result.added > 0 && tooManyFiles(result.error));
    if (again && await enqueue({ chatId, step: 'emoji' }, wait || 0)) {
      if (wait) await report(`⏳ ${result.count}/${EMOJI.length} yuklandi. Telegram tezlikni chekladi, taxminan ${Math.ceil(wait / 60)} daqiqadan keyin o‘zi davom etadi.`);
      return;
    }
    console.error('brand emoji', result.count, reason(result.error));
  }
  await setLock(0);
  await report(emojiLine(result));
}

// Admin tugmasi: odatda fonda ishlaydi, fon vazifasi bo'lmasa shu yerning o'zida
export async function installBrand(chatId) {
  if (await locked()) return '⏳ Yuklanmoqda, tugagach xabar keladi.';
  if (await enqueue({ chatId, step: 'logo' })) {
    return '⏳ O‘rnatish boshlandi. Tayyor bo‘lgach xabar keladi.';
  }
  const result = await uploadEmoji();
  // Fayl limiti shu yerda tugagan bo'lsa, logo keyingi bosishda qo'yiladi
  if (!result.done) return emojiLine(result);
  return `${emojiLine(result)}\n${await logoLine()}`;
}

export async function disableEmoji() {
  await db.delete(settings).where(eq(settings.key, 'emoji')).run();
  await loadEmoji(true);
}
