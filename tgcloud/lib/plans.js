import { nowSec } from './ui.js';

export const PLANS = {
  d1: { label: '1 kun', stars: 10, days: 1 },
  d3: { label: '3 kun', stars: 25, days: 3 },
  w1: { label: '1 hafta', stars: 50, days: 7 },
  m1: { label: '1 oy', stars: 100, days: 30 },
  m3: { label: '3 oy', stars: 250, days: 90 },
  life: { label: 'Cheksiz', stars: 1000, days: null },
};

export const LIFETIME = 4102444800; // 2100-yil — "cheksiz"
export const MAX_LINKS = 3;
export const GREETING_MAX = 300;

export function isPremium(user) {
  return Number(user?.premiumUntil) > nowSec();
}
