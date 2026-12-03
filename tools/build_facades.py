"""Turn the Higgsfield building-front pictures into repeating textures for the city blocks.

Reads   design/city-scenes/facades/up-<name>.png   upper floors, 2048x2048, a regular grid of floors and bays
        design/city-scenes/facades/gf-<name>.png   ground floor (shop fronts), 2688x1152
Writes  game/assets/fac-<name>.jpg                 colour (lit by the scene)
        game/assets/fac-<name>-e.jpg               glow: lit windows and shop fronts at full strength,
                                                   the rest of the wall dimmed (emissive map)

    python tools/build_facades.py                  build everything
    python tools/build_facades.py --sheet out.jpg  also write a contact sheet: every texture
                                                   repeated 2x2 next to its glow map

Upper floors repeat both ways. `px`, `py` are the picture's own repeat in pixels (one bay, one
floor or a few of them, measured by autocorrelation); the crop takes as many whole repeats as fit and
the start is picked where the seam is quietest. The last `blend` pixels of each seam are cross-faded
with the picture's continuation (or, past the picture's edge, the same spot one repeat earlier).
Ground floors repeat sideways only: `x` is the crop between two pillar centres (percent).

Glow: v = brightest channel (0..1). Pixels between v0 and v1 ramp from the wall level `wall` up to
full glow; `warm` (optional) also asks for saturation above that value, so cream plaster in
lamplight does not glow like a lit window.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.normpath(os.path.join(HERE, '..', '..', 'design', 'city-scenes', 'facades'))
OUT = os.path.normpath(os.path.join(HERE, '..', 'assets'))

# name: px/py repeat in pixels, size of the finished texture, glow settings.
UPPER = {
    'deco': dict(px=512, py=512, glow=dict(v0=0.80, v1=0.97, warm=0.42, wall=0.16)),
    'shophouse': dict(px=512, py=503, glow=dict(v0=0.78, v1=0.95, wall=0.18)),
    'condo': dict(px=1023, py=355, glow=dict(v0=0.62, v1=0.86, wall=0.2)),
    'glass': dict(px=980, py=391, glow=dict(v0=0.42, v1=0.75, wall=0.25)),
    'block': dict(px=1005, py=873, glow=dict(v0=0.62, v1=0.88, wall=0.2)),
}
GROUND = {
    'deco': dict(x=(0.9, 98.9), glow=dict(v0=0.55, v1=0.85, wall=0.3)),
    'shophouse': dict(x=(1.0, 99.0), glow=dict(v0=0.55, v1=0.85, wall=0.35)),
    'podium': dict(x=(2.2, 97.9), glow=dict(v0=0.5, v1=0.85, wall=0.3)),
    'shops': dict(x=(0.4, 99.6), glow=dict(v0=0.55, v1=0.85, wall=0.35)),
}
UP_SIZE = (1024, 1024)
GF_SIZE = (1024, 512)
BLEND = 40


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def best_start(a, n, P, axis, blend):
    """Start of a crop n*P long along axis whose wrap seam differs least from its continuation."""
    L = a.shape[axis]
    span = n * P
    best, b0 = None, 0
    for s in range(0, L - span + 1, 2):
        left = np.take(a, range(s, s + blend), axis=axis)
        cont0 = s + span if s + span + blend <= L else s + span - P
        cont = np.take(a, range(cont0, cont0 + blend), axis=axis)
        e = float(np.abs(left - cont).mean())
        if best is None or e < best:
            best, b0 = e, s
    return b0, best


def wrap_crop(a, P, axis, blend=BLEND):
    """Crop whole repeats along axis and cross-fade the seam so the result tiles."""
    L = a.shape[axis]
    n = max(1, (L - 0) // P)
    while n > 1 and n * P > L:
        n -= 1
    s, err = best_start(a, n, P, axis, blend)
    span = n * P
    out = np.take(a, range(s, s + span), axis=axis).copy()
    cont0 = s + span if s + span + blend <= L else s + span - P
    cont = np.take(a, range(cont0, cont0 + blend), axis=axis)
    w = smooth((np.arange(blend) + 0.5) / blend)
    shape = [1] * a.ndim
    shape[axis] = blend
    w = w.reshape(shape)
    head = np.take(out, range(0, blend), axis=axis)
    mixed = cont * (1 - w) + head * w
    idx = [slice(None)] * a.ndim
    idx[axis] = slice(0, blend)
    out[tuple(idx)] = mixed
    return out, n, s, err


def glow_map(rgb, v0, v1, wall, warm=None):
    a = rgb / 255.0
    v = a.max(axis=2)
    mask = smooth((v - v0) / max(1e-3, v1 - v0))
    if warm is not None:
        mn = a.min(axis=2)
        sat = (v - mn) / np.maximum(v, 1e-3)
        mask *= smooth((sat - warm) / 0.12)
    m = Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(1.2))
    mask = np.asarray(m, dtype=np.float32) / 255.0
    k = wall + (1 - wall) * mask
    return np.clip(rgb * k[..., None], 0, 255)


def save(arr, path, size, q=86):
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).resize(size, Image.LANCZOS).save(path, quality=q, optimize=True, progressive=True)


def build():
    made = []
    for name, c in UPPER.items():
        a = np.asarray(Image.open(os.path.join(SRC, f'up-{name}.png')).convert('RGB'), dtype=np.float32)
        a, nx, sx, ex = wrap_crop(a, c['px'], 1)
        a, ny, sy, ey = wrap_crop(a, c['py'], 0)
        g = glow_map(a, **c['glow'])
        save(a, os.path.join(OUT, f'fac-{name}.jpg'), UP_SIZE)
        save(g, os.path.join(OUT, f'fac-{name}-e.jpg'), UP_SIZE, 82)
        print(f'fac-{name}: {nx}x{c["px"]} from x{sx} (seam {ex:.1f}), {ny}x{c["py"]} from y{sy} (seam {ey:.1f})')
        made.append(name)
    for name, c in GROUND.items():
        im = Image.open(os.path.join(SRC, f'gf-{name}.png')).convert('RGB')
        W, H = im.size
        x0, x1 = int(W * c['x'][0] / 100), int(W * c['x'][1] / 100)
        a = np.asarray(im, dtype=np.float32)
        # Cross-fade the two pillar halves into each other: the strip right of the crop flows into its start.
        span = x1 - x0
        b = min(BLEND, W - x1)
        out = a[:, x0:x1].copy()
        if b > 0:
            w = smooth((np.arange(b) + 0.5) / b)[None, :, None]
            out[:, :b] = a[:, x1:x1 + b] * (1 - w) + out[:, :b] * w
        g = glow_map(out, **c['glow'])
        save(out, os.path.join(OUT, f'fac-gf-{name}.jpg'), GF_SIZE)
        save(g, os.path.join(OUT, f'fac-gf-{name}-e.jpg'), GF_SIZE, 82)
        print(f'fac-gf-{name}: x {x0}..{x1} ({span} px), aspect {span / H:.3f}')
        made.append('gf-' + name)
    return made


def sheet(path, made):
    tiles = []
    for name in made:
        c = Image.open(os.path.join(OUT, f'fac-{name}.jpg'))
        e = Image.open(os.path.join(OUT, f'fac-{name}-e.jpg'))
        w, h = c.size[0] // 2, c.size[1] // 2
        row = Image.new('RGB', (w * 4 + 16, h * 2))
        for k, im in enumerate((c, e)):
            im = im.resize((w, h))
            for i in range(2):
                for j in range(2):
                    row.paste(im, (k * (w * 2 + 16) + i * w, j * h))
        tiles.append(row.resize((1200, int(1200 * row.size[1] / row.size[0]))))
    H = sum(t.size[1] for t in tiles) + 8 * len(tiles)
    out = Image.new('RGB', (1200, H), (40, 40, 40))
    y = 0
    for t in tiles:
        out.paste(t, (0, y))
        y += t.size[1] + 8
    out.save(path, quality=80)


if __name__ == '__main__':
    made = build()
    if '--sheet' in sys.argv:
        sheet(sys.argv[sys.argv.index('--sheet') + 1], made)
