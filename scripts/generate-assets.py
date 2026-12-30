#!/usr/bin/env python3
"""
Pebble the Penguin — original art generator (Python + Pillow + numpy).

Every pixel of the game's art is produced here from code: no external images,
fonts or scans are used. Running this script rewrites public/assets/**.

    python3 scripts/generate-assets.py

Outputs (all PNG, RGBA):
  characters/pebble.png        48x48 frames: idle, walk, run, sprint, slide, jump, fall,
                               dive, swim, hurt, victory, defeat, skid, land
  enemies/*.png                frostbot, snowhopper, aquabot sprite strips
  bosses/captain-blubber.png   96x72 frames (idle, tell, recover, hurt, defeat)
  items/gems.png               16x16 x4 tints   items/health.png 16x16 x2
  items/fx.png                 8x8 white pixel + snowball / burst frames
  environments/props.png       32x32 prop atlas (named manifest in TS)
  backgrounds/*.png            424x240 parallax layer images
  ui/hearts.png                heart full / empty / half 16x16
  ui/icons.png                 pebble, clock, life, pause, joystick, dpad icons
  ui/logo.png                  title logo (bitmap font)
  fonts/pixel5x7.png           5x7 bitmap font, ASCII 32..126
  intro/intro_1..5.png         424x240 storyboard panels
"""
from __future__ import annotations

import math
import os
import random

import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
ASSETS = os.path.join(ROOT, 'public', 'assets')

# --- Palette (kept in sync with src/config/game.ts) ---------------------------
P = {
    'navy': '#233B5D', 'navy_d': '#16273F', 'feather_hi': '#426487', 'belly': '#F1F0DF', 'belly_sh': '#C9CCBC',
    'shadow': '#121E30', 'scarf': '#D63845', 'scarf_hi': '#F05257', 'beak': '#F3A244', 'beak_d': '#C8762E',
    'eye': '#0B1420', 'white': '#FFFFFF', 'coast': '#72C9ED', 'ice_pale': '#B8E7F5', 'snow': '#F3FAFC',
    'snow_sh': '#D6E7F2', 'stone': '#41718D', 'stone_d': '#2D516B', 'stone_l': '#5D8FAB',
    'cavern_deep': '#172B4D', 'cavern_mid': '#427BBA', 'crystal': '#62DCCD', 'crystal_violet': '#A685E8',
    'water_deep': '#153F71', 'water_mid': '#29ADC0', 'water_hi': '#73D9D7',
    'coral': '#D591BE', 'harbour_d': '#28384C', 'harbour_m': '#536A7B', 'lamp': '#E3A44A',
    'peach': '#F7B27A', 'amber': '#E8834A', 'lavender': '#8E7BB5', 'gold': '#FFD447', 'gold_d': '#C9962B',
    'black': '#0B1420', 'red': '#E8443A', 'green': '#6FCF7A', 'steel': '#9FB4C4', 'steel_d': '#5F7789',
}


def hexrgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip('#')
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


C = {k: hexrgb(v) for k, v in P.items()}


