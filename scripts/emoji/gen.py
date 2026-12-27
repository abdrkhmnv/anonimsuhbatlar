"""Anonim Suhbatlar uchun animatsiyali premium emojilar (TGS) va logo.

Ishga tushirish: python3 scripts/emoji/gen.py  (pip install rlottie-python pillow)
Natija: tgcloud/lib/emoji_assets.js va (argument berilsa) ko'rik rasmlari.
"""
import base64, gzip, io, json, math, pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
F = 120  # 2 soniya, 60 fps

VIOLET, INDIGO, CYAN = '#8B5CF6', '#5B4BE8', '#22D3EE'
GREEN, GREEN2 = '#34D399', '#059669'
RED, RED2 = '#FB7185', '#E11D48'
GOLD, ORANGE = '#FDE047', '#F59E0B'
WHITE, INK, PAPER, SHADE = '#FFFFFF', '#2A2150', '#EEF0FF', '#B9B4F0'


def rgb(h):
    return [round(int(h[i:i + 2], 16) / 255, 4) for i in (1, 3, 5)] + [1]


# ---------- shakllar ----------
def static(v):
    return {'a': 0, 'k': v}


def anim(frames, ease=0.45):
    """frames: [(t, qiymat)]"""
    out = []
    for i, (t, v) in enumerate(frames):
        v = v if isinstance(v, (list, dict)) else [v]
        k = {'t': t, 's': [v] if isinstance(v, dict) else v}
        if i < len(frames) - 1:
            k['o'] = {'x': [ease], 'y': [0]}
            k['i'] = {'x': [1 - ease], 'y': [1]}
        out.append(k)
    return {'a': 1, 'k': out}


def ell(x, y, w, h=None):
    return {'ty': 'el', 'p': static([x, y]), 's': static([w, h or w]), 'd': 1}


def rect(x, y, w, h, r=0):
    return {'ty': 'rc', 'p': static([x, y]), 's': static([w, h]), 'r': static(r), 'd': 1}


def bez(pts, closed=True, tan=None):
    n = len(pts)
    i = [[0, 0] for _ in range(n)]
    o = [[0, 0] for _ in range(n)]
    for idx, (tin, tout) in (tan or {}).items():
        i[idx], o[idx] = list(tin), list(tout)
    return {'c': closed, 'v': [list(p) for p in pts], 'i': i, 'o': o}


def path(pts, closed=True, tan=None):
    return {'ty': 'sh', 'ks': static(bez(pts, closed, tan))}


def morph(frames):
    return {'ty': 'sh', 'ks': anim(frames)}


def smooth(pts, closed=True, k=0.18):
    """Nuqtalardan silliq (Catmull-Rom) kontur."""
    n = len(pts)
    tan = {}
    for j in range(n):
        if not closed and j in (0, n - 1):
            continue
        a, b = pts[j - 1], pts[(j + 1) % n]
        d = ((b[0] - a[0]) * k, (b[1] - a[1]) * k)
        tan[j] = ((-d[0], -d[1]), d)
    return path(pts, closed, tan)


def fill(c, op=100):
    return {'ty': 'fl', 'c': static(rgb(c)), 'o': static(op), 'r': 1}


def grad(c1, c2, p1=(120, 80), p2=(390, 440)):
    stops = [0] + rgb(c1)[:3] + [1] + rgb(c2)[:3]
    return {'ty': 'gf', 't': 1, 'o': static(100), 'r': 1, 'g': {'p': 2, 'k': static(stops)},
            's': static(list(p1)), 'e': static(list(p2))}


def stroke(c, w, op=100):
    return {'ty': 'st', 'c': static(rgb(c)), 'w': static(w), 'o': static(op), 'lc': 2, 'lj': 2}


def trim(end, start=0):
    return {'ty': 'tm', 's': start if isinstance(start, dict) else static(start),
            'e': end if isinstance(end, dict) else static(end), 'o': static(0), 'm': 1}


def grp(*items):
    tr = {'ty': 'tr', 'p': static([0, 0]), 'a': static([0, 0]), 's': static([100, 100]),
          'r': static(0), 'o': static(100)}
    return {'ty': 'gr', 'it': list(items) + [tr]}


def layer(*shapes, pivot=(256, 256), p=None, s=None, r=None, o=None):
    ks = {
        'a': static([pivot[0], pivot[1], 0]),
        'p': p or static([pivot[0], pivot[1], 0]),
        's': s or static([100, 100, 100]),
        'r': r or static(0),
        'o': o or static(100),
    }
    shapes = list(shapes)
    if shapes and shapes[0]['ty'] != 'gr':
        shapes = [grp(*shapes)]
    return {'ty': 4, 'ddd': 0, 'sr': 1, 'ks': ks, 'shapes': shapes, 'ip': 0, 'op': F, 'st': 0, 'bm': 0}


