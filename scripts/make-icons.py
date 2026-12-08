"""Draws the Veil icon (a black redaction bar over grey text lines) at 16/32/48/128 px.

Run: python3 scripts/make-icons.py   (needs Pillow). Output: extension/public/icons/.
"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "extension" / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

for size in (16, 32, 48, 128):
    s = 8  # draw large, then downsample for clean edges
    W = size * s
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, W - 1, W - 1], radius=int(W * 0.18), fill=(255, 255, 255, 255),
                        outline=(17, 17, 17, 255), width=max(s, int(W * 0.05)))
    pad = W * 0.2
    line_h = W * 0.09
    grey = (170, 170, 170, 255)
    # text line above, redaction bar, text line below
    d.rounded_rectangle([pad, W * 0.24, W - pad, W * 0.24 + line_h], radius=line_h / 2, fill=grey)
    d.rounded_rectangle([pad * 0.85, W * 0.41, W - pad * 0.85, W * 0.59], radius=W * 0.03, fill=(17, 17, 17, 255))
    d.rounded_rectangle([pad, W * 0.67, W * 0.62, W * 0.67 + line_h], radius=line_h / 2, fill=grey)
    img.resize((size, size), Image.LANCZOS).save(OUT / f"icon{size}.png", optimize=True)
    print("wrote", OUT / f"icon{size}.png")
