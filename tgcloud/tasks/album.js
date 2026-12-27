// Yig'ilgan albomni bitta qilib yuboradi (birinchi qism kelganda navbatga qo'yiladi)
import { flushAlbum } from '../lib/flows.js';

export default async function (input) {
  await flushAlbum(input);
}