# ---------- harakatlar ----------
def pulse(a=100, b=112, times=1):
    step = F // (times * 2)
    return anim([(i * step, [a, a, 100] if i % 2 == 0 else [b, b, 100]) for i in range(times * 2 + 1)])


def wiggle(deg=10):
    return anim([(0, 0), (15, -deg), (35, deg), (55, -deg * .6), (72, deg * .3), (90, 0), (F, 0)])


def move(pivot, dx=0, dy=0, times=1):
    x, y = pivot
    step = F // (times * 2)
    return anim([(i * step, [x, y, 0] if i % 2 == 0 else [x + dx, y + dy, 0]) for i in range(times * 2 + 1)])


def shake(pivot, d=16):
    x, y = pivot
    return anim([(t, [x + v, y, 0]) for t, v in ((0, 0), (12, -d), (26, d), (40, -d * .7), (54, d * .4), (68, 0), (F, 0))])


def spin(turns=1):
    return anim([(0, 0), (F, 360 * turns)], ease=0.35)


def draw(t0=8, t1=45, out=104):
    return anim([(0, 0), (t0, 0), (t1, 100), (out, 100), (F, 100)])


def arc(cx, cy, rad, a0, a1, n=5):
    """a0..a1 gradusli yoy (soat mili bo'yicha, 0 = o'ngda)."""
    step = math.radians(a1 - a0) / (n - 1)
    k = 4 / 3 * math.tan(step / 4) * rad
    pts, tan = [], {}
    for j in range(n):
        a = math.radians(a0) + step * j
        pts.append((cx + rad * math.cos(a), cy + rad * math.sin(a)))
        t = (-math.sin(a) * k, math.cos(a) * k)
        tan[j] = ((-t[0], -t[1]), t)
    return path(pts, False, tan)


def head(cx, cy, rad, a, size, color, sweep=1):
    """Yoy uchidagi uchburchak."""
    t = math.radians(a)
    px, py = cx + rad * math.cos(t), cy + rad * math.sin(t)
    tx, ty = -math.sin(t) * sweep, math.cos(t) * sweep
    nx, ny = math.cos(t), math.sin(t)
    pts = [(px + tx * size, py + ty * size), (px + nx * size * .8, py + ny * size * .8),
           (px - nx * size * .8, py - ny * size * .8)]
    return grp(path(pts), stroke(color, 18), fill(color))


def star_pts(cx, cy, R, r, n=5, rot=-90):
    pts = []
    for j in range(n * 2):
        a = math.radians(rot + j * 180 / n)
        rad = R if j % 2 == 0 else r
        pts.append((cx + rad * math.cos(a), cy + rad * math.sin(a)))
    return pts


def badge(c1, c2, r=110):
    return grp(rect(256, 256, 420, 420, r), grad(c1, c2))


def disc(c1, c2):
    return grp(ell(256, 256, 430), grad(c1, c2))


def line(pts, color, w):
    return grp(path(pts, False), stroke(color, w))


# ---------- emojilar ----------
E = []


def emoji(ch):
    def reg(fn):
        E.append((ch, fn))
        return fn
    return reg


@emoji('✅')
def _ok():
    return [layer(path([(150, 265), (225, 340), (370, 180)], False), trim(draw()), stroke(WHITE, 56)),
            layer(badge(GREEN, GREEN2), s=pulse(96, 104))]


@emoji('⚠️')
def _warn():
    tri = smooth([(256, 56), (282, 70), (466, 400), (444, 438), (256, 440), (68, 438), (46, 400), (230, 70)], True, .06)
    p = (256, 300)
    return [layer(grp(rect(256, 236, 50, 130, 25), fill(INK)), grp(ell(256, 368, 58), fill(INK)), pivot=p, p=shake(p)),
            layer(tri, grad(GOLD, ORANGE), pivot=p, p=shake(p))]


@emoji('⛔')
def _noentry():
    return [layer(rect(256, 256, 270, 80, 20), fill(WHITE), s=pulse(100, 86, 2)),
            layer(disc(RED, RED2), s=pulse(96, 104))]


@emoji('❌')
def _x():
    return [layer(grp(path([(140, 140), (372, 372)], False), path([(372, 140), (140, 372)], False), stroke(RED2, 92)),
                  s=anim([(0, [100, 100, 100]), (20, [72, 72, 100]), (44, [112, 112, 100]), (64, [100, 100, 100]), (F, [100, 100, 100])]),
                  r=wiggle(12))]


