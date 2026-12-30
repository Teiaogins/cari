"""Build every Cari icon and installer picture from Teiaogins' logo, public/logo.svg.

The logo is used as supplied at every size; edit that file, then rerun this.
Needs Chromium: `uv run --with pillow --with playwright python tools/logo.py`.
"""

import io
import os
import struct
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent.parent
icons = root / "src-tauri" / "icons"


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
    svg = (root / "public" / "logo.svg").read_text()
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
        images = [draw(svg, s) for s in sizes]
        (icons / "icon.ico").write_bytes(ico(images))

        def installer(name, width, height, mark, x, y):
            picture = Image.new("RGB", (width, height), "#05060b")
            logo = draw(svg, mark)
            picture.paste(logo, (x, y), logo)
            picture.save(icons / name)

        installer("installer-side.bmp", 164, 314, 116, 24, 86)
        installer("installer-top.bmp", 150, 57, 45, 99, 6)
        browser.close()


if __name__ == "__main__":
    main()
