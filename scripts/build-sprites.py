#!/usr/bin/env python3
"""Generate Pip's sprite sheet, app icon and logo mark.

Pip is drawn on a 16x16 logical grid with a strict 6-colour palette and scaled
x3 to 48x48 frames (13px? no: 16*3=48). Sheet layout: 4 columns x 6 rows:
idle, thinking, cheer, wince, point, promote.

Run: /opt/anaconda3/bin/python3 scripts/build-sprites.py
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PALETTE = {
    "o": (0x14, 0x16, 0x1F, 255),  # outline
    "c": (0xF2, 0xE9, 0xD8, 255),  # cream body
    "s": (0xC9, 0xB7, 0x9B, 255),  # warm shade
    "a": (0xF2, 0xB8, 0x4B, 255),  # amber scarf / crown
    "b": (0x5A, 0xA9, 0xF5, 255),  # blue eyes / sweat
    "g": (0x4C, 0xC3, 0x8A, 255),  # green sparkles / cheeks
}
STATES = ["idle", "thinking", "cheer", "wince", "point", "promote"]
GRID = 16


def blank():
    return [["." for _ in range(GRID)] for _ in range(GRID)]


def put(g, x, y, ch):
    if 0 <= x < GRID and 0 <= y < GRID:
        g[y][x] = ch


def rect(g, x0, x1, y0, y1, ch):
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            put(g, x, y, ch)


def shift_rows(g, rows, dx, dy):
    """Shift the given rows horizontally/vertically by redrawing into a copy."""
    src = [row[:] for row in g]
    for y in rows:
        for x in range(GRID):
            if src[y][x] != ".":
                g[y][x] = "."
    for y in rows:
        for x in range(GRID):
            if src[y][x] != ".":
                put(g, x + dx, y + dy, src[y][x])


def base(eyes="right", head_dx=0, head_dy=0, cheeks=None, eyes_closed=False):
    """Draw Pip's head, scarf and body on a fresh grid."""
    g = blank()
    # Head rows 2..6 at dx=0. Shift by head_dx if tilted.
    rows = list(range(1, 7))
    put(g, 5, 2, "o"); rect(g, 6, 9, 2, 2, "o"); put(g, 10, 2, "o")  # placeholder replaced below
    # Simpler explicit head rows:
    g2 = blank()
    # row 2: cols 5..10 outline top
    for x in range(5, 11):
        put(g2, x, 2, "o")
    # row 3: o + cream 6 + o
    put(g2, 4, 3, "o"); rect(g2, 5, 10, 3, 3, "c"); put(g2, 11, 3, "o")
    # row 4: o + 8 inner + o with eyes
    put(g2, 3, 4, "o"); rect(g2, 4, 11, 4, 4, "c"); put(g2, 12, 4, "o")
    if eyes_closed:
        for x in (5, 6, 9, 10):
            put(g2, x, 4, "s")
        put(g2, 7, 4, "s"); put(g2, 8, 4, "s")
    else:
        if eyes == "right":  # looking to the right (towards the board)
            ex = (8, 11)
        elif eyes == "up":  # thinking, looking up-right
            ex = (7, 10)
        elif eyes == "left":
            ex = (5, 8)
        else:
            ex = (6, 9)
        for x in ex:
            put(g2, x, 4, "b")
    # row 5: o + shade edges + cream + o (cheeks optional)
    put(g2, 3, 5, "o"); put(g2, 12, 5, "o")
    rect(g2, 4, 11, 5, 5, "c")
    put(g2, 4, 5, cheeks or "s"); put(g2, 11, 5, cheeks or "s")
    # row 6: o + cream 6 + o
    put(g2, 4, 6, "o"); rect(g2, 5, 10, 6, 6, "c"); put(g2, 11, 6, "o")
    # Move head rows 2..6 by (head_dx, head_dy)
    for y in range(2, 7):
        for x in range(GRID):
            if g2[y][x] != ".":
                put(g, x + head_dx, y + head_dy, g2[y][x])
    # Scarf rows 7,8
    put(g, 4, 7, "o"); rect(g, 5, 10, 7, 7, "a"); put(g, 11, 7, "o")
    put(g, 4, 8, "o"); rect(g, 5, 10, 8, 8, "a"); put(g, 11, 8, "o")
    # Scarf tail
    put(g, 11, 8, "a")
    # Body rows 9..14
    put(g, 5, 9, "o"); rect(g, 6, 9, 9, 9, "c"); put(g, 10, 9, "o")
    put(g, 5, 10, "o"); rect(g, 6, 9, 10, 10, "c"); put(g, 10, 10, "o")
    put(g, 4, 11, "o"); rect(g, 5, 10, 11, 11, "c"); put(g, 11, 11, "o")
    put(g, 3, 12, "o"); rect(g, 4, 11, 12, 12, "c"); put(g, 12, 12, "o")
    put(g, 3, 13, "o"); rect(g, 4, 11, 13, 13, "c"); put(g, 12, 13, "o")
    put(g, 2, 14, "o"); rect(g, 3, 12, 14, 14, "s"); put(g, 13, 14, "o")
    for x in range(2, 14):
        put(g, x, 15, "o")
    put(g, 2, 14, "o"); put(g, 13, 14, "o")
    return g