@emoji('↩️')
def _back():
    p = (256, 256)
    shaft = path([(160, 196), (300, 196), (420, 300), (300, 404), (210, 404)], False,
                 {1: ((0, 0), (66, 0)), 2: ((0, -58), (0, 58)), 3: ((66, 0), (0, 0))})
    tip = grp(path([(70, 196), (190, 96), (190, 296)]), stroke(VIOLET, 30), fill(VIOLET))
    return [layer(tip, grp(shaft, stroke(VIOLET, 66)), pivot=p, p=move(p, dx=-34, times=2))]


@emoji('🚫')
def _ban():
    return [layer(grp(ell(256, 256, 350), path([(132, 132), (380, 380)], False), stroke(RED2, 66)),
                  r=wiggle(16), s=pulse(96, 104))]


@emoji('💬')
def _chat():
    dots = [layer(ell(x, 236, 56), fill(WHITE), pivot=(x, 236),
                  p=anim([(0, [x, 236, 0]), (d, [x, 236, 0]), (d + 14, [x, 196, 0]), (d + 30, [x, 236, 0]), (F, [x, 236, 0])]))
            for x, d in ((166, 6), (256, 20), (346, 34))]
    bubble = layer(grp(rect(256, 236, 420, 300, 130), path([(230, 376), (96, 450), (130, 340)]), grad(VIOLET, INDIGO)),
                   s=pulse(98, 102))
    return dots + [bubble]


@emoji('🔗')
def _link():
    def ring(cx, cy, color):
        return grp({'ty': 'rc', 'p': static([cx, cy]), 's': static([250, 140]), 'r': static(70), 'd': 1}, stroke(color, 52))
    a = layer(ring(186, 256, CYAN), pivot=(186, 256), p=move((186, 256), dx=-22, times=2))
    b = layer(ring(326, 256, VIOLET), pivot=(326, 256), p=move((326, 256), dx=22, times=2))
    return [layer_rot(b, -45), layer_rot(a, -45)]


def layer_rot(lay, deg, center=(256, 256)):
    """Butun qatlamni markaz atrofida burish: shakllarni guruh transformi bilan o'raymiz."""
    tr = {'ty': 'tr', 'p': static(list(center)), 'a': static(list(center)), 's': static([100, 100]),
          'r': static(deg), 'o': static(100)}
    lay['shapes'] = [{'ty': 'gr', 'it': lay['shapes'] + [tr]}]
    return lay


@emoji('⭐')
def _star():
    return [layer(smooth(star_pts(256, 268, 232, 112), True, .03), grad(GOLD, ORANGE), pivot=(256, 268),
                  s=pulse(92, 108), r=wiggle(14))]


@emoji('🚩')
def _flag():
    def cloth(a, b):
        return bez([(150, 80), (270, 80 + a), (430, 100 + b), (430, 260 + b), (270, 240 + a), (150, 250)], True,
                   {0: ((0, 0), (40, a)), 1: ((-40, 0), (60, 0)), 2: ((-50, -b), (0, 0)),
                    3: ((0, 0), (-50, -b)), 4: ((60, 0), (-40, 0)), 5: ((40, a), (0, 0))})
    flag = {'ty': 'sh', 'ks': anim([(0, cloth(-26, 30)), (30, cloth(30, -24)), (60, cloth(-26, 30)),
                                    (90, cloth(30, -24)), (F, cloth(-26, 30))])}
    return [layer(rect(130, 262, 40, 410, 20), fill(SHADE)), layer(flag, grad(RED, RED2))]


@emoji('💎')
def _gem():
    body = grp(path([(150, 90), (362, 90), (462, 200), (256, 446), (50, 200)]), stroke(CYAN, 14), grad('#67E8F9', INDIGO))
    facets = grp(path([(50, 200), (462, 200)], False), path([(150, 90), (190, 200), (256, 446), (322, 200), (362, 90)], False),
                 path([(190, 200), (256, 90), (322, 200)], False), stroke(WHITE, 12, 70))
    spark = layer(path(star_pts(400, 110, 70, 18, 4)), fill(WHITE), pivot=(400, 110),
                  s=anim([(0, [0, 0, 100]), (24, [100, 100, 100]), (48, [0, 0, 100]), (F, [0, 0, 100])]), r=spin())
    return [spark, layer(facets, s=pulse(97, 103)), layer(body, s=pulse(97, 103))]


def megaphone(c1, c2):
    cone = smooth([(120, 200), (340, 84), (370, 100), (370, 372), (340, 388), (120, 290)], True, .04)
    return [grp(cone, grad(c1, c2)), grp(rect(112, 245, 90, 116, 34), fill(SHADE)),
            grp(path([(150, 290), (178, 420), (228, 420), (210, 310)]), stroke(c2, 20), fill(c2))]


