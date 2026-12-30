"""Build the 64x64 terrain tiles in public/assets/terrain from CC0 source textures.

    python -I tools/make-terrain.py SOURCE_FOLDER [OUT_FOLDER] [--sheet SHEET.png]

SOURCE_FOLDER holds the unpacked sources at the paths listed in RECIPES; the
download pages and licences are in CREDITS.md. The script
downloads nothing, uses fixed seeds only and needs Pillow and numpy.

Each tile goes through the same steps:
  1. crop a square, and heal its edges when the crop is not the whole tile;
  2. Kuwahara filter: photo grain and fine detail become flat brush patches;
  3. scale down to 64 px and level out large blotches, which would show as a grid;
  4. sort brightness into the few colours of the material's palette ramp;
  5. merge stray pixels into their neighbours.
All filters wrap around, and the variants of a material share the brightness at
their border, so any variant can sit next to any other without a seam.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 64
WORK = 128  # resolution of the brush filter, scaled to SIZE afterwards


# ---------------------------------------------------------------- palettes
# Each ramp goes from shadow to light as (colour, share of the tile). Shadows
# lean cool and lights lean warm, so the materials look lit by the same sun.

RAMPS = {
    "grass": [("41582f", 10), ("536d33", 25), ("688139", 35), ("819643", 22), ("a0ab55", 8)],
    "moss": [("26402f", 16), ("345339", 28), ("476841", 30), ("61804a", 18), ("86995a", 8)],
    "tall-grass": [("37481f", 20), ("566428", 26), ("7a8233", 26), ("a2a045", 19), ("cbbf68", 9)],
    "thorns": [("2f2728", 22), ("40332f", 34), ("524038", 30), ("665041", 14)],
    "dirt": [("553a2a", 12), ("6d4b31", 27), ("845e3b", 34), ("9c7549", 20), ("b48f5e", 7)],
    "packed-dirt": [("957248", 14), ("a68354", 34), ("b59362", 36), ("c6a674", 16)],
    "sand": [("c79f62", 10), ("d6b274", 28), ("e2c387", 36), ("edd49c", 20), ("f6e4b6", 6)],
    "stone": [("565050", 10), ("776f68", 14), ("8a8278", 34), ("9b9285", 30), ("b0a693", 12)],
    "flagstone": [("55463c", 13), ("84705c", 15), ("a08a70", 32), ("b59f82", 28), ("cbb898", 12)],
    "marble": [("a79c98", 7), ("cbc0b6", 15), ("ddd4c8", 28), ("ebe4d8", 34), ("f8f3e8", 16)],
    "basalt": [("1f1d25", 16), ("302d37", 25), ("413d47", 32), ("544f58", 20), ("6d6669", 7)],
    "ash": [("5f5856", 12), ("736b67", 28), ("877e78", 34), ("9c938a", 20), ("b4aa9e", 6)],
    "lava": [("4a1c20", 24), ("7c2820", 22), ("b83f20", 19), ("e26d26", 17), ("f7a83c", 12), ("ffe08a", 6)],
    "crystal": [("43356b", 15), ("604e92", 22), ("8470b4", 25), ("aa98d2", 21), ("d1c3ea", 12), ("f7efff", 5)],
    "snow": [("b9c6d6", 8), ("cfd9e3", 20), ("e2e8ec", 34), ("f1f2ef", 28), ("fffcf4", 10)],
    "frozen-stone": [("44536a", 11), ("5e7086", 22), ("7c8fa1", 30), ("a3b5c0", 22), ("dbe6e9", 15)],
    "ice": [("5a9ab8", 14), ("7bb4ca", 26), ("9ccbd9", 28), ("c0e1e7", 21), ("effaf7", 11)],
    "shallow-water": [("2c6a80", 16), ("397f92", 32), ("4c96a2", 30), ("74b3b3", 15), ("bfe0cf", 7)],
    "miasma": [("2a2135", 18), ("3e2e4b", 26), ("554059", 24), ("6c6a58", 17), ("8b9a5c", 11), ("b7c878", 4)],
    "vent": [("77716c", 12), ("8b8379", 28), ("a0978a", 38), ("b8ae9c", 22)],
    "brass": [("7b5029", 7), ("9a6c32", 20), ("b1823c", 38), ("c79a4b", 27), ("e2bf70", 8)],
    "plating": [("232c3c", 12), ("34425a", 24), ("465873", 34), ("5c708b", 22), ("8295a8", 8)],
    "ceramic": [("cfc8b8", 8), ("dfd7c6", 24), ("ebe4d4", 40), ("f7f1e2", 28)],
    "shrine": [("b58d58", 8), ("c7a269", 22), ("d6b57d", 36), ("e3c994", 25), ("f0dfb4", 9)],
    "earth-side": [("4a3228", 14), ("61422e", 26), ("795538", 32), ("926b45", 20), ("aa8457", 8)],
}


def rgb(hex_colour):
    return np.array([int(hex_colour[i:i + 2], 16) for i in (0, 2, 4)], float)


# ---------------------------------------------------------------- filters

def box(a, r):
    """Mean over a (2r+1) square, wrapping at the edges."""
    for axis in (0, 1):
        a = sum(np.roll(a, k, axis) for k in range(-r, r + 1)) / (2 * r + 1)
    return a


def soft(a, r):
    """Close to a Gaussian blur: three wrapped box blurs."""
    return box(box(box(a, r), r), r)


def kuwahara(a, r):
    """Replace each pixel by the mean of the calmest of the four squares touching it."""
    mean = box(a, r // 2)
    var = box(a * a, r // 2) - mean * mean
    d = r - r // 2
    best, out = np.full(a.shape, np.inf), a.copy()
    for dy in (-d, d):
        for dx in (-d, d):
            m, v = (np.roll(x, (dy, dx), (0, 1)) for x in (mean, var))
            pick = v < best
            best, out = np.where(pick, v, best), np.where(pick, m, out)
    return out


def resize(a, size, how=Image.LANCZOS):
    """Resize with wrapped padding, so the edges stay seamless."""
    n, pad = a.shape[0], max(4, a.shape[0] // 8)
    wide = np.pad(a, pad, mode="wrap")
    im = Image.fromarray(wide.astype(np.float32), "F")
    return np.asarray(im.resize((size, size), how, box=(pad, pad, pad + n, pad + n)), float)


def heal(a, n, band):
    """Turn an (n+band) square into a seamless n square by fading its overlap."""
    t = np.linspace(0, 1, band)
    t = t * t * (3 - 2 * t)
    a = a.copy()
    a[:, :band] = a[:, :band] * t + a[:, n:n + band] * (1 - t)
    a[:band, :] = a[:band, :] * t[:, None] + a[n:n + band, :] * (1 - t)[:, None]
    return a[:n, :n]


def rank(a):
    """Brightness as its rank from 0 to 1, so a ramp's shares are exact."""
    flat = a.ravel().argsort(kind="stable").argsort(kind="stable")
    return (flat / (a.size - 1)).reshape(a.shape)


