"""Kolleksion sovg'alarning rangli animatsiya bo'laklari (Lottie).

Ishga tushirish: python3 scripts/gifts/gen.py [ko'rik papkasi]
Natija: tgcloud/lib/gift_assets.js. Bot tayyor stikerni shu bo'laklardan o'zi yig'adi:
belgi + sovg'a + fon (tgcloud/lib/giftArt.js).
"""
import json, math, pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/emoji'))
from gen import (F, static, anim, ell, rect, bez, path, grp, layer, fill, grad, stroke,  # noqa: E402
                 rpoly, seg, star_pts, heart_path, rgb)

WHITE = '#FFFFFF'
INK = '#2A2150'


def beat(k=108):
    a, b = [100, 100, 100], [k, k, 100]
    return anim([(0, a), (15, b), (30, a), (45, b), (64, a), (F, a)])


def sway(deg=5):
    return anim([(0, 0), (30, -deg), (60, 0), (90, deg), (F, 0)])


def float_(x, y, dy=16):
    return anim([(0, [x, y, 0]), (60, [x, y - dy, 0]), (F, [x, y, 0])])


def poly(pts, *paint, r=8):
    return grp(rpoly(pts, r), *paint)


def blob(x, y, w, h, *paint):
    return grp(ell(x, y, w, h), *paint)


# ---------- sovg'alar ----------
def rose():
    pivot = (256, 440)
    red = lambda x, y, w, h, c1, c2: blob(x, y, w, h, grad(c1, c2, (x - w / 2, y - h / 2), (x + w / 2, y + h / 2)))
    swirl = grp(path([(228, 188), (262, 160), (296, 190), (262, 222), (240, 198)], False,
                     {0: ((0, 0), (0, -18)), 1: ((-22, 0), (22, 0)), 2: ((0, -22), (0, 22)), 3: ((22, 0), (-14, 0)),
                      4: ((0, 14), (0, 0))}), stroke('#8F0F2F', 12))
    head_ = layer(swirl, red(256, 194, 132, 108, '#FF6B81', '#D6184A'), red(212, 206, 128, 150, '#FB4D6D', '#B30F3D'),
                  red(300, 206, 128, 150, '#F43F5E', '#A50E38'), red(256, 184, 196, 172, '#FF8095', '#C2123F'),
                  red(256, 222, 214, 160, '#E11D48', '#8F0F2F'), pivot=pivot, r=sway(4))
    leaf = lambda pts, tan, c: grp(path(pts, True, tan), grad(c, '#15803D', (180, 320), (340, 420)))
    stem = layer(grp(path([(256, 270), (256, 456)], False), stroke('#16A34A', 18)),
                 leaf([(258, 388), (366, 326)], {0: ((0, 0), (18, -68)), 1: ((-72, -2), (-12, 70))}, '#4ADE80'),
                 leaf([(254, 416), (152, 362)], {0: ((0, 0), (-16, -62)), 1: ((68, -4), (12, 66))}, '#34D399'),
                 pivot=pivot, r=sway(4))
    return [head_, stem]


def letter():
    c = (256, 270)
    seal = layer(grp(heart_path(256, 290, .44), grad('#FF6B81', '#D6184A', (200, 250), (320, 340))), pivot=(256, 290), s=beat(118))
    flap = layer(poly([(106, 170), (406, 170), (256, 292)], grad('#FFFFFF', '#E4E0FF', (256, 170), (256, 292))),
                 grp(path([(114, 176), (256, 292), (398, 176)], False), stroke('#A9A2E8', 8)), pivot=c, p=float_(*c))
    body = layer(grp(path([(108, 366), (212, 272)], False), path([(404, 366), (300, 272)], False), stroke('#A9A2E8', 8)),
                 grp(rect(256, 268, 320, 220, 30), grad('#FDFCFF', '#D9D4FF', (100, 160), (412, 380))), pivot=c, p=float_(*c))
    wrap = seal
    wrap['ks']['p'] = float_(256, 290)
    return [wrap, flap, body]


