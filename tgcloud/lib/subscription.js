import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { channels } from '../schema.js';
import { isAdmin } from './config.js';
import { isPremium } from './plans.js';
import { getUser } from './users.js';
import { send } from './ui.js';

export async function listChannels() {
  return db.select().from(channels).all();
}

// Foydalanuvchi obuna bo'lmagan kanallar. Tekshirib bo'lmasa (bot kanaldan
// chiqarilgan va h.k.) foydalanuvchi to'sib qo'yilmaydi.
export async function missingChannels(userId) {
  if (isAdmin(userId) || isPremium(await getUser(userId))) return [];
  const missing = [];
  for (const channel of await listChannels()) {
    try {
      const m = await api.getChatMember({ chat_id: channel.username, user_id: userId });
      const inside = ['creator', 'administrator', 'member'].includes(m.status) ||
        (m.status === 'restricted' && m.is_member);
      if (!inside) missing.push(channel);
    } catch (e) {
      console.error('Obunani tekshirib bo‘lmadi:', channel.username, e?.description || e);
    }
  }
  return missing;
}

export async function showSubscribe(chatId, missing, code = null, note = '') {
  const rows = missing.map((c) => [{
    text: `📣 ${c.title || c.username}`,
    url: `https://t.me/${c.username.slice(1)}`,
  }]);
  rows.push([{ text: '✅ Tekshirish', callback_data: `sub:${code || ''}` }]);
  return send(chatId,
    'Botdan foydalanish uchun quyidagi kanalga obuna bo‘ling, so‘ng «✅ Tekshirish»ni bosing.' +
    (note ? `\n\n${note}` : ''),
    { reply_markup: { inline_keyboard: rows } });
}

// Admin yuborgan @username'ni tekshirib qo'shadi. Natija — adminga javob matni.
export async function addChannel(input) {
  const name = String(input).trim().replace(/^(https?:\/\/)?t\.me\//i, '@').replace(/^@?/, '@');
  if (!/^@[A-Za-z0-9_]{4,32}$/.test(name)) {
    return { ok: false, text: '⚠️ Kanalni @username ko‘rinishida yuboring. Yopiq kanallar qo‘llanmaydi.' };
  }
  try {
    const chat = await api.getChat({ chat_id: name });
    if (chat.type !== 'channel' && chat.type !== 'supergroup') {
      return { ok: false, text: '⚠️ Bu kanal yoki guruh emas.' };
    }
    const me = await api.getMe();
    const member = await api.getChatMember({ chat_id: name, user_id: me.id });
    if (member.status !== 'administrator' && member.status !== 'creator') {
      return { ok: false, text: '⚠️ Avval botni shu kanalga admin qiling, keyin qayta yuboring.' };
    }
    await db.insert(channels).values({ username: name, title: chat.title || name })
      .onConflictDoNothing({ target: channels.username }).run();
    return { ok: true, text: `✅ ${name} majburiy obunaga qo‘shildi.` };
  } catch (_) {
    return { ok: false, text: '⚠️ Kanal topilmadi yoki bot unga admin qilinmagan.' };
  }
}

export async function removeChannel(id) {
  await db.delete(channels).where(eq(channels.id, id)).run();
}
