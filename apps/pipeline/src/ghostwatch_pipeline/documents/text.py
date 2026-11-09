"""A document's text: the text inside the PDF when there is enough of it, otherwise the scanned
pages read by OCR (RapidOCR, on this computer; spec decision 6)."""

from functools import cache
from pathlib import Path

import pypdfium2
from pypdf import PdfReader
from pypdf.errors import PdfReadError

MIN_TEXT = 300  # characters: fewer means a scan
MAX_PAGES = 8  # the facts are on the first pages; later pages are annexes


class Unreadable(ValueError):
    pass


@cache
def _ocr():
    from rapidocr import RapidOCR  # loads its models on first use

    return RapidOCR()


def _sideways(result) -> bool:
    """Most lines taller than wide: the page was scanned on its side."""
    if result.boxes is None or len(result.boxes) == 0:
        return False
    tall = 0
    for box in result.boxes:
        width = max(p[0] for p in box) - min(p[0] for p in box)
        height = max(p[1] for p in box) - min(p[1] for p in box)
        tall += height > 2 * width
    return tall > len(result.boxes) / 2


def _confidence(result) -> float:
    return sum(result.scores) / len(result.scores) if result.scores else 0.0


def _upright_ocr(page):
    """OCR of the page, turned upright first if it was scanned on its side."""
    result = _ocr()(page.render(scale=2).to_numpy())
    if not _sideways(result):
        return result
    # Which way it lies isn't known: read both turns and keep the more confident one.
    turns = [_ocr()(page.render(scale=2, rotation=r).to_numpy()) for r in (90, 270)]
    return max(turns, key=_confidence)


def _in_reading_order(result) -> list[str]:
    """OCR lines top to bottom, left to right within a row (OCR returns them by confidence)."""
    if result.txts is None or result.boxes is None:
        return []
    items = []
    for box, txt in zip(result.boxes, result.txts, strict=True):
        top = min(point[1] for point in box)
        bottom = max(point[1] for point in box)
        items.append(((top + bottom) / 2, bottom - top, min(point[0] for point in box), txt))
    items.sort()
    rows: list[list[tuple]] = []
    for item in items:
        # Same row when its middle is within half a line of the row's first item (the smaller
        # height: a tilted scan line makes one tall box that would otherwise swallow others).
        if rows and abs(item[0] - rows[-1][0][0]) < min(rows[-1][0][1], item[1]) / 2:
            rows[-1].append(item)
        else:
            rows.append([item])
    return [" ".join(item[3] for item in sorted(row, key=lambda i: i[2])) for row in rows]


def read(path: Path) -> tuple[str, str]:
    """(text, "text" or "ocr")."""
    try:
        reader = PdfReader(path)
        text = "\n".join((page.extract_text() or "") for page in reader.pages[:MAX_PAGES])
    except (PdfReadError, OSError, ValueError) as error:
        raise Unreadable(f"the PDF can't be opened: {error}") from error
    if len(text.strip()) >= MIN_TEXT:
        return text, "text"

    lines: list[str] = []
    pdf = pypdfium2.PdfDocument(path)
    try:
        for index in range(min(len(pdf), MAX_PAGES)):
            lines.extend(_in_reading_order(_upright_ocr(pdf[index])))
    finally:
        pdf.close()
    text = "\n".join(lines)
    if len(text.strip()) < MIN_TEXT:
        raise Unreadable("no readable text, even by OCR")
    return text, "ocr"
