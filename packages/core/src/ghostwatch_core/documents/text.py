"""A document's text, when the PDF has text inside; otherwise its pages as pictures, for OCR in
the admin's browser (ADR 0031). Almost every contract document is a scan: one picture per page."""

import io
from pathlib import Path

import pypdfium2
from pypdf import PdfReader
from pypdf.errors import PdfReadError

MIN_TEXT = 300  # characters: fewer means a scan
MAX_PAGES = 8  # the facts are on the first pages; later pages are annexes
PAGE_SCALE = 1.5  # pixels per point: about 110 dots per inch, enough for the OCR (tested)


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