@emoji('📢')
def _loud():
    p = (200, 260)
    waves = [layer(arc(380, 236, rad, -40, 40), stroke(VIOLET, 30), pivot=(380, 236),
                   o=anim([(0, 0), (d, 0), (d + 14, 100), (d + 44, 0), (F, 0)])) for rad, d in ((56, 10), (104, 26))]
    return waves + [layer(*megaphone(VIOLET, INDIGO), pivot=p, r=wiggle(9))]


@emoji('📣')
def _cheer():
    p = (200, 260)
    rays = grp(path([(410, 140), (470, 100)], False), path([(420, 236), (466, 236)], False),
               path([(410, 332), (470, 372)], False), stroke(ORANGE, 32))
    return [layer(rays, pivot=(400, 236), s=pulse(70, 104, 2)),
            layer(*megaphone(GOLD, ORANGE), pivot=p, s=pulse(100, 92, 2), r=wiggle(8))]


@emoji('🔓')
def _unlock():
    sh = path([(160, 260), (160, 176), (256, 82), (352, 176), (352, 196)], False,
              {1: ((0, 0), (0, -53)), 2: ((-53, 0), (53, 0)), 3: ((0, -53), (0, 0))})
    lift = anim([(0, [256, 256, 0]), (20, [256, 256, 0]), (40, [256, 240, 0]), (90, [256, 240, 0]), (110, [256, 256, 0]), (F, [256, 256, 0])])
    return [layer(grp(ell(256, 330, 66), rect(256, 374, 30, 64, 14), fill(INK))),
            layer(rect(256, 350, 320, 230, 54), grad(GOLD, ORANGE)),
            layer(sh, stroke(SHADE, 50), p=lift)]


@emoji('▶️')
def _play():
    return [layer(grp(path([(200, 160), (370, 256), (200, 352)]), stroke(WHITE, 34), fill(WHITE)),
                  s=pulse(92, 112, 2)), layer(badge(VIOLET, INDIGO))]


@emoji('⏸')
def _pause():
    bars = [layer(rect(x, 256, 62, 200, 26), fill(WHITE), pivot=(x, 256),
                  s=anim([(0, [100, 100, 100]), (d, [100, 68, 100]), (d * 2, [100, 100, 100]), (F, [100, 100, 100])]))
            for x, d in ((206, 26), (308, 42))]
    return bars + [layer(badge('#94A3B8', '#475569'))]


def pencil():
    return [grp(path([(318, 96), (416, 194), (232, 378), (134, 280)]), grad(GOLD, ORANGE, (300, 100), (180, 340))),
            grp(path([(134, 280), (232, 378), (96, 416)]), fill('#FBD5A5')),
            grp(path([(111, 361), (151, 401), (96, 416)]), fill(INK)),
            grp(smooth([(350, 64), (378, 52), (460, 134), (448, 162), (416, 194), (318, 96)], True, .05), fill(RED))]


@emoji('✍️')
def _write():
    p = (96, 416)
    scribble = path([(96, 440), (170, 470), (250, 436), (330, 470), (430, 440)], False,
                    {1: ((-30, 0), (30, 0)), 2: ((-30, 0), (30, 0)), 3: ((-30, 0), (30, 0))})
    way = anim([(0, [96, 420, 0]), (20, [150, 440, 0]), (40, [200, 410, 0]), (60, [250, 440, 0]), (80, [276, 420, 0]), (F, [96, 420, 0])])
    return [layer(*pencil()[::-1], pivot=p, p=way, s=static([62, 62, 100])),
            layer(scribble, trim(anim([(0, 0), (80, 100), (F, 100)])), stroke(VIOLET, 30))]


@emoji('✏️')
def _pencil():
    return [layer(*pencil()[::-1], r=wiggle(16), s=pulse(96, 104))]


def hourglass(frame, sand):
    glass = smooth([(150, 96), (362, 96), (340, 176), (276, 256), (340, 336), (362, 416), (150, 416), (172, 336), (236, 256), (172, 176)], True, .07)
    caps = grp(rect(256, 80, 300, 52, 24), rect(256, 432, 300, 52, 24), fill(frame))
    top = morph([(0, bez([(190, 150), (322, 150), (262, 238), (250, 238)])), (100, bez([(240, 226), (272, 226), (262, 238), (250, 238)])),
                 (F, bez([(240, 226), (272, 226), (262, 238), (250, 238)]))])
    bottom = morph([(0, bez([(226, 396), (286, 396), (268, 388), (244, 388)])), (100, bez([(176, 396), (336, 396), (292, 318), (220, 318)])),
                    (F, bez([(176, 396), (336, 396), (292, 318), (220, 318)]))])
    stream = grp(path([(256, 236), (256, 390)], False), stroke(sand, 14))
    return [caps, grp(top, fill(sand)), grp(bottom, fill(sand)), stream, grp(glass, stroke(SHADE, 20), fill(PAPER))]


