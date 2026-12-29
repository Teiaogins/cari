"""Generate Cari's original geometric covers, icon, and six short instrumental demos.
No Aeri or third-party music/art assets are used. Run on a worker, not shared /work.
"""
import math
from pathlib import Path
import struct
import wave
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent.parent
art = root / "public" / "art"
audio = root / "public" / "audio"
icons = root / "src-tauri" / "icons"
for path in [art, audio, icons]:
    path.mkdir(parents=True, exist_ok=True)

covers = [
    ("afterglow", "#916f5c", "#d9b79a", "#384f50", '<circle cx="260" cy="179" r="109" fill="#f1cfaa"/><path d="M-30 350Q120 180 260 280T550 270V550H-30Z" fill="#7c8d7d"/><path d="M-30 410Q140 245 330 360T550 360V550H-30Z" fill="#3d5c5b"/>', "after\nglow"),
    ("blue-hour", "#314e6b", "#95b4c5", "#203c54", '<circle cx="285" cy="213" r="128" fill="#a3b7c3"/><circle cx="326" cy="178" r="127" fill="#365674"/><path d="M0 385Q120 333 220 376T500 350V500H0Z" fill="#203e57"/><path d="M0 417Q120 370 250 412T500 401" stroke="#8ba8b4" stroke-width="2" fill="none"/>', "blue\nhour"),
    ("slow-orbit", "#8a694f", "#e9c99e", "#59483e", '<g fill="none" stroke="#efcaa1" stroke-width="2" transform="rotate(-32 250 250)"><ellipse cx="250" cy="250" rx="205" ry="75"/><ellipse cx="250" cy="250" rx="205" ry="120"/><ellipse cx="250" cy="250" rx="205" ry="166"/></g><circle cx="250" cy="250" r="61" fill="#dfb48a"/><circle cx="407" cy="174" r="16" fill="#f3dbc0"/>', "slow\norbit"),
    ("soft-focus", "#677c67", "#d8debb", "#40594e", '<g fill="none" stroke="#becbb0" stroke-width="23"><path d="M130 470V160a120 120 0 0 1 240 0v310"/><path d="M178 470V165a72 72 0 0 1 144 0v305"/><path d="M226 470V165a24 24 0 0 1 48 0v305"/></g>', "soft\nfocus"),
    ("moonwater", "#426868", "#b0ccc2", "#284d51", '<circle cx="250" cy="173" r="80" fill="#cee0d0"/><g stroke="#9dbeb4" stroke-width="2" opacity=".7"><path d="M25 298H475M55 319H445M75 340H425M110 361H390M140 382H360M165 403H335M190 424H310"/></g><path d="M0 276Q120 235 250 278T500 260V292H0Z" fill="#2c5156"/>', "moon\nwater"),
    ("first-light", "#a78462", "#f3dcb0", "#696a51", '<path d="M70 335a180 180 0 0 1 360 0Z" fill="#efd39b"/><g stroke="#efd39b" stroke-width="2"><path d="M250 120V45M120 160L65 105M380 160L435 105M70 265H5M430 265H495"/></g><path d="M0 350H500V500H0Z" fill="#637462"/><path d="M0 390Q170 325 310 410T500 400V500H0Z" fill="#415d56"/>', "first\nlight"),
]
for name, bg, fg, deep, shape, title in covers:
    words = title.split("\n")
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500" viewBox="0 0 500 500"><defs><linearGradient id="b" x2="1" y2="1"><stop stop-color="{bg}"/><stop offset="1" stop-color="{deep}"/></linearGradient><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".055"/></feComponentTransfer><feBlend in="SourceGraphic" mode="soft-light"/></filter></defs><rect width="500" height="500" fill="url(#b)"/><g opacity=".76">{shape}</g><rect width="500" height="500" filter="url(#grain)" opacity=".45"/><text x="35" y="60" fill="{fg}" font-family="Arial,sans-serif" font-size="12" letter-spacing="4">A LITTLE ROOM TO LISTEN</text><text x="33" y="405" fill="#f1ecdc" font-family="Arial,sans-serif" font-weight="700" font-size="58" letter-spacing="-2">{words[0]}</text><text x="33" y="462" fill="#f1ecdc" font-family="Arial,sans-serif" font-weight="700" font-size="58" letter-spacing="-2">{words[1]}</text><text x="455" y="462" fill="{fg}" font-family="Arial,sans-serif" font-size="12">0{covers.index((name,bg,fg,deep,shape,title))+1}</text></svg>'''
    (art / f"{name}.svg").write_text(svg)

sr = 22050
seconds = 24
chords = [
    [(48, 55, 60, 64), (45, 52, 57, 60), (41, 48, 53, 57), (43, 50, 55, 59)],
    [(45, 52, 57, 60), (41, 48, 53, 57), (48, 55, 60, 64), (43, 50, 55, 59)],
    [(50, 57, 62, 65), (46, 53, 58, 62), (41, 48, 53, 57), (48, 55, 60, 64)],
    [(43, 50, 55, 59), (48, 55, 60, 64), (45, 52, 57, 60), (41, 48, 53, 57)],
    [(40, 47, 52, 55), (48, 55, 60, 64), (43, 50, 55, 59), (50, 57, 62, 66)],
    [(48, 55, 60, 64), (43, 50, 55, 59), (45, 52, 57, 60), (41, 48, 53, 57)],
]
for index, (name, *_rest) in enumerate(covers):
    data = bytearray()
    progression = chords[index]
    for i in range(sr * seconds):
        t = i / sr
        ci = min(3, int(t / 6))
        notes = progression[ci]
        phase = t % 6
        swell = min(1, phase / .4) * min(1, (6 - phase) / .65)
        sound = sum(math.sin(2 * math.pi * (440 * 2 ** ((n - 69) / 12)) * t) for n in notes) * .06 * swell
        step = int(t * 2) % 8
        note = notes[[0, 1, 2, 3, 2, 1, 3, 1][step]] + 12
        age = (t * 2) % 1 / 2
        f = 440 * 2 ** ((note - 69) / 12)
        sound += .12 * math.exp(-age * 8) * (math.sin(2 * math.pi * f * t) + .25 * math.sin(4 * math.pi * f * t))
        fade = min(1, t / .8) * min(1, (seconds - t) / 1.2)
        data.extend(struct.pack("<h", int(max(-.9, min(.9, sound * fade)) * 32767)))
    with wave.open(str(audio / f"{name}.wav"), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(sr)
        out.writeframes(data)

im = Image.new("RGBA", (512, 512), "#20373e")
draw = ImageDraw.Draw(im)
draw.rounded_rectangle((30, 30, 482, 482), radius=135, fill="#c9e5d9")
for x, h in [(148, 80), (202, 170), (256, 245), (310, 140), (364, 65)]:
    draw.rounded_rectangle((x - 13, 256 - h // 2, x + 13, 256 + h // 2), radius=13, fill="#294b43")
im.save(icons / "icon.png")
im.save(icons / "icon.ico", sizes=[(32, 32), (64, 64), (128, 128), (256, 256)])
print("Generated six original covers, six 24-second instrumental WAVs, and Cari's icon.")
