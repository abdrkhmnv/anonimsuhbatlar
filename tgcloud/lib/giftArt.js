// Sovg'a stikeri (TGS) tayyor bo'laklardan yig'iladi: belgi + sovg'a + fon.
// TGS — gzip qilingan Lottie. Bu muhitda siqish kutubxonasi yo'q, shuning uchun gzip
// "siqilmagan blok" ko'rinishida yoziladi (to'g'ri gzip, fayl 64 KB dan ancha kichik).
import { OBJECTS, SYMBOLS, BACKGROUNDS } from './gift_assets.js';

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function gzipStored(data) {
  const blocks = Math.max(1, Math.ceil(data.length / 0xffff));
  const out = new Uint8Array(10 + data.length + blocks * 5 + 8);
  out.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff], 0);
  let at = 10;
  for (let i = 0; i < blocks; i++) {
    const part = data.subarray(i * 0xffff, (i + 1) * 0xffff);
    const n = part.length;
    out.set([i === blocks - 1 ? 1 : 0, n & 0xff, n >> 8, ~n & 0xff, (~n >> 8) & 0xff], at);
    out.set(part, at + 5);
    at += 5 + n;
  }
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  crc = (crc ^ 0xffffffff) >>> 0;
  for (const value of [crc, data.length]) {
    for (let i = 0; i < 4; i++) out[at++] = (value >>> (8 * i)) & 0xff;
  }
  return out;
}

export function giftLottie(type, bg, symbol) {
  const layers = [...SYMBOLS[symbol], ...OBJECTS[type], ...BACKGROUNDS[bg]].map((l, i) => ({ ...l, ind: i + 1 }));
  return { tgs: 1, v: '5.5.2', fr: 60, ip: 0, op: 120, w: 512, h: 512, ddd: 0, assets: [], layers };
}

export function giftSticker(type, bg, symbol) {
  return gzipStored(new TextEncoder().encode(JSON.stringify(giftLottie(type, bg, symbol))));
}
