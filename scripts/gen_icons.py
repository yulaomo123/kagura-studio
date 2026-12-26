#!/usr/bin/env python3
"""生成 Android minSdk 21 所需的 PNG 回退启动图标（仅依赖 Pillow）。"""
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'app', 'src', 'main', 'res', 'mipmap-hdpi')
os.makedirs(OUT, exist_ok=True)
S = 144
im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
d.rounded_rectangle([0, 0, S - 1, S - 1], radius=32, fill=(16, 19, 28, 255))
d.rounded_rectangle([0, 0, S - 1, S // 2], radius=32, fill=(28, 32, 48, 255))
d.line([(59, 94), (59, 44), (101, 36), (101, 86)], fill=(249, 220, 171, 255), width=10, joint='curve')
d.line([(59, 44), (101, 36)], fill=(233, 185, 110, 255), width=10)
d.ellipse([45, 80, 73, 108], fill=(247, 220, 171, 255))
d.ellipse([87, 72, 115, 100], fill=(247, 220, 171, 255))
for name in ('ic_launcher.png', 'ic_launcher_round.png'):
    im.save(os.path.join(OUT, name))
print('Generated fallback launcher icons in', OUT)
