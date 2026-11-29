"""Generates the app and extension icons: a white tag shape on a blue rounded square."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

BLUE = (47, 93, 138, 255)
WHITE = (255, 255, 255, 255)


def icon(size: int, maskable: bool = False) -> Image.Image:
    s = size * 4  # draw large, then downsample for smooth edges
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        d.rectangle([0, 0, s, s], fill=BLUE)
        pad = s * 0.24
    else:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=s * 0.22, fill=BLUE)
        pad = s * 0.17
    # tag: a rectangle with a pointed left end and a hole
    x0, y0, x1, y1 = pad, s * 0.30, s - pad, s * 0.70
    point = x0 + (y1 - y0) * 0.5
    d.polygon([(x0, (y0 + y1) / 2), (point, y0), (x1, y0), (x1, y1), (point, y1)], fill=WHITE)
    r = (y1 - y0) * 0.13
    cx, cy = point + r * 0.6, (y0 + y1) / 2
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=BLUE)
    return img.resize((size, size), Image.LANCZOS)


def main(web_public: str, ext_icons: str) -> None:
    wp, ei = Path(web_public), Path(ext_icons)
    wp.mkdir(parents=True, exist_ok=True)
    ei.mkdir(parents=True, exist_ok=True)
    icon(192).save(wp / "icon-192.png")
    icon(512).save(wp / "icon-512.png")
    icon(512, maskable=True).save(wp / "icon-512-maskable.png")
    for n in (16, 32, 48, 128):
        icon(n).save(ei / f"icon-{n}.png")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
