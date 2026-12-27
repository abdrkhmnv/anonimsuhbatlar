// Admin amallari jurnali. Ko'rish faqat bot egasida (Hisobot paneli).
import { db } from 'sdk';
import { nowSec } from './ui.js';

export async function logAdmin(adminId, action) {
  try {
    await db.run('INSERT INTO admin_log (admin_id, action, created_at) VALUES (:a, :c, :now)',
      { ':a': adminId, ':c': String(action).slice(0, 200), ':now': nowSec() });
  } catch (e) {
    console.error('jurnal', e?.message || e); // jurnal xatosi amalni to'xtatmaydi
  }
}
