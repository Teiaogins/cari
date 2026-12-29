"""Create original WAV files with real tags and embedded original artwork."""
from pathlib import Path
import struct
import sys


def chunk(name, data):
    return name + struct.pack("<I", len(data)) + data + (b"\0" if len(data) % 2 else b"")


def syncsafe(n):
    return bytes([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127])


def frame(name, data):
    return name + struct.pack(">I", len(data)) + b"\0\0" + data


def create(directory):
    directory = Path(directory)
    (directory / "nested").mkdir(parents=True, exist_ok=True)
    source = Path("public/audio/afterglow.wav").read_bytes()
    art = Path("src-tauri/icons/icon.png").read_bytes()
    tags = b"".join(frame(key, b"\x01" + text.encode("utf-16")) for key, text in [
        (b"TIT2", "Midnight windows"), (b"TPE1", "Cari fixture artist"), (b"TALB", "Own music fixture")
    ])
    tags += frame(b"APIC", b"\x00image/png\0\x03\0" + art)
    id3 = b"ID3\x03\x00\x00" + syncsafe(len(tags)) + tags
    body = source[8:] + chunk(b"id3 ", id3)
    (directory / "tagged-original.wav").write_bytes(b"RIFF" + struct.pack("<I", len(body)) + body)
    (directory / "nested" / "Second original.wav").write_bytes(source)
    (directory / "broken.mp3").write_bytes(b"not valid audio")
    (directory / "notes.txt").write_text("Only original Cari audio is in this fixture.\n")


if __name__ == "__main__":
    create(sys.argv[1] if len(sys.argv) > 1 else "music-fixture")