def shift_all(g, dy):
    if dy == 0:
        return g
    out = blank()
    for y in range(GRID):
        for x in range(GRID):
            if g[y][x] != ".":
                put(out, x, y + dy, g[y][x])
    return out


def add_arm(g, row, side=1):
    """Pointing arm to the right from the body around the given row."""
    # Cuff and arm in cream with an outline edge and amber cuff.
    put(g, 11, row, "a")
    for x in range(12, 15):
        put(g, x, row, "c")
    put(g, 15, row, "c")
    for x in (11, 12, 13, 14):
        put(g, x, row - 1, "o")
        put(g, x, row + 1, "o")


def add_crown(g, full=True):
    if full:
        # Amber band with peaks.
        rect(g, 5, 11, 1, 1, "a")
        put(g, 4, 1, "o"); put(g, 12, 1, "o")
        for x in (5, 8, 11):
            put(g, x, 0, "a")
        put(g, 5, 1, "o"); put(g, 8, 1, "a"); put(g, 11, 1, "a")
        # Outline the band top.
        put(g, 6, 0, "o") if False else None
    else:
        # Crown rising: a single band with three tiny peaks.
        rect(g, 5, 10, 1, 1, "a")
        for x in (6, 8, 10):
            put(g, x, 1, "a")


def sparkle(g, x, y, ch="g"):
    put(g, x, y, ch)
    if 0 <= x - 1 < GRID and 0 <= y - 1 < GRID:
        pass


def frame_idle(index):
    variants = [
        dict(eyes="right"),
        dict(eyes="right", head_dy=1),
        dict(eyes="right"),
        dict(eyes_closed=True, head_dy=1),
    ]
    return base(**variants[index])


def frame_thinking(index):
    dots = [1, 2, 3, 2][index]
    dx = [1, 1, 0, 0][index]
    g = base(eyes="up", head_dx=dx)
    for i in range(dots):
        put(g, 12 + i, 1, "b")
    return g


def frame_cheer(index):
    hop = [0, 2, 2, 1][index]
    g = base(eyes="right", cheeks="g")
    # Arms up.
    put(g, 2, 8, "c"); put(g, 1, 7, "o"); put(g, 2, 7, "c")
    put(g, 13, 8, "c"); put(g, 14, 7, "o"); put(g, 13, 7, "c")
    g = shift_all(g, -hop)
    marks = [(13, 0), (14, 2), (1, 3), (12, 4)]
    if hop > 0:
        for i in range(min(index + 1, 4)):
            x, y = marks[i]
            put(g, x, y - (1 if hop == 2 else 0), "g")
    else:
        put(g, 13, 2, "g")
    return g