def tidy(index, passes=2):
    """Merge pixels with too few equal neighbours into the majority around them."""
    levels = int(index.max()) + 1
    for _ in range(passes):
        counts = np.stack([box((index == k).astype(float), 1) * 9 for k in range(levels)])
        own = np.take_along_axis(counts, index[None], 0)[0]
        index = np.where(own < 3.5, counts.argmax(0), index)
    return index


def border_mask(width=9):
    """1 at the tile border, falling to 0 inside."""
    d = np.minimum(np.arange(SIZE), np.arange(SIZE)[::-1])
    t = np.clip(1 - np.minimum.outer(d, d) / width, 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- sources

class Sources:
    def __init__(self, folder):
        self.folder, self.cache = Path(folder), {}

    def grey(self, name):
        if name not in self.cache:
            im = Image.open(self.folder / name).convert("RGB")
            side = min(im.size)
            im = im.crop((0, 0, side, side))
            if side > 1024:
                im = im.resize((1024, 1024), Image.LANCZOS)
            self.cache[name] = np.asarray(im, float) @ [0.30, 0.59, 0.11]
        return self.cache[name]

    def patch(self, name, x=0.0, y=0.0, span=1.0, turn=0, brush=4, level=0.6, streak=0):
        """A seamless SIZE square of brightness. x, y and span are shares of the source."""
        a = self.grey(name)
        n = a.shape[0]
        a = np.roll(a, (-int(y * n), -int(x * n)), (0, 1))
        if span < 1:
            cut = int(span * n)
            band = min(int(cut * 0.3), n - cut)
            a = heal(a[:cut + band, :cut + band], cut, band)
        a = np.rot90(a, turn)
        a = resize(a, WORK, Image.BOX if a.shape[0] > WORK else Image.BICUBIC)
        if brush:
            a = kuwahara(a, brush)
        if streak:  # smear downwards into blades
            a = sum(np.roll(a, k, 0) for k in range(-streak, streak + 1))
        a = resize(a, SIZE)
        a = a - level * soft(a, 9)
        a = (a - a.mean()) / (a.std() + 1e-6)
        return a


def paint(level_map, ramp, passes=2):
    """Sort a brightness map into the ramp's colours."""
    colours = np.stack([rgb(c) for c, _ in RAMPS[ramp]])
    shares = np.cumsum([s for _, s in RAMPS[ramp]], dtype=float)
    index = np.searchsorted(shares[:-1] / shares[-1], rank(level_map), side="right")
    return colours[tidy(index, passes)]


# ---------------------------------------------------------------- recipes
# tops: one entry per variant; each entry is a list of (weight, patch options).
# structured: strength of the broad wear that sets variants with one layout apart.

TINY1, TINY2, TINY3 = "sbs_tiny1/256x256/", "sbs_tiny2/256x256/", "sbs_tiny3/256x256/"


def p(name, weight=1.0, **options):
    return weight, name, options


RECIPES = {
    "grass": dict(ramp="grass", tops=[
        [p("pam_grass1/pam_grass1.png", x=.05, y=.1, span=.45, brush=5)],
        [p("pam_grass1/pam_grass1.png", x=.5, y=.35, span=.45, brush=5)],
        [p("pam_grass1/pam_grass1.png", x=.3, y=.62, span=.45, brush=5)]]),
    "moss": dict(ramp="moss", tops=[
        [p("acg_Moss002/Moss002_1K-JPG_Color.jpg", x=.0, y=.0, span=.5, brush=7)],
        [p("acg_Moss002/Moss002_1K-JPG_Color.jpg", x=.5, y=.2, span=.5, brush=7)],
        [p("acg_Moss002/Moss002_1K-JPG_Color.jpg", x=.2, y=.5, span=.5, brush=7)]]),
    "tall-grass": dict(ramp="tall-grass", tops=[
        [p(TINY1 + "Grass/Grass 1 - 256x256.png", x=.0, y=.0, span=.4, brush=0, streak=9)],
        [p(TINY1 + "Grass/Grass 1 - 256x256.png", x=.5, y=.3, span=.4, brush=0, streak=9)],
        [p(TINY1 + "Grass/Grass 1 - 256x256.png", x=.2, y=.5, span=.4, brush=0, streak=9)]]),
    "thorns": dict(ramp="thorns", tops=[
        [p("acg_Ground048/Ground048_1K-JPG_Color.jpg", x=.0, span=.4, brush=7)],
        [p("acg_Ground048/Ground048_1K-JPG_Color.jpg", x=.5, span=.4, brush=7)]]),
    "dirt": dict(ramp="dirt", tops=[
        [p(TINY2 + "Dirt/Dirt_05-256x256.png", x=.0, y=.0, span=.6, brush=6)],
        [p(TINY2 + "Dirt/Dirt_05-256x256.png", x=.4, y=.3, span=.6, brush=6)],
        [p(TINY2 + "Dirt/Dirt_05-256x256.png", x=.1, y=.6, span=.6, brush=6)]]),
    "packed-dirt": dict(ramp="packed-dirt", tops=[
        [p("lum_dirt4/lum_dirt4.png", x=.1, y=.0, span=.5, brush=8)],
        [p("lum_dirt4/lum_dirt4.png", x=.5, y=.4, span=.5, brush=8)]]),
    "sand": dict(ramp="sand", tops=[
        [p("acg_Ground093C/Ground093C_1K-JPG_Displacement.jpg", x=.0, y=.0, span=.6, brush=6)],
        [p("acg_Ground093C/Ground093C_1K-JPG_Displacement.jpg", x=.45, y=.3, span=.6, brush=6)],
        [p("acg_Ground093C/Ground093C_1K-JPG_Displacement.jpg", x=.2, y=.6, span=.6, brush=6)]]),
    "stone": dict(ramp="stone", tops=[
        [p("rd_hptex/rock_02/rock_02.png", x=.0, y=.0, span=.75, brush=2, level=.7)],
        [p("rd_hptex/rock_02/rock_02.png", x=.45, y=.3, span=.75, brush=2, level=.7)],
        [p("rd_hptex/rock_02/rock_02.png", x=.2, y=.6, span=.75, brush=2, level=.7)]]),
    "flagstone": dict(ramp="flagstone", structured=.35, tops=[
        [p(TINY2 + "Tile/Tile_13-256x256.png", brush=2, level=.3)]] * 3),
    "marble": dict(ramp="marble", structured=.35, tops=[
        [p("acg_Marble012/Marble012_1K-JPG_Color.jpg", x=.1, y=.1, span=.5, brush=4)],
        [p("acg_Marble012/Marble012_1K-JPG_Color.jpg", x=.5, y=.5, span=.5, brush=4)]]),
    "shrine": dict(ramp="shrine", structured=.12, tops=[
        [p("brushed2/brushed2.png", x=.1, y=.1, span=.4, brush=7)],
        [p("brushed2/brushed2.png", x=.5, y=.4, span=.4, brush=7)]]),
    "basalt": dict(ramp="basalt", structured=.15, tops=[
        [p(TINY2 + "Tile/Tile_01-256x256.png", brush=2, level=.4)]] * 3),
    "ash": dict(ramp="ash", tops=[
        [p("brushed3/brushed3.png", x=.0, y=.0, span=.5, brush=8)],
        [p("brushed3/brushed3.png", x=.5, y=.3, span=.5, brush=8)],
        [p("brushed3/brushed3.png", x=.2, y=.5, span=.5, brush=8)]]),
    "lava": dict(ramp="lava", tops=[
        [p("lum_lava4/lum_lava4.png", x=.0, y=.0, span=.7, brush=3, level=.2)],
        [p("lum_lava4/lum_lava4.png", x=.45, y=.4, span=.7, brush=3, level=.2)],
        [p("lum_lava3/lum_lava3.png", x=.2, y=.2, span=.7, brush=3, level=.2)]]),
    "crystal": dict(ramp="crystal", tops=[
        [p(TINY3 + "Gem/Gem_21-256x256.png", x=.0, y=.0, span=.6, brush=3)],
        [p(TINY3 + "Gem/Gem_21-256x256.png", x=.4, y=.4, span=.6, brush=3)]]),
    "snow": dict(ramp="snow", tops=[
        [p("acg_Snow010A/Snow010A_1K-JPG_Displacement.jpg", x=.0, y=.0, span=.5, brush=7)],
        [p("acg_Snow010A/Snow010A_1K-JPG_Displacement.jpg", x=.5, y=.3, span=.5, brush=7)],
        [p("acg_Snow010A/Snow010A_1K-JPG_Displacement.jpg", x=.2, y=.5, span=.5, brush=7)]]),
    "frozen-stone": dict(ramp="frozen-stone", tops=[
        [p("rd_hptex/rock_03/rock_03.png", x=.0, y=.0, span=.3, brush=5, level=.3)],
        [p("rd_hptex/rock_03/rock_03.png", x=.5, y=.4, span=.3, brush=5, level=.3)]]),
    "ice": dict(ramp="ice", tops=[
        [p("acg_Ice004/Ice004_1K-JPG_Color.jpg", x=.0, y=.0, span=.6, brush=2, level=.8)],
        [p("acg_Ice004/Ice004_1K-JPG_Color.jpg", x=.45, y=.45, span=.6, brush=2, level=.8)]]),
    "shallow-water": dict(ramp="shallow-water", tops=[
        [p("sbs_liquid/256x256/Liquid_Blue_08-512x512.png", x=.0, y=.0, span=.5, brush=7)],
        [p("sbs_liquid/256x256/Liquid_Blue_08-512x512.png", x=.5, y=.3, span=.5, brush=7)],
        [p("sbs_liquid/256x256/Liquid_Blue_08-512x512.png", x=.2, y=.5, span=.5, brush=7)]]),
    "miasma": dict(ramp="miasma", tops=[
        [p(TINY3 + "Elements/Elements_17-256x256.png", x=.0, y=.0, span=.7, brush=7, level=.4)],
        [p(TINY3 + "Elements/Elements_17-256x256.png", x=.4, y=.4, span=.7, brush=7, level=.4)]]),
    "updraft-vent": dict(ramp="vent", structured=.12, tops=[
        [p("rd_hptex/rock_02/rock_02.png", x=.2, y=.2, span=.4, brush=6)],
        [p("rd_hptex/rock_02/rock_02.png", x=.6, y=.5, span=.4, brush=6)]]),
    "ceramic": dict(ramp="ceramic", structured=.12, tops=[
        [p("acg_Marble012/Marble012_1K-JPG_Color.jpg", x=.3, y=.0, span=.4, brush=8)],
        [p("acg_Marble012/Marble012_1K-JPG_Color.jpg", x=.7, y=.4, span=.4, brush=8)]]),
    "brass": dict(ramp="brass", structured=.35, tops=[
        [p(TINY3 + "Metal/Metal_09-256x256.png", span=.6, brush=5)],
        [p(TINY3 + "Metal/Metal_09-256x256.png", x=.5, y=.4, span=.6, brush=5)]]),
    "charged-plating": dict(ramp="plating", structured=.35, tops=[
        [p(TINY3 + "Metal/Metal_19-256x256.png", span=.6, brush=5)],
        [p(TINY3 + "Metal/Metal_19-256x256.png", x=.5, y=.4, span=.6, brush=5)]]),
}


# sides: (patch options, ramp of the body, material hanging over the top edge)
EARTH = p("rd_hptex/rock_04/rock_04.png", y=.1, span=.5, brush=5)
BOULDERS = p("rd_hptex/rock_01/rock_01.png", x=.1, span=.6, brush=5)
MASONRY = p("rd_hptex/rock_02/rock_02.png", x=.2, y=.2, span=.4, brush=6)
COLUMNS = p("rd_hptex/rock_04/rock_04.png", y=.3, span=.5, turn=1, brush=5)

SIDES = {
    "grass": (EARTH, "earth-side", "grass"),
    "moss": (EARTH, "earth-side", "moss"),
    "tall-grass": (EARTH, "earth-side", "tall-grass"),
    "thorns": (EARTH, "earth-side", "thorns"),
    "dirt": (EARTH, "earth-side", None),
    "packed-dirt": (EARTH, "earth-side", "packed-dirt"),
    "sand": (EARTH, "sand", None),
    "stone": (BOULDERS, "stone", None),
    "flagstone": (MASONRY, "flagstone", None),
    "marble": (MASONRY, "marble", None),
    "shrine": (MASONRY, "shrine", None),
    "basalt": (COLUMNS, "basalt", None),
    "ash": (COLUMNS, "basalt", "ash"),
    "lava": (COLUMNS, "basalt", "lava"),
    "crystal": (p(TINY3 + "Gem/Gem_11-256x256.png", span=.6, turn=1, brush=4), "crystal", None),
    "snow": (BOULDERS, "stone", "snow"),
    "frozen-stone": (BOULDERS, "frozen-stone", None),
    "ice": (COLUMNS, "ice", None),
    "shallow-water": (BOULDERS, "stone", "shallow-water"),
    "miasma": (EARTH, "earth-side", "miasma"),
    "updraft-vent": (BOULDERS, "stone", None),
    "ceramic": (MASONRY, "ceramic", None),
}
# Masonry sides: colour of the joints and of the lit edge of each block.
JOINTS = {"flagstone": ("55463c", "d3c2a2"), "marble": ("a79c98", "fffaf0"),
          "shrine": ("5d4038", "f3e2b4"), "ceramic": ("7d93a8", "fffaf0")}
# How far the top hangs down: (shortest, longest, tuft width) in pixels.
LIPS = {"grass": (6, 13, 4), "tall-grass": (9, 20, 3), "moss": (6, 15, 7), "thorns": (4, 9, 5),
        "packed-dirt": (3, 6, 8), "ash": (4, 9, 8), "lava": (5, 24, 8), "snow": (7, 15, 9),
        "shallow-water": (5, 9, 9), "miasma": (6, 17, 9)}


# ---------------------------------------------------------------- drawn details

def slab_seams(tile, cell, seam, light, shift=0, length=None):
    """Joints between slabs: a dark line with a lit edge on the slab below it."""
    out, length = tile.copy(), length or cell
    for row, y in enumerate(range(0, SIZE, cell)):
        out[y] = rgb(seam)
        out[(y + 1) % SIZE] = 0.5 * out[(y + 1) % SIZE] + 0.5 * rgb(light)
        for x in range((row % 2) * shift, SIZE + (row % 2) * shift, length):
            out[y:y + cell, x % SIZE] = rgb(seam)
            out[y + 1:y + cell, (x + 1) % SIZE] = 0.5 * out[y + 1:y + cell, (x + 1) % SIZE] + 0.5 * rgb(light)
    return out


def rivets(tile, cell, dark, light, inset=5):
    """A 3 px rivet in each corner of each plate."""
    out = tile.copy()
    for y0 in range(0, SIZE, cell):
        for x0 in range(0, SIZE, cell):
            for y in (y0 + inset, y0 + cell - inset + 1):
                for x in (x0 + inset, x0 + cell - inset + 1):
                    out[y - 1:y + 2, x - 1:x + 2] = rgb(dark)
                    out[y - 1:y + 1, x - 1:x + 1] = rgb(light)
    return out


def brass_plates(tile, variant):
    return rivets(slab_seams(tile, 32, "4a2e1e", "f3d78c"), 32, "5b3a22", "f6dc96")


def charged_seams(tile, variant):
    """Plates whose joints glow, with a short branch of current per plate."""
    glow, core = rgb("35829a"), rgb("a4e3dc")
    out = rivets(tile, 32, "1b2230", "9fb2bf", inset=7)
    line = np.zeros((SIZE, SIZE))
    line[0] = line[32] = line[:, 0] = line[:, 32] = 1
    rng = np.random.default_rng(40 + variant)
    for y0 in (0, 32):
        for x0 in (0, 32):
            x, y = x0 + int(rng.integers(12, 21)), y0
            for _ in range(int(rng.integers(8, 13))):
                y += 1
                x += int(rng.integers(-1, 2))
                line[y % SIZE, x % SIZE] = 1
    near = (sum(np.roll(line, s, a) for a in (0, 1) for s in (-1, 1)) > 0) & (line == 0)
    out[near] = 0.45 * out[near] + 0.55 * glow
    out[line == 1] = core
    return out


def brambles(tile, variant):
    """Arching thorny canes over the dark ground."""
    out = tile.copy()
    rng = np.random.default_rng(7 + variant)
    dark, mid, lit, spike = (rgb(c) for c in ("2b1d26", "6d3f4c", "9a5f5f", "e3cda6"))
    for cane in range(6):
        x, y = rng.uniform(8, 56, 2)
        angle, bend = rng.uniform(0, 2 * np.pi), rng.choice([-1, 1]) * rng.uniform(.03, .07)
        points = []
        for _ in range(int(rng.integers(34, 48))):
            x, y, angle = x + np.cos(angle), y + np.sin(angle), angle + bend
            points.append((int(round(x)), int(round(y)), angle))
        for px, py, _ in points:
            for dy in (0, 1, 2):
                for dx in (0, 1):
                    out[(py + dy) % SIZE, (px + dx) % SIZE] = dark
        for px, py, _ in points:
            out[(py + 1) % SIZE, px % SIZE] = mid
            out[py % SIZE, px % SIZE] = lit
        for k, (px, py, a) in enumerate(points[3::6]):
            side = a + (np.pi / 2 if k % 2 else -np.pi / 2)
            for step in (1.6, 2.7):
                out[int(round(py + step * np.sin(side))) % SIZE,
                    int(round(px + step * np.cos(side))) % SIZE] = spike
    return out


def marble_slabs(tile, variant):
    return slab_seams(tile, 32, "a99d96", "fffaf0", shift=16)


def radius_and_angle():
    y, x = np.mgrid[:SIZE, :SIZE] - (SIZE - 1) / 2
    return np.hypot(x, y), np.arctan2(y, x), x, y


def shrine_inlay(tile, variant):
    """Warm slabs with a ring and a diamond of violet and gold set into them."""
    out = slab_seams(tile, 32, "8d6946", "f8ebc6")
    radius, _, x, y = radius_and_angle()
    diamond = np.abs(x) + np.abs(y)
    violet, gold = rgb("6b4a68"), rgb("f0c766")
    for shape, middle in ((radius, 24), (diamond, 14)):
        out[np.abs(shape - middle) < 2.6] = rgb("7d5638")
        out[np.abs(shape - middle) < 1.5] = gold if shape is radius else violet
    core = diamond < 6
    out[core] = gold if variant == 0 else violet
    return out


def glazed_tiles(tile, variant):
    """A checker of cream and blue glaze, with a small stud where the corners meet."""
    out = tile.copy()
    y, x = np.mgrid[:SIZE, :SIZE]
    blue = (x // 16 + y // 16) % 2 == 1
    out[blue] = out[blue] * np.array([.62, .78, .88])
    out = slab_seams(out, 16, "a39a8c", "fffaf0")
    stud = np.abs((x + 8) % 16 - 8) + np.abs((y + 8) % 16 - 8)
    out[stud < 3] = rgb("b0623f")
    return out


def wind_vent(tile, variant):
    """A round stone vent with bars, and pale air spiralling up out of it."""
    out = slab_seams(tile, 64, "5d5854", "cbc1ad")
    radius, angle, x, y = radius_and_angle()
    out[radius < 27] = rgb("5d5854")
    rim = (radius >= 21) & (radius < 26)
    out[rim] = np.where((np.floor((angle / np.pi + 1) * 6) % 2 == 0)[rim][:, None], rgb("c4baa6"), rgb("aaa091"))
    hole = radius < 20
    out[hole] = rgb("263c46")
    swirl = np.sin(3 * angle + radius * .42 + variant * 1.6)
    out[hole & (swirl > -.1)] = rgb("3f7780")
    out[hole & (swirl > .45)] = rgb("7fbfba")
    out[hole & (swirl > .85)] = rgb("d6f3e6")
    bars = hole & (np.abs((x + 32) % 10 - 5) < 1.1)
    out[bars] = rgb("4d4a4c")
    return out


DETAILS = {"shrine": shrine_inlay, "ceramic": glazed_tiles, "updraft-vent": wind_vent,
           "brass": brass_plates, "charged-plating": charged_seams,
           "thorns": brambles, "marble": marble_slabs}


# ---------------------------------------------------------------- tiles

def make_tops(src, recipe):
    """All variants of one material. They share the brightness at the border."""
    mask = border_mask()
    maps = [sum(w * src.patch(n, **o) for w, n, o in layers) for layers in recipe["tops"]]
    tiles = []
    for k, level in enumerate(maps):
        if k:
            level = mask * maps[0] + (1 - mask) * level
        if recipe.get("structured"):
            # broad worn and polished areas, so equal layouts still differ
            rng = np.random.default_rng(100 + k)
            wear = soft(rng.standard_normal((SIZE, SIZE)), 3)
            level = level + recipe["structured"] * (1 - mask) * wear / wear.std()
        tiles.append(paint(level, recipe["ramp"]))
    return tiles


def hang(body, top, name):
    """Hang a ragged lip of the top material over a side, with a shadow under it."""
    low, high, tuft = LIPS[name]
    rng = np.random.default_rng(sum(map(ord, name)))
    knots = SIZE // tuft
    heights = rng.uniform(low, high, knots)
    x = np.arange(SIZE) * knots / SIZE
    k, t = x.astype(int), x - x.astype(int)
    t = t * t * (3 - 2 * t)
    lip = (heights[k % knots] * (1 - t) + heights[(k + 1) % knots] * t).round().astype(int)
    out = body.copy()
    darkest, lightest = rgb(RAMPS[RECIPES[name]["ramp"]][0][0]), rgb(RAMPS[RECIPES[name]["ramp"]][-1][0])
    for col, h in enumerate(lip):
        out[h:h + 3, col] = out[h:h + 3, col] * np.array([.50, .62, .80])[:, None]
        out[:h, col] = top[:h, col]
        out[h - 1, col] = darkest if name not in ("snow", "lava") else out[h - 1, col] * .82
        out[0, col] = 0.5 * out[0, col] + 0.5 * lightest
    return out


def make_side(src, name, top):
    if name in ("brass", "charged-plating"):
        return None  # the plates of the top also serve as the side
    (_, source, options), ramp, lip = SIDES[name]
    body = paint(src.patch(source, **options), ramp)
    if name in JOINTS:
        body = slab_seams(body, 16, *JOINTS[name], shift=16, length=32)
    return hang(body, top, lip) if lip else body


def save(tile, path):
    im = Image.fromarray(np.clip(tile.round(), 0, 255).astype(np.uint8), "RGB")
    im.quantize(64, dither=Image.Dither.NONE).save(path, optimize=True)


def contact_sheet(rows, path, zoom=2):
    """Each tile 3x3, then the variants mixed, enlarged with nearest neighbour."""
    from PIL import ImageDraw
    cell, gap, label = SIZE * 3 * zoom, 10, 14
    across = 5 * (cell + gap) + gap
    sheet = Image.new("RGB", (across * 2, ((len(rows) + 1) // 2) * (cell + gap + label)), "#26262b")
    draw = ImageDraw.Draw(sheet)
    for r, (name, tops, side) in enumerate(rows):
        x0, y0 = (r % 2) * across + gap, (r // 2) * (cell + gap + label)
        pick = np.random.default_rng(r).integers(0, len(tops), (3, 3))
        mixed = np.concatenate([np.concatenate([tops[v] for v in row], 1) for row in pick], 0)
        blocks = [np.tile(t, (3, 3, 1)) for t in tops] + [None] * (3 - len(tops)) + [mixed]
        blocks.append(None if side is None else np.tile(side, (3, 3, 1)))
        draw.text((x0, y0 + 1), name, fill="#ffffff")
        for c, b in enumerate(blocks):
            if b is not None:
                im = Image.fromarray(np.clip(b.round(), 0, 255).astype(np.uint8), "RGB")
                sheet.paste(im.resize((cell, cell), Image.NEAREST), (x0 + c * (cell + gap), y0 + label))
    sheet.save(path)


def main():
    args = sys.argv[1:]
    sheet = None
    if "--sheet" in args:
        at = args.index("--sheet")
        sheet = args[at + 1]
        del args[at:at + 2]
    if not args:
        raise SystemExit(__doc__)
    src = Sources(args[0])
    out = Path(args[1]) if len(args) > 1 else Path(__file__).resolve().parents[1] / "public/assets/terrain"
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    for name, recipe in RECIPES.items():
        tops = make_tops(src, recipe)
        if name in DETAILS:
            tops = [DETAILS[name](t, k) for k, t in enumerate(tops)]
        side = make_side(src, name, tops[0])
        for k, tile in enumerate(tops):
            save(tile, out / f"{name}_top_{k}.png")
        if side is not None:
            save(side, out / f"{name}_side_0.png")
        rows.append((name, tops, side))
    if sheet:
        contact_sheet(rows, sheet)
    print(f"{len(rows)} materials written to {out}")


if __name__ == "__main__":
    main()
