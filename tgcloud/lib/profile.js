import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { settings } from '../schema.js';
import { ADMIN_IDS } from './config.js';

// Matnlar o'zgarsa, raqamni oshiring — bot keyingi /start da qayta o'rnatadi.
const VERSION = '4';

const COMMANDS = [
  { command: 'start', description: 'Shaxsiy havolam' },
  { command: 'help', description: 'Bot qanday ishlaydi' },
  { command: 'premium', description: 'Premium imkoniyatlar' },
  { command: 'tanishuv', description: 'Anketali tanishuv (18+)' },
  { command: 'cancel', description: 'Yozishni bekor qilish' },
  { command: 'terms', description: 'Premium shartlari' },
  { command: 'paysupport', description: 'To‘lov bo‘yicha yordam' },
];

const DESCRIPTION =
  'Anonim xabar qabul qiling va yuboring.\n\n' +
  '🔗 Shaxsiy havolangizni oling va profilingizga joylang.\n' +
  '📨 Xabarlar yuboruvchining ismisiz keladi.\n' +
  '↩️ Javob yozing, suhbatni davom ettiring.\n' +
  '💞 Anketali tanishuv (18+).\n\n' +
  'Boshlash uchun «Start»ni bosing.';

const SHORT = 'Anonim xabarlar: shaxsiy havola oling va do‘stlaringizdan anonim xabar qabul qiling.';

let done = false;

export async function ensureBotProfile() {
  if (done) return;
  try {
    const row = await db.select().from(settings).where(eq(settings.key, 'profile')).get();
    if (row?.value !== VERSION) {
      await api.setMyCommands({ commands: COMMANDS });
      for (const id of ADMIN_IDS) {
        await api.setMyCommands({
          commands: [...COMMANDS, { command: 'admin', description: 'Admin panel' }],
          scope: { type: 'chat', chat_id: id },
        });
      }
      await api.setMyDescription({ description: DESCRIPTION });
      await api.setMyShortDescription({ short_description: SHORT });
      await db.insert(settings).values({ key: 'profile', value: VERSION })
        .onConflictDoUpdate({ target: settings.key, set: { value: VERSION } }).run();
    }
    done = true;
  } catch (e) {
    console.error('Bot profilini o‘rnatib bo‘lmadi:', e?.description || e?.message || e);
  }
}
