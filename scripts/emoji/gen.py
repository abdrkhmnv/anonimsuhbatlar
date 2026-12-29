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


# ---------- emojilar: shakl va harakat ----------
# Avval bir xil qalinlikdagi chiziq bilan chiziladi, keyin neon() uni rangli neonga aylantiradi.
C = '#7C5CFF'  # bo'yalmaydigan joylar uchun zaxira rang
W = 36
E = []


def emoji(ch):
    def reg(fn):
        E.append((ch, fn))
        return fn
    return reg


def rpoly(pts, r=24, closed=True):
    """Burchaklari yumaloqlangan siniq chiziq."""
    n = len(pts)
    v, i, o = [], [], []
    for j, (x, y) in enumerate(pts):
        if not closed and j in (0, n - 1):
            v.append([x, y]); i.append([0, 0]); o.append([0, 0])
            continue
        ends = []
        for nx, ny in (pts[j - 1], pts[(j + 1) % n]):
            d = math.hypot(nx - x, ny - y)
            k = min(r, d / 2) / d
            ends.append((x + (nx - x) * k, y + (ny - y) * k))
        a, b = ends
        v += [list(a), list(b)]
        i += [[0, 0], [(x - b[0]) * .55, (y - b[1]) * .55]]
        o += [[(x - a[0]) * .55, (y - a[1]) * .55], [0, 0]]
    return {'ty': 'sh', 'ks': static({'c': closed, 'v': v, 'i': i, 'o': o})}


def seg(*pts, r=24):
    return rpoly(list(pts), r, False)


def circle(x=256, y=256, r=196):
    return ell(x, y, r * 2)


def pen(*shapes, w=W):
    return grp(*shapes, stroke(C, w))


def dot(x, y, r=24):
    return grp(ell(x, y, r * 2), fill(C))


# qisqa, bir martalik harakat, keyin tinch turadi
def nudge(pivot=(256, 256), dx=0, dy=0):
    x, y = pivot
    home, there = [x, y, 0], [x + dx, y + dy, 0]
    return anim([(0, home), (20, there), (40, home), (56, there), (76, home), (F, home)])


def pop(k=110):
    a, b = [100, 100, 100], [k, k, 100]
    return anim([(0, a), (18, b), (40, a), (F, a)])


def tilt(deg=10):
    return anim([(0, 0), (12, -deg), (30, deg), (46, -deg / 2), (60, 0), (F, 0)])


def turn(deg):
    return anim([(0, 0), (64, deg), (F, deg)], ease=0.6)


def reveal(t0=0, t1=42):
    """Chiziq o'zi chiziladi (ikonka qolgan vaqt to'liq ko'rinadi)."""
    return trim(anim([(0, 100), (t0 + 8, 100), (t0 + 9, 0), (t1 + 16, 100), (F, 100)]))


def stroke_in(path_, t0, t1, w=W, pivot=(256, 256)):
    return layer(grp(path_, reveal(t0, t1), stroke(C, w)), pivot=pivot)


@emoji('✅')
def _ok():
    return [stroke_in(seg((168, 262), (232, 326), (350, 196), r=14), 6, 36), layer(pen(circle()))]


@emoji('⚠️')
def _warn():
    p = (256, 270)
    return [layer(pen(seg((256, 200), (256, 298))), dot(256, 366), pivot=p, s=pop(118)),
            layer(pen(rpoly([(256, 58), (466, 432), (46, 432)], 46)), pivot=p, r=tilt(7))]


@emoji('⛔')
def _noentry():
    return [layer(pen(seg((160, 256), (352, 256)), w=44), s=anim([(0, [100, 100, 100]), (18, [50, 100, 100]), (40, [100, 100, 100]), (F, [100, 100, 100])])),
            layer(pen(circle()))]


@emoji('❌')
def _x():
    return [layer(pen(seg((136, 136), (376, 376)), seg((376, 136), (136, 376)), w=44), r=turn(90))]


@emoji('↩️')
def _back():
    p = (256, 256)
    hook = path([(96, 200), (312, 200), (416, 304), (312, 408), (200, 408)], False,
                {1: ((0, 0), (57, 0)), 2: ((0, -57), (0, 57)), 3: ((57, 0), (0, 0))})
    return [layer(pen(seg((190, 106), (96, 200), (190, 294), r=8), hook, w=40), pivot=p, p=nudge(p, dx=-34))]


@emoji('🚫')
def _ban():
    return [layer(pen(circle(), seg((118, 118), (394, 394))), r=tilt(16))]


@emoji('💬')
def _chat():
    bubble = rpoly([(64, 84), (448, 84), (448, 372), (206, 372), (112, 450), (118, 372), (64, 372)], 56)
    dots = [layer(dot(x, 228, 26), pivot=(x, 228),
                  p=anim([(0, [x, 228, 0]), (d, [x, 228, 0]), (d + 12, [x, 190, 0]), (d + 26, [x, 228, 0]), (F, [x, 228, 0])]))
            for x, d in ((168, 0), (256, 14), (344, 28))]
    return dots + [layer(pen(bubble))]


