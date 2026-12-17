"""A document's text, when the PDF has text inside; otherwise its pages as pictures, for OCR in
the admin's browser. Almost every contract document is a scan: one picture per page."""

import ctypes
import io
import re
from pathlib import Path
from typing import Any

import pypdfium2
import pypdfium2.raw as pdfium
from pypdf import PdfReader
from pypdf.errors import PdfReadError

MIN_TEXT = 300  # characters: fewer means a scan
READ_IN_FULL = 20  # a document of this many pages or fewer is read whole
EDGE_PAGES = 4  # a longer one is read at its start and its end, this many pages of each
PAGE_BUDGET = 24  # the most pages of one document read, the pages the AI asks for included
PAGE_SCALE = 1.5  # pixels per point: about 110 dots per inch, enough for the OCR (tested)
_FINE = 100_000  # how finely a place on a page is measured


class Unreadable(ValueError):
    pass


def reading_plan(total: int, budget: int = PAGE_BUDGET) -> list[int]:
    """The pages (from 0) to read first: all of a document of up to READ_IN_FULL pages, else its
    first and last EDGE_PAGES (fewer if the budget is small): the facts are at the start, the
    signatures at the end. The AI may ask for more from the rest, within the budget."""
    if total <= READ_IN_FULL:
        return list(range(total))
    edge = max(1, min(EDGE_PAGES, budget // 2))
    return sorted({*range(edge), *range(total - edge, total)})


def page_total(path: Path) -> int:
    """How many pages the PDF has."""
    try:
        pdf = pypdfium2.PdfDocument(path)
    except pypdfium2.PdfiumError as error:
        raise Unreadable(f"the PDF can't be opened: {error}") from error
    try:
        return len(pdf)
    finally:
        pdf.close()


def pages_text(path: Path, pages: list[int]) -> list[str]:
    """The PDF's own text of these pages (from 0), whatever there is."""
    try:
        reader = PdfReader(path)
        return [reader.pages[k].extract_text() or "" for k in pages]
    except (PdfReadError, OSError, ValueError, IndexError) as error:
        raise Unreadable(f"the PDF can't be opened: {error}") from error


def page_texts(path: Path, pages: list[int]) -> list[str] | None:
    """The PDF's own text of these pages, or None when they are a scan (too little text)."""
    texts = pages_text(path, pages)
    return texts if len("\n".join(texts).strip()) >= MIN_TEXT else None


def page_picture(path: Path, index: int) -> bytes:
    """One page as a PNG picture, for the OCR."""
    pdf = pypdfium2.PdfDocument(path)
    try:
        if not 0 <= index < len(pdf):
            raise Unreadable("no such page")
        image = pdf[index].render(scale=PAGE_SCALE).to_pil()
        out = io.BytesIO()
        image.save(out, "PNG", optimize=False)
        return out.getvalue()
    finally:
        pdf.close()


# Where words are on a page. A line is {"text", "box": [left, top, right, bottom]}, the box as
# fractions of the page's picture: from the PDF's own text here, from the OCR for a scan.


def page_lines(path: Path, pages: list[int]) -> list[list[dict]]:
    """The lines of the PDF's own text of these pages (from 0), each with where it is."""
    try:
        pdf = pypdfium2.PdfDocument(path)
    except pypdfium2.PdfiumError as error:
        raise Unreadable(f"the PDF can't be opened: {error}") from error
    try:
        found = []
        for index in pages:
            page = pdf[index]
            text = page.get_textpage()
            lines = []
            for k in range(text.count_rects()):
                left, bottom, right, top = text.get_rect(k)
                words = text.get_text_bounded(left, bottom, right, top).strip()
                if words:
                    box = _on_picture(page, (left, bottom), (right, top))
                    lines.append({"text": words, "box": box})
            found.append(lines)
        return found
    except (pypdfium2.PdfiumError, IndexError) as error:
        raise Unreadable(f"the PDF's text can't be placed: {error}") from error
    finally:
        pdf.close()


def _on_picture(page: Any, one: tuple[float, float], other: tuple[float, float]) -> list[float]:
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