def fox():
    pivot = (256, 420)
    orange = grad('#FFA63D', '#E85D04', (110, 110), (400, 420))
    eyes = layer(blob(198, 268, 30, 38, fill(INK)), blob(314, 268, 30, 38, fill(INK)), blob(204, 260, 10, 10, fill(WHITE)),
                 pivot=(256, 268), s=anim([(0, [100, 100, 100]), (52, [100, 100, 100]), (58, [100, 8, 100]),
                                          (66, [100, 100, 100]), (F, [100, 100, 100])]))
    eyes['shapes'][0]['it'] = eyes['shapes'][0]['it'][2:-1] + eyes['shapes'][0]['it'][:2] + eyes['shapes'][0]['it'][-1:]
    nose = layer(blob(256, 372, 52, 38, fill(INK)), pivot=(256, 372), s=beat(112))
    muzzle = layer(poly([(118, 286), (256, 352), (394, 286), (362, 362), (256, 428), (150, 362)],
                        grad('#FFFFFF', '#FFE8D1', (256, 290), (256, 430)), r=34), pivot=pivot, r=sway(3))
    face = layer(poly([(126, 116), (196, 170), (150, 214)], fill('#5B2A10')),
                 poly([(386, 116), (316, 170), (362, 214)], fill('#5B2A10')),
                 poly([(98, 74), (204, 160), (308, 160), (414, 74), (418, 280), (256, 436), (94, 280)], orange, r=34),
                 pivot=pivot, r=sway(3))
    for part in (eyes, nose):
        part['ks']['r'] = static(0)
    return [eyes, nose, muzzle, face]


def heart():
    c = (256, 256)
    facet = lambda pts, op: poly(pts, fill(WHITE, op), r=4)
    shine = layer(facet([(150, 196), (206, 160), (232, 216), (172, 236)], 75), pivot=c, s=beat(),
                  o=anim([(0, 100), (30, 35), (60, 100), (90, 35), (F, 100)]))
    cuts = layer(grp(path([(106, 232), (196, 232), (256, 184), (316, 232), (406, 232)], False),
                     path([(196, 232), (256, 410), (316, 232)], False), path([(196, 232), (316, 232)], False),
                     stroke(WHITE, 7, 60)),
                 facet([(196, 232), (316, 232), (256, 400)], 22), facet([(256, 184), (316, 232), (196, 232)], 40),
                 pivot=c, s=beat())
    body = layer(grp(heart_path(256, 250, 1.0), stroke(WHITE, 8, 80), grad('#67E8F9', '#A855F7', (110, 130), (380, 410))),
                 pivot=c, s=beat())
    return [shine, cuts, body]


def crown():
    pivot = (256, 390)
    jewel = lambda x, y, d, c: [blob(x - d * .14, y - d * .16, d * .28, d * .28, fill(WHITE, 85)), blob(x, y, d, d, fill(c))]
    jump = anim([(0, [256, 390, 0]), (20, [256, 362, 0]), (40, [256, 390, 0]), (F, [256, 390, 0])])
    tips = [j for args in ((104, 148, 40, '#F43F5E'), (256, 108, 50, '#22D3EE'), (408, 148, 40, '#A855F7')) for j in jewel(*args)]
    band = [j for args in ((170, 356, 38, '#22D3EE'), (256, 356, 50, '#F43F5E'), (342, 356, 38, '#22D3EE')) for j in jewel(*args)]
    gems = layer(*tips, *band, pivot=pivot, p=jump, r=sway(3))
    edge = lambda: stroke('#8A3F0A', 9)
    body = layer(poly([(92, 320), (420, 320), (420, 392), (92, 392)], edge(), grad('#FDE68A', '#D97706', (100, 320), (420, 392)), r=22),
                 poly([(112, 340), (102, 156), (186, 244), (256, 118), (326, 244), (410, 156), (400, 340)],
                      edge(), grad('#FFF3B0', '#F59E0B', (130, 130), (390, 340)), r=14),
                 pivot=pivot, p=jump, r=sway(3))
    return [gems, body]


GIFTS = {'rose': rose, 'letter': letter, 'fox': fox, 'heart': heart, 'crown': crown}

# ---------- belgilar: chetlarda miltillaydi ----------
SPOTS = [(84, 92, 1.0, 0), (430, 78, .75, 22), (446, 280, .9, 44), (66, 300, .7, 12), (112, 436, .8, 34), (408, 430, 1.0, 56)]


def twinkle(d):
    return anim([(0, [100, 100, 100]), (d, [100, 100, 100]), (d + 20, [45, 45, 100]), (d + 42, [112, 112, 100]),
                 (d + 58, [100, 100, 100]), (F, [100, 100, 100])])


