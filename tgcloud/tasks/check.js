// Bloklaganlarni tekshirishning navbatdagi bo'lagi (runCheck o'zini navbatga qo'yadi)
import { runCheck } from '../lib/admin.js';

export default async function ({ chatId, messageId, cursor, alive, dead }) {
  await runCheck(chatId, messageId, cursor, alive, dead);
}
