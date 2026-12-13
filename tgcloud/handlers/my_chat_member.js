import { setBotBlocked } from '../lib/users.js';

// Telegram foydalanuvchi botni bloklaganda ("kicked") yoki blokdan
// chiqarganda ("member") shu yangilanishni yuboradi.
export default async function handler(update) {
  if (update?.chat?.type !== 'private') return;

  const userId = update.from?.id ?? update.chat.id;
  const status = update.new_chat_member?.status;

  try {
    if (status === 'kicked') await setBotBlocked(userId, true);
    else if (status === 'member') await setBotBlocked(userId, false);
  } catch (error) {
    console.error('my_chat_member error:', error?.message || error);
  }
}