@emoji('🔗')
def _link():
    def half(x, side):
        u = path([(x, 170), (x + 86 * side, 170), (x + 172 * side, 256), (x + 86 * side, 342), (x, 342)], False,
                 {1: ((0, 0), (47 * side, 0)), 2: ((0, -47), (0, 47)), 3: ((47 * side, 0), (0, 0))})
        return layer_rot(layer(pen(u, w=40), p=nudge(dx=18 * side)), -45)
    middle = layer_rot(layer(pen(seg((188, 256), (324, 256)), w=40)), -45)
    return [middle, half(214, -1), half(298, 1)]


def layer_rot(lay, deg, center=(256, 256)):
    tr = {'ty': 'tr', 'p': static(list(center)), 'a': static(list(center)), 's': static([100, 100]),
          'r': static(deg), 'o': static(100)}
    lay['shapes'] = [{'ty': 'gr', 'it': lay['shapes'] + [tr]}]
    return lay


def star_pts(cx, cy, R, r, n=5, rot=-90):
    pts = []
    for j in range(n * 2):
        a = math.radians(rot + j * 180 / n)
        rad = R if j % 2 == 0 else r
        pts.append((cx + rad * math.cos(a), cy + rad * math.sin(a)))
    return pts


@emoji('⭐')
def _star():
    return [layer(pen(rpoly(star_pts(256, 268, 216, 104), 20)), pivot=(256, 268), r=turn(72), s=pop(108))]


@emoji('🚩')
def _flag():
    def cloth(k):
        return bez([(120, 96), (268, 108), (420, 96), (420, 292), (268, 304), (120, 292)], False,
                   {0: ((0, 0), (50, -30 * k)), 1: ((-50, 30 * k), (50, 30 * k)), 2: ((-50, -30 * k), (0, 0)),
                    3: ((0, 0), (-50, -30 * k)), 4: ((50, 30 * k), (-50, 30 * k)), 5: ((50, -30 * k), (0, 0))})
    wave = {'ty': 'sh', 'ks': anim([(0, cloth(1)), (30, cloth(-1)), (60, cloth(1)), (90, cloth(-1)), (F, cloth(1))])}
    return [layer(pen(seg((120, 62), (120, 456)))), layer(pen(wave))]


@emoji('💎')
def _gem():
    spark = layer(pen(seg((426, 34), (426, 98)), seg((394, 66), (458, 66)), w=22), pivot=(426, 66),
                  s=anim([(0, [0, 0, 100]), (22, [110, 110, 100]), (48, [0, 0, 100]), (F, [0, 0, 100])]))
    return [spark, layer(pen(rpoly([(146, 100), (366, 100), (456, 210), (256, 440), (56, 210)], 18),
                             seg((56, 210), (456, 210)), seg((192, 210), (256, 440), (320, 210), r=4), w=32), s=pop(108))]


def megaphone():
    return [rpoly([(104, 196), (206, 196), (376, 92), (376, 392), (206, 288), (104, 288)], 26),
            seg((150, 292), (180, 420), (244, 420), (218, 296), r=16)]


@emoji('📢')
def _loud():
    waves = [layer(pen(arc(384, 242, rad, -42, 42)), o=anim([(0, 100), (d, 100), (d + 8, 15), (d + 26, 100), (F, 100)]))
             for rad, d in ((50, 8), (96, 24))]
    return waves + [layer(pen(*megaphone()), pivot=(230, 250), r=tilt(6))]


@emoji('📣')
def _cheer():
    rays = pen(seg((408, 150), (456, 112)), seg((418, 242), (478, 242)), seg((408, 334), (456, 372)))
    return [layer(rays, pivot=(380, 242), s=anim([(0, [100, 100, 100]), (16, [80, 80, 100]), (34, [106, 106, 100]), (52, [100, 100, 100]), (F, [100, 100, 100])])),
            layer(pen(*megaphone()), pivot=(230, 250), s=pop(93))]


@emoji('🔓')
def _unlock():
    sh = path([(150, 236), (150, 162), (256, 58), (362, 162), (362, 176)], False,
              {1: ((0, 0), (0, -58)), 2: ((-58, 0), (58, 0)), 3: ((0, -58), (0, 0))})
    lift = anim([(0, [256, 256, 0]), (20, [256, 232, 0]), (70, [256, 232, 0]), (92, [256, 256, 0]), (F, [256, 256, 0])])
    return [layer(dot(256, 346, 34)), layer(pen(rect(256, 346, 336, 220, 52))), layer(pen(sh), p=lift)]


@emoji('▶️')
def _play():
    return [layer(pen(rpoly([(208, 162), (364, 256), (208, 350)], 22)), s=pop(116)), layer(pen(circle()))]


@emoji('⏸')
def _pause():
    bars = [layer(pen(seg((x, 180), (x, 332)), w=44), pivot=(x, 256),
                  s=anim([(0, [100, 100, 100]), (d, [100, 100, 100]), (d + 14, [100, 60, 100]), (d + 30, [100, 100, 100]), (F, [100, 100, 100])]))
            for x, d in ((208, 0), (304, 14))]
    return bars + [layer(pen(circle()))]


