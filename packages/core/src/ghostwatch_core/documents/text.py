"""A document's text, when the PDF has text inside; otherwise its pages as pictures, for OCR in
the admin's browser (ADR 0031). Almost every contract document is a scan: one picture per page."""

import ctypes
import io
import re
from pathlib import Path

import pypdfium2
import pypdfium2.raw as pdfium
from pypdf import PdfReader
from pypdf.errors import PdfReadError

MIN_TEXT = 300  # characters: fewer means a scan
MAX_PAGES = 8  # the facts are on the first pages; later pages are annexes
PAGE_SCALE = 1.5  # pixels per point: about 110 dots per inch, enough for the OCR (tested)
_FINE = 100_000  # how finely a place on a page is measured


class Unreadable(ValueError):
    pass


def text_inside(path: Path) -> str | None:
    """The PDF's own text from its first pages, or None when it is a scan (too little text)."""
    try:
        reader = PdfReader(path)
        text = "\n".join((page.extract_text() or "") for page in reader.pages[:MAX_PAGES])
    except (PdfReadError, OSError, ValueError) as error:
        raise Unreadable(f"the PDF can't be opened: {error}") from error
    return text if len(text.strip()) >= MIN_TEXT else None


def page_texts(path: Path) -> list[str] | None:
    """The PDF's own text, page by page (its first pages), or None when it is a scan."""
    try:
        reader = PdfReader(path)
        texts = [page.extract_text() or "" for page in reader.pages[:MAX_PAGES]]
    except (PdfReadError, OSError, ValueError) as error:
        raise Unreadable(f"the PDF can't be opened: {error}") from error
    return texts if len("\n".join(texts).strip()) >= MIN_TEXT else None


def page_count(path: Path) -> int:
    """How many pages the OCR reads (at most MAX_PAGES)."""
    try:
        pdf = pypdfium2.PdfDocument(path)
    except pypdfium2.PdfiumError as error:
        raise Unreadable(f"the PDF can't be opened: {error}") from error
    try:
        return min(len(pdf), MAX_PAGES)
    finally:
        pdf.close()


def page_picture(path: Path, index: int) -> bytes:
    """One page as a PNG picture, for the OCR."""
    if not 0 <= index < MAX_PAGES:
        raise Unreadable("no such page")
    pdf = pypdfium2.PdfDocument(path)
    try:
        if index >= len(pdf):
            raise Unreadable("no such page")
        image = pdf[index].render(scale=PAGE_SCALE).to_pil()
        out = io.BytesIO()
        image.save(out, "PNG", optimize=False)
        return out.getvalue()
    finally:
        pdf.close()


# Where words are on a page. A line is {"text", "box": [left, top, right, bottom]}, the box as
# fractions of the page's picture: from the PDF's own text here, from the OCR for a scan.


def page_lines(path: Path) -> list[list[dict]]:
    """The lines of the PDF's own text, page by page (its first pages), each with where it is."""
    try:
        pdf = pypdfium2.PdfDocument(path)
    except pypdfium2.PdfiumError as error:
        raise Unreadable(f"the PDF can't be opened: {error}") from error
    try:
        pages = []
        for index in range(min(len(pdf), MAX_PAGES)):
            page = pdf[index]
            text = page.get_textpage()
            lines = []
            for k in range(text.count_rects()):
                left, bottom, right, top = text.get_rect(k)
                words = text.get_text_bounded(left, bottom, right, top).strip()
                if words:
                    box = _on_picture(page, (left, bottom), (right, top))
                    lines.append({"text": words, "box": box})
            pages.append(lines)
        return pages
    except pypdfium2.PdfiumError as error:
        raise Unreadable(f"the PDF's text can't be placed: {error}") from error
    finally:
        pdf.close()


def _on_picture(page, one: tuple[float, float], other: tuple[float, float]) -> list[float]:
    """Two opposite corners in the PDF's own measure as a box on the page's picture, which may be
    turned or cropped."""
    xs, ys = [], []
    for x, y in (one, other):
        across, down = ctypes.c_int(), ctypes.c_int()
        pdfium.FPDF_PageToDevice(
            page, 0, 0, _FINE, _FINE, 0, x, y, ctypes.byref(across), ctypes.byref(down)
        )
        xs.append(min(max(across.value / _FINE, 0.0), 1.0))
        ys.append(min(max(down.value / _FINE, 0.0), 1.0))
    return [round(v, 4) for v in (min(xs), min(ys), max(xs), max(ys))]


def _bare(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def quote_boxes(quote: str, lines: list[dict]) -> list[list[float]]:
    """Where a passage is on its page: the boxes of the lines it runs over, ignoring case, spacing,
    and punctuation. None when it can't be placed with some certainty."""
    wanted = _bare(quote)
    if len(wanted) < 4:
        return []
    bares = [_bare(line["text"]) for line in lines]
    start = "".join(bares).find(wanted)
    if start >= 0:
        found, at = [], 0
        for line, bare in zip(lines, bares, strict=True):
            if bare and at < start + len(wanted) and at + len(bare) > start:
                found.append(list(line["box"]))
            at += len(bare)
        return found
    # Read in another order (a table, columns): the lines that are pieces of the passage.
    pieces: dict[str, list[float]] = {}
    for line, bare in zip(lines, bares, strict=True):
        if len(bare) >= 6 and bare in wanted:
            pieces.setdefault(bare, list(line["box"]))
    if sum(map(len, pieces)) < 0.6 * len(wanted):
        return []
    return list(pieces.values())