@emoji('⏳')
def _sand():
    return [layer(*hourglass(VIOLET, ORANGE), s=pulse(98, 102))]


@emoji('⌛')
def _sand2():
    return [layer(*hourglass(INDIGO, CYAN), r=anim([(0, 0), (96, 0), (F, 180)]))]


@emoji('🔍')
def _search():
    p = (256, 256)
    orbit = anim([(0, [256, 256, 0]), (30, [286, 236, 0]), (60, [276, 280, 0]), (90, [230, 270, 0]), (F, [256, 256, 0])])
    return [layer(grp(arc(214, 214, 80, 190, 260, 3), stroke(WHITE, 26)),
                  grp(ell(214, 214, 250), stroke(VIOLET, 52), fill('#A5F3FC')),
                  grp(path([(312, 312), (430, 430)], False), stroke(INDIGO, 74)), pivot=p, p=orbit)]


@emoji('⬅️')
def _left():
    p = (256, 256)
    arrow = grp(path([(390, 256), (150, 256)], False), path([(240, 156), (134, 256), (240, 356)], False), stroke(WHITE, 52))
    return [layer(arrow, pivot=p, p=move(p, dx=-36, times=2)), layer(badge(CYAN, INDIGO))]


def person(cx, cy, k, c1, c2):
    body = smooth([(cx - 120 * k, cy + 190 * k), (cx - 104 * k, cy + 80 * k), (cx, cy + 40 * k),
                   (cx + 104 * k, cy + 80 * k), (cx + 120 * k, cy + 190 * k)], True, .16)
    return [grp(ell(cx, cy - 70 * k, 160 * k), grad(c1, c2)), grp(body, grad(c1, c2))]


@emoji('👥')
def _people():
    front = layer(*person(200, 236, 1.12, VIOLET, INDIGO), pivot=(200, 300), p=move((200, 300), dy=-24, times=2))
    back = layer(*person(348, 206, .92, CYAN, '#2563EB'), pivot=(348, 260), p=move((348, 284), dy=-24, times=2))
    return [front, back]


@emoji('👤')
def _person():
    return [layer(*person(256, 230, 1.35, VIOLET, INDIGO), pivot=(256, 440), s=pulse(96, 104, 1))]


@emoji('🗑')
def _trash():
    lid = [grp(rect(256, 132, 340, 46, 22), fill(SHADE)), grp(rect(256, 92, 130, 52, 20), stroke(SHADE, 28))]
    body = grp(smooth([(128, 172), (384, 172), (362, 440), (338, 462), (174, 462), (150, 440)], True, .05), grad(VIOLET, INDIGO))
    ribs = grp(path([(204, 232), (212, 396)], False), path([(256, 232), (256, 396)], False), path([(308, 232), (300, 396)], False), stroke(WHITE, 28))
    open_ = anim([(0, 0), (22, -11), (60, -11), (82, 0), (F, 0)])
    return [layer(*lid, pivot=(96, 140), r=open_), layer(ribs), layer(body)]


@emoji('ℹ️')
def _info():
    p = (256, 256)
    return [layer(grp(ell(256, 156, 68), rect(256, 316, 64, 180, 30), fill(WHITE)), pivot=p, p=move(p, dy=-22, times=2)),
            layer(disc(CYAN, '#2563EB'))]


@emoji('♻️')
def _recycle():
    parts = []
    for base in (-90, 30, 150):
        parts.append(grp(arc(256, 270, 150, base + 8, base + 80, 4), stroke(GREEN2, 58)))
        parts.append(head(256, 270, 150, base + 82, 66, GREEN2))
    return [layer(*parts, pivot=(256, 270), r=spin())]


@emoji('🔄')
def _refresh():
    parts = []
    for base, color in ((0, VIOLET), (180, CYAN)):
        parts.append(grp(arc(256, 256, 160, base + 20, base + 140, 4), stroke(color, 60)))
        parts.append(head(256, 256, 160, base + 142, 68, color))
    return [layer(*parts, r=spin())]