def pencil():
    return [rpoly([(96, 416), (118, 316), (344, 90), (436, 182), (210, 408)], 20), seg((296, 138), (388, 230))]


@emoji('✍️')
def _write():
    way = nudge((256, 256), dx=44)
    small = layer(pen(*pencil()), p=way, s=static([86, 86, 100]))
    wrap_up = layer_rot(small, 0)
    return [wrap_up, stroke_in(seg((96, 456), (416, 456)), 4, 70)]


@emoji('✏️')
def _pencil():
    return [layer(pen(*pencil()), pivot=(96, 416), r=tilt(9))]


def hourglass():
    glass = rpoly([(138, 70), (374, 70), (374, 150), (278, 256), (374, 362), (374, 442), (138, 442), (138, 362), (234, 256), (138, 150)], 34)
    return [seg((108, 70), (404, 70)), seg((108, 442), (404, 442)), glass]


@emoji('⏳')
def _sand():
    return [layer(pen(*hourglass(), w=32), grp(rpoly([(200, 398), (312, 398), (256, 338)], 12), fill(C)), r=turn(180), s=static([93, 93, 100]))]


@emoji('⌛')
def _sand2():
    drop = layer(dot(256, 300, 17), pivot=(256, 300),
                 p=anim([(0, [256, 290, 0]), (26, [256, 366, 0]), (27, [256, 290, 0]), (54, [256, 366, 0]), (55, [256, 290, 0]), (90, [256, 366, 0]), (F, [256, 366, 0])]))
    return [drop, layer(pen(*hourglass(), w=32), grp(rpoly([(188, 408), (324, 408), (256, 372)], 10), fill(C)))]


@emoji('🔍')
def _search():
    orbit = anim([(0, [256, 256, 0]), (20, [282, 238, 0]), (40, [268, 276, 0]), (60, [236, 260, 0]), (80, [256, 256, 0]), (F, [256, 256, 0])])
    return [layer(pen(circle(218, 218, 144)), pen(seg((326, 326), (438, 438)), w=44), p=orbit)]


@emoji('⬅️')
def _left():
    p = (256, 256)
    return [layer(pen(seg((426, 256), (94, 256)), seg((220, 130), (94, 256), (220, 382), r=8), w=42), pivot=p, p=nudge(p, dx=-36))]


def person(cx, k=1.0, dy=0):
    head_ = circle(cx, 160 + dy, 82 * k)
    body = path([(cx - 140 * k, 440), (cx, 304 + dy), (cx + 140 * k, 440)], False,
                {0: ((0, 0), (0, -76 * k)), 1: ((-78 * k, 0), (78 * k, 0)), 2: ((0, -76 * k), (0, 0))})
    return [head_, body]


@emoji('👥')
def _people():
    front = layer(pen(*person(196, 1.0)), pivot=(196, 300), p=nudge((196, 300), dy=-20))
    behind = layer(pen(circle(344, 152, 66), path([(372, 304), (470, 420)], False, {0: ((0, 0), (58, 4)), 1: ((-4, -66), (0, 0))})))
    return [front, behind]


@emoji('👤')
def _person():
    return [layer(pen(*person(256, 1.16)), pivot=(256, 440), s=pop(106))]


@emoji('🗑')
def _trash():
    lid = pen(seg((72, 130), (440, 130)), seg((192, 130), (192, 68), (320, 68), (320, 130), r=24))
    body = pen(seg((114, 134), (136, 448), (376, 448), (398, 134), r=40))
    ribs = pen(seg((214, 218), (214, 364)), seg((298, 218), (298, 364)))
    lift = anim([(0, [256, 256, 0]), (18, [256, 224, 0]), (44, [256, 224, 0]), (62, [256, 256, 0]), (F, [256, 256, 0])])
    return [layer(lid, p=lift), layer(ribs, body)]


@emoji('ℹ️')
def _info():
    p = (256, 256)
    return [layer(dot(256, 162, 28), pivot=p, p=nudge(p, dy=-22)), layer(pen(seg((256, 244), (256, 362)), w=44)),
            layer(pen(circle()))]


def cycle(n, rad, span, size, phase=0):
    """n ta aylanma strelka."""
    shapes = []
    for j in range(n):
        a0 = -90 + j * 360 / n + 14 + phase
        a1 = a0 + span
        shapes.append(arc(256, 256, rad, a0, a1, 4))
        t = math.radians(a1)
        px, py = 256 + rad * math.cos(t), 256 + rad * math.sin(t)
        tx, ty = -math.sin(t), math.cos(t)
        nx, ny = math.cos(t), math.sin(t)
        shapes.append(seg((px - tx * size + nx * size * .8, py - ty * size + ny * size * .8), (px, py),
                          (px - tx * size - nx * size * .8, py - ty * size - ny * size * .8), r=4))
    return shapes


@emoji('♻️')
def _recycle():
    return [layer(pen(*cycle(3, 176, 88, 52), w=34), r=turn(120))]


@emoji('🔄')
def _refresh():
    return [layer(pen(*cycle(2, 176, 142, 62, 90)), r=turn(180))]


