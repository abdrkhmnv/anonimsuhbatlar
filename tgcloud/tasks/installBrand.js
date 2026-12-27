// Logo va emojilarni fonda yuklash (admin tugmasi navbatga qo'yadi)
import { brandStep } from '../lib/brand.js';

export default async function (input) {
  await brandStep(input);
}
