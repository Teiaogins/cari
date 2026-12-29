"""Build every Cari logo file from one drawing of Teiaogins' logo.

Hexagon, cross, rounded square, star and bar keep the proportions of the logo he
supplied. Needs Chromium: `uv run --with pillow --with playwright python tools/logo.py`.
"""

import io
import math
import os
import struct
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent.parent
icons = root / "src-tauri" / "icons"


def points(items):
    return " ".join(f"{x:.2f},{y:.2f}" for x, y in items)


def hexagon(radius, cx=256, cy=256):
    return points(
        (cx + radius * math.sin(i * math.pi / 3), cy - radius * math.cos(i * math.pi / 3))
        for i in range(6)
    )


def star(outer, inner, cx=256, cy=256):
    return points(
        (
            cx + (inner if i % 2 else outer) * math.sin(i * math.pi / 5),
            cy - (inner if i % 2 else outer) * math.cos(i * math.pi / 5),
        )
        for i in range(10)
    )


def full():
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs>
<linearGradient id="h" x1=".15" y1="0" x2=".85" y2="1"><stop stop-color="#5affd2"/><stop offset=".5" stop-color="#12ffb4"/><stop offset="1" stop-color="#00c896"/></linearGradient>
<linearGradient id="c" x2="0" y2="1"><stop stop-color="#3b22ff"/><stop offset="1" stop-color="#1600d2"/></linearGradient>
<linearGradient id="q" x1=".1" y1="0" x2=".9" y2="1"><stop stop-color="#4a33ff"/><stop offset="1" stop-color="#1500b8"/></linearGradient>
<linearGradient id="s" x2="0" y2="1"><stop stop-color="#7be3ff"/><stop offset="1" stop-color="#0797ff"/></linearGradient>
<radialGradient id="g"><stop stop-color="#1fb0ff" stop-opacity=".6"/><stop offset="1" stop-color="#1fb0ff" stop-opacity="0"/></radialGradient>
<clipPath id="k"><polygon points="{hexagon(248)}"/></clipPath>
</defs>
<polygon points="{hexagon(236)}" fill="url(#h)" stroke="url(#h)" stroke-width="24" stroke-linejoin="round"/>
<g clip-path="url(#k)">
<path d="M256 8 471 132V256H256Z" fill="#fff" opacity=".12"/>
<path d="M41 256H256V504L41 380Z" fill="#003a4d" opacity=".12"/>
<path d="M210 36H302V476H210Z M30 210H482V302H30Z" fill="url(#c)"/>
</g>
<rect x="128" y="128" width="256" height="256" rx="46" fill="url(#q)"/>
<rect x="131" y="131" width="250" height="250" rx="43" fill="none" stroke="#8f82ff" stroke-opacity=".5" stroke-width="5"/>
<circle cx="256" cy="256" r="124" fill="url(#g)"/>
<circle cx="256" cy="252" r="90" fill="none" stroke="#6a5cff" stroke-opacity=".7" stroke-width="9"/>
<polygon points="{star(112, 50, cy=250)}" fill="url(#s)" stroke="url(#s)" stroke-width="13" stroke-linejoin="round"/>
<polygon points="256,132 256,250 {256 + 50 * math.sin(math.pi / 5):.2f},{250 - 50 * math.cos(math.pi / 5):.2f}" fill="#fff" opacity=".3"/>
<rect x="208" y="343" width="96" height="27" rx="13.5" fill="#4fc6ff"/>
</svg>
"""


def small():
    """Fewer, larger shapes for 16-24 px."""
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<polygon points="{hexagon(240)}" fill="#12ffb4" stroke="#12ffb4" stroke-width="32" stroke-linejoin="round"/>
<path d="M208 40H304V472H208Z M36 208H476V304H36Z" fill="#2a12ff"/>
<rect x="116" y="116" width="280" height="280" rx="56" fill="#2205e0"/>
<polygon points="{star(134, 62, cy=264)}" fill="#5cd4ff" stroke="#5cd4ff" stroke-width="16" stroke-linejoin="round"/>
</svg>
"""


def ico(images):
    """Classic bitmaps up to 128 px (every Windows part reads them), PNG at 256."""
    blobs = []
    for image in images:
        size = image.width
        if size == 256:
            out = io.BytesIO()
            image.save(out, "PNG", optimize=True)
            blobs.append(out.getvalue())
            continue
        r, g, b, a = image.transpose(Image.Transpose.FLIP_TOP_BOTTOM).split()
        pixels = Image.merge("RGBA", (b, g, r, a)).tobytes()
        stride = (size + 31) // 32 * 4
        mask = bytearray(stride * size)
        for i, alpha in enumerate(a.tobytes()):
            if alpha == 0:
                mask[i // size * stride + i % size // 8] |= 0x80 >> (i % size % 8)
        header = struct.pack("<IiiHHIIiiII", 40, size, size * 2, 1, 32, 0, 0, 0, 0, 0, 0)
        blobs.append(header + pixels + bytes(mask))
    result = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    for image, blob in zip(images, blobs):
        side = image.width % 256
        result += struct.pack("<BBBBHHII", side, side, 0, 0, 1, 32, len(blob), offset)
        offset += len(blob)
    return result + b"".join(blobs)


def main():
    svg = full()
    (root / "public" / "logo.svg").write_text(svg)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
        page = browser.new_page()

        def draw(source, size):
            page.set_viewport_size({"width": size, "height": size})
            page.set_content(
                f"<style>*{{margin:0}}svg{{display:block;width:{size}px;height:{size}px}}</style>{source}"
            )
            return Image.open(io.BytesIO(page.screenshot(omit_background=True))).convert("RGBA")

        draw(svg, 512).save(icons / "icon.png", optimize=True)
        sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
        images = [draw(small() if s <= 24 else svg, s) for s in sizes]
        (icons / "icon.ico").write_bytes(ico(images))

        def installer(name, width, height, mark, x, y):
            picture = Image.new("RGB", (width, height), "#060a18")
            logo = draw(svg, mark)
            picture.paste(logo, (x, y), logo)
            picture.save(icons / name)

        installer("installer-side.bmp", 164, 314, 116, 24, 86)
        installer("installer-top.bmp", 150, 57, 45, 99, 6)
        browser.close()


if __name__ == "__main__":
    main()