def save(img: Image.Image, rel: str) -> None:
    path = os.path.join(ASSETS, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    print('  wrote', rel, img.size)


def new(w: int, h: int, col=(0, 0, 0, 0)) -> Image.Image:
    return Image.new('RGBA', (w, h), col)


# -----------------------------------------------------------------------------
# Low level drawing helpers (hard pixels only, no anti-aliasing)
# -----------------------------------------------------------------------------
def rect(d: ImageDraw.ImageDraw, x0, y0, x1, y1, col):
    """Filled rectangle with inclusive integer bounds."""
    if x1 < x0 or y1 < y0:
        return
    d.rectangle([int(x0), int(y0), int(x1), int(y1)], fill=col)


def ell(d: ImageDraw.ImageDraw, cx, cy, rx, ry, col):
    d.ellipse([int(round(cx - rx)), int(round(cy - ry)), int(round(cx + rx)), int(round(cy + ry))], fill=col)


def px(d, x, y, col):
    d.point((int(x), int(y)), fill=col)


def line(d, pts, col, width=1):
    d.line([(int(round(x)), int(round(y))) for x, y in pts], fill=col, width=width)


def tri(d, pts, col):
    d.polygon([(int(round(x)), int(round(y))) for x, y in pts], fill=col)


def shade_col(col, f):
    r, g, b = col[:3]
    a = col[3] if len(col) > 3 else 255
    if f >= 0:
        r = r + (255 - r) * f
        g = g + (255 - g) * f
        b = b + (255 - b) * f
    else:
        r = r * (1 + f)
        g = g * (1 + f)
        b = b * (1 + f)
    return (int(max(0, min(255, r))), int(max(0, min(255, g))), int(max(0, min(255, b))), a)


# -----------------------------------------------------------------------------
# PEBBLE THE PENGUIN  (48x48 frames, feet baseline y=44, facing right)
# -----------------------------------------------------------------------------
PW = 48


def draw_pebble(pose: str, f: int, n: int) -> Image.Image:
    """Draw one 48x48 frame of Pebble. `f` of `n` frames in the animation."""
    im = new(PW, PW)
    d = ImageDraw.Draw(im)
    u = f / max(1, n)  # 0..1 phase
    phase = 2 * math.pi * u

    # Defaults (standing, facing right, centred at x=22)
    body_cx, body_cy = 22.0, 29.0
    bob = 0
    tilt = 0.0  # visual only
    flipper_a = 0.0     # radians above horizontal for the near flipper
    feet = [(18, 43), (27, 43)]   # foot anchors
    eye = 'open'
    scarf_wave = math.sin(phase)
    stretch_x, stretch_y = 1.0, 1.0
    horizontal = False

    if pose == 'idle':
        bob = [0, 0, -1, -1, 0, 0, 0, 0][f % 8]
        if (f % 8) == 5:
            eye = 'blink'
        flipper_a = -0.15 + 0.08 * math.sin(phase)
    elif pose == 'idle_impatient':
        bob = [0, -1, 0, 0, -1, 0][f % 6]
        feet = [(18, 43), (27, 43)]
        if (f % 12) in (9, 10):
            eye = 'blink'
        if (f % 12) >= 6:
            feet = [(16, 42), (28, 43)]   # taps foot
        flipper_a = 0.25 * math.sin(phase)
    elif pose == 'walk':
        bob = [0, -1, 0, 0, -1, 0, 0, -1][f % 8]
        sw = math.sin(phase) * 4
        feet = [(18 + sw, 43 - max(0, sw) * 0.5), (27 - sw, 43 - max(0, -sw) * 0.5)]
        flipper_a = -0.1 + 0.35 * math.sin(phase)
        tilt = 0.03
    elif pose == 'run':
        bob = [0, -1, -2, -1, 0, -1, -2, -1][f % 8]
        sw = math.sin(phase) * 6
        feet = [(18 + sw, 43 - max(0, sw) * 0.6), (27 - sw, 43 - max(0, -sw) * 0.6)]
        flipper_a = -0.45 + 0.45 * math.sin(phase)
        tilt = 0.14
        stretch_x, stretch_y = 1.05, 0.97
    elif pose == 'sprint':
        bob = [0, -1, -2, -2, 0, -1, -2, -2][f % 8]
        sw = math.sin(phase) * 8
        feet = [(17 + sw, 43 - max(0, sw) * 0.7), (28 - sw, 43 - max(0, -sw) * 0.7)]
        flipper_a = -0.8 + 0.3 * math.sin(phase)
        tilt = 0.3
        stretch_x, stretch_y = 1.12, 0.92
    elif pose == 'slide':
        horizontal = True
        bob = [0, 0, 1, 1, 0, 0][f % 6]
        flipper_a = -1.2
        feet = [(-1, 42), (1, 44)]
        eye = 'determined'
    elif pose == 'skid':
        bob = [0, 1, 0, 1, 0, 1][f % 6]
        feet = [(24, 43), (30, 42)]
        flipper_a = 0.9 + 0.2 * math.sin(phase)
        tilt = -0.28
        eye = 'determined'
    elif pose == 'jump':
        bob = [-2, -2, -1, -1][f % 4]
        feet = [(20, 41), (26, 40)]
        flipper_a = 1.35 + 0.2 * math.sin(phase)
        stretch_x, stretch_y = 0.94, 1.1
        eye = 'open'
    elif pose == 'fall':
        bob = [-1, -1, 0, 0][f % 4]
        feet = [(19, 42), (26, 42)]
        flipper_a = 2.3 + 0.15 * math.sin(phase)
        stretch_x, stretch_y = 0.96, 1.08
        eye = 'wide'
    elif pose == 'land':
        bob = [2, 1, 0, 0][f % 4]
        feet = [(17, 43), (28, 43)]
        stretch_x, stretch_y = 1.12 - 0.03 * f, 0.86 + 0.035 * f
        flipper_a = 0.5
        eye = 'blink' if f == 0 else 'open'
    elif pose == 'dive':
        tilt = 0.6 + 0.1 * math.sin(phase)
        bob = -1
        feet = [(23, 41), (29, 40)]
        flipper_a = 1.9
        eye = 'determined'
    elif pose == 'swim':
        horizontal = True
        bob = int(round(math.sin(phase) * 1.0))
        flipper_a = 0.6 * math.sin(phase) - 0.4
        feet = [(-3, 39), (-1, 43)]
        eye = 'open'
    elif pose == 'hurt':
        bob = [-1, 0, 0, -1][f % 4]
        feet = [(16, 41), (29, 42)]
        flipper_a = 2.0 + 0.4 * math.sin(phase)
        tilt = -0.3
        eye = 'x'
    elif pose == 'victory':
        bob = [-1, -2, -1, 0, -1, -2, -1, 0][f % 8]
        feet = [(18, 43), (27, 43)]
        flipper_a = 2.2 + 0.45 * math.sin(phase)
        eye = 'happy'
    elif pose == 'defeat':
        horizontal = True
        bob = [0, 0, 1, 1, 2, 2, 2, 2][f % 8]
        flipper_a = -0.3
        feet = [(-4, 44), (0, 45)]
        eye = 'x'
        tilt = 0.05

    # --- Horizontal body variant (slide / swim / defeat): build on a temp layer then rotate slightly
    if horizontal:
        layer = new(PW, PW)
        ld = ImageDraw.Draw(layer)
        cx, cy = 24.0, 33.0 + bob
        # body (stretched low)
        ell(ld, cx, cy, 16, 9, C['navy'])
        ell(ld, cx - 1, cy + 2, 13, 6, C['belly'])
        rect(ld, cx - 12, cy + 5, cx + 8, cy + 8, C['belly_sh'])
        # head at the right
        hx, hy = cx + 15, cy - 3
        ell(ld, hx, hy, 8, 7, C['navy'])
        ell(ld, hx - 1, hy - 2, 5, 4, C['navy'])  # crown
        px(ld, hx - 3, hy - 5, C['feather_hi'])
        line(ld, [(hx - 5, hy - 4), (hx - 1, hy - 5)], C['feather_hi'])
        # eye
        if eye == 'x':
            line(ld, [(hx + 1, hy - 2), (hx + 4, hy + 1)], C['eye'])
            line(ld, [(hx + 4, hy - 2), (hx + 1, hy + 1)], C['eye'])
        elif eye == 'determined':
            rect(ld, hx + 1, hy - 1, hx + 4, hy + 1, C['white'])
            rect(ld, hx + 3, hy - 1, hx + 4, hy + 1, C['eye'])
            line(ld, [(hx, hy - 3), (hx + 5, hy - 2)], C['eye'])
        else:
            rect(ld, hx + 1, hy - 3, hx + 4, hy + 1, C['white'])
            rect(ld, hx + 3, hy - 2, hx + 4, hy, C['eye'])
        # beak
        tri(ld, [(hx + 7, hy), (hx + 13, hy + 2), (hx + 7, hy + 4)], C['beak'])
        line(ld, [(hx + 8, hy + 3), (hx + 11, hy + 3)], C['beak_d'])
        # belly patch on head
        ell(ld, hx + 1, hy + 4, 4, 2, C['belly'])
        # scarf wrapped + trailing tails behind (left)
        rect(ld, hx - 8, hy + 4, hx + 3, hy + 8, C['scarf'])
        line(ld, [(hx - 6, hy + 5), (hx + 1, hy + 5)], C['scarf_hi'])
        tail = 14 + int(round(3 * scarf_wave))
        line(ld, [(hx - 8, hy + 7), (hx - 8 - tail * 0.6, hy + 5 + scarf_wave * 2), (hx - 8 - tail, hy + 8 - scarf_wave * 3)], C['scarf'], 2)
        line(ld, [(hx - 8, hy + 8), (hx - 8 - tail * 0.5, hy + 10 - scarf_wave), (hx - 8 - tail * 0.8, hy + 12)], C['scarf_hi'], 1)
        # flippers (near side sweeping back/up)
        fx0, fy0 = cx + 2, cy - 2
        fa = flipper_a if pose != 'defeat' else 0.4
        fx1 = fx0 - math.cos(fa) * 12
        fy1 = fy0 - math.sin(fa) * 9
        tri(ld, [(fx0 + 3, fy0), (fx0 - 2, fy0 + 5), (fx1, fy1)], C['navy'])
        line(ld, [(fx0 + 1, fy0 + 3), (fx1 + 1, fy1 + 1)], C['feather_hi'])
        # feet sticking back
        for (fx, fy) in feet:
            ell(ld, fx, fy + 1, 4, 2, C['beak'])
            line(ld, [(fx - 2, fy + 2), (fx + 3, fy + 2)], C['beak_d'])
        # outline pixels top-left light, bottom shadow
        if pose == 'slide':
            # speed streaks behind
            for i, sx in enumerate((-8, -16, -24)):
                if (f + i) % 3 == 0:
                    line(ld, [(cx + sx - 4, cy - 3 + (i % 2) * 4), (cx + sx + 3, cy - 3 + (i % 2) * 4)], C['ice_pale'])
        if pose == 'swim':
            # bubbles near beak
            for i in range(2):
                if (f + i) % 2 == 0:
                    px(ld, hx + 15 + i * 3, hy - 4 - i * 3 - int(u * 3), C['white'])
        if pose == 'defeat':
            # dizzy stars
            for i in range(3):
                ang = phase + i * 2.1
                px(ld, hx + 2 + math.cos(ang) * 8, hy - 11 + math.sin(ang) * 2, C['gold'])
        rot = math.degrees(tilt) if pose == 'defeat' else (0 if pose == 'swim' else -6)
        layer = layer.rotate(rot, resample=Image.NEAREST, center=(cx, cy))
        im.alpha_composite(layer)
        return im

    # --- Upright body ---------------------------------------------------------------
    cx = body_cx
    cy = body_cy + bob
    rx = 10.5 * stretch_x
    ry = 14.0 * stretch_y
    # feet (behind body)
    for (fx, fy) in feet:
        ell(d, fx, fy, 4.5, 2.2, C['beak'])
        line(d, [(fx - 3, fy + 1), (fx + 3, fy + 1)], C['beak_d'])
    # tail
    tri(d, [(cx - rx + 1, cy + ry - 6), (cx - rx - 5, cy + ry - 2), (cx - rx + 1, cy + ry - 1)], C['navy'])
    # far flipper (peeks from behind)
    tri(d, [(cx + rx - 2, cy - 2), (cx + rx + 3, cy + 4), (cx + rx - 1, cy + 8)], C['navy_d'])
    # body
    ell(d, cx, cy, rx, ry, C['navy'])
    # crown / highlights
    ell(d, cx - 1, cy - ry + 4, rx * 0.7, 6.0, C['navy'])
    for i in range(4):
        px(d, cx - 6 + i * 2, cy - ry + 3 + (i % 2), C['feather_hi'])
    line(d, [(cx - 7, cy - 4), (cx - 6, cy - 8)], C['feather_hi'])
    # belly
    ell(d, cx + 1.5, cy + 3.5, rx * 0.62, ry * 0.7, C['belly'])
    rect(d, cx - 5, cy + ry - 4, cx + 5, cy + ry - 2, C['belly_sh'])
    px(d, cx + 6, cy + 6, C['belly_sh'])
    px(d, cx + 7, cy + 8, C['belly_sh'])
    # head blend: face patch in front (right side of head)
    hx, hy = cx + 4.0, cy - ry + 6.0
    ell(d, hx + 1, hy + 2, 6.2, 5.8, C['navy'])
    # scarf
    sy = cy - ry + 12
    rect(d, cx - 8, sy, cx + 9, sy + 3, C['scarf'])
    line(d, [(cx - 6, sy + 1), (cx + 5, sy + 1)], C['scarf_hi'])
    # scarf knot + trailing tails to the left, animated
    rect(d, cx - 10, sy + 1, cx - 7, sy + 4, C['scarf'])
    t1 = 9 + int(round(2.5 * scarf_wave))
    t2 = 7 + int(round(2.5 * math.sin(phase + 1.3)))
    line(d, [(cx - 9, sy + 2), (cx - 9 - t1 * 0.6, sy + 3 + math.sin(phase) * 2.5), (cx - 9 - t1, sy + 4 + math.sin(phase + 0.6) * 3.5)], C['scarf'], 2)
    line(d, [(cx - 9, sy + 4), (cx - 9 - t2 * 0.5, sy + 6), (cx - 9 - t2, sy + 8 - math.sin(phase) * 2)], C['scarf_hi'], 1)
    # eyes
    ex, ey = hx + 1.5, hy - 0.5
    if eye == 'blink':
        line(d, [(ex - 1, ey + 1), (ex + 2, ey + 1)], C['eye'])
    elif eye == 'happy':
        line(d, [(ex - 2, ey + 1), (ex, ey - 1)], C['eye'])
        line(d, [(ex, ey - 1), (ex + 2, ey + 1)], C['eye'])
    elif eye == 'wide':
        ell(d, ex, ey, 3.0, 3.4, C['white'])
        ell(d, ex + 0.5, ey, 1.4, 1.6, C['eye'])
    elif eye == 'x':
        line(d, [(ex - 2, ey - 2), (ex + 2, ey + 2)], C['eye'])
        line(d, [(ex + 2, ey - 2), (ex - 2, ey + 2)], C['eye'])
    elif eye == 'determined':
        rect(d, ex - 2, ey - 2, ex + 2, ey + 2, C['white'])
        rect(d, ex, ey - 1, ex + 2, ey + 2, C['eye'])
        line(d, [(ex - 3, ey - 3), (ex + 3, ey - 2)], C['eye'])
    else:
        rect(d, ex - 2, ey - 3, ex + 2, ey + 2, C['white'])
        rect(d, ex, ey - 1, ex + 2, ey + 2, C['eye'])
        px(d, ex + 1, ey - 2, C['white'])
    # beak
    bx, by = hx + 5.5, hy + 2.5
    tri(d, [(bx - 1, by - 2), (bx + 8, by + 1), (bx - 1, by + 4)], C['beak'])
    line(d, [(bx, by + 2), (bx + 6, by + 2)], C['beak_d'])
    px(d, bx + 1, by - 1, C['white'])
    # cheek patch
    px(d, hx + 3, hy + 5, C['belly'])
    px(d, hx + 4, hy + 6, C['belly'])
    # near flipper
    fx0 = cx - 1.0
    fy0 = cy - 3.0
    fa = flipper_a
    fx1 = fx0 - math.cos(fa) * 9.0
    fy1 = fy0 - math.sin(fa) * 9.5
    mx, my = (fx0 + fx1) / 2 - 2.5, (fy0 + fy1) / 2 + 1.5
    tri(d, [(fx0 + 2, fy0 - 1), (fx0 - 1, fy0 + 5), (mx, my), (fx1, fy1)], C['navy'])
    line(d, [(fx0, fy0 + 2), (mx - 1, my)], C['feather_hi'])
    # white rim light on back
    for i in range(4):
        px(d, cx - rx + 3 + i * 0.2, cy - 4 + i * 3, C['feather_hi'])
    return im


PEBBLE_ANIMS = [
    ('idle', 4), ('idle_impatient', 6), ('walk', 8), ('run', 8), ('sprint', 8), ('slide', 6),
    ('skid', 6), ('jump', 4), ('fall', 4), ('land', 4), ('dive', 6), ('swim', 8), ('swim_fast', 6),
    ('hurt', 4), ('victory', 8), ('defeat', 8),
]


def gen_pebble() -> None:
    cols = max(n for _, n in PEBBLE_ANIMS)
    rows = len(PEBBLE_ANIMS)
    sheet = new(cols * PW, rows * PW)
    for r, (name, n) in enumerate(PEBBLE_ANIMS):
        pose = 'swim' if name == 'swim_fast' else name
        for f in range(n):
            fr = draw_pebble(pose, f, n)
            if name == 'swim_fast':
                # faster flipper strokes + more bubbles
                fr = draw_pebble('swim', f * 2 + 1, n * 2 + 1)
            sheet.alpha_composite(fr, (f * PW, r * PW))
    save(sheet, 'characters/pebble.png')
    import json
    meta = {'frameW': PW, 'frameH': PW, 'animations': {name: {'row': r, 'frames': n} for r, (name, n) in enumerate(PEBBLE_ANIMS)}}
    for target in (os.path.join(ASSETS, 'characters', 'pebble.json'), os.path.join(ROOT, 'src', 'rendering', 'pebbleAnimations.json')):
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, 'w') as fh:
            json.dump(meta, fh, indent=1)


