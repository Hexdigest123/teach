from __future__ import annotations

import json
import struct
import sys
import zlib
from pathlib import Path

import pypdfium2 as pdfium

MAX_PAGES = 400
# 144 dpi: formulas stay legible for a vision model, a page stays near 150 KB.
RENDER_SCALE = 2.0


def png_bytes(width: int, height: int, rgb: bytes, stride: int) -> bytes:
    """A PNG of 8-bit RGB rows, written with the standard library only (no imaging package)."""
    rows = b"".join(b"\x00" + rgb[y * stride : y * stride + width * 3] for y in range(height))

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(rows, 6))
        + chunk(b"IEND", b"")
    )


def read_pdf(source: Path, out_dir: Path, *, scale: float = RENDER_SCALE) -> dict:
    """Writes pages/{n}.png (n from 1) under out_dir and returns the text layer per page."""
    out_dir.mkdir(parents=True, exist_ok=True)
    document = pdfium.PdfDocument(str(source))
    try:
        count = len(document)
        if count > MAX_PAGES:
            raise ValueError(f"too many pages: {count}")
        pages = []
        for index in range(count):
            page = document[index]
            try:
                text_page = page.get_textpage()
                try:
                    text = text_page.get_text_bounded()
                finally:
                    text_page.close()
                # RGB, three bytes a pixel, rows `stride` bytes apart.
                bitmap = page.render(scale=scale, rev_byteorder=True, force_bitmap_format=2)
                width, height = bitmap.width, bitmap.height
                target = out_dir / f"{index + 1}.png"
                target.write_bytes(png_bytes(width, height, bytes(bitmap.buffer), bitmap.stride))
                pages.append(
                    {
                        "number": index + 1,
                        "text": text.replace("\r\n", "\n").replace("\r", "\n"),
                        "image": target.name,
                        "width": width,
                        "height": height,
                    }
                )
            finally:
                page.close()
        return {
            "parser": "pdfium",
            "parser_version": version(),
            "page_count": count,
            "pages": pages,
        }
    finally:
        document.close()


def version() -> str:
    return f"pypdfium2-{pdfium.version.PYPDFIUM_INFO.version}+pdfium-{pdfium.version.PDFIUM_INFO.build}"


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[1] == "--version":
        print(version())
        return 0
    if len(argv) != 3:
        print("usage: python -m teach_parser <file.pdf> <out-dir>", file=sys.stderr)
        return 2
    try:
        result = read_pdf(Path(argv[1]), Path(argv[2]))
    except Exception as error:  # a damaged or hostile file must not take the worker down
        print(json.dumps({"error": type(error).__name__}), file=sys.stdout)
        return 1
    print(json.dumps(result))
    return 0
