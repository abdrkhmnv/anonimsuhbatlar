// Ommaviy e'lonning navbatdagi bo'lagi (runBroadcast o'zini navbatga qo'yadi)
import { runBroadcast } from '../lib/admin.js';

export default async function ({ id, chatId, messageId }) {
  await runBroadcast(id, chatId, messageId);
}