def lines(x0, x1, ys, color, w=28):
    return [layer(path([(x0, y), (x1 if i != len(ys) - 1 else (x0 + x1) // 2, y)], False),
                  trim(anim([(0, 0), (10 + i * 16, 0), (34 + i * 16, 100), (F, 100)])), stroke(color, w))
            for i, y in enumerate(ys)]


@emoji('🧾')
def _receipt():
    zig = [(110, 46), (402, 46), (402, 460)] + [(402 - 36.5 * i, 460 - 40 * (i % 2)) for i in range(1, 9)]
    return lines(168, 344, (140, 214, 288, 350), VIOLET) + [layer(grp(path(zig), stroke(SHADE, 18), fill(PAPER)), s=pulse(98, 102))]


@emoji('📄')
def _doc():
    sheet = grp(path([(106, 44), (312, 44), (408, 140), (408, 468), (106, 468)]), stroke(SHADE, 20), fill(PAPER))
    fold = grp(path([(312, 44), (312, 140), (408, 140)]), stroke(SHADE, 20), fill(SHADE))
    return lines(164, 350, (200, 268, 336, 400), INDIGO) + [layer(fold, sheet)]


def envelope(c1, c2, y=270):
    return [grp(path([(96, y - 100), (256, y + 24), (416, y - 100)], False), stroke(WHITE, 30)),
            grp(rect(256, y, 384, 270, 44), grad(c1, c2))]


@emoji('📨')
def _incoming():
    p = (290, 270)
    fly = anim([(0, [190, 230, 0]), (36, [306, 278, 0]), (52, [286, 270, 0]), (96, [290, 270, 0]), (F, [340, 270, 0])])
    mail = layer(*envelope(VIOLET, INDIGO), pivot=p, p=fly, s=static([84, 84, 100]),
                 o=anim([(0, 0), (24, 100), (96, 100), (F, 0)]))
    trail = grp(path([(30, 200), (100, 200)], False), path([(20, 270), (80, 270)], False), path([(30, 340), (100, 340)], False), stroke(CYAN, 30))
    return [mail, layer(trail, o=anim([(0, 0), (20, 100), (50, 0), (F, 0)]))]


@emoji('✉️')
def _mail():
    p = (256, 270)
    return [layer(*envelope(CYAN, INDIGO), pivot=p, p=move(p, dy=-30), r=wiggle(7))]


def face():
    return grp(ell(256, 256, 440), grad(GOLD, ORANGE))


@emoji('😔')
def _sad():
    p = (256, 270)
    features = grp(arc(176, 226, 40, 20, 160, 3), arc(336, 226, 40, 20, 160, 3), arc(256, 400, 62, 235, 305, 3), stroke(INK, 24))
    return [layer(features, pivot=p, p=move(p, dy=30)), layer(face())]


@emoji('😅')
def _sweat():
    eyes = grp(arc(176, 220, 40, 200, 340, 3), arc(336, 220, 40, 200, 340, 3), stroke(INK, 24))
    mouth = grp(smooth([(150, 300), (256, 312), (362, 300), (320, 390), (256, 410), (192, 390)], True, .16), fill(INK))
    drop = smooth([(412, 56), (446, 118), (452, 152), (414, 178), (376, 152), (384, 118)], True, .14)
    return [layer(drop, grad('#BAE6FD', '#0EA5E9', (390, 70), (440, 180)), pivot=(414, 120),
                  p=anim([(0, [414, 110, 0]), (70, [414, 190, 0]), (F, [414, 110, 0])])),
            layer(mouth, s=pulse(96, 106, 2), pivot=(256, 350)), layer(eyes), layer(face())]


@emoji('➕')
def _plus():
    return [layer(grp(rect(256, 256, 320, 96, 40), rect(256, 256, 96, 320, 40), fill(WHITE)),
                  r=anim([(0, 0), (40, 90), (F, 90)])), layer(badge(GREEN, GREEN2), s=pulse(96, 104))]


def hand():
    # o'ngga ko'rsatayotgan qo'l
    c, edge = '#FCD9A8', '#E8A866'
    fingers = [rect(236, 296, 150, 62, 31), rect(226, 352, 136, 60, 30), rect(216, 404, 118, 56, 28)]
    return [grp(rect(324, 222, 270, 82, 41), stroke(edge, 14), fill(c)),
            *[grp(f, stroke(edge, 14), fill(c)) for f in fingers],
            grp(rect(170, 300, 170, 270, 70), stroke(edge, 14), fill(c)),
            grp(rect(66, 312, 80, 250, 30), grad(VIOLET, INDIGO))]


@emoji('👉')
def _right():
    p = (256, 288)
    return [layer(*hand(), pivot=p, p=move(p, dx=34, times=2))]


@emoji('👆')
def _up():
    p = (256, 256)
    lay = layer(*hand(), pivot=p, p=move(p, dy=-34, times=2))
    return [layer_rot(lay, -90, (246, 260))]


@emoji('📊')
def _chart():
    bars = []
    for x, h, c, d in ((136, 190, CYAN, 0), (256, 320, VIOLET, 12), (376, 250, GREEN, 24)):
        bars.append(layer(rect(x, 430 - h / 2, 88, h, 26), fill(c), pivot=(x, 430),
                          s=anim([(0, [100, 20, 100]), (d, [100, 20, 100]), (d + 30, [100, 108, 100]), (d + 44, [100, 100, 100]), (104, [100, 100, 100]), (F, [100, 20, 100])])))
    return bars + [layer(rect(256, 454, 392, 28, 14), fill(SHADE))]


@emoji('🟢')
def _dot():
    ring = layer(ell(256, 256, 300), stroke(GREEN, 30), s=anim([(0, [100, 100, 100]), (70, [150, 150, 100]), (F, [150, 150, 100])]),
                 o=anim([(0, 90), (70, 0), (F, 0)]))
    return [layer(ell(256, 256, 300), grad(GREEN, GREEN2), s=pulse(92, 102, 2)), ring]


@emoji('🎉')
def _party():
    cone = grp(path([(52, 462), (190, 174), (338, 322)]), stroke(VIOLET, 22), grad(VIOLET, INDIGO))
    stripes = grp(path([(142, 276), (236, 370)], False), path([(100, 364), (148, 412)], False), stroke(GOLD, 24))
    bits = []
    for (x, y), c, d in (((292, 70), RED, 0), ((410, 110), CYAN, 6), ((446, 232), GOLD, 12), ((362, 196), GREEN, 3),
                         ((250, 128), ORANGE, 9), ((402, 316), VIOLET, 15)):
        bits.append(layer(rect(x, y, 46, 46, 12), fill(c), pivot=(x, y),
                          p=anim([(0, [256, 250, 0]), (d, [256, 250, 0]), (d + 36, [x, y, 0]), (F, [x, y + 46, 0])]),
                          s=anim([(0, [20, 20, 100]), (d + 36, [110, 110, 100]), (100, [100, 100, 100]), (F, [0, 0, 100])]), r=spin()))
    return bits + [layer(stripes, cone, pivot=(52, 462), r=wiggle(6))]


@emoji('👁')
def _eye():
    almond = path([(40, 256), (256, 116), (472, 256), (256, 396)], True,
                  {0: ((30, 40), (30, -46)), 1: ((-110, 0), (110, 0)), 2: ((-30, -46), (-30, 40)), 3: ((110, 0), (-110, 0))})
    blink = anim([(0, [100, 100, 100]), (50, [100, 100, 100]), (60, [100, 8, 100]), (70, [100, 100, 100]), (F, [100, 100, 100])])
    look = anim([(0, [256, 256, 0]), (20, [222, 256, 0]), (45, [222, 256, 0]), (80, [290, 256, 0]), (105, [290, 256, 0]), (F, [256, 256, 0])])
    pupil = layer(grp(ell(280, 230, 38), fill(WHITE)), grp(ell(256, 256, 84), fill(INK)), grp(ell(256, 256, 164), grad(CYAN, INDIGO)), p=look, s=blink)
    return [pupil, layer(almond, stroke(VIOLET, 30), fill(PAPER), s=blink)]


@emoji('🆕')
def _new():
    n = path([(92, 316), (92, 196), (166, 316), (166, 196)], False)
    e = [path([(278, 196), (214, 196), (214, 316), (278, 316)], False), path([(214, 256), (268, 256)], False)]
    w = path([(316, 196), (342, 316), (376, 228), (410, 316), (436, 196)], False)
    return [layer(n, *e, w, stroke(WHITE, 30), s=pulse(94, 108, 2)), layer(badge(CYAN, INDIGO))]


@emoji('🔥')
def _fire():
    def flame(a, b, k=1.0):
        pts = [(256 + a, 40 + 200 * (1 - k)), (354, 180 + 120 * (1 - k)), (256 + 156 * k, 318), (256, 468), (256 - 156 * k, 318), (156 + b * .3, 200 + 120 * (1 - k))]
        tan = {0: ((-30, 50), (20, 56)), 1: ((-46, -30), (34 + b, 24)), 2: ((0, -70), (0, 86 * k)),
               3: ((100 * k, 0), (-100 * k, 0)), 4: ((0, 86 * k), (0, -60)), 5: ((-20, 44), (60 + a, 10))}
        return bez(pts, True, tan)
    def flicker(k):
        return morph([(0, flame(10, 0, k)), (20, flame(-30, 16, k)), (40, flame(24, -10, k)), (60, flame(-14, -18, k)),
                      (80, flame(30, 12, k)), (100, flame(-26, 0, k)), (F, flame(10, 0, k))])
    inner = layer(flicker(.55), grad(GOLD, ORANGE, (256, 220), (256, 460)), s=static([100, 100, 100]))
    outer = layer(flicker(1.0), grad(ORANGE, RED2, (256, 80), (256, 460)))
    return [inner, outer]


@emoji('🕐')
def _clock():
    return [layer(path([(256, 256), (256, 130)], False), stroke(INK, 34), r=spin()),
            layer(path([(256, 256), (330, 256)], False), stroke(INK, 34)),
            layer(ell(256, 256, 50), fill(VIOLET)),
            layer(ell(256, 256, 388), stroke(VIOLET, 46), fill(PAPER), s=pulse(98, 102))]


# ---------- logo ----------
def logo_layers():
    mask = smooth([(112, 236), (150, 190), (218, 194), (256, 216), (294, 194), (362, 190), (400, 236), (372, 292), (312, 302), (256, 270), (200, 302), (140, 292)], True, .17)
    eyes = grp(ell(188, 242, 58, 40), ell(324, 242, 58, 40), fill(WHITE))
    bubble = grp(rect(256, 248, 372, 288, 128), path([(252, 386), (112, 438), (150, 348)]), fill(WHITE))
    return [layer(eyes), layer(mask, grad(INDIGO, '#2E1F7A', (130, 190), (390, 300))),
            layer(grp(ell(226, 344, 22), ell(256, 344, 22), ell(286, 344, 22), fill(SHADE))),
            layer(bubble),
            layer(rect(256, 256, 512, 512, 0), grad('#22D3EE', '#6D28D9', (40, 0), (470, 512)))]


def lottie(layers):
    for i, lay in enumerate(layers):
        lay['ind'] = i + 1
    return {'tgs': 1, 'v': '5.5.2', 'fr': 60, 'ip': 0, 'op': F, 'w': 512, 'h': 512, 'ddd': 0, 'assets': [], 'layers': layers}


def tgs(data):
    return gzip.compress(json.dumps(data, separators=(',', ':')).encode(), 9, mtime=0)


def main():
    from PIL import Image, ImageDraw
    from rlottie_python import LottieAnimation

    def frame(data, t, size):
        a = LottieAnimation.from_data(json.dumps(data))
        return a.render_pillow_frame(frame_num=t, width=size, height=size).convert('RGBA')

    built = [(ch, lottie(fn())) for ch, fn in E]
    packed = [(ch, tgs(d)) for ch, d in built]
    too_big = [ch for ch, b in packed if len(b) > 60000]
    assert not too_big, too_big

    big = frame(lottie(logo_layers()), 0, 1280).convert('RGB').resize((640, 640), Image.LANCZOS)
    buf = io.BytesIO()
    big.save(buf, 'JPEG', quality=90)

    b64 = lambda b: base64.b64encode(b).decode()
    js = ('// scripts/emoji/gen.py yaratadi — qo‘lda tahrirlamang.\n'
          '// Tartib muhim: to‘plamdagi i-stiker shu ro‘yxatdagi i-emojiga mos.\n'
          'export const EMOJI = [\n' + ''.join(f"  ['{ch}', '{b64(b)}'],\n" for ch, b in packed) + '];\n\n'
          f"export const LOGO_JPG = '{b64(buf.getvalue())}';\n")
    (ROOT / 'tgcloud/lib/emoji_assets.js').write_text(js)
    print(len(E), 'emoji,', sum(len(b) for _, b in packed) // 1024, 'KB; eng kattasi', max(len(b) for _, b in packed), 'B; fayl', len(js) // 1024, 'KB')

    if len(sys.argv) > 1:  # ko'rik: bir nechta kadr, och va to'q fonda
        out = pathlib.Path(sys.argv[1])
        out.mkdir(parents=True, exist_ok=True)
        big.save(out / 'logo.jpg', quality=92)
        for name, bg, t in (('light30', (255, 255, 255), 30), ('dark75', (23, 33, 43), 75), ('light0', (255, 255, 255), 0)):
            cols, cell = 8, 150
            sheet = Image.new('RGB', (cols * cell, math.ceil(len(built) / cols) * cell), bg)
            for i, (ch, d) in enumerate(built):
                im = frame(d, t, 128)
                sheet.paste(im, ((i % cols) * cell + 11, (i // cols) * cell + 11), im)
                ImageDraw.Draw(sheet).text(((i % cols) * cell + 4, (i // cols) * cell + 2), str(i), fill=(128, 128, 128))
            sheet.save(out / f'{name}.png')


if __name__ == '__main__':
    main()
