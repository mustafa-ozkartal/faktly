# Renders the matrices from qr_roundtrip.cjs to PNG files.
import json, sys, os
from PIL import Image
data = json.load(open(sys.argv[1]))
outdir = sys.argv[2]
os.makedirs(outdir, exist_ok=True)
for i, code in enumerate(data):
    rows = code['rows']
    n = len(rows)
    scale = 8 if n < 120 else 6
    border = 4
    img = Image.new('L', ((n + 2 * border) * scale,) * 2, 255)
    px = img.load()
    for y, row in enumerate(rows):
        for x, c in enumerate(row):
            if c == '1':
                for dy in range(scale):
                    for dx in range(scale):
                        px[(x + border) * scale + dx, (y + border) * scale + dy] = 0
    img.save(os.path.join(outdir, f'{i:03d}.png'))
print('rendered', len(data))