def text_lines(x0, x1, ys):
    return [stroke_in(seg((x0, y), (x1 if k < len(ys) - 1 else (x0 + x1) // 2, y)), 6 + k * 14, 34 + k * 14, 30)
            for k, y in enumerate(ys)]


@emoji('🧾')
def _receipt():
    zig = [(108, 58), (404, 58), (404, 452), (355, 416), (306, 452), (256, 416), (206, 452), (157, 416), (108, 452)]
    return text_lines(178, 334, (154, 232, 310)) + [layer(pen(rpoly(zig, 12)))]


@emoji('📄')
def _doc():
    sheet = rpoly([(96, 52), (312, 52), (416, 156), (416, 460), (96, 460)], 36)
    return text_lines(176, 336, (220, 298, 376)) + [layer(pen(sheet, seg((306, 58), (306, 162), (410, 162), r=20)))]


def envelope(x0, x1, y0=116, y1=396):
    mid = (x0 + x1) / 2
    return [rpoly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], 46), seg((x0 + 16, y0 + 22), (mid, (y0 + y1) / 2 + 26), (x1 - 16, y0 + 22), r=28)]


@emoji('📨')
def _incoming():
    p = (290, 256)
    trail = pen(seg((34, 176), (90, 176)), seg((34, 256), (74, 256)), seg((34, 336), (90, 336)), w=30)
    return [layer(pen(*envelope(144, 456, 128, 384)), pivot=p, p=anim([(0, [p[0] - 40, p[1], 0]), (30, [p[0] + 14, p[1], 0]), (48, [p[0], p[1], 0]), (F, [p[0], p[1], 0])])),
            layer(trail, o=anim([(0, 100), (10, 0), (28, 100), (F, 100)]))]


@emoji('✉️')
def _mail():
    return [layer(pen(*envelope(56, 456)), r=tilt(9))]


@emoji('😔')
def _sad():
    p = (256, 256)
    features = pen(arc(184, 210, 34, 30, 150, 3), arc(328, 210, 34, 30, 150, 3), arc(256, 400, 66, 238, 302, 3), w=30)
    return [layer(features, pivot=p, p=anim([(0, [256, 256, 0]), (36, [256, 278, 0]), (80, [256, 278, 0]), (108, [256, 256, 0]), (F, [256, 256, 0])])),
            layer(pen(circle()))]


@emoji('😅')
def _sweat():
    eyes = pen(arc(178, 232, 34, 210, 330, 3), arc(322, 232, 34, 210, 330, 3), w=30)
    mouth = pen(path([(164, 300), (336, 300), (250, 384)], True, {0: ((8, 50), (0, 0)), 1: ((0, 0), (-8, 50)), 2: ((48, 0), (-48, 0))}), w=30)
    drop = smooth([(430, 24), (462, 80), (468, 108), (430, 134), (392, 108), (398, 80)], True, .14)
    fall = anim([(0, [430, 80, 0]), (60, [430, 132, 0]), (90, [430, 80, 0]), (F, [430, 80, 0])])
    face_ring = arc(246, 272, 188, -8, 282, 9)
    return [layer(pen(drop, w=28), pivot=(430, 80), p=fall), layer(mouth, pivot=(250, 330), s=pop(110)), layer(eyes), layer(pen(face_ring))]


@emoji('➕')
def _plus():
    return [layer(pen(seg((256, 160), (256, 352)), seg((160, 256), (352, 256)), w=44), r=turn(90)), layer(pen(circle()))]


def hand():
    outline = seg((286, 232), (462, 232), (462, 164), (208, 164), (112, 232), (112, 388), (188, 440), (296, 440), r=34)
    curled = [seg((262, 232), (348, 232), (348, 300), (262, 300), r=34), seg((262, 300), (332, 300), (332, 370), (262, 370), r=34),
              seg((262, 370), (312, 370), (312, 440), (262, 440), r=34)]
    return [outline, *curled]


@emoji('👉')
def _right():
    p = (256, 256)
    return [layer(pen(*hand(), w=30), pivot=p, p=nudge((p[0] - 26, p[1] - 44), dx=40))]


@emoji('👆')
def _up():
    p = (256, 256)
    lay = layer(pen(*hand(), w=30), pivot=p, p=nudge((p[0] - 46, p[1] + 31), dy=-30))
    return [layer_rot(lay, -90)]


@emoji('📊')
def _chart():
    bars = [layer(pen(seg((x, 386), (x, 386 - h)), w=58), pivot=(x, 386),
                  s=anim([(0, [100, 100, 100]), (d + 8, [100, 100, 100]), (d + 22, [100, 25, 100]), (d + 46, [100, 108, 100]), (d + 60, [100, 100, 100]), (F, [100, 100, 100])]))
            for x, h, d in ((136, 130, 0), (256, 290, 10), (376, 210, 20))]
    return bars + [layer(pen(seg((60, 458), (452, 458))))]


@emoji('🟢')
def _dot():
    wave = layer(pen(circle(256, 256, 150), w=24), s=anim([(0, [100, 100, 100]), (48, [142, 142, 100]), (F, [142, 142, 100])]),
                 o=anim([(0, 80), (48, 0), (F, 0)]))
    return [layer(dot(256, 256, 120), s=pop(90)), wave]


@emoji('🎉')
def _party():
    cone = pen(rpoly([(56, 456), (168, 196), (316, 344)], 26))
    bits = []
    for (x, y), (ex, ey), d in (((256, 156), (270, 62), 0), ((330, 190), (400, 112), 6), ((362, 266), (456, 254), 12)):
        bits.append(layer(pen(seg((x, y), (ex, ey))), pivot=(x, y),
                          s=anim([(0, [100, 100, 100]), (d, [0, 0, 100]), (d + 24, [112, 112, 100]), (d + 40, [100, 100, 100]), (F, [100, 100, 100])])))
    specks = layer(dot(378, 388, 22), dot(150, 92, 22), dot(442, 176, 22), o=anim([(0, 0), (24, 100), (F, 100)]))
    return bits + [specks, layer(cone, pivot=(56, 456), r=tilt(7))]


@emoji('👁')
def _eye():
    almond = path([(46, 256), (256, 106), (466, 256), (256, 406)], True,
                  {0: ((30, 44), (30, -52)), 1: ((-110, 0), (110, 0)), 2: ((-30, -52), (-30, 44)), 3: ((110, 0), (-110, 0))})
    blink = anim([(0, [100, 100, 100]), (44, [100, 100, 100]), (56, [100, 8, 100]), (68, [100, 100, 100]), (F, [100, 100, 100])])
    return [layer(pen(circle(256, 256, 62)), s=blink), layer(pen(almond), s=blink)]


@emoji('🆕')
def _new():
    letters = pen(seg((96, 312), (96, 200), (162, 312), (162, 200), r=6), seg((272, 200), (210, 200), (210, 312), (272, 312), r=6),
                  seg((210, 256), (260, 256)), seg((312, 200), (338, 312), (368, 232), (398, 312), (424, 200), r=6), w=26)
    return [layer(letters, s=pop(108)), layer(pen(rect(256, 256, 440, 260, 70), w=30))]


@emoji('🔥')
def _fire():
    def flame(a):
        pts = [(256 + a, 52), (408, 312), (256, 456), (104, 312), (170, 182), (214, 244)]
        tan = {0: ((-20, 40), (8 - a, 96)), 1: ((0, -100), (0, 84)), 2: ((88, 0), (-88, 0)), 3: ((0, 84), (0, -48)),
               4: ((-26, 34), (8, 26)), 5: ((-26, -2), (44 + a, -40))}
        return bez(pts, True, tan)
    body = morph([(0, flame(10)), (20, flame(-22)), (40, flame(20)), (60, flame(-14)), (80, flame(14)), (F, flame(10))])
    return [layer(pen(body))]


@emoji('🕐')
def _clock():
    return [layer(pen(seg((256, 256), (256, 130))), r=turn(360)), layer(pen(seg((256, 256), (342, 256)))), layer(pen(circle()))]


# ---------- kolleksion sovg'alar uchun (ro'yxat oxiriga qo'shiladi, tartib o'zgarmasin) ----------
def heart_path(cx, cy, k):
    pts = [(cx, cy - 50 * k), (cx + 100 * k, cy - 110 * k), (cx + 190 * k, cy - 20 * k), (cx, cy + 170 * k),
           (cx - 190 * k, cy - 20 * k), (cx - 100 * k, cy - 110 * k)]
    return path(pts, True, {
        0: ((20 * k, -36 * k), (-20 * k, -36 * k)), 1: ((-55 * k, 0), (52 * k, 0)), 2: ((0, -52 * k), (0, 70 * k)),
        3: ((95 * k, -70 * k), (-95 * k, -70 * k)), 4: ((0, 70 * k), (0, -52 * k)), 5: ((-52 * k, 0), (55 * k, 0))})


def beat(k=114):
    a, b = [100, 100, 100], [k, k, 100]
    return anim([(0, a), (14, b), (28, a), (42, b), (60, a), (F, a)])


@emoji('🎁')
def _gift():
    bow = [layer(pen(seg((256, 176), (170, 96), (150, 172), (256, 176), r=40), seg((256, 176), (342, 96), (362, 172), (256, 176), r=40), w=30),
                 pivot=(256, 176), s=pop(118))]
    return bow + [layer(pen(seg((256, 176), (256, 442), r=4), w=30)),
                  layer(pen(rect(256, 218, 384, 84, 26), rect(256, 351, 320, 182, 30)), pivot=(256, 442), r=tilt(6))]


@emoji('🌹')
def _rose():
    head_ = layer(pen(circle(256, 160, 104), seg((216, 150), (256, 188), (300, 146), r=40), seg((240, 112), (286, 124), (290, 160), r=30), w=30),
                  pivot=(256, 260), r=tilt(8))
    leaf = path([(256, 380), (360, 320), (256, 380)], False, {0: ((0, 0), (10, -60)), 1: ((-60, -6), (-10, 66)), 2: ((60, 6), (0, 0))})
    return [head_, layer(pen(seg((256, 268), (256, 464)), leaf, w=30))]


@emoji('💌')
def _loveletter():
    return [layer(grp(heart_path(256, 312, .42), fill(C)), pivot=(256, 312), s=beat(122)),
            layer(pen(rect(256, 268, 408, 296, 44), seg((76, 148), (256, 250), (436, 148), r=30), w=30))]


@emoji('🦊')
def _fox():
    face = rpoly([(70, 62), (180, 144), (332, 144), (442, 62), (430, 270), (256, 446), (82, 270)], 34)
    eyes = layer(dot(190, 256, 22), dot(322, 256, 22), pivot=(256, 256),
                 s=anim([(0, [100, 100, 100]), (40, [100, 100, 100]), (46, [100, 10, 100]), (52, [100, 100, 100]), (F, [100, 100, 100])]))
    return [eyes, layer(grp(ell(256, 374, 56, 42), fill(C))), layer(pen(face, w=30), r=tilt(6))]


@emoji('👑')
def _crown():
    body = rpoly([(80, 400), (60, 138), (168, 254), (256, 92), (344, 254), (452, 138), (432, 400)], 22)
    return [layer(pen(body, seg((92, 340), (420, 340), r=4), w=32), pivot=(256, 400), p=nudge((256, 400), dy=-26), r=tilt(5))]


@emoji('❤️')
def _heart():
    return [layer(pen(heart_path(256, 236, 1.05)), s=beat())]


def sparkle(cx, cy, R):
    return rpoly(star_pts(cx, cy, R, R * .34, 4), 10)


@emoji('✨')
def _sparkles():
    return [layer(pen(sparkle(x, y, r), w=26), pivot=(x, y),
                  s=anim([(0, [100, 100, 100]), (d, [100, 100, 100]), (d + 18, [45, 45, 100]), (d + 40, [100, 100, 100]), (F, [100, 100, 100])]))
            for x, y, r, d in ((210, 290, 170, 0), (396, 120, 88, 20), (404, 396, 62, 40))]


@emoji('🌙')
def _moon():
    moon = path([(300, 66), (100, 270), (300, 448), (440, 368), (250, 268)], True, {
        0: ((0, 0), (-118, 8)), 1: ((0, -118), (0, 112)), 2: ((-112, 0), (58, 0)),
        3: ((-32, 46), (-104, 8)), 4: ((0, 92), (0, -92))})
    return [layer(pen(moon), r=tilt(10))]


@emoji('📤')
def _outbox():
    p = (256, 200)
    return [layer(pen(seg((256, 316), (256, 74)), seg((166, 164), (256, 74), (346, 164), r=8), w=40), pivot=p, p=nudge(p, dy=-30)),
            layer(pen(seg((80, 312), (80, 440), (432, 440), (432, 312), r=44), w=40))]


# ---------- anketali tanishuv (ro'yxat oxiriga qo'shiladi, tartib o'zgarmaydi) ----------
@emoji('💞')
def _hearts():
    return [layer(pen(heart_path(184, 210, .86), w=30), pivot=(184, 230), s=beat(112)),
            layer(pen(heart_path(356, 350, .56), w=30), pivot=(356, 362), p=nudge((356, 362), dx=14, dy=14))]


@emoji('📍')
def _pin():
    drop_ = path([(256, 460), (100, 210), (256, 56), (412, 210)], True,
                 {0: ((40, -52), (-40, -52)), 1: ((0, 96), (0, -88)), 2: ((-88, 0), (88, 0)), 3: ((0, -88), (0, 96))})
    p = (256, 258)
    return [layer(pen(drop_, circle(256, 208, 52)), pivot=p, p=nudge(p, dy=-34))]


@emoji('🎂')
def _cake():
    body = pen(seg((76, 446), (76, 270), (436, 270), (436, 446), r=44), seg((48, 446), (464, 446)))
    wave = pen(seg((78, 340), (138, 376), (198, 340), (256, 376), (316, 340), (374, 376), (434, 340), r=26), w=26)
    candle = pen(seg((256, 262), (256, 176)))
    flame = layer(grp(ell(256, 100, 56, 84), fill(C)), pivot=(256, 140),
                  s=anim([(0, [100, 100, 100]), (18, [82, 118, 100]), (36, [108, 90, 100]), (56, [90, 112, 100]), (76, [100, 100, 100]), (F, [100, 100, 100])]))
    return [flame, layer(candle, wave, body)]


@emoji('👨')
def _man():
    return [layer(pen(seg((176, 150), (188, 82), (330, 74), (338, 150), r=40), w=30), pivot=(256, 300), p=nudge((256, 300), dy=-18)),
            layer(pen(*person(256, 1.16)), pivot=(256, 300), p=nudge((256, 300), dy=-18))]


@emoji('👩')
def _woman():
    hair = path([(132, 250), (140, 140), (256, 48), (372, 140), (380, 250)], False,
                {0: ((0, 0), (16, -34)), 1: ((0, 50), (0, -56)), 2: ((-66, 0), (66, 0)), 3: ((0, -56), (0, 50)), 4: ((-16, -34), (0, 0))})
    return [layer(pen(hair, w=30), pivot=(256, 300), p=nudge((256, 300), dy=-18)),
            layer(pen(*person(256, 1.16)), pivot=(256, 300), p=nudge((256, 300), dy=-18))]


@emoji('📝')
def _memo():
    page = pen(seg((330, 248), (330, 70), (82, 70), (82, 446), (330, 446), (330, 404), r=36))
    lines = pen(seg((150, 168), (264, 168)), seg((150, 254), (230, 254)), seg((150, 340), (204, 340)), w=28)
    pen_ = pen(rpoly([(408, 150), (466, 208), (322, 352), (246, 372), (266, 294)], 16), w=30)
    return [layer(pen_, p=nudge(dx=-22, dy=22)), layer(lines, page)]


@emoji('➡️')
def _rightarrow():
    p = (256, 256)
    return [layer(pen(seg((86, 256), (418, 256)), seg((292, 130), (418, 256), (292, 382), r=8), w=42), pivot=p, p=nudge(p, dx=36))]


@emoji('📷')
def _camera():
    case = pen(rpoly([(56, 140), (152, 140), (190, 82), (322, 82), (360, 140), (456, 140), (456, 428), (56, 428)], 40))
    lens = layer(pen(circle(256, 280, 82)), pivot=(256, 280),
                 s=anim([(0, [100, 100, 100]), (18, [66, 66, 100]), (32, [112, 112, 100]), (48, [100, 100, 100]), (F, [100, 100, 100])]))
    return [lens, layer(dot(394, 208, 22)), layer(case)]


@emoji('👀')
def _eyes():
    move = anim([(t, [256 + x, 256, 0]) for t, x in ((0, 0), (18, -26), (44, -26), (62, 26), (88, 26), (106, 0), (F, 0))])
    return [layer(dot(150, 290, 42), dot(362, 290, 42), p=move),
            layer(pen(ell(150, 256, 172, 280), w=32), pen(ell(362, 256, 172, 280), w=32))]


@emoji('🙈')
def _hidden():
    lid = path([(62, 222), (450, 222)], False, {0: ((0, 0), (96, 120)), 1: ((-96, 120), (0, 0))})
    lashes = pen(seg((106, 272), (68, 332)), seg((204, 312), (188, 384)), seg((308, 312), (324, 384)), seg((406, 272), (444, 332)), w=30)
    blink = anim([(0, [256, 256, 0]), (30, [256, 232, 0]), (52, [256, 256, 0]), (F, [256, 256, 0])])
    return [layer(pen(lid), lashes, p=blink)]


@emoji('⚙️')
def _gear():
    pts = []
    for j in range(8):
        for da, rad in ((-14, 214), (14, 214), (28, 160), (31, 160)):
            a = math.radians(j * 45 + da)
            pts.append((256 + rad * math.cos(a), 256 + rad * math.sin(a)))
    return [layer(pen(rpoly(pts, 18), circle(256, 256, 68), w=32), r=turn(90))]


@emoji('👎')
def _down():
    hand_ = pen(seg((70, 84), (146, 84), (146, 290), (70, 290), r=16),
                rpoly([(146, 100), (236, 76), (388, 82), (446, 122), (462, 256), (420, 300), (314, 300), (330, 396),
                       (292, 446), (246, 404), (206, 306), (146, 272)], 30), w=32)
    p = (256, 256)
    return [layer(hand_, pivot=p, p=nudge(p, dy=30))]


@emoji('🔁')
def _repeat():
    top = pen(seg((74, 300), (74, 150), (414, 150), r=72), seg((352, 84), (420, 150), (352, 216), r=8))
    bottom = pen(seg((438, 212), (438, 362), (98, 362), r=72), seg((160, 296), (92, 362), (160, 428), r=8))
    return [layer(top, p=nudge(dx=26)), layer(bottom, p=nudge(dx=-26))]


@emoji('💔')
def _broken():
    def half(side):
        x = lambda v: 256 + v * side
        pts = [(x(0), 132), (x(212), 180), (x(0), 448), (x(-6), 350), (x(34), 290), (x(-30), 212)]
        tan = {0: ((0, 0), (44 * side, -106)), 1: ((0, -136), (0, 100)), 2: ((80 * side, -52), (0, 0))}
        return path(pts, True, tan)
    apart = lambda s: layer(pen(half(s), w=30), pivot=(256, 440),
                            r=anim([(0, 0), (20, 0), (38, 9 * s), (78, 9 * s), (100, 0), (F, 0)]),
                            p=nudge((256, 440), dx=14 * s))
    return [apart(-1), apart(1)]


@emoji('🌍')
def _globe():
    meridian = layer(pen(ell(256, 256, 180, 392), w=28), s=anim([(0, [100, 100, 100]), (30, [20, 100, 100]), (60, [100, 100, 100]), (F, [100, 100, 100])]))
    return [meridian, layer(pen(seg((66, 256), (446, 256)), w=28), pen(circle()))]


# ---------- neon uslubi ----------
# Har bir chiziq uch qavat: oq o'zak, rangli naycha va shaffof yog'du. Naycha bir marta o'chib,
# qayta chizilib chiqadi; yog'du joyida qoladi, shuning uchun shakl yo'qolib qolmaydi.
PINK, ROSE, AZURE, MINT = '#FF5C9F', '#EC5FD0', '#24C4FF', '#1FDB95'
LILAC, SUN, EMBER = '#9C78FF', '#FFBA12', '#FF7A2E'
TINT = {
    **dict.fromkeys(['❤️', '🌹', '💌', '⛔', '❌', '🚫', '🚩', '👎', '💔'], PINK),
    **dict.fromkeys(['💞', '🎁', '👩'], ROSE),
    **dict.fromkeys(['✅', '🟢', '▶️', '➕', '🔓'], MINT),
    **dict.fromkeys(['🔍', '🔗', '📨', '✉️', '💎', '📤', '🌍', '📷', 'ℹ️', '➡️', '⬅️', '↩️', '👉', '👆', '👨'], AZURE),
    **dict.fromkeys(['⭐', '👑', '✨', '🌙', '⚠️', '😅', '😔', '🎂', '⏳', '⌛', '📍'], SUN),
    **dict.fromkeys(['🔥', '🦊', '📢', '📣', '🎉', '🆕'], EMBER),
}  # qolganlari — binafsha (LILAC)


def redraw():
    return trim(anim([(0, 100), (44, 100), (45, 0), (96, 100), (F, 100)], ease=.35))


def neon_group(items, kind, main):
    """Guruh ichidagi bo'yoqlarni bitta neon qavatiga moslaydi: kind = core | tube | glow."""
    shapes = [x for x in items if x['ty'] in ('sh', 'el', 'rc')]
    out = []
    drawn = any(x['ty'] == 'tm' for x in items)
    for x in items:
        if x['ty'] == 'gr':
            out.append({'ty': 'gr', 'it': neon_group(x['it'], kind, main)})
        elif x['ty'] == 'st':
            w = x['w']['k']
            if kind == 'glow':
                out.append(stroke(main, w * 1.3 + 24, 34))
            else:
                if not drawn:
                    out.append(redraw())
                out.append(stroke(main, w * .9) if kind == 'tube' else stroke(WHITE, w * .32))
        elif x['ty'] == 'fl':
            if kind == 'glow':
                out += [stroke(main, 34, 34), fill(main, 34)]
            elif kind == 'tube':
                out.append(fill(main))
            elif all(sh['ty'] == 'el' for sh in shapes):
                for sh in shapes:  # nuqtaning o'rtasida kichik oq o'zak
                    out[out.index(sh)] = {**sh, 's': static([v * .42 for v in sh['s']['k']])}
                out.append(fill(WHITE))
        else:
            out.append(x)
    return out


def neon(ch, layers):
    main = TINT.get(ch, LILAC)
    pulse = anim([(0, [100, 100, 100]), (96, [100, 100, 100]), (106, [106, 106, 100]), (F, [100, 100, 100])])
    out = []
    for kind in ('core', 'tube', 'glow'):
        for lay in layers:
            copy = {**lay, 'shapes': neon_group(lay['shapes'], kind, main)}
            if copy['ks']['s'] == static([100, 100, 100]):
                copy['ks'] = {**copy['ks'], 's': pulse}
            out.append(copy)
    return out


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


def over(im, pic, at):
    """rlottie rangni alfaga ko'paytirib beradi: fon ustiga shunday qo'yiladi."""
    from PIL import Image, ImageChops
    box = (*at, at[0] + pic.width, at[1] + pic.height)
    keep = ImageChops.invert(pic.getchannel('A'))
    under = ImageChops.multiply(im.crop(box), Image.merge('RGB', [keep] * 3))
    im.paste(ImageChops.add(under, pic.convert('RGB')), box)


def main():
    from PIL import Image, ImageDraw
    from rlottie_python import LottieAnimation

    def frame(data, t, size):
        a = LottieAnimation.from_data(json.dumps(data))
        return a.render_pillow_frame(frame_num=t, width=size, height=size).convert('RGBA')

    built = [(ch, lottie(neon(ch, fn()))) for ch, fn in E]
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

    if len(sys.argv) > 1:  # ko'rik: yorug' va tungi fonda
        out = pathlib.Path(sys.argv[1])
        out.mkdir(parents=True, exist_ok=True)
        big.save(out / 'logo.jpg', quality=92)
        cols, cell, size = 8, 92, 68
        rows = math.ceil(len(built) / cols)
        players = [LottieAnimation.from_data(json.dumps(d)) for _, d in built]

        def sheet(t):
            im = Image.new('RGB', (cols * cell + 16, rows * cell * 2 + 32), (255, 255, 255))
            ImageDraw.Draw(im).rectangle((0, rows * cell + 16, im.width, im.height), fill=(23, 33, 43))
            for i, a in enumerate(players):
                pic = a.render_pillow_frame(frame_num=t, width=size, height=size).convert('RGBA')
                for y0 in (8, rows * cell + 24):
                    over(im, pic, (8 + (i % cols) * cell + 12, y0 + (i // cols) * cell + 12))
            return im

        for t in (0, 30, 70):
            sheet(t).save(out / f'sheet{t}.png')


if __name__ == '__main__':
    main()
