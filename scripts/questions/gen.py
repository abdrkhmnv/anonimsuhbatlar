"""“Menga savol bering” kartochkalari: tgcloud/lib/question_assets.js ni yaratadi.

Ishga tushirish: python3 scripts/questions/gen.py  (pip install pillow; Inter shrifti kerak)
Savollar tartibi tgcloud/lib/questions.js dagi QUESTIONS bilan bir xil bo'lishi shart.
"""
import base64, io, pathlib, re, sys
from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parents[2]
FONT = '/usr/share/fonts/opentype/inter/Inter-Bold.otf'
W, H = 720, 900
# 0 — foydalanuvchining o'z savoli (matni rasm tagida yoziladi)
TEXTS = [
    'Savolimga anonim javob bering',
    'Men haqimda birinchi taassurotingiz?',
    'Meni uch so‘z bilan ta’riflang',
    'Mendagi eng yaxshi narsa nima?',
    'Nimamni o‘zgartirishim kerak?',
    'Menga nima demoqchi edingiz?',
]


def mix(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def background():
    small = Image.new('RGB', (72, 90))
    stops = [(0, (34, 211, 238)), (.62, (109, 40, 217)), (1, (46, 31, 122))]
    for y in range(90):
        for x in range(72):
            t = (x / 72 * .45 + y / 90 * .75) / 1.2
            for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
                if p0 <= t <= p1:
                    small.putpixel((x, y), mix(c0, c1, (t - p0) / (p1 - p0)))
                    break
    return small.resize((W, H), Image.BICUBIC)


def wrap(draw, text, font, width):
    lines = ['']
    for word in text.split():
        probe = (lines[-1] + ' ' + word).strip()
        if draw.textlength(probe, font=font) <= width:
            lines[-1] = probe
        else:
            lines.append(word)
    return lines


def card(text, logo, username):
    im = background()
    d = ImageDraw.Draw(im)
    mask = Image.new('L', (128 * 4, 128 * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, 511, 511), fill=255)
    d.ellipse((W / 2 - 70, 52, W / 2 + 70, 192), fill='white')
    im.paste(logo.resize((128, 128), Image.LANCZOS), (W // 2 - 64, 58), mask.resize((128, 128), Image.LANCZOS))
    font = ImageFont.truetype(FONT, 58)
    lines = wrap(d, text, font, 520)
    top, bottom = 250, 250 + 120 + len(lines) * 76
    d.rounded_rectangle((60, top, W - 60, bottom), 48, fill='white')
    for i, line in enumerate(lines):
        d.text((W / 2, top + 98 + i * 76), line, font=font, fill=(29, 19, 80), anchor='mm')
    d.rounded_rectangle((90, H - 140, W - 90, H - 58), 41, fill='white')
    d.text((W / 2, H - 99), username, font=ImageFont.truetype(FONT, 30), fill=(46, 31, 122), anchor='mm')
    return im


def main():
    src = (ROOT / 'tgcloud/lib/emoji_assets.js').read_text()
    logo = Image.open(io.BytesIO(base64.b64decode(re.search(r"LOGO_JPG = '([^']+)'", src).group(1)))).convert('RGB')
    out = []
    for i, text in enumerate(TEXTS):
        im = card(text, logo, 't.me/Anonimsuhbatlar_robot').resize((600, 750), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, 'JPEG', quality=70, optimize=True, progressive=True)
        out.append(base64.b64encode(buf.getvalue()).decode())
        if len(sys.argv) > 1:
            pathlib.Path(sys.argv[1]).mkdir(parents=True, exist_ok=True)
            im.save(f'{sys.argv[1]}/q{i}.jpg', quality=80)
    js = ('// scripts/questions/gen.py yaratadi — qo‘lda tahrirlamang.\nexport const CARDS = [\n' +
          ''.join(f"  '{b}',\n" for b in out) + '];\n')
    (ROOT / 'tgcloud/lib/question_assets.js').write_text(js)
    print(len(out), 'ta kartochka;', len(js) // 1024, 'KB')


if __name__ == '__main__':
    main()
