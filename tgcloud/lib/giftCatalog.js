// Kolleksion sovg'alar ro'yxati: narx, soni cheklanganlar, fon va belgi ehtimoli.
export const GIFTS = {
  rose: { name: 'Yashirin atirgul', emoji: '🌹', stars: 5 },
  letter: { name: 'Maxfiy maktub', emoji: '💌', stars: 15 },
  fox: { name: 'Sirli tulki', emoji: '🦊', stars: 25 },
  heart: { name: 'Olmos yurak', emoji: '💎', stars: 50 },
  crown: { name: 'Toj', emoji: '👑', stars: 150, limit: 100 },
};

// weight — foizdagi ehtimol (har guruhda jami 100). /terms da ko'rsatiladi.
export const BACKGROUNDS = {
  night: { name: 'Tungi osmon', weight: 40 },
  emerald: { name: 'Zumrad', weight: 30 },
  dawn: { name: 'Shafaq', weight: 18 },
  violet: { name: 'Binafsha', weight: 9 },
  gold: { name: 'Oltin', weight: 3 },
};

export const SYMBOLS = {
  star: { name: 'Yulduz', weight: 50 },
  heart: { name: 'Yurak', weight: 30 },
  spark: { name: 'Uchqun', weight: 15 },
  moon: { name: 'Oy', weight: 5 },
};

export function roll(table, random = Math.random()) {
  let left = random * 100;
  for (const [id, item] of Object.entries(table)) {
    left -= item.weight;
    if (left < 0) return id;
  }
  return Object.keys(table)[0];
}

export const rarity = (weight) =>
  (weight >= 25 ? 'oddiy' : weight >= 10 ? 'kam uchraydi' : weight >= 5 ? 'noyob' : 'juda noyob');

// "🦊 Sirli tulki №7", soni cheklanganida "👑 Toj №7/100"
export function giftTitle(type, serial) {
  const g = GIFTS[type];
  if (!g) return type;
  return `${g.emoji} ${g.name}${serial ? ` №${serial}${g.limit ? `/${g.limit}` : ''}` : ''}`;
}