def frame_wince(index):
    g = base(eyes="right", head_dy=1, eyes_closed=True)
    # Squint: short blue slivers instead of closed shade eyes.
    for x in (5, 6, 9, 10):
        put(g, x, 5, "b")
    # Shrink the base a touch: replace bottom outline sides with empty.
    put(g, 2, 15, "."); put(g, 13, 15, ".")
    # Sweat drop sliding down the right side.
    drop = [(13, 1), (14, 2), (14, 4), (13, 2)][index]
    x, y = drop
    put(g, x, y, "b"); put(g, x, y + 1, "b")
    if y + 2 < GRID:
        put(g, x, y + 2, "c")
    return g


def frame_point(index):
    row = [10, 9, 10, 11][index]
    g = base(eyes="right")
    add_arm(g, row)
    return g


def frame_promote(index):
    if index == 0:
        g = base(eyes="up")
        # Amber eyes: Pip is changing.
        put(g, 7, 4, "a"); put(g, 10, 4, "a")
        put(g, 1, 3, "g")
        return g
    if index == 1:
        g = base(eyes="up")
        put(g, 7, 4, "a"); put(g, 10, 4, "a")
        add_crown(g, full=False)
        put(g, 1, 3, "g"); put(g, 14, 4, "g")
        return g
    if index == 2:
        g = base(eyes="up")
        put(g, 7, 4, "a"); put(g, 10, 4, "a")
        add_crown(g, full=True)
        put(g, 1, 3, "g"); put(g, 14, 4, "g"); put(g, 2, 6, "g"); put(g, 13, 2, "g")
        return g
    g = base(eyes="up", cheeks="g")
    put(g, 7, 4, "a"); put(g, 10, 4, "a")
    add_crown(g, full=True)
    for x, y in [(0, 2), (1, 5), (15, 3), (14, 6), (3, 1), (12, 0), (13, 8)]:
        put(g, x, y, "g")
    return g


FRAME_BUILDERS = {
    "idle": frame_idle,
    "thinking": frame_thinking,
    "cheer": frame_cheer,
    "wince": frame_wince,
    "point": frame_point,
    "promote": frame_promote,
}


def render(g, scale=3):
    img = Image.new("RGBA", (GRID, GRID), (0, 0, 0, 0))
    px = img.load()
    for y in range(GRID):
        for x in range(GRID):
            ch = g[y][x]
            if ch != ".":
                px[x, y] = PALETTE[ch]
    return img.resize((GRID * scale, GRID * scale), Image.NEAREST)


def build_sheet():
    frame_px = GRID * 3  # 48
    sheet = Image.new("RGBA", (frame_px * 4, frame_px * len(STATES)), (0, 0, 0, 0))
    for row, state in enumerate(STATES):
        for col in range(4):
            g = FRAME_BUILDERS[state](col)
            assert all(len(r) == GRID for r in g)
            frame = render(g, 3)
            sheet.paste(frame, (col * frame_px, row * frame_px), frame)
    out = ROOT / "public" / "sprites" / "pip-sheet.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out)
    return out


def build_icon():
    # A night-study tile with Pip's head and amber crown.
    size = 128
    img = Image.new("RGBA", (GRID * 8, GRID * 8), (0x12, 0x14, 0x1C, 255))
    base_img = render(FRAME_BUILDERS["promote"](2), 8)
    img.alpha_composite(base_img, (0, 0))
    out = ROOT / "src" / "app" / "icon.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    img.resize((size, size), Image.NEAREST).save(out)
    # A larger apple-touch style icon as well.
    touch = ROOT / "public" / "icon-192.png"
    img.resize((192, 192), Image.NEAREST).save(touch)
    return out


def build_preview():
    """Contact sheet on the night background for quick visual checking."""
    sheet = Image.open(ROOT / "public" / "sprites" / "pip-sheet.png")
    bg = Image.new("RGBA", (sheet.width * 2 + 48, sheet.height * 2 + 48), (0x12, 0x14, 0x1C, 255))
    big = sheet.resize((sheet.width * 2, sheet.height * 2), Image.NEAREST)
    bg.alpha_composite(big, (24, 24))
    out = ROOT / "public" / "sprites" / "pip-preview.png"
    bg.save(out)
    return out


if __name__ == "__main__":
    print(build_sheet())
    print(build_icon())
    print(build_preview())
