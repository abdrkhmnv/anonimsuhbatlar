// Botning o'z logosi va animatsiyali emoji to'plami — admin panelidan bitta tugma bilan o'rnatiladi.
import { api, db, InputFile } from 'sdk';
import { eq } from 'sdk/db';
import { settings } from '../schema.js';
import { ADMIN_IDS } from './config.js';
import { EMOJI, LOGO_JPG } from './emoji_assets.js';
import { loadEmoji } from './emoji.js';
import { edit, botUsername } from './ui.js';

const TITLE = 'Anonim Suhbatlar';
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

async function installEmoji() {
  const name = await setName();
  let set = await findSet(name);
  if (!set) {
    await api.createNewStickerSet({
      user_id: ADMIN_IDS[0],
      name,
      title: TITLE,
      sticker_type: 'custom_emoji',
      needs_repainting: true, // Telegram emojini matn rangiga bo'yaydi
      stickers: EMOJI.map(([emoji, data], i) => ({
        sticker: new InputFile(decode(data), `e${i}.tgs`, { type: 'application/x-tgsticker' }),
        format: 'animated',
        emoji_list: [emoji],
      })),
    });
    set = await findSet(name);
  }
  const stickers = set?.stickers || [];
  if (stickers.length < EMOJI.length || stickers.some((s) => !s.custom_emoji_id)) {
    throw new Error('to‘plam to‘liq emas');
  }
  const value = JSON.stringify(Object.fromEntries(EMOJI.map(([emoji], i) => [emoji, stickers[i].custom_emoji_id])));
  await db.insert(settings).values({ key: 'emoji', value })
    .onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  await loadEmoji(true);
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

// Har biri alohida: logo o'xshamasa ham emojilar qo'yiladi va aksincha
export async function installBrand() {
  const result = [];
  for (const [label, run] of [['Emojilar', installEmoji], ['Logo', installLogo]]) {
    try {
      await run();
      result.push(`✅ ${label} o‘rnatildi.`);
    } catch (e) {
      const wait = e?.parameters?.retry_after;
      console.error('brand', label, e?.description || e?.message || e);
      result.push(`⚠️ ${label}: ${wait ? `${wait} soniyadan keyin qayta bosing.` : e?.description || e?.message || 'xatolik'}`);
    }
  }
  return result.join('\n');
}

export async function disableEmoji() {
  await db.delete(settings).where(eq(settings.key, 'emoji')).run();
  await loadEmoji(true);
}