# -----------------------------------------------------------------------------
# ENEMIES
# -----------------------------------------------------------------------------
def gen_frostbot() -> None:
    """Frostbot: small boxy snow-clearing robot with a spinning brush. 32x32, 4 frames."""
    W = 32
    sheet = new(W * 4, W)
    for f in range(4):
        im = new(W, W)
        d = ImageDraw.Draw(im)
        bob = [0, -1, 0, 1][f]
        # treads
        rect(d, 5, 25, 26, 28, C['steel_d'])
        for i in range(4):
            rect(d, 6 + i * 5 + (f % 2), 26, 8 + i * 5 + (f % 2), 27, C['steel'])
        # body shell
        rect(d, 7, 12 + bob, 24, 25 + bob, C['coast'])
        rect(d, 7, 12 + bob, 24, 14 + bob, C['ice_pale'])
        rect(d, 7, 22 + bob, 24, 25 + bob, C['stone'])
        rect(d, 6, 14 + bob, 7, 24 + bob, C['stone_d'])
        rect(d, 24, 14 + bob, 25, 24 + bob, C['stone_d'])
        # frost emblem
        px(d, 15, 17 + bob, C['white'])
        px(d, 14, 18 + bob, C['white'])
        px(d, 16, 18 + bob, C['white'])
        px(d, 15, 19 + bob, C['white'])
        # eyes (visor)
        rect(d, 10, 16 + bob, 21, 20 + bob, C['black'])
        eye_x = [11, 13, 15, 13][f]
        rect(d, eye_x, 17 + bob, eye_x + 1, 19 + bob, C['red'] if f % 2 == 0 else C['lamp'])
        rect(d, eye_x + 4, 17 + bob, eye_x + 5, 19 + bob, C['red'])
        # antenna
        line(d, [(15, 12 + bob), (15, 8 + bob)], C['steel_d'])
        px(d, 15, 7 + bob, C['red'] if f % 2 == 0 else C['gold'])
        # front brush (spins)
        bx = 26
        for i in range(6):
            ang = f * math.pi / 4 + i * math.pi / 3
            line(d, [(bx, 22 + bob), (bx + math.cos(ang) * 5, 22 + bob + math.sin(ang) * 5)], C['white'] if i % 2 == 0 else C['ice_pale'])
        ell(d, bx, 22 + bob, 2, 2, C['stone'])
        # exhaust puff
        if f in (1, 3):
            px(d, 4, 14 + bob - f, C['snow_sh'])
        sheet.alpha_composite(im, (f * W, 0))
    save(sheet, 'enemies/frostbot.png')


def gen_snowhopper() -> None:
    """Snowhopper: fluffy white rabbit-like critter that hops. 32x32, 4 frames: rest, crouch, leap, land."""
    W = 32
    sheet = new(W * 4, W)
    poses = [('rest', 0), ('crouch', 0.35), ('leap', 0.0), ('land', 0.2)]
    for f, (pose, squash) in enumerate(poses):
        im = new(W, W)
        d = ImageDraw.Draw(im)
        base = 28
        if pose == 'leap':
            # stretched airborne
            ell(d, 15, 16, 10, 6, C['snow'])
            ell(d, 15, 18, 8, 3.5, C['snow_sh'])
            ell(d, 25, 13, 5.5, 4.5, C['snow'])
            # ears back
            line(d, [(21, 9), (14, 4)], C['snow'], 2)
            line(d, [(23, 9), (17, 5)], C['ice_pale'], 2)
            px(d, 27, 12, C['eye'])
            px(d, 30, 14, C['coral'])
            rect(d, 23, 17, 26, 18, C['coral'])
            # hind legs kicked out
            ell(d, 6, 19, 3.5, 2.2, C['snow_sh'])
            ell(d, 10, 21, 3.0, 2.0, C['snow'])
        else:
            h = 13 - squash * 12
            cyb = base - h / 2 - (2 if pose == 'crouch' else 0)
            ell(d, 15, cyb, 9.5 + squash * 2, h / 2 + 1, C['snow'])
            ell(d, 15, cyb + h / 4, 7.5, h / 4, C['snow_sh'])
            ell(d, 23, cyb - h / 4, 5.5, 5, C['snow'])
            # ears up
            line(d, [(21, cyb - h / 2 - 2), (19, cyb - h / 2 - 9)], C['snow'], 2)
            line(d, [(24, cyb - h / 2 - 2), (24, cyb - h / 2 - 10)], C['snow'], 2)
            px(d, 20, cyb - h / 2 - 7, C['coral'])
            px(d, 25, cyb - h / 2 - 8, C['coral'])
            px(d, 25, cyb - h / 4 - 1, C['eye'])
            rect(d, 27, cyb - h / 4 + 1, 29, cyb - h / 4 + 2, C['coral'])
            # feet
            ell(d, 11, base - 1, 4, 2.2, C['snow_sh'])
            ell(d, 19, base - 1, 4, 2.2, C['snow_sh'])
            # tail puff
            ell(d, 5, cyb + 1, 2.5, 2.2, C['ice_pale'])
        # telegraph vignette on crouch/leap: little alert sparks
        if pose in ('crouch', 'leap'):
            px(d, 28, 6, C['gold'])
            px(d, 26, 4, C['gold'])
            px(d, 29, 3, C['gold'])
        sheet.alpha_composite(im, (f * W, 0))
    save(sheet, 'enemies/snowhopper.png')


def gen_aquabot() -> None:
    """Aqua Bot: underwater drone, 40x32, 4 frames (patrol A, patrol B, tell, dazed)."""
    W, H = 40, 32
    sheet = new(W * 4, H)
    for f in range(4):
        im = new(W, H)
        d = ImageDraw.Draw(im)
        mode = ['patrol', 'patrol', 'tell', 'dazed'][f]
        bob = [0, -1, 0, 1][f]
        cy = 16 + bob
        # tail fin
        tri(d, [(7, cy), (1, cy - 5), (2, cy + 5)], C['water_mid'] if mode != 'dazed' else C['stone'])
        # body
        ell(d, 20, cy, 13, 7.5, C['stone'])
        ell(d, 20, cy - 2, 11, 4.5, C['stone_l'])
        ell(d, 18, cy + 3, 9, 3.0, C['stone_d'])
        # canopy
        ell(d, 17, cy - 1, 6, 4.5, C['ice_pale'])
        ell(d, 18, cy - 1, 3.5, 3.0, C['coast'])
        # eye
        if mode == 'dazed':
            line(d, [(25, cy - 2), (28, cy + 1)], C['eye'])
            line(d, [(28, cy - 2), (25, cy + 1)], C['eye'])
        else:
            ell(d, 26, cy - 1, 3.2, 3.2, C['white'] if mode != 'tell' else C['red'])
            ell(d, 27, cy - 1, 1.6, 1.8, C['eye'])
        # jaws / drill mouth
        rect(d, 30, cy - 2, 34, cy + 2, C['steel'])
        for i in range(3):
            line(d, [(33 + i, cy - 3), (35 + i, cy + 3)], C['steel_d'])
        # propeller / vents
        for i in range(3):
            rect(d, 10 + i * 3, cy + 5, 11 + i * 3, cy + 6, C['black'])
        if mode == 'tell':
            # alert bubble
            for i in range(2):
                px(d, 34 + i * 2, cy - 10 - i * 2, C['gold'])
            px(d, 26, cy - 8, C['gold'])
        if mode == 'dazed':
            # stars
            px(d, 30, cy - 9, C['gold'])
            px(d, 34, cy - 7, C['gold'])
            px(d, 25, cy - 10, C['gold'])
        # small bubble trail
        px(d, 3, cy - 7 + (f % 2) * 2, C['water_hi'])
        sheet.alpha_composite(im, (f * W, 0))
    save(sheet, 'enemies/aquabot.png')


