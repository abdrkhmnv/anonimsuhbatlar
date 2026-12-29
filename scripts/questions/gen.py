"""“Menga savol bering” rasmlari: miniapp/c (chat, 4:5) va miniapp/s (istoriya, 9:16),
miniapp/p (Premiumsizlar istoriyasi: “Havola profilimda”).

Ishga tushirish: python3 scripts/questions/gen.py  (pip install rlottie-python pillow; Inter shrifti kerak)
Savollar va bo‘limlar tgcloud/lib/questions.js dan o‘qiladi.
"""
import base64, gzip, io, math, pathlib, random, re
from PIL import Image, ImageChops, ImageDraw, ImageFont
from rlottie_python import LottieAnimation

ROOT = pathlib.Path(__file__).resolve().parents[2]
FONTS = '/usr/share/fonts/opentype/inter/Inter-'
INK = (35, 20, 84)
# fon (tepa, o‘rta, past), urg‘u rangi, bezak emojilari
THEMES = {
    0: (('#1FB6E9', '#4F46E5', '#1E1363'), '#4F46E5', ['💬', '✨', '❤️', '✍️']),
    1: (('#22D3EE', '#7C3AED', '#2A1270'), '#7C3AED', ['👁', '✨', '⭐', '👑']),
    2: (('#8B5CF6', '#4A1184', '#12042B'), '#6D28D9', ['🙈', '🌙', '👀', '✨']),
    3: (('#FF7AA8', '#C026D3', '#3B0F6B'), '#C026D3', ['❤️', '💌', '🌹', '💞']),
    4: (('#FFB020', '#F43F7E', '#4C1D95'), '#DB2777', ['🎉', '🦊', '🎁', '🔥']),
}
K = 2  # silliqlik uchun ikki barobar kattalikda chiziladi


def read_js():
    js = (ROOT / 'tgcloud/lib/questions.js').read_text()
    block = re.search(r'export const QUESTIONS = \[(.*?)\n\];', js, re.S).group(1)
    questions = re.findall(r"^\s*'(.*)',$", block, re.M)
    block = re.search(r'export const GROUPS = \[(.*?)\n\];', js, re.S).group(1)
    group_of = {int(n): i + 1 for i, nums in enumerate(re.findall(r'\[([\d, ]+)\]\]', block))
                for n in nums.split(',')}
    assert len(group_of) == len(questions), 'har bir savol bitta bo‘limda bo‘lsin'
    return questions, group_of


def assets():
    src = (ROOT / 'tgcloud/lib/emoji_assets.js').read_text()
    logo = Image.open(io.BytesIO(base64.b64decode(re.search(r"LOGO_JPG = '([^']+)'", src).group(1)))).convert('RGB')
    emoji = dict(re.findall(r"\['([^']+)', '([^']+)'\]", src))
    return logo, emoji


