"""One PDF from uploaded PDFs and ZIP files of PDFs (what an administrator saved themselves)."""

import io
import zipfile

import pytest
from ghostwatch_core.documents.bundle import MAX_PDFS, BadUpload, pdf_from_uploads
from pypdf import PdfReader, PdfWriter


def pdf(width: int, pages: int = 1) -> bytes:
    """A PDF whose pages are `width` points wide, so a joined file shows which part is where."""
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=width, height=100)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def zipped(**members: bytes) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name, data in members.items():
            archive.writestr(name.replace("__", "/"), data)
    return out.getvalue()


def widths(data: bytes) -> list[int]:
    return [int(page.mediabox.width) for page in PdfReader(io.BytesIO(data)).pages]


def test_one_pdf_is_read_as_it_is():
    only = pdf(200)
    assert pdf_from_uploads([("notice.pdf", only)]) == only


def test_a_zip_with_one_pdf_gives_that_pdf():
    only = pdf(200)
    assert pdf_from_uploads([("bundle.zip", zipped(**{"docs__notice.pdf": only}))]) == only


def test_the_pdfs_in_a_zip_are_joined_in_the_order_of_their_names():
    archive = zipped(
        **{"part 10.pdf": pdf(310), "part 2.pdf": pdf(120, pages=2), "part 1.pdf": pdf(110)}
    )
    assert widths(pdf_from_uploads([("22OC0008 1-3.zip", archive)])) == [110, 120, 120, 310]


def test_several_files_are_joined_and_a_zip_among_them_is_opened():
    joined = pdf_from_uploads(
        [("b.pdf", pdf(200)), ("a.zip", zipped(**{"1.pdf": pdf(100)})), ("c.pdf", pdf(300))]
    )
    assert widths(joined) == [100, 200, 300]


def test_a_zip_is_searched_for_pdfs_only():
    archive = zipped(
        **{
            "plans.dwg": b"not a pdf",
            "__MACOSX__._notice.pdf": b"%PDF resource copy",
            "folder__notice.PDF": pdf(150),
            "fake.pdf": b"not really a pdf",
        }
    )
    assert widths(pdf_from_uploads([("bundle.zip", archive)])) == [150]


def test_what_is_neither_a_pdf_nor_a_zip_is_refused_by_name():
    with pytest.raises(BadUpload, match=r"photo\.jpg isn’t a PDF or a ZIP"):
        pdf_from_uploads([("photo.jpg", b"\xff\xd8\xff")])


def test_a_zip_without_a_pdf_is_refused():
    with pytest.raises(BadUpload, match="No PDF was found"):
        pdf_from_uploads([("bundle.zip", zipped(**{"plans.dwg": b"x"}))])


def test_a_broken_zip_is_refused():
    with pytest.raises(BadUpload, match="can be opened"):
        pdf_from_uploads([("bundle.zip", b"PK\x03\x04 and then nothing useful")])


def test_too_many_pdfs_are_refused():
    many = {f"{k}.pdf": pdf(100) for k in range(MAX_PDFS + 1)}
    with pytest.raises(BadUpload, match="most that can be joined"):
        pdf_from_uploads([("bundle.zip", zipped(**many))])