def moon_path(x, y, k):
    pts = [(x + 8 * k, y - 30 * k), (x - 30 * k, y), (x + 8 * k, y + 30 * k), (x + 30 * k, y + 16 * k), (x, y)]
    tan = {0: ((0, 0), (-23 * k, 1 * k)), 1: ((0, -19 * k), (0, 19 * k)), 2: ((-23 * k, -1 * k), (11 * k, 0)),
           3: ((-8 * k, 9 * k), (-20 * k, 2 * k)), 4: ((0, 17 * k), (0, -17 * k))}
    tan[0] = ((20 * k, -1 * k), (-23 * k, 1 * k))
    return path(pts, True, tan)


SHAPES = {
    'star': (lambda x, y, k: rpoly(star_pts(x, y, 34 * k, 15 * k), 4), '#FFE066'),
    'heart': (lambda x, y, k: heart_path(x, y, .18 * k), '#FF7A93'),
    'spark': (lambda x, y, k: rpoly(star_pts(x, y, 36 * k, 10 * k, 4), 3), '#FFFFFF'),
    'moon': (moon_path, '#FFF2B3'),
}


def symbols(name):
    shape, color = SHAPES[name]
    return [layer(grp(shape(x, y, k), fill(color)), pivot=(x, y), s=twinkle(d)) for x, y, k, d in SPOTS]


# ---------- fonlar ----------
BACKGROUNDS = {
    'night': ('#3B4BA8', '#0F1440'),
    'emerald': ('#10B981', '#064E3B'),
    'dawn': ('#FDBA74', '#DB2777'),
    'violet': ('#A78BFA', '#4C1D95'),
    'gold': ('#FDE68A', '#B45309'),
}


def background(name):
    c1, c2 = BACKGROUNDS[name]
    glow = grp(ell(256, 250, 370), fill(WHITE, 12))
    card = grp(rect(256, 256, 496, 496, 112), grad(c1, c2, (60, 30), (440, 500)))
    return [layer(glow, card)]


def tidy(v):
    if isinstance(v, float):
        v = round(v, 2)
        return int(v) if v == int(v) else v
    if isinstance(v, list):
        return [tidy(x) for x in v]
    if isinstance(v, dict):
        return {k: tidy(x) for k, x in v.items()}
    return v


def lottie(layers):
    layers = [dict(lay, ind=i + 1) for i, lay in enumerate(layers)]
    return {'tgs': 1, 'v': '5.5.2', 'fr': 60, 'ip': 0, 'op': F, 'w': 512, 'h': 512, 'ddd': 0, 'assets': [], 'layers': layers}


def main():
    parts = {
        'OBJECTS': {k: tidy(fn()) for k, fn in GIFTS.items()},
        'SYMBOLS': {k: tidy(symbols(k)) for k in SHAPES},
        'BACKGROUNDS': {k: tidy(background(k)) for k in BACKGROUNDS},
    }
    dump = lambda v: json.dumps(v, separators=(',', ':'))
    js = '// scripts/gifts/gen.py yaratadi — qo‘lda tahrirlamang.\n' + ''.join(
        f'export const {name} = {dump(value)};\n' for name, value in parts.items())
    (ROOT / 'tgcloud/lib/gift_assets.js').write_text(js)
    biggest = max(len(dump(lottie(s + o + b))) for o in parts['OBJECTS'].values()
                  for s in parts['SYMBOLS'].values() for b in parts['BACKGROUNDS'].values())
    print('fayl', len(js) // 1024, 'KB; eng katta stiker', biggest, 'B')
    assert biggest < 60000

    if len(sys.argv) > 1:
        from PIL import Image
        from rlottie_python import LottieAnimation
        out = pathlib.Path(sys.argv[1])
        out.mkdir(parents=True, exist_ok=True)
        pairs = [('rose', 'heart', 'night'), ('letter', 'star', 'emerald'), ('fox', 'moon', 'dawn'),
                 ('heart', 'spark', 'violet'), ('crown', 'star', 'gold')]
        players = [LottieAnimation.from_data(dump(lottie(parts['SYMBOLS'][s] + parts['OBJECTS'][g] + parts['BACKGROUNDS'][b])))
                   for g, s, b in pairs]
        sheet = Image.new('RGB', (5 * 270 + 10, 3 * 270 + 10), 'white')
        for row, t in enumerate((0, 30, 60)):
            for i, a in enumerate(players):
                im = a.render_pillow_frame(frame_num=t, width=260, height=260).convert('RGBA')
                sheet.paste(im, (10 + i * 270, 10 + row * 270), im)
        sheet.save(out / 'gifts.png')


if __name__ == '__main__':
    main()
