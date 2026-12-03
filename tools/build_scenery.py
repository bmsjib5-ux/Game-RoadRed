"""Cut in-game scenery textures out of the Bangkok scene paintings.

Reads   design/city-scenes/bangkok/B*.png   (2688x1520 concept paintings)
Writes  game/assets/scn-<name>.jpg          colour
        game/assets/scn-<name>-a.jpg        alpha mask (only for pieces that need one)

Every coordinate below is a percentage of the source picture (x right, y down),
so the numbers can be read straight off a gridded preview:

    python tools/build_scenery.py                 build everything
    python tools/build_scenery.py --sheet out.jpg also write a contact sheet to look at
    python tools/build_scenery.py --grid B3 out.jpg [x0 y0 x1 y1]   gridded preview of a source

Kinds of piece
  rect   plain crop (things that already face the camera: gantries, distant views)
  quad   four corners TL, TR, BR, BL of a flat surface seen at an angle; it is
         straightened into a rectangle (signs, walls)
Options
  size     output width, height in pixels
  feather  left, top, right, bottom soft edge as a fraction of the size -> alpha mask
  final    resize the finished piece (textures that repeat want power-of-two sizes)
  key      'sky' removes sky that is connected to the top edge -> alpha mask
  grade    'dusk' pulls a sunset picture down to late dusk so it sits in the night scene
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.normpath(os.path.join(HERE, '..', '..', 'design', 'city-scenes', 'bangkok'))
OUT = os.path.normpath(os.path.join(HERE, '..', 'assets'))

SOURCES = {
    'B1': 'B1-ratchadamnoen-start.png',
    'B2': 'B2-grand-palace-wall.png',
    'B3': 'B3-yaowarat-chinatown.png',
    'B4': 'B4-chao-phraya-riverside.png',
    'B5': 'B5-silom-expressway.png',
    'B6': 'B6-lumpini-park.png',
    'B7': 'B7-sukhumvit-skytrain.png',
}

PIECES = [
    # ---- distant views: stand far behind the barriers, edges melt into the sky ----
    dict(name='monument', src='B1', rect=(21, 23, 79, 60.5), size=(1536, 560), feather=(0.13, 0.05, 0.13, 0), key='sky', grad=16,
         clear=((21, 23, 79, 25.2), (27, 25, 35, 27.2), (66.5, 25, 75, 27.2))),  # the start gantry's lamps along the top edge
    dict(name='river', src='B4', rect=(18, 2, 88, 52), size=(1792, 724), feather=(0.15, 0.32, 0.15, 0), grade='dusk'),
    dict(name='silom', src='B5', rect=(2, 0, 98, 53), size=(1792, 558), feather=(0.07, 0.06, 0.07, 0), key='sky', grad=14),
    dict(name='lumpini', src='B6', rect=(40, 0, 90, 48), size=(1344, 730), feather=(0.20, 0.36, 0.17, 0), grade='dusk'),
    dict(name='yaowarat', src='B3', rect=(37, 0, 88, 54), size=(1344, 805), feather=(0.06, 0.05, 0.06, 0), key='sky', grad=14),
        # ---- Grand Palace ----
    # right edge = centre line of the white corner tower, so a mirrored repeat closes it;
    # clear = the rain tree's leaves hanging over the roofs (source percent)
    dict(name='palace-roofs', src='B2', rect=(50, 1.5, 93.6, 46), size=(1184, 684), final=(1024, 512), key='sky', grad=26,
         clear=((50, 0, 53, 25), (53, 0, 58.5, 18), (58.5, 0, 61, 15), (61, 0, 62.3, 12.2), (62.3, 0, 64, 14.5),
                (64, 0, 75, 6.6), (64, 6.6, 65.9, 9), (67.2, 6.6, 71, 9))),
    # only the stretch with open sky behind the battlements is kept (crop is a fraction of the straightened strip)
    dict(name='palace-wall', src='B2', quad=((52, 45.5), (85.5, 36), (85.5, 59.5), (52, 57.8)), size=(1024, 256), crop=(0, 0.04, 0.56, 1), final=(512, 256), key='sky', grad=24),
    # ---- start gantry ----
    dict(name='gantry', src='B1', rect=(15.3, 10.3, 85.6, 22.6), size=(1536, 152)),
    # ---- Yaowarat neon ----
    dict(name='sign-yaowarat', src='B3', quad=((0, -4.3), (26, 16.5), (25.7, 31.5), (0, 13.5)), size=(1024, 400), fill=(70, 6, 10)),
    dict(name='sign-hangthong', src='B3', quad=((67.8, 13.3), (79.9, 10.3), (79.9, 20.6), (67.8, 23.2)), size=(512, 224)),
    dict(name='sign-thongkham', src='B3', rect=(45.3, 26.8, 59.0, 34.0), size=(512, 152)),
    dict(name='neon-diamond', src='B3', rect=(40.0, 1.2, 45.9, 35.8), size=(176, 576)),
    dict(name='neon-clover', src='B3', rect=(80.2, 0, 87.7, 33.6), size=(192, 484)),
    dict(name='neon-lattice', src='B3', quad=((69, 26.8), (80, 25.6), (80, 32), (69, 33.3)), size=(512, 160)),
    # ---- Sukhumvit ----
    dict(name='skywalk', src='B7', rect=(50, 33, 84.6, 48.6), size=(1024, 262)),
    dict(name='led-sale', src='B7', quad=((15.6, 7), (27.2, 10.5), (27.2, 28.6), (15.6, 26.6)), size=(512, 496)),
    dict(name='sign-massage', src='B7', quad=((11.2, 42.35), (22.8, 46.3), (22.6, 51.2), (11.2, 48.1)), size=(768, 200)),
    # ---- Silom ----
    dict(name='road-signs', src='B5', rect=(33, 23.5, 86.5, 37.2), size=(1280, 187)),
    # tiles over tower blocks; corner = dark patch the flat roofs sample
    dict(name='glass', src='B5', quad=((0, 2), (19, 22.2), (19, 52), (0, 52)), size=(512, 640), final=(512, 512), corner=(14, 16, 22)),
]


def load(src):
    return Image.open(os.path.join(SRC, SOURCES[src])).convert('RGB')


def px(im, p):
    return (p[0] / 100 * im.width, p[1] / 100 * im.height)


def perspective_coeffs(dst, src):
    """Coefficients for Image.transform(PERSPECTIVE): output pixel -> source pixel."""
    a, b = [], []
    for (x, y), (u, v) in zip(dst, src):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        a.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    return np.linalg.solve(np.array(a, float), np.array(b, float))


def cut(im, piece):
    w, h = piece['size']
    if 'rect' in piece:
        x0, y0, x1, y1 = piece['rect']
        box = tuple(int(round(v)) for v in (*px(im, (x0, y0)), *px(im, (x1, y1))))
        return im.crop(box).resize((w, h), Image.LANCZOS)
    s = 2  # straighten at double size, then shrink: keeps thin neon lines clean
    quad = [px(im, p) for p in piece['quad']]
    co = perspective_coeffs([(0, 0), (w * s, 0), (w * s, h * s), (0, h * s)], quad)
    big = im.transform((w * s, h * s), Image.PERSPECTIVE, tuple(co), Image.BICUBIC, fillcolor=piece.get('fill', (0, 0, 0)))
    out = big.resize((w, h), Image.LANCZOS)
    if 'crop' in piece:
        u0, v0, u1, v1 = piece['crop']
        out = out.crop((int(u0 * w), int(v0 * h), int(u1 * w), int(v1 * h)))
    return out


def grade_dusk(im, gain=0.74, gamma=1.28, tint=(1.0, 0.86, 0.98), sat=1.12):
    """Sunset -> late dusk: darker mid-tones, lights stay bright, a little towards magenta."""
    a = np.asarray(im, np.float32) / 255
    a = np.power(a, gamma) * gain * np.array(tint, np.float32)
    lum = (a @ np.array([0.299, 0.587, 0.114], np.float32))[..., None]
    a = lum + (a - lum) * sat
    return Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))


def feather_mask(size, feather):
    w, h = size
    left, top, right, bottom = feather
    x = np.linspace(0, 1, w, dtype=np.float32)[None, :]
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None]
    m = np.ones((h, w), np.float32)

    def ramp(v, f):
        if f <= 0:
            return 1.0
        t = np.clip(v / f, 0, 1)
        return t * t * (3 - 2 * t)

    m = m * ramp(x, left) * ramp(1 - x, right) * ramp(y, top) * ramp(1 - y, bottom)
    return m


def sky_mask(im, grad=20, clear=(), keep=()):
    """1 where there is something solid, 0 for sky.

    Sky is the smooth area reachable from the top edge without crossing an outline.
    clear / keep: rectangles (x0, y0, x1, y1 in percent of this piece) forced to sky / solid.
    """
    a = np.asarray(im, np.float32)
    h, w = a.shape[:2]
    g = np.zeros((h, w), np.float32)
    dx = np.abs(a[:, 1:] - a[:, :-1]).sum(2)
    dy = np.abs(a[1:, :] - a[:-1, :]).sum(2)
    g[:, 1:] = np.maximum(g[:, 1:], dx); g[:, :-1] = np.maximum(g[:, :-1], dx)
    g[1:, :] = np.maximum(g[1:, :], dy); g[:-1, :] = np.maximum(g[:-1, :], dy)
    free = g < grad

    def box(r):
        c = lambda v, n: int(min(max(v, 0), 100) / 100 * n)
        return slice(c(r[1], h), c(r[3], h)), slice(c(r[0], w), c(r[2], w))

    for r in keep:
        free[box(r)] = False
    for r in clear:
        free[box(r)] = True
    def flood(seed, allowed):
        cur = seed & allowed
        while True:
            grow = cur.copy()
            grow[1:, :] |= cur[:-1, :]; grow[:-1, :] |= cur[1:, :]
            grow[:, 1:] |= cur[:, :-1]; grow[:, :-1] |= cur[:, 1:]
            grow &= allowed
            if grow.sum() == cur.sum():
                return cur
            cur = grow

    seed = np.zeros((h, w), bool)
    seed[0, :] = True
    for r in clear:
        seed[box(r)] = True
    sky = flood(seed, free)
    # whatever is left must stand on the bottom edge; loose specks (stray leaves, birds) go
    seed = np.zeros((h, w), bool)
    seed[-1, :] = True
    solid = flood(seed, ~sky)
    m = Image.fromarray((solid * 255).astype(np.uint8))
    # close pin-holes, pull the edge in a touch so no sky-coloured fringe is left, then soften
    m = m.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(0.8))
    return np.asarray(m, np.float32) / 255


def build(piece):
    im = cut(load(piece['src']), piece)
    if piece.get('grade') == 'dusk':
        im = grade_dusk(im)
    mask = None
    if piece.get('key') == 'sky':
        def local(r):  # source percent -> percent of this piece
            if 'rect' not in piece:
                return r
            x0, y0, x1, y1 = piece['rect']
            return ((r[0] - x0) / (x1 - x0) * 100, (r[1] - y0) / (y1 - y0) * 100, (r[2] - x0) / (x1 - x0) * 100, (r[3] - y0) / (y1 - y0) * 100)
        mask = sky_mask(im, piece.get('grad', 20), [local(r) for r in piece.get('clear', ())], [local(r) for r in piece.get('keep', ())])
    if 'feather' in piece:
        f = feather_mask(im.size, piece['feather'])
        mask = f if mask is None else mask * f
    mask = None if mask is None else Image.fromarray((mask * 255 + 0.5).astype(np.uint8))
    if 'final' in piece:
        im = im.resize(piece['final'], Image.LANCZOS)
        mask = None if mask is None else mask.resize(piece['final'], Image.LANCZOS)
    if 'corner' in piece:
        ImageDraw.Draw(im).rectangle((0, im.height - 20, 19, im.height - 1), fill=piece['corner'])
    return im, mask


def grid(src, out, x0=0, y0=0, x1=100, y1=100, step=5):
    im = load(src)
    c = im.crop((int(x0 / 100 * im.width), int(y0 / 100 * im.height), int(x1 / 100 * im.width), int(y1 / 100 * im.height)))
    sc = min(1500 / c.width, 1000 / c.height)
    c = c.resize((int(c.width * sc), int(c.height * sc)), Image.LANCZOS)
    d = ImageDraw.Draw(c)
    v = (int(x0 / step) + 1) * step
    while v < x1:
        x = (v - x0) / (x1 - x0) * c.width
        d.line([(x, 0), (x, c.height)], fill=(255, 255, 0)); d.text((x + 2, 2), f'{v:g}', fill=(255, 255, 0)); v += step
    v = (int(y0 / step) + 1) * step
    while v < y1:
        y = (v - y0) / (y1 - y0) * c.height
        d.line([(0, y), (c.width, y)], fill=(0, 255, 255)); d.text((2, y + 2), f'{v:g}', fill=(0, 255, 255)); v += step
    c.save(out, quality=88)


def sheet(done, out, only=None):
    """Contact sheet: every piece over a mid-grey / night-sky checker so the mask can be judged."""
    cells = []
    for piece, im, mask in done:
        if only and piece['name'] not in only:
            continue
        sc = min(700 / im.width, 380 / im.height, 1)
        t = im.resize((max(1, int(im.width * sc)), max(1, int(im.height * sc))), Image.LANCZOS)
        if mask is not None:
            bg = Image.new('RGB', t.size, (38, 22, 58))
            t = Image.composite(t, bg, mask.resize(t.size, Image.LANCZOS))
        cells.append((piece['name'], t))
    cols = 2
    rows = (len(cells) + cols - 1) // cols
    sh = Image.new('RGB', (cols * 720, rows * 410), (16, 16, 20))
    d = ImageDraw.Draw(sh)
    for k, (name, t) in enumerate(cells):
        x, y = (k % cols) * 720 + 10, (k // cols) * 410 + 22
        sh.paste(t, (x, y)); d.text((x, y - 16), f'{name}  {t.size[0]}x{t.size[1]}', fill=(255, 255, 255))
    sh.save(out, quality=88)


def main(argv):
    if argv[:1] == ['--grid']:
        grid(argv[1], argv[2], *[float(v) for v in argv[3:8]])
        return
    only = None
    if '--only' in argv:
        only = argv[argv.index('--only') + 1].split(',')
    os.makedirs(OUT, exist_ok=True)
    done, total = [], 0
    for piece in PIECES:
        if only and piece['name'] not in only:
            continue
        im, mask = build(piece)
        p = os.path.join(OUT, f"scn-{piece['name']}.jpg")
        im.save(p, quality=piece.get('q', 86), optimize=True, progressive=True)
        n = os.path.getsize(p)
        if mask is not None:
            pa = os.path.join(OUT, f"scn-{piece['name']}-a.jpg")
            mask.save(pa, quality=82, optimize=True)
            n += os.path.getsize(pa)
        total += n
        print(f"{piece['name']:16s} {im.size[0]:5d}x{im.size[1]:<5d} {n / 1024:7.0f} KB{'  +alpha' if mask is not None else ''}")
        done.append((piece, im, mask))
    print(f'{len(done)} pieces, {total / 1e6:.2f} MB')
    if '--sheet' in argv:
        sheet(done, argv[argv.index('--sheet') + 1])


if __name__ == '__main__':
    main(sys.argv[1:])
