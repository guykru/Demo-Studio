#!/usr/bin/env python3
"""Draws the app icon (the top bar's logo: dark rounded square, white play-triangle outline) and writes
build/icon.icns (macOS), build/icon.ico (Windows) and build/icon.png (1024 px). Needs Pillow.

  python3 scripts/make-icon.py

The shape matches src/renderer/components/TopBar.tsx and .logo in the styles: a 26 px box with radius 7,
holding a 14 px drawing of the 24-unit triangle (6,4) (20,12) (6,20) with a 2.4-unit stroke.
macOS icons keep Apple's margin (824 of 1024 px); the Windows icon fills its square.
"""
import math, os
from PIL import Image, ImageDraw

DARK, WHITE = (29, 29, 31, 255), (255, 255, 255, 255)
SS = 4  # supersampling

def offset_triangle(pts, d):
    """Triangle grown (d > 0) or shrunk (d < 0) by d on every side: scaled about its incentre."""
    (ax, ay), (bx, by), (cx, cy) = pts
    a, b, c = math.dist(pts[1], pts[2]), math.dist(pts[0], pts[2]), math.dist(pts[0], pts[1])
    p = a + b + c
    ix, iy = (a * ax + b * bx + c * cx) / p, (a * ay + b * by + c * cy) / p
    area = abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2
    r = 2 * area / p
    k = (r + d) / r
    return [(ix + (x - ix) * k, iy + (y - iy) * k) for x, y in pts]

def draw(size, box):
    """`size` px canvas; the rounded square is `box` px wide, centred."""
    S, B = size * SS, box * SS
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    o = (S - B) / 2
    d.rounded_rectangle([o, o, o + B - 1, o + B - 1], radius=B * 7 / 26, fill=DARK)
    u = B * 14 / 26 / 24            # one unit of the 24-unit drawing
    g = o + (B - 24 * u) / 2        # the drawing is centred in the box
    tri = [(g + x * u, g + y * u) for x, y in [(6, 4), (20, 12), (6, 20)]]
    d.polygon(offset_triangle(tri, 1.2 * u), fill=WHITE)
    d.polygon(offset_triangle(tri, -1.2 * u), fill=DARK)
    return im.resize((size, size), Image.LANCZOS)

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build')
os.makedirs(out, exist_ok=True)
mac = draw(1024, 824)
mac.save(os.path.join(out, 'icon.png'))
mac.save(os.path.join(out, 'icon.icns'))
sizes = [16, 24, 32, 48, 64, 128, 256]
draw(256, 256).save(os.path.join(out, 'icon.ico'), sizes=[(s, s) for s in sizes],
                    append_images=[draw(s, s) for s in sizes[:-1]])
print('wrote build/icon.png, build/icon.icns, build/icon.ico')
