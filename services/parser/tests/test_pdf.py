import json
import subprocess
import sys
from pathlib import Path

import pytest

from teach_parser.pdf import read_pdf

FIXTURE = Path(__file__).resolve().parents[3] / "packages/ingest/fixtures/linear-algebra/lecture.pdf"


def test_reads_text_and_renders_one_picture_per_page(tmp_path):
    result = read_pdf(FIXTURE, tmp_path)
    assert result["page_count"] == 3
    assert [p["number"] for p in result["pages"]] == [1, 2, 3]
    assert "Eigenvalues of small matrices" in result["pages"][0]["text"]
    for page in result["pages"]:
        image = tmp_path / page["image"]
        assert image.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
    assert result["parser"] == "pdfium"
    assert result["parser_version"].startswith("pypdfium2-")


def test_command_line_prints_json(tmp_path):
    done = subprocess.run(
        [sys.executable, "-I", "-m", "teach_parser", str(FIXTURE), str(tmp_path)],
        capture_output=True,
        text=True,
        env={"PYTHONPATH": str(Path(__file__).resolve().parents[1] / "src")},
    )
    assert done.returncode == 0
    assert json.loads(done.stdout)["page_count"] == 3


def test_a_file_that_is_not_a_pdf_is_an_error_not_a_crash(tmp_path):
    bad = tmp_path / "bad.pdf"
    bad.write_bytes(b"not a pdf at all")
    done = subprocess.run(
        [sys.executable, "-I", "-m", "teach_parser", str(bad), str(tmp_path / "out")],
        capture_output=True,
        text=True,
        env={"PYTHONPATH": str(Path(__file__).resolve().parents[1] / "src")},
    )
    assert done.returncode == 1
    assert "error" in json.loads(done.stdout)


def test_refuses_a_document_with_too_many_pages(tmp_path, monkeypatch):
    import teach_parser.pdf as module

    monkeypatch.setattr(module, "MAX_PAGES", 2)
    with pytest.raises(ValueError):
        read_pdf(FIXTURE, tmp_path)


def test_the_png_is_a_valid_image_made_without_an_imaging_package(tmp_path):
    import struct
    import zlib

    result = read_pdf(FIXTURE, tmp_path)
    data = (tmp_path / result["pages"][0]["image"]).read_bytes()
    width, height, depth, colour = struct.unpack(">IIBB", data[16:26])
    assert (width, height, depth, colour) == (result["pages"][0]["width"], result["pages"][0]["height"], 8, 2)
    # Walk the chunks: each CRC must match, and the pixels must inflate to the right size.
    position, idat = 8, b""
    while position < len(data):
        length = struct.unpack(">I", data[position : position + 4])[0]
        kind = data[position + 4 : position + 8]
        body = data[position + 4 : position + 8 + length]
        assert struct.unpack(">I", data[position + 8 + length : position + 12 + length])[0] == zlib.crc32(body)
        if kind == b"IDAT":
            idat += data[position + 8 : position + 8 + length]
        position += 12 + length
    assert len(zlib.decompress(idat)) == height * (1 + width * 3)