# -----------------------------------------------------------------------------
# BOSS: Captain Blubber's ice-drilling hovercraft (seal captain in a machine)
# -----------------------------------------------------------------------------
def gen_boss() -> None:
    """96x72 frames: 0 hover, 1 tell glow, 2 recover (dazed, hatch open), 3 hurt, 4 defeat (spinning wreck)."""
    W, H = 96, 72
    sheet = new(W * 5, H)
    for f in range(5):
        im = new(W, H)
        d = ImageDraw.Draw(im)
        cx, cy = 48, 36 + (2 if f == 2 else 0)
        # hover thrusters / bubbles below
        if f != 4:
            for i, tx in enumerate((26, 70)):
                ell(d, tx, cy + 26, 6, 3, C['steel_d'])
                if f != 3:
                    rect(d, tx - 4, cy + 28, tx + 4, cy + 30, C['coast'])
                    px(d, tx - 2 + (i * 3) % 5, cy + 33, C['ice_pale'])
        # hull: rounded hovercraft
        ell(d, cx, cy + 8, 38, 18, C['harbour_d'])
        ell(d, cx, cy + 4, 36, 14, C['harbour_m'])
        ell(d, cx - 4, cy, 28, 8, C['steel'])
        rect(d, cx - 34, cy + 12, cx + 34, cy + 18, C['harbour_d'])
        # hazard stripes
        for i in range(8):
            x = cx - 30 + i * 8
            tri(d, [(x, cy + 18), (x + 4, cy + 18), (x + 9, cy + 12), (x + 5, cy + 12)], C['lamp'] if f != 4 else C['stone_d'])
        # giant drill at the front (right)
        tri(d, [(cx + 30, cy + 2), (cx + 30, cy + 20), (cx + 46, cy + 11)], C['steel'])
        tri(d, [(cx + 30, cy + 2), (cx + 34, cy + 4), (cx + 40, cy + 11)], C['white'])
        for i in range(4):
            line(d, [(cx + 30 + i * 4, cy + 4 + i * 2), (cx + 34 + i * 4, cy + 18 - i * 2)], C['steel_d'])
        # back rotor / exhaust (left)
        rect(d, cx - 44, cy - 4, cx - 34, cy + 14, C['steel_d'])
        if f in (0, 1, 2, 3):
            for i in range(3):
                ang = i * 2.1 + f * 0.7
                line(d, [(cx - 39, cy + 4), (cx - 39 - 6 * math.cos(ang), cy + 4 - 6 * math.sin(ang))], C['steel'])
        # cockpit dome + Captain Blubber the seal
        dome = C['ice_pale'] if f != 1 else C['snow']
        ell(d, cx - 6, cy - 8, 16, 13, dome)
        # seal head inside the dome (or popped up when dazed)
        sy = cy - 10 + (4 if f == 2 else 0)
        ell(d, cx - 6, sy, 10, 8.5, C['stone_l'] if f != 3 else C['ice_pale'])
        ell(d, cx - 4, sy + 3, 7, 4.5, C['ice_pale'])
        # muzzle + nose + whiskers
        ell(d, cx + 1, sy + 1, 4, 3.5, C['ice_pale'])
        ell(d, cx + 3, sy, 2, 1.6, C['eye'])
        for i in range(2):
            line(d, [(cx + 3, sy + 2 + i), (cx + 9, sy + 1 + i * 2)], C['white'])
        # eyes
        if f == 3 or f == 4:
            for ex in (cx - 9, cx - 2):
                line(d, [(ex - 2, sy - 4), (ex + 2, sy - 1)], C['eye'])
                line(d, [(ex + 2, sy - 4), (ex - 2, sy - 1)], C['eye'])
        elif f == 2:
            for ex in (cx - 9, cx - 2):
                line(d, [(ex - 2, sy - 3), (ex, sy - 1), (ex + 2, sy - 3)], C['eye'])
        else:
            for ex in (cx - 9, cx - 2):
                ell(d, ex, sy - 2, 2.2, 2.6, C['white'])
                ell(d, ex + 1, sy - 2, 1.2, 1.4, C['eye'])
            # angry brows
            line(d, [(cx - 12, sy - 6), (cx - 6, sy - 4)], C['shadow'])
            line(d, [(cx + 1, sy - 6), (cx - 5, sy - 4)], C['shadow'])
        # captain's hat
        rect(d, cx - 14, sy - 12, cx + 2, sy - 9, C['scarf'])
        rect(d, cx - 16, sy - 9, cx + 4, sy - 8, C['scarf_hi'])
        px(d, cx - 6, sy - 11, C['gold'])
        # dome glass highlight / cracks
        if f in (0, 1, 2):
            line(d, [(cx - 18, cy - 14), (cx - 14, cy - 17)], C['white'], 2)
        else:
            line(d, [(cx - 20, cy - 12), (cx - 15, cy - 8), (cx - 17, cy - 3)], C['white'])
            line(d, [(cx + 4, cy - 16), (cx + 8, cy - 11)], C['white'])
        # heart pips on the hull
        for i in range(5):
            hx = cx - 26 + i * 7
            col = C['red'] if f != 4 else C['stone_d']
            rect(d, hx, cy + 8, hx + 1, cy + 9, col)
            rect(d, hx + 3, cy + 8, hx + 4, cy + 9, col)
            rect(d, hx, cy + 10, hx + 4, cy + 11, col)
            px(d, hx + 2, cy + 12, col)
        # telegraph glow
        if f == 1:
            for i in range(10):
                ang = i * math.pi / 5
                x0, y0 = cx + math.cos(ang) * 40, cy + math.sin(ang) * 26
                if (i + int(cx)) % 2 == 0:
                    px(d, int(x0), int(y0 + 6), C['gold'])
                    px(d, int(x0 + 1), int(y0 + 6), C['lamp'])
        if f == 2:
            # dizzy stars orbiting
            for i in range(4):
                ang = i * 1.57 + 0.5
                px(d, cx - 6 + math.cos(ang) * 18, cy - 24 + math.sin(ang) * 4, C['gold'])
            # sweat drop
            px(d, cx + 12, cy - 16, C['coast'])
            px(d, cx + 12, cy - 15, C['coast'])
        if f == 3:
            # impact flash
            for i in range(6):
                ang = i * math.pi / 3
                line(d, [(cx + math.cos(ang) * 30, cy + math.sin(ang) * 20), (cx + math.cos(ang) * 40, cy + math.sin(ang) * 28)], C['gold'])
        if f == 4:
            # burning wreck: smoke and sparks
            for i in range(4):
                ell(d, cx - 24 + i * 14, cy - 18 - i * 3, 6, 5, C['harbour_m'] if i % 2 == 0 else C['stone_d'])
            px(d, cx + 10, cy - 26, C['lamp'])
            px(d, cx - 4, cy - 30, C['gold'])
            px(d, cx + 26, cy - 18, C['lamp'])
        sheet.alpha_composite(im, (f * W, 0))
    save(sheet, 'bosses/captain-blubber.png')


# -----------------------------------------------------------------------------
# ITEMS & FX
# -----------------------------------------------------------------------------
def gem_shape(col, hi, dark, f=0):
    im = new(16, 16)
    d = ImageDraw.Draw(im)
    # faceted pebble-gem (rounded diamond with a penguin-egg silhouette)
    pts = [(8, 1), (13, 5), (14, 9), (10, 14), (6, 14), (2, 9), (3, 5)]
    d.polygon(pts, fill=col)
    d.polygon([(8, 1), (13, 5), (10, 8), (8, 6)], fill=hi)
    d.polygon([(3, 5), (8, 6), (10, 8), (6, 9), (4, 7)], fill=hi)
    d.polygon([(6, 14), (10, 14), (14, 9), (10, 11)], fill=dark)
    px(d, 5, 5, C['white'])
    px(d, 6, 5, C['white'])
    if f == 1:
        px(d, 11, 3, C['white'])
        px(d, 3, 11, C['white'])
    return im


def gen_items() -> None:
    tints = [(C['coast'], C['ice_pale'], C['stone']), (C['crystal'], C['white'], C['stone_d']),
             (C['crystal_violet'], C['coral'], C['cavern_deep']), (C['gold'], C['white'], C['gold_d'])]
    sheet = new(16 * 4, 16 * 2)
    for t, (col, hi, dark) in enumerate(tints):
        sheet.alpha_composite(gem_shape(col, hi, dark, 0), (t * 16, 0))
        sheet.alpha_composite(gem_shape(col, hi, dark, 1), (t * 16, 16))
    save(sheet, 'items/gems.png')

    # health pickup: warm fish-shaped morsel with a heart mark, 2 frames
    sheet = new(16 * 2, 16)
    for f in range(2):
        im = new(16, 16)
        d = ImageDraw.Draw(im)
        ell(d, 7, 8 + f, 5, 3.5, C['peach'])
        tri(d, [(12, 8 + f), (15, 5 + f), (15, 11 + f)], C['amber'])
        ell(d, 6, 8 + f, 3, 2.2, C['belly'])
        px(d, 4, 7 + f, C['eye'])
        # heart icon
        rect(d, 5, 7 + f, 5, 8 + f, C['red'])
        rect(d, 7, 7 + f, 7, 8 + f, C['red'])
        rect(d, 6, 9 + f, 6, 9 + f, C['red'])
        sheet.alpha_composite(im, (f * 16, 0))
    save(sheet, 'items/health.png')

    # FX sheet 16x16 frames: 0 snowball, 1 burst, 2 sparkle, 3 snowflake
    sheet = new(16 * 4, 16)
    im = new(16, 16); d = ImageDraw.Draw(im)
    ell(d, 8, 8, 5.5, 5.5, C['snow']); ell(d, 6, 6, 2.5, 2.5, C['white']); ell(d, 10, 10, 2.5, 2.5, C['snow_sh'])
    sheet.alpha_composite(im, (0, 0))
    for k in range(3):
        im = new(16, 16); d = ImageDraw.Draw(im)
        r = 3 + k * 2
        for i in range(8):
            ang = i * math.pi / 4
            px(d, 8 + math.cos(ang) * r, 8 + math.sin(ang) * r, C['white'] if k < 2 else C['ice_pale'])
            if k == 0:
                px(d, 8 + math.cos(ang) * 2, 8 + math.sin(ang) * 2, C['snow'])
        sheet.alpha_composite(im, (16 + k * 16, 0))
    im = new(16, 16); d = ImageDraw.Draw(im)
    for i in range(4):
        line(d, [(8 - math.cos(i * 0.785) * 6, 8 - math.sin(i * 0.785) * 6), (8 + math.cos(i * 0.785) * 6, 8 + math.sin(i * 0.785) * 6)], C['ice_pale'])
    ell(d, 8, 8, 2, 2, C['white'])
    sheet.alpha_composite(im, (48, 0))
    save(sheet, 'items/fx.png')


# -----------------------------------------------------------------------------
# PROPS ATLAS (32x48 cells, 8 columns): named in src/rendering/assets.ts
# -----------------------------------------------------------------------------
PROPS = ['snow_tuft', 'spire', 'colony', 'crystal_cluster', 'crystal_flower', 'crate', 'lamp', 'banner',
         'ruin_pillar', 'frozen_fall', 'arch', 'ruin_arch', 'crane', 'beacon', 'signpost', 'penguin_flag']
PW2, PH2 = 32, 48