def emoji_image(emoji, ch, size):
    data = gzip.decompress(base64.b64decode(emoji[ch])).decode()
    pic = LottieAnimation.from_data(data).render_pillow_frame(frame_num=45, width=size, height=size).convert('RGBA')
    r, g, b, a = pic.split()  # rlottie rangni alfaga ko‘paytirib beradi
    px = pic.load()
    for y in range(size):
        for x in range(size):
            pr, pg, pb, pa = px[x, y]
            if 0 < pa < 255:
                px[x, y] = (min(255, pr * 255 // pa), min(255, pg * 255 // pa), min(255, pb * 255 // pa), pa)
    return pic


def font(weight, size):
    return ImageFont.truetype(f'{FONTS}{weight}.otf', size * K)


def hex_rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def background(w, h, stops):
    colors = [hex_rgb(c) for c in stops]
    small = Image.new('RGB', (90, 90 * h // w))
    px = small.load()
    for y in range(small.height):
        for x in range(small.width):
            t = min(1, x / small.width * .3 + y / small.height * .8)
            i, u = (0, t / .5) if t < .5 else (1, (t - .5) / .5)
            px[x, y] = tuple(round(a + (b - a) * u) for a, b in zip(colors[i], colors[i + 1]))
    return small.resize((w * K, h * K), Image.BICUBIC).convert('RGBA')


def layer(im, draw_fn):
    over = Image.new('RGBA', im.size, (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(over))
    im.alpha_composite(over)


def box(x0, y0, x1, y1):
    return (round(x0 * K), round(y0 * K), round(x1 * K), round(y1 * K))


def decorations(im, w, h, seed):
    rnd = random.Random(seed)

    def draw(d):
        # yumshoq doiralar va halqalar
        for cx, cy, r, a in ((.93, .08, 170, 28), (.02, .34, 110, 22), (.98, .72, 130, 20), (.08, .93, 190, 24)):
            d.ellipse(box(cx * w - r, cy * h - r, cx * w + r, cy * h + r), fill=(255, 255, 255, a))
            d.ellipse(box(cx * w - r - 34, cy * h - r - 34, cx * w + r + 34, cy * h + r + 34),
                      outline=(255, 255, 255, a), width=3 * K)
        # yulduzchalar va nuqtalar
        for _ in range(int(w * h / 17000)):
            x, y, a = rnd.uniform(20, w - 20), rnd.uniform(20, h - 20), rnd.randint(60, 190)
            r = rnd.choice((3, 3, 4, 9, 13))
            if r < 8:
                d.ellipse(box(x - r, y - r, x + r, y + r), fill=(255, 255, 255, a))
            else:
                pts = []
                for i in range(8):
                    rad, ang = (r if i % 2 == 0 else r * .28), i * math.pi / 4
                    pts.append(((x + rad * math.sin(ang)) * K, (y - rad * math.cos(ang)) * K))
                d.polygon(pts, fill=(255, 255, 255, a))
    layer(im, draw)


def sticker(im, pic_of, ch, cx, cy, size, angle):
    """Oq doira ustidagi emoji."""
    tile = Image.new('RGBA', (size * K, size * K), (0, 0, 0, 0))
    ImageDraw.Draw(tile).ellipse((0, 0, size * K - 1, size * K - 1), fill=(255, 255, 255, 250))
    pic = pic_of(ch, round(size * .74) * K)
    tile.alpha_composite(pic, ((tile.width - pic.width) // 2, (tile.height - pic.height) // 2))
    tile = tile.rotate(angle, Image.BICUBIC, expand=True)
    im.alpha_composite(tile, (round(cx * K - tile.width / 2), round(cy * K - tile.height / 2)))


def wrap(d, text, f, width):
    lines = ['']
    for word in text.split():
        probe = (lines[-1] + ' ' + word).strip()
        if d.textlength(probe, font=f) <= width * K:
            lines[-1] = probe
        else:
            lines.append(word)
    return lines


def pill(d, cx, cy, text, f, fill, color, pad=30, height=64):
    half = d.textlength(text, font=f) / K / 2 + pad
    d.rounded_rectangle(box(cx - half, cy - height / 2, cx + half, cy + height / 2), height / 2 * K, fill=fill)
    d.text((cx * K, cy * K), text, font=f, fill=color, anchor='mm')


def card(w, h, text, theme, logo, pic_of, story, seed, hint=None):
    stops, accent, marks = THEMES[theme]
    accent = hex_rgb(accent)
    im = background(w, h, stops)
    decorations(im, w, h, seed)
    cx = w / 2

    probe = ImageDraw.Draw(im)
    size = 68
    while True:
        f = font('ExtraBold', size)
        lines = wrap(probe, text, f, w - 290)
        if len(lines) <= 3 or size <= 50:
            break
        size -= 4
    line_h = size * 1.3
    bubble_h = 150 + len(lines) * line_h
    total = 260 + bubble_h + 170 + (150 if story else 0) + 98
    top = (h - total) / 2

    # logo
    def ring(d):
        d.ellipse(box(cx - 112, top - 17, cx + 112, top + 207), outline=(255, 255, 255, 90), width=4 * K)
        d.ellipse(box(cx - 96, top - 1, cx + 96, top + 191), fill=(255, 255, 255, 255))
    layer(im, ring)
    mask = Image.new('L', (176 * K, 176 * K), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, 176 * K - 1, 176 * K - 1), fill=255)
    im.paste(logo.resize(mask.size, Image.LANCZOS), box(cx - 88, top + 7, 0, 0)[:2], mask)

    # savol pufagi
    y0 = top + 260
    y1 = y0 + bubble_h
    layer(im, lambda d: d.rounded_rectangle(box(70, y0 + 16, w - 70, y1 + 16), 64 * K, fill=(20, 5, 50, 60)))

    def bubble(d):
        d.rounded_rectangle(box(70, y0, w - 70, y1), 64 * K, fill=(255, 255, 255, 255))
        d.polygon([(150 * K, (y1 - 4) * K), (230 * K, (y1 - 4) * K), (132 * K, (y1 + 56) * K)], fill=(255, 255, 255, 255))
        pill(d, cx, y0, 'ANONIM SAVOL', font('ExtraBold', 26), accent + (255,), (255, 255, 255), 34, 62)
        for i, line in enumerate(lines):
            d.text((cx * K, (y0 + 92 + line_h / 2 + i * line_h) * K), line, font=f, fill=INK, anchor='mm')
    layer(im, bubble)

    # javob yozish maydoni
    fy = y1 + 46 + 52 + 20

    def field(d):
        d.rounded_rectangle(box(150, fy - 52, w - 90, fy + 52), 52 * K, fill=(255, 255, 255, 46),
                            outline=(255, 255, 255, 150), width=3 * K)
        d.text((196 * K, fy * K), 'Javobingizni yozing…', font=font('SemiBold', 30), fill=(255, 255, 255, 235), anchor='lm')
        sx = w - 142
        d.ellipse(box(sx - 40, fy - 40, sx + 40, fy + 40), fill=(255, 255, 255, 255))
        d.line([(sx * K, (fy + 17) * K), (sx * K, (fy - 16) * K)], fill=accent, width=8 * K)
        d.line([((sx - 16) * K, (fy - 2) * K), (sx * K, (fy - 18) * K), ((sx + 16) * K, (fy - 2) * K)],
               fill=accent, width=8 * K, joint='curve')
    layer(im, field)
    y = fy + 52

    if story:
        def arrows(d):
            d.text((cx * K, (y + 72) * K), hint, font=font('ExtraBold', 40), fill=(255, 255, 255), anchor='mm')
            for i, a in enumerate((255, 150)):
                ay = y + 118 + i * 30
                d.line([((cx - 26) * K, ay * K), (cx * K, (ay + 24) * K), ((cx + 26) * K, ay * K)],
                       fill=(255, 255, 255, a), width=9 * K, joint='curve')
        layer(im, arrows)
        y += 150

    layer(im, lambda d: pill(d, cx, y + 64, '@Anonimsuhbatlar_robot', font('Bold', 28),
                             (255, 255, 255, 235), stops[2], 36, 68))

    # emoji bezaklar
    for ch, sx, sy, s, ang in (
        (marks[0], 118, y0 - 58, 124, 14),
        (marks[1], w - 112, y0 - 74, 108, -12),
        (marks[2], w - 82, y1 - 6, 98, 12),
        (marks[3], 108, top + 62, 86, -16),
    ):
        sticker(im, pic_of, ch, sx, sy, s, ang)

    return im.resize((w, h), Image.LANCZOS).convert('RGB')


def main():
    questions, group_of = read_js()
    logo, emoji = assets()
    cache = {}

    def pic_of(ch, size):
        if (ch, size) not in cache:
            cache[ch, size] = emoji_image(emoji, ch, size)
        return cache[ch, size]

    for folder in ('c', 's', 'p'):
        (ROOT / 'miniapp' / folder).mkdir(parents=True, exist_ok=True)
    texts = ['Savolimga anonim javob bering'] + questions
    for i, text in enumerate(texts):
        theme = group_of.get(i, 0)
        for folder, w, h, story, q in (('c', 800, 1000, False, 85), ('s', 900, 1600, True, 82), ('p', 900, 1600, True, 82)):
            im = card(w, h, text, theme, logo, pic_of, story, i * 7 + (1 if story else 0),
                      'Havola profilimda' if folder == 'p' else 'Havola pastda')
            if story:  # istoriya o‘lchami
                im = im.resize((1080, 1920), Image.LANCZOS)
            im.save(ROOT / 'miniapp' / folder / f'{i}.jpg', 'JPEG', quality=q, optimize=True, progressive=True)
    total = sum(p.stat().st_size for p in (ROOT / 'miniapp').rglob('*.jpg'))
    print(len(texts), 'ta savol, uch xil rasm;', total // 1024, 'KB')


if __name__ == '__main__':
    main()