def gen_props() -> None:
    cols = 8
    rows = (len(PROPS) + cols - 1) // cols
    sheet = new(cols * PW2, rows * PH2)
    for i, name in enumerate(PROPS):
        im = new(PW2, PH2)
        d = ImageDraw.Draw(im)
        base = PH2 - 1  # bottom of the cell = ground line
        if name == 'snow_tuft':
            for k, (x, h) in enumerate(((10, 6), (16, 9), (22, 5), (14, 4), (20, 3))):
                line(d, [(x, base), (x, base - h)], C['snow'] if k % 2 == 0 else C['ice_pale'])
                px(d, x + 1, base - h + 2, C['snow_sh'])
            ell(d, 16, base, 12, 2, C['snow_sh'])
        elif name == 'spire':
            tri(d, [(16, base - 30), (26, base), (6, base)], C['ice_pale'])
            tri(d, [(16, base - 30), (20, base), (11, base)], C['snow'])
            line(d, [(16, base - 28), (16, base - 4)], C['white'])
            tri(d, [(24, base - 10), (30, base), (20, base)], C['coast'])
            line(d, [(22, base - 6), (26, base - 2)], C['white'])
        elif name == 'colony':
            for k, (x, s) in enumerate(((7, 5), (13, 7), (19, 6), (25, 4))):
                body = C['navy'] if k % 2 == 0 else C['navy_d']
                ell(d, x, base - s - 2, 3, s, body)
                ell(d, x + 1, base - s, 1.6, s * 0.6, C['belly'])
                px(d, x + 1, base - s - 4, C['beak'])
            ell(d, 16, base, 13, 2, C['snow'])
        elif name == 'crystal_cluster':
            for k, (x, h, w, col) in enumerate(((10, 16, 4, 'crystal'), (17, 26, 5, 'crystal_violet'), (23, 13, 3, 'crystal'))):
                tri(d, [(x, base - h), (x + w, base), (x - w, base)], C[col])
                line(d, [(x, base - h + 2), (x - 1, base - 3)], shade_col(C[col], 0.5))
                line(d, [(x - w + 1, base - 1), (x, base - h + 6)], shade_col(C[col], 0.35))
        elif name == 'crystal_flower':
            line(d, [(16, base), (16, base - 16)], C['crystal'], 2)
            ell(d, 16, base - 18, 5, 4, C['crystal_violet'])
            ell(d, 16, base - 18, 2, 1.6, C['gold'])
            ell(d, 11, base - 13, 3, 1.6, C['crystal'])
            ell(d, 21, base - 13, 3, 1.6, C['crystal'])
            px(d, 12, base - 6, C['crystal'])
            px(d, 20, base - 8, C['crystal'])
        elif name == 'crate':
            rect(d, 6, base - 18, 25, base, C['stone'])
            rect(d, 6, base - 18, 25, base - 16, C['stone_l'])
            rect(d, 6, base - 2, 25, base, C['stone_d'])
            rect(d, 8, base - 16, 9, base - 2, C['stone_d'])
            rect(d, 22, base - 16, 23, base - 2, C['stone_d'])
            line(d, [(9, base - 15), (22, base - 3)], C['stone_d'])
            line(d, [(9, base - 3), (22, base - 15)], C['stone_d'])
            px(d, 16, base - 9, C['coral'])
        elif name == 'lamp':
            rect(d, 15, base - 26, 17, base, C['harbour_d'])
            rect(d, 12, base - 2, 20, base, C['harbour_d'])
            line(d, [(16, base - 26), (16, base - 32)], C['harbour_d'])
            ell(d, 16, base - 34, 4, 4, C['lamp'])
            ell(d, 16, base - 34, 2, 2, C['gold'])
            px(d, 12, base - 38, C['lamp']); px(d, 20, base - 38, C['lamp']); px(d, 16, base - 40, C['lamp'])
            ell(d, 16, base - 33, 7, 6, (255, 210, 120, 40))
        elif name == 'banner':
            rect(d, 15, base - 36, 17, base, C['stone_d'])
            tri(d, [(5, base - 34), (27, base - 34), (27, base - 14), (16, base - 20), (5, base - 14)], C['scarf'])
            tri(d, [(5, base - 34), (27, base - 34), (27, base - 30), (5, base - 30)], C['scarf_hi'])
            ell(d, 16, base - 25, 4, 4, C['belly'])
            px(d, 16, base - 26, C['gold'])
            rect(d, 15, base - 36, 17, base - 33, C['gold'])
        elif name == 'ruin_pillar':
            rect(d, 9, base - 22, 23, base, C['stone'])
            rect(d, 7, base - 26, 25, base - 20, C['stone_l'])
            rect(d, 7, base - 3, 25, base, C['stone_d'])
            for y in (base - 16, base - 9):
                line(d, [(11, y), (21, y)], C['stone_d'])
            line(d, [(14, base - 24), (14, base - 20)], C['stone_d'])
            px(d, 18, base - 12, C['crystal'])
            px(d, 19, base - 5, C['crystal'])
        elif name == 'frozen_fall':
            # frozen waterfall: tall icy column with icicle fringe
            rect(d, 6, 0, 25, base, C['ice_pale'])
            for k in range(0, 46, 4):
                col = C['snow'] if k % 8 == 0 else C['white']
                rect(d, 8 + (k // 4) % 3 * 5, k, 10 + (k // 4) % 3 * 5, k + 2, col)
            rect(d, 6, 0, 7, base, C['coast'])
            rect(d, 24, 0, 25, base, C['coast'])
            for x in range(6, 26, 3):
                h = 4 + (x % 4)
                tri(d, [(x, base - h), (x + 3, base - h), (x + 1.5, base)], C['snow'])
            ell(d, 16, base, 12, 2, C['ice_pale'])
        elif name == 'arch':
            # snow-covered rock arch (48 wide, 32 tall) drawn inside the 32x48 cell scaled by renderer
            for (x0, y0, x1, y1) in ((2, 10, 30, 46),):
                pass
            # two legs + curved top band
            rect(d, 2, 22, 11, 46, C['stone'])
            rect(d, 21, 22, 30, 46, C['stone'])
            rect(d, 2, 22, 4, 46, C['stone_l'])
            rect(d, 28, 22, 30, 46, C['stone_d'])
            # arch ring (stepped blocks)
            for k, (x0, x1, y0, y1) in enumerate(((4, 28, 12, 24), (8, 24, 8, 14), (12, 20, 6, 10))):
                rect(d, x0, y0, x1, y1, C['stone'] if k % 2 == 0 else C['stone_l'])
            rect(d, 9, 20, 23, 30, C['cavern_deep'])   # opening interior shadow
            for (x0, x1) in ((6, 27), (10, 23), (13, 20)):
                rect(d, x0, 12 if x0 == 6 else (9 if x0 == 10 else 7), x1, 14 if x0 == 6 else (11 if x0 == 10 else 9), C['snow'])
            rect(d, 2, 20, 11, 23, C['snow']); rect(d, 21, 20, 30, 23, C['snow'])
            rect(d, 5, 24, 6, 30, C['stone_l']); px(d, 24, 30, C['stone_l']); px(d, 26, 36, C['crystal'])
        elif name == 'ruin_arch':
            rect(d, 3, 14, 9, 46, C['stone'])
            rect(d, 22, 14, 28, 46, C['stone'])
            rect(d, 1, 10, 31, 16, C['stone_l'])
            rect(d, 1, 22, 4, 26, C['stone_d'])
            line(d, [(12, 12), (20, 12)], C['crystal'])
            px(d, 6, 30, C['crystal']); px(d, 25, 36, C['crystal']); px(d, 25, 24, C['coral'])
        elif name == 'crane':
            rect(d, 4, 40, 10, 47, C['harbour_m'])
            rect(d, 4, 6, 7, 40, C['lamp'])
            rect(d, 4, 6, 29, 9, C['lamp'])
            line(d, [(8, 22), (20, 9)], C['harbour_m'])
            line(d, [(8, 22), (8, 9)], C['harbour_m'])
            line(d, [(27, 9), (27, 26)], C['steel'])
            rect(d, 24, 26, 30, 31, C['harbour_m'])
            px(d, 27, 6, C['red'])
            line(d, [(4, 12), (4, 16)], C['amber'])
        elif name == 'beacon':
            # lighthouse-style beacon (layer back): tall tower with lamp
            tri(d, [(12, 48), (20, 48), (18, 16), (14, 16)], C['belly'])
            rect(d, 12, 28, 20, 33, C['scarf'])
            rect(d, 13, 14, 19, 17, C['harbour_d'])
            ell(d, 16, 11, 4, 4, C['gold'])
            for i in range(3):
                line(d, [(4, 11), (10, 11 - i)], C['gold'] if i == 0 else C['lamp'])
                line(d, [(22, 11), (28, 11 + i)], C['gold'] if i == 0 else C['lamp'])
            ell(d, 16, 11, 8, 6, (255, 212, 71, 40))
        elif name == 'signpost':
            rect(d, 15, 26, 17, 47, C['beak_d'])
            rect(d, 4, 18, 28, 30, C['beak'])
            rect(d, 4, 18, 28, 20, C['gold'])
            line(d, [(8, 24), (20, 24)], C['beak_d'])
            line(d, [(8, 27), (16, 27)], C['belly'])
        elif name == 'penguin_flag':
            rect(d, 8, 12, 10, 47, C['stone_d'])
            tri(d, [(10, 12), (28, 17), (10, 24)], C['scarf'])
            px(d, 16, 17, C['belly']); px(d, 17, 18, C['belly']); px(d, 15, 18, C['belly']); px(d, 16, 19, C['belly'])
        sheet.alpha_composite(im, ((i % cols) * PW2, (i // cols) * PH2))
    save(sheet, 'environments/props.png')


# -----------------------------------------------------------------------------
# BITMAP FONT 5x7 + text rendering for logo and intro
# -----------------------------------------------------------------------------
FONT_SRC = {
    'A': ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
    'B': ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
    'C': ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
    'D': ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
    'E': ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
    'F': ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
    'G': ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.###.'],
    'H': ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
    'I': ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    'J': ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
    'K': ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
    'L': ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
    'M': ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
    'N': ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
    'O': ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    'P': ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
    'Q': ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
    'R': ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
    'S': ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
    'T': ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
    'U': ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    'V': ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
    'W': ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
    'X': ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
    'Y': ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
    'Z': ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
    '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
    '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
    '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
    '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
    '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
    '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
    '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
    '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
    '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
    ' ': ['.....'] * 7,
    '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
    '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
    '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
    ',': ['.....', '.....', '.....', '.....', '.##..', '..#..', '.#...'],
    ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....'],
    '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
    '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
    "'": ['..#..', '..#..', '.#...', '.....', '.....', '.....', '.....'],
    '"': ['.#.#.', '.#.#.', '.....', '.....', '.....', '.....', '.....'],
    '/': ['....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....'],
    '(': ['...#.', '..#..', '.#...', '.#...', '.#...', '..#..', '...#.'],
    ')': ['.#...', '..#..', '...#.', '...#.', '...#.', '..#..', '.#...'],
    '&': ['.##..', '#..#.', '#.#..', '.#...', '#.#.#', '#..#.', '.##.#'],
    '%': ['##..#', '##.#.', '...#.', '..#..', '.#...', '.#.##', '#..##'],
    '=': ['.....', '.....', '#####', '.....', '#####', '.....', '.....'],
    '<': ['...#.', '..#..', '.#...', '#....', '.#...', '..#..', '...#.'],
    '>': ['.#...', '..#..', '...#.', '....#', '...#.', '..#..', '.#...'],
    '*': ['.....', '#.#.#', '.###.', '#####', '.###.', '#.#.#', '.....'],
    '_': ['.....', '.....', '.....', '.....', '.....', '.....', '#####'],
    '#': ['.#.#.', '.#.#.', '#####', '.#.#.', '#####', '.#.#.', '.#.#.'],
    'x': ['.....', '.....', '#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
}
GLYPH_ORDER = [chr(c) for c in range(32, 127)]


def gen_font() -> None:
    # 96 glyph cells of 6x8 (5x7 glyph + 1px gap)
    sheet = new(16 * 6, 6 * 8)
    for idx, ch in enumerate(GLYPH_ORDER):
        g = FONT_SRC.get(ch) or FONT_SRC.get(ch.upper()) or FONT_SRC['?']
        gx, gy = (idx % 16) * 6, (idx // 16) *8
        d = ImageDraw.Draw(sheet)
        for row, bits in enumerate(g):
            for col, b in enumerate(bits):
                if b == '#':
                    rect(d, gx + col, gy + row, gx + col, gy + row, C['white'])
    save(sheet, 'fonts/pixel5x7.png')


def draw_text(img: Image.Image, text: str, x: int, y: int, col, scale: int = 1, shadow=None, spacing: int = 1) -> int:
    d = ImageDraw.Draw(img)
    cx = x
    for ch in text:
        g = FONT_SRC.get(ch) or FONT_SRC.get(ch.upper()) or FONT_SRC['?']
        for row, bits in enumerate(g):
            for col_i, b in enumerate(bits):
                if b == '#':
                    if shadow is not None:
                        rect(d, cx + col_i * scale + scale, y + row * scale + scale, cx + col_i * scale + scale, y + row * scale + scale, shadow)
        cx += (5 + spacing) * scale
    cx = x
    for ch in text:
        g = FONT_SRC.get(ch) or FONT_SRC.get(ch.upper()) or FONT_SRC['?']
        for row, bits in enumerate(g):
            for col_i, b in enumerate(bits):
                if b == '#':
                    rect(d, cx + col_i * scale, y + row * scale, cx + col_i * scale + scale - 1, y + row * scale + scale - 1, col)
        cx += (5 + spacing) * scale
    return cx


def gen_logo() -> None:
    # Logo plate: 320x96, hand-drawn penguin emblem + big pixel title
    im = new(320, 96)
    d = ImageDraw.Draw(im)
    # banner ribbon behind
    d.polygon([(8, 30), (312, 30), (300, 70), (20, 70)], fill=C['navy_d'])
    d.polygon([(14, 26), (306, 26), (296, 74), (24, 74)], fill=C['navy'])
    d.polygon([(4, 34), (30, 34), (30, 86), (4, 80), (16, 60)], fill=C['scarf'])
    d.polygon([(316, 34), (290, 34), (290, 86), (316, 80), (304, 60)], fill=C['scarf'])
    for i in range(0, 320, 8):
        px(d, i, 28 + (i % 16 == 0) * 2, C['ice_pale'])
    # title text with drop shadow (two lines)
    def big(text, x, y, col, hi):
        # render 2x via 3x scale trick: draw at 3x for crisp big letters
        cx = x
        for ch in text:
            g = FONT_SRC.get(ch) or FONT_SRC['?']
            for row, bits in enumerate(g):
                for col_i, b in enumerate(bits):
                    if b == '#':
                        rect(d, cx + col_i * 3 + 2, y + row * 3 + 3, cx + col_i * 3 + 4, y + row * 3 + 5, C['shadow'])
        cx = x
        for ch in text:
            g = FONT_SRC.get(ch) or FONT_SRC['?']
            for row, bits in enumerate(g):
                for col_i, b in enumerate(bits):
                    if b == '#':
                        rect(d, cx + col_i * 3, y + row * 3, cx + col_i * 3 + 2, y + row * 3 + 2, hi if row < 2 else col)
            cx += 18
    big('PEBBLE', 72, 6, C['gold'], C['white'])
    # little penguin head emblem left of the title
    ell(d, 40, 40, 20, 22, C['navy'])
    ell(d, 40, 48, 14, 13, C['belly'])
    ell(d, 34, 36, 4, 5, C['white']); ell(d, 46, 36, 4, 5, C['white'])
    ell(d, 35, 37, 2, 2.5, C['eye']); ell(d, 47, 37, 2, 2.5, C['eye'])
    tri(d, [(36, 42), (44, 42), (40, 48)], C['beak'])
    rect(d, 22, 52, 58, 57, C['scarf']); line(d, [(24, 54), (52, 54)], C['scarf_hi'])
    rect(d, 12, 54, 22, 60, C['scarf']); line(d, [(12, 58), (2, 62)], C['scarf'], 2)
    # subtitle
    draw_text(im, 'THE PENGUIN', 126, 36, C['ice_pale'], 1, C['shadow'])
    draw_text(im, 'FROSTFALL COAST', 108, 58, C['belly'], 1, C['shadow'])
    save(im, 'ui/logo.png')


# -----------------------------------------------------------------------------
# UI: hearts, icons
# -----------------------------------------------------------------------------
def heart(d, x, y, col, hi, sh):
    rect(d, x, y + 1, x + 2, y + 2, col)
    rect(d, x + 4, y + 1, x + 6, y + 2, col)
    rect(d, x, y + 3, x + 6, y + 4, col)
    rect(d, x + 1, y + 5, x + 5, y + 5, col)
    rect(d, x + 2, y + 6, x + 4, y + 6, col)
    rect(d, x + 3, y + 7, x + 3, y + 7, col)
    px(d, x + 1, y + 2, hi)
    px(d, x + 1, y + 3, hi)
    px(d, x + 4, y + 6, sh)


def gen_ui() -> None:
    sheet = new(12 * 3, 12)
    for i, state in enumerate(('full', 'empty', 'half')):
        im = new(12, 12)
        d = ImageDraw.Draw(im)
        if state == 'full':
            heart(d, 2, 1, C['red'], C['white'], C['gold_d'])
        elif state == 'empty':
            heart(d, 2, 1, C['harbour_d'], C['harbour_m'], C['shadow'])
            ell(d, 8, 5, 1.5, 3, C['harbour_m'])
        else:
            heart(d, 2, 1, C['harbour_d'], C['harbour_m'], C['shadow'])
            # left half red
            for (yy, x0, x1) in ((2, 2, 4), (3, 2, 5), (4, 2, 5), (5, 3, 5), (6, 4, 4), (7, 5, 5)):
                rect(d, x0, yy, min(x1, 5), yy, C['red'])
            px(d, 3, 2, C['white'])
        sheet.alpha_composite(im, (i * 12, 0))
    save(sheet, 'ui/hearts.png')

    # Icons 16x16: 0 pebble gem icon, 1 clock, 2 life (penguin head), 3 pause, 4 sound, 5 muted, 6 arrow, 7 star, 8 skull, 9 trophy
    icons = 10
    sheet = new(icons * 16, 16)
    def cell(i):
        im = new(16, 16)
        return im, ImageDraw.Draw(im)
    im, d = cell(0); sheet.alpha_composite(gem_shape(C['coast'], C['ice_pale'], C['stone'], 0), (0, 0))
    im, d = cell(1); ell(d, 8, 8, 6.5, 6.5, C['belly']); ell(d, 8, 8, 5, 5, C['navy']); line(d, [(8, 8), (8, 4)], C['white']); line(d, [(8, 8), (11, 9)], C['scarf']); px(d, 8, 2, C['gold']); sheet.alpha_composite(im, (16, 0))
    im, d = cell(2); ell(d, 8, 10, 6, 6, C['navy']); ell(d, 8, 12, 4, 3.5, C['belly']); rect(d, 5, 6, 6, 8, C['white']); rect(d, 10, 6, 11, 8, C['white']); px(d, 6, 7, C['eye']); px(d, 11, 7, C['eye']); tri(d, [(7, 10), (9, 10), (8, 12)], C['beak']); sheet.alpha_composite(im, (32, 0))
    im, d = cell(3); rect(d, 4, 3, 6, 12, C['belly']); rect(d, 9, 3, 11, 12, C['belly']); sheet.alpha_composite(im, (48, 0))
    im, d = cell(4); tri(d, [(2, 6), (6, 6), (10, 2), (10, 14), (6, 10), (2, 10)], C['belly']); px(d, 12, 6, C['belly']); px(d, 13, 8, C['belly']); px(d, 12, 10, C['belly']); sheet.alpha_composite(im, (64, 0))
    im, d = cell(5); tri(d, [(2, 6), (6, 6), (10, 2), (10, 14), (6, 10), (2, 10)], C['belly']); line(d, [(11, 5), (15, 11)], C['red'], 2); sheet.alpha_composite(im, (80, 0))
    im, d = cell(6); tri(d, [(3, 8), (9, 3), (9, 13)], C['belly']); rect(d, 9, 6, 13, 10, C['belly']); sheet.alpha_composite(im, (96, 0))
    im, d = cell(7); tri(d, [(8, 1), (10, 6), (15, 6), (11, 9), (12, 15), (8, 11), (4, 15), (5, 9), (1, 6), (6, 6)], C['gold']); sheet.alpha_composite(im, (112, 0))
    im, d = cell(8); ell(d, 8, 7, 5.5, 5.5, C['belly']); rect(d, 5, 6, 6, 8, C['eye']); rect(d, 10, 6, 11, 8, C['eye']); rect(d, 6, 11, 10, 12, C['belly']); rect(d, 5, 9, 11, 10, (0, 0, 0, 0)); px(d, 8, 10, C['eye']); sheet.alpha_composite(im, (128, 0))
    im, d = cell(9); rect(d, 4, 3, 12, 6, C['gold']); rect(d, 6, 6, 10, 9, C['gold_d']); rect(d, 7, 9, 9, 11, C['gold_d']); rect(d, 3, 11, 13, 14, C['gold']); sheet.alpha_composite(im, (144, 0))
    save(sheet, 'ui/icons.png')


# -----------------------------------------------------------------------------
# BACKGROUNDS (424x240, parallax layers)
# -----------------------------------------------------------------------------
BW, BH = 424, 240


def vgrad(top, bottom, w=BW, h=BH, stops=None):
    arr = np.zeros((h, w, 4), dtype=np.uint8)
    for y in range(h):
        t = y / (h - 1)
        if stops:
            # piecewise gradient through stops [(t, col), ...]
            for i in range(len(stops) - 1):
                t0, c0 = stops[i]
                t1, c1 = stops[i + 1]
                if t0 <= t <= t1:
                    k = (t - t0) / (t1 - t0) if t1 > t0 else 0
                    col = [int(c0[j] + (c1[j] - c0[j]) * k) for j in range(3)]
                    arr[y, :, :3] = col
                    break
        else:
            col = [int(top[j] + (bottom[j] - top[j]) * t) for j in range(3)]
            arr[y, :, :3] = col
        arr[y, :, 3] = 255
    return Image.fromarray(arr, 'RGBA')


def add_banding(im, step=3):
    """Subtle ordered banding to keep flat skies from looking too smooth for pixel art."""
    arr = np.array(im)
    h, w, _ = arr.shape
    dither = np.array([[0, 2], [3, 1]])
    for y in range(h):
        for x in range(w):
            k = (dither[y % 2, x % 2] - 1.5) * (step * 0.45)
            arr[y, x, :3] = np.clip(arr[y, x, :3].astype(np.float32) + k, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, 'RGBA')


def gen_backgrounds() -> None:
    rnd = random.Random(20261229)

    # ---------- Coast (day) -------------------------------------------------------
    sky = vgrad(None, None, stops=[(0.0, C['stone']), (0.18, C['coast']), (0.5, C['ice_pale']), (0.72, C['snow']), (1.0, C['snow'])])
    sky = add_banding(sky)
    d = ImageDraw.Draw(sky)
    # sun + halo
    ell(d, 318, 62, 34, 34, shade_col(C['ice_pale'], 0.2))
    ell(d, 318, 62, 24, 24, C['snow'])
    ell(d, 318, 62, 17, 17, C['white'])
    # banded clouds
    for (cx, cy, cw) in ((70, 54, 56), (180, 36, 40), (250, 84, 62), (392, 44, 34), (20, 96, 38)):
        for k in range(4):
            rect(d, cx - cw // 2 + k * 6, cy - 3 - k * 2, cx + cw // 2 - k * 6, cy + 3 - k, C['snow'] if k % 2 == 0 else C['ice_pale'])
    save(sky, 'backgrounds/coast_sky.png')

    # far mountains (parallax 0.15) 424x240 transparent
    im = new(BW, BH)
    d = ImageDraw.Draw(im)
    peaks = [(-20, 150), (40, 96), (85, 130), (140, 70), (200, 122), (255, 84), (310, 126), (360, 92), (420, 140), (450, 150)]
    d.polygon(peaks + [(450, 240), (-20, 240)], fill=C['stone'])
    # snow caps
    for (px_, py_) in ((40, 96), (140, 70), (255, 84), (360, 92)):
        tri(d, [(px_, py_), (px_ - 16, py_ + 22), (px_ - 6, py_ + 18), (px_, py_ + 24), (px_ + 7, py_ + 17), (px_ + 17, py_ + 24)], C['snow'])
        tri(d, [(px_, py_), (px_ + 6, py_ + 14), (px_ + 1, py_ + 11)], C['ice_pale'])
    # shading facets
    for (x0, y0, x1, y1) in ((60, 100, 100, 170), (160, 74, 200, 160), (270, 88, 300, 150), (372, 96, 400, 150)):
        d.polygon([(x0, y0), (x1, y0 + 30), (x1 + 10, y1)], fill=C['stone_d'])
    save(im, 'backgrounds/coast_far.png')

    # mid icebergs / sea (parallax 0.4)
    im = new(BW, BH)
    d = ImageDraw.Draw(im)
    rect(d, 0, 168, BW, BH, C['coast'])
    # sea sparkle bands
    for y in range(170, 240, 6):
        for x in range((y * 7) % 30, BW, 46):
            rect(d, x, y, x + 10 + (y % 5), y, shade_col(C['coast'], 0.22 if y % 12 else -0.12))
    # icebergs
    for (x, w, h) in ((30, 80, 52), (150, 56, 34), (250, 96, 64), (370, 60, 40)):
        d.polygon([(x, 176), (x + w * 0.18, 176 - h * 0.62), (x + w * 0.42, 176 - h), (x + w * 0.62, 176 - h * 0.8), (x + w * 0.82, 176 - h * 0.3), (x + w, 176)], fill=C['snow'])
        d.polygon([(x + w * 0.42, 176 - h), (x + w * 0.62, 176 - h * 0.8), (x + w * 0.82, 176 - h * 0.3), (x + w, 176), (x + w * 0.66, 176)], fill=C['ice_pale'])
        d.polygon([(x + w * 0.18, 176 - h * 0.62), (x + w * 0.42, 176 - h), (x + w * 0.46, 176), (x + w * 0.1, 176)], fill=C['coast'])
        # reflection
        d.polygon([(x, 178), (x + w, 178), (x + w * 0.86, 178 + h * 0.3), (x + w * 0.2, 178 + h * 0.3)], fill=shade_col(C['coast'], -0.2))
    save(im, 'backgrounds/coast_mid.png')

    # ---------- Cavern palette (tinted recolor of the coast layers for the crystal caverns) -------
    def recolor(src_name, dst_name, mapping):
        im = Image.open(os.path.join(ASSETS, src_name)).convert('RGBA')
        arr = np.array(im)
        out = arr.copy()
        for k, v in mapping.items():
            mask = np.all(arr[:, :, :3] == np.array(k[:3]), axis=2)
            out[mask, :3] = v
        save(Image.fromarray(out, 'RGBA'), dst_name)

    recolor('backgrounds/coast_sky.png', 'backgrounds/cavern_sky.png', {
        C['stone']: C['cavern_deep'], C['coast']: C['cavern_mid'], C['ice_pale']: hexrgb('#2C5C95'), C['snow']: hexrgb('#1D3A66'), C['white']: C['ice_pale'],
    })
    recolor('backgrounds/coast_far.png', 'backgrounds/cavern_far.png', {
        C['stone']: C['cavern_deep'], C['stone_d']: hexrgb('#101F3A'), C['snow']: C['crystal'], C['ice_pale']: hexrgb('#3A7A8F'),
    })
    recolor('backgrounds/coast_mid.png', 'backgrounds/cavern_mid.png', {
        C['coast']: C['cavern_deep'], C['snow']: hexrgb('#2A4F86'), C['ice_pale']: hexrgb('#1F3F6E'),
        shade_col(C['coast'], 0.22): hexrgb('#1E3E72'), shade_col(C['coast'], -0.12): hexrgb('#122A55'), shade_col(C['coast'], -0.2): hexrgb('#0F2347'),
    })

    # ---------- Sunset (harbour) ----------------------------------------------------
    sky = vgrad(None, None, stops=[(0.0, hexrgb('#3B3566')), (0.2, C['lavender']), (0.42, C['coral']), (0.6, C['amber']), (0.78, C['peach']), (1.0, hexrgb('#FBD6A0'))])
    sky = add_banding(sky)
    d = ImageDraw.Draw(sky)
    # big setting sun with stripes
    ell(d, 212, 134, 46, 46, hexrgb('#FFE2A8'))
    ell(d, 212, 134, 36, 36, C['gold'])
    for i, y in enumerate((128, 136, 144, 152, 160)):
        rect(d, 212 - 44 + i * 6, y, 212 + 44 - i * 6, y + 1 + (i // 2), C['amber'] if i < 2 else C['coral'])
    # long clouds
    for (cx, cy, cw, col) in ((80, 70, 110, C['lavender']), (300, 54, 90, hexrgb('#B48CB8')), (180, 96, 150, C['coral']), (380, 112, 70, C['amber']), (40, 120, 80, C['amber'])):
        rect(d, cx - cw // 2, cy, cx + cw // 2, cy + 4, col)
        rect(d, cx - cw // 2 + 14, cy - 3, cx + cw // 2 - 20, cy - 1, col)
        rect(d, cx - cw // 2 + 30, cy + 5, cx + cw // 2 - 12, cy + 6, shade_col(col, 0.2))
    save(sky, 'backgrounds/sunset_sky.png')

    im = new(BW, BH)
    d = ImageDraw.Draw(im)
    rect(d, 0, 158, BW, BH, hexrgb('#C96B54'))
    for y in range(160, 240, 4):
        for x in range((y * 5) % 36, BW, 52):
            rect(d, x, y, x + 14 + (y % 7), y, hexrgb('#E08B62') if y % 8 else hexrgb('#A85550'))
    # sun glitter path
    for y in range(162, 236, 5):
        w = 14 + (y - 160) // 3
        rect(d, 212 - w, y, 212 + w, y + 1, C['gold'] if y % 10 else hexrgb('#FFE2A8'))
    # distant harbour cranes / breakwater silhouettes
    d.polygon([(0, 170), (60, 160), (140, 166), (230, 158), (330, 164), (424, 156), (424, 178), (0, 178)], fill=hexrgb('#6A4470'))
    for (x, h) in ((70, 34), (96, 26), (300, 38), (330, 30), (398, 24)):
        rect(d, x, 160 - h, x + 3, 162, hexrgb('#523262'))
        rect(d, x - 10, 160 - h, x + 22, 160 - h + 2, hexrgb('#523262'))
        line(d, [(x + 1, 160 - h + 2), (x - 8, 160 - h + 12)], hexrgb('#523262'))
    save(im, 'backgrounds/sunset_mid.png')

    # ---------- Make the scrolling parallax strips tile seamlessly ---------------------
    # Every far/mid layer is mirrored horizontally into an 848 px strip: the mirror seam
    # is continuous and the strip wraps onto its own first column, so TileSprite repeats
    # never show a hard cut.
    for name in ('coast_far', 'coast_mid', 'cavern_far', 'cavern_mid', 'sunset_mid'):
        path = os.path.join(ASSETS, 'backgrounds', name + '.png')
        src = Image.open(path).convert('RGBA')
        strip = Image.new('RGBA', (BW * 2, BH), (0, 0, 0, 0))
        strip.paste(src, (0, 0))
        strip.paste(src.transpose(Image.FLIP_LEFT_RIGHT), (BW, 0))
        strip.save(path)
        print('  tiled', name)

    # ---------- Title backdrop (slightly different light, with aurora) ------------------
    sky = vgrad(None, None, stops=[(0.0, hexrgb('#0F1E3D')), (0.25, hexrgb('#1E3A6E')), (0.5, hexrgb('#3A6FA3')), (0.7, C['coast']), (0.88, C['ice_pale']), (1.0, C['snow'])])
    sky = add_banding(sky, 4)
    d = ImageDraw.Draw(sky)
    # stars
    for _ in range(90):
        x, y = rnd.randint(0, BW - 1), rnd.randint(0, 96)
        col = C['white'] if rnd.random() < 0.6 else C['ice_pale']
        px(d, x, y, col)
        if rnd.random() < 0.15:
            px(d, x - 1, y, col); px(d, x + 1, y, col); px(d, x, y - 1, col); px(d, x, y + 1, col)
    # aurora ribbons
    for k, (amp, y0, col) in enumerate(((18, 40, C['crystal']), (14, 58, C['crystal_violet']), (10, 76, C['coast']))):
        for x in range(0, BW, 4):
            y = y0 + math.sin(x * 0.02 + k * 1.7) * amp + math.sin(x * 0.053 + k) * 5
            rect(d, x, int(y) - 2, x + 3, int(y) + 2, shade_col(col, -0.25 + 0.1 * k))
            rect(d, x, int(y) - 1, x + 3, int(y), col)
    # moon
    ell(d, 350, 44, 16, 16, C['ice_pale']); ell(d, 350, 44, 12, 12, C['snow']); ell(d, 356, 40, 11, 11, hexrgb('#2A5A8E'))
    save(sky, 'backgrounds/title_sky.png')

    # title foreground ice shelf silhouette
    im = new(BW, BH)
    d = ImageDraw.Draw(im)
    d.polygon([(0, 214), (60, 204), (130, 212), (210, 198), (290, 208), (360, 200), (424, 210), (424, 240), (0, 240)], fill=C['snow'])
    d.polygon([(0, 224), (100, 218), (200, 226), (300, 216), (424, 224), (424, 240), (0, 240)], fill=C['ice_pale'])
    for (x, h) in ((40, 22), (76, 14), (150, 18), (280, 24), (330, 12), (390, 20)):
        tri(d, [(x, 214 - h), (x + 9, 214), (x - 9, 214)], C['ice_pale'])
        tri(d, [(x, 214 - h), (x + 4, 214), (x - 2, 214)], C['snow'])
    save(im, 'backgrounds/title_fg.png')


# -----------------------------------------------------------------------------
# INTRO STORYBOARD (424x240 panels)
# -----------------------------------------------------------------------------
def gen_intro() -> None:
    rnd = random.Random(77)

    def panel_base(sky_stops, ground_col):
        im = vgrad(None, None, stops=sky_stops)
        im = add_banding(im, 2)
        return im

    # Panel 1: sunset over the colony, pebbles of light flying up
    im = panel_base([(0.0, C['lavender']), (0.35, C['coral']), (0.6, C['amber']), (0.85, C['peach']), (1.0, hexrgb('#FDE3B5'))], C['snow'])
    d = ImageDraw.Draw(im)
    ell(d, 300, 120, 40, 40, C['gold']); ell(d, 300, 120, 32, 32, hexrgb('#FFE9A8'))
    d.polygon([(0, 170), (80, 150), (160, 166), (250, 146), (340, 164), (424, 150), (424, 240), (0, 240)], fill=hexrgb('#8C6A9E'))
    d.polygon([(0, 196), (110, 184), (240, 196), (340, 182), (424, 194), (424, 240), (0, 240)], fill=C['snow'])
    d.polygon([(0, 214), (140, 206), (300, 216), (424, 208), (424, 240), (0, 240)], fill=C['ice_pale'])
    # colony of little penguins looking up
    for i, x in enumerate((40, 70, 104, 140, 250, 286, 320, 360)):
        col = C['navy'] if i % 2 == 0 else C['navy_d']
        ell(d, x, 196, 7, 12, col); ell(d, x + 2, 199, 4, 7, C['belly'])
        tri(d, [(x + 7, 191), (x + 12, 193), (x + 7, 196)], C['beak'])
        px(d, x + 3, 189, C['white'])
    # glowing pebbles rising like fireflies
    for _ in range(46):
        x, y = rnd.randint(60, 400), rnd.randint(30, 180)
        col = rnd.choice([C['coast'], C['crystal'], C['gold'], C['ice_pale'], C['crystal_violet']])
        ell(d, x, y, 2.2, 2.2, col); px(d, x, y, C['white'])
        if rnd.random() < 0.3:
            px(d, x - 2, y, shade_col(col, -0.2)); px(d, x + 2, y, shade_col(col, -0.2))
    save(im, 'intro/intro_1.png')

    # Panel 2: the empty nest / pebble sack with a hole, footprints
    im = panel_base([(0.0, C['cavern_deep']), (0.5, hexrgb('#234B7A')), (1.0, hexrgb('#3C6FA0'))], C['snow'])
    d = ImageDraw.Draw(im)
    d.polygon([(0, 176), (424, 170), (424, 240), (0, 240)], fill=hexrgb('#DDE9F2'))
    d.polygon([(0, 200), (424, 190), (424, 240), (0, 240)], fill=C['ice_pale'])
    for i in range(8):
        x = (i * 53 + 19) % 400 + 8
        y = 222 + (i % 3) * 5
        ell(d, x, y, 4, 2, hexrgb('#B8CFE0'))
    # sack with a tear and a few pebbles spilling out
    ell(d, 170, 190, 42, 32, hexrgb('#8A5A3C')); ell(d, 160, 180, 26, 16, hexrgb('#A36F4A'))
    rect(d, 152, 152, 188, 164, hexrgb('#6E452C'))
    for i, (x, y) in enumerate(((214, 206), (232, 212), (250, 206), (270, 216))):
        c = [C['coast'], C['crystal'], C['gold'], C['crystal_violet']][i]
        d.polygon([(x, y - 6), (x + 6, y), (x, y + 6), (x - 6, y)], fill=c); px(d, x - 1, y - 2, C['white'])
    # trail of fading sparkles drifting to the right
    rnd2 = random.Random(5)
    for i in range(26):
        x = 250 + i * 6 + rnd2.randint(-4, 4)
        y = 206 - i * 3 + rnd2.randint(-5, 5)
        if rnd2.random() < 0.7:
            px(d, x, y, C['gold'] if i % 3 == 0 else C['ice_pale'])
    save(im, 'intro/intro_2.png')

    # Panel 3: Captain Blubber's hovercraft hauling the sack away
    im = panel_base([(0.0, C['cavern_deep']), (0.4, hexrgb('#1F3F6E')), (1.0, hexrgb('#2B5E92'))], C['snow'])
    d = ImageDraw.Draw(im)
    d.polygon([(0, 182), (120, 176), (260, 184), (424, 172), (424, 240), (0, 240)], fill=C['harbour_m'])
    d.polygon([(0, 204), (424, 196), (424, 240), (0, 240)], fill=C['harbour_d'])
    # big dark craft right side, spotlight cone to the left
    d.polygon([(250, 110), (120, 60), (110, 200)], fill=(255, 220, 120, 30))
    ell(d, 310, 120, 74, 34, C['harbour_d']); ell(d, 310, 108, 68, 24, C['harbour_m'])
    ell(d, 276, 84, 30, 24, C['ice_pale']); ell(d, 276, 90, 18, 15, C['stone_l']); ell(d, 280, 92, 10, 7, C['ice_pale'])
    ell(d, 290, 82, 4, 5, C['white']); ell(d, 270, 82, 4, 5, C['white']); px(d, 291, 83, C['eye']); px(d, 271, 83, C['eye'])
    rect(d, 258, 64, 294, 72, C['scarf'])
    tri(d, [(372, 96), (372, 142), (412, 120)], C['steel'])
    for i in range(10):
        ang = i * 0.9
        px(d, 250 + math.cos(ang) * 44, 152 + math.sin(ang) * 8, C['ice_pale'])
    # hanging cable + stolen sack slung under the craft
    line(d, [(340, 140), (340, 170)], C['belly'], 2)
    ell(d, 340, 184, 26, 20, hexrgb('#8A5A3C')); ell(d, 334, 176, 15, 9, hexrgb('#A36F4A'))
    for i, (x, y) in enumerate(((326, 160), (334, 154), (346, 158))):
        d.polygon([(x, y - 4), (x + 4, y), (x, y + 4), (x - 4, y)], fill=[C['coast'], C['gold'], C['crystal']][i])
    # smoke trail
    for i in range(7):
        ell(d, 420 - i * 12, 150 - i * 2, 14 + i, 8 + i * 0.5, shade_col(C['harbour_d'], -0.2 + 0.05 * i))
    save(im, 'intro/intro_3.png')

    # Panel 4: Pebble sets off — determined pose on a snow ridge, scarf whipping
    im = panel_base([(0.0, C['stone']), (0.2, C['coast']), (0.55, C['ice_pale']), (0.8, C['snow']), (1.0, C['snow'])], C['snow'])
    d = ImageDraw.Draw(im)
    d.polygon([(0, 150), (60, 110), (110, 140), (160, 96), (230, 136), (290, 104), (350, 132), (424, 100), (424, 240), (0, 240)], fill=C['stone'])
    for (px_, py_) in ((60, 110), (160, 96), (290, 104), (424, 100)):
        tri(d, [(px_, py_), (px_ - 18, py_ + 24), (px_ - 4, py_ + 20), (px_, py_ + 26), (px_ + 8, py_ + 18), (px_ + 20, py_ + 26)], C['snow'])
    d.polygon([(0, 186), (90, 172), (200, 182), (300, 166), (424, 180), (424, 240), (0, 240)], fill=C['snow'])
    d.polygon([(0, 206), (150, 196), (280, 208), (424, 198), (424, 240), (0, 240)], fill=C['ice_pale'])
    # pebble (large, left-facing) standing on the ridge
    big = draw_pebble('run', 2, 8)
    big = big.resize((96, 96), Image.NEAREST).transpose(Image.FLIP_LEFT_RIGHT)
    im.alpha_composite(big, (150, 116))
    # trail of footprints behind
    for i in range(6):
        px_, py_ = 130 - i * 22, 214 - i * 2
        ell(d, px_, py_, 5, 2, C['snow_sh'])
    save(im, 'intro/intro_4.png')

    # Panel 5: Frostfall Coast map card (glowing route lines)
    im = panel_base([(0.0, C['cavern_deep']), (0.4, hexrgb('#1E3E70')), (1.0, hexrgb('#2F679C'))], C['snow'])
    d = ImageDraw.Draw(im)
    rect(d, 20, 24, 404, 216, C['navy_d'])
    rect(d, 22, 26, 402, 214, hexrgb('#162C4E'))
    for gx in range(34, 402, 22):
        line(d, [(gx, 26), (gx, 214)], hexrgb('#1D385F'))
    for gy in range(36, 214, 22):
        line(d, [(22, gy), (402, gy)], hexrgb('#1D385F'))
    # stylised coast: sea, hills, three route ribbons (main cyan, upper gold, lower teal)
    d.polygon([(22, 170), (90, 150), (150, 160), (210, 140), (280, 152), (340, 128), (402, 138), (402, 214), (22, 214)], fill=hexrgb('#22476F'))
    main_pts = [(30, 150), (70, 140), (110, 146), (150, 120), (190, 130), (230, 104), (270, 116), (310, 92), (350, 100), (396, 86)]
    upper = [(30, 136), (80, 104), (120, 110), (170, 84), (220, 92), (260, 70), (310, 76), (360, 64), (396, 72)]
    lower = [(30, 168), (90, 176), (140, 170), (190, 182), (240, 174), (290, 184), (340, 172), (396, 180)]
    for pts, col in ((main_pts, C['coast']), (upper, C['gold']), (lower, C['crystal'])):
        line(d, pts, col, 2)
        for (x, y) in pts[::3]:
            ell(d, x, y, 3, 3, C['white'])
    # boss marker (red skull dot) at right end
    ell(d, 392, 84, 7, 7, C['scarf']); ell(d, 392, 84, 3, 3, C['belly'])
    draw_text(im, 'FROSTFALL COAST', 120, 36, C['gold'], 1, C['shadow'])
    draw_text(im, 'MAIN  UPPER  LOWER', 100, 198, C['ice_pale'], 1, C['shadow'])
    save(im, 'intro/intro_5.png')


def main() -> None:
    print('Generating Pebble the Penguin art into', ASSETS)
    gen_pebble()
    gen_frostbot()
    gen_snowhopper()
    gen_aquabot()
    gen_boss()
    gen_items()
    gen_props()
    gen_font()
    gen_logo()
    gen_ui()
    gen_backgrounds()
    gen_intro()
    print('Done.')


if __name__ == '__main__':
    main()
