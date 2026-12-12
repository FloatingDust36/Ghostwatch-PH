"""One PDF from what an administrator uploads for a document: PDFs, ZIP files of PDFs, or both.

The files are ones the administrator downloaded themselves, in their own browser, from a host that
GhostWatch never fetches from (ADR 0003). A ZIP is opened in memory and only the PDFs in it are
kept; several PDFs are joined into one, in the order of their names (a bundle's parts are
usually numbered), so the document is read as the whole it is."""

import io
import re
import zipfile
from pathlib import PurePosixPath

from pypdf import PdfReader, PdfWriter
from pypdf.errors import PyPdfError

MAX_PDF_BYTES = 30 * 1024 * 1024  # one PDF, and the joined result
MAX_UPLOAD_BYTES = 100 * 1024 * 1024  # all the files sent together, as sent
MAX_UNPACKED_BYTES = 200 * 1024 * 1024  # all the PDFs found inside ZIP files
MAX_PDFS = 30


class BadUpload(ValueError):
    """What was uploaded can't be read as a document; the message says why, for the person."""


def _natural(name: str) -> list[tuple[int, int | str]]:
    """Names in the order a person reads them: part 2 before part 10."""
    return [
        (0, int(chunk)) if chunk.isdigit() else (1, chunk.lower())
        for chunk in re.split(r"(\d+)", name)
        if chunk
    ]


def _inside(zip_name: str, data: bytes, unpacked: list[int]) -> list[tuple[str, bytes]]:
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as error:
        raise BadUpload(f"{zip_name} isn’t a ZIP file that can be opened.") from error
    found: list[tuple[str, bytes]] = []
    for info in archive.infolist():
        path = PurePosixPath(info.filename.replace("\\", "/"))
        # Folders, the Mac's resource copies, hidden files, and anything that isn't a PDF by name.
        if info.is_dir() or "__MACOSX" in path.parts or path.name.startswith("."):
            continue
        if path.suffix.lower() != ".pdf":
            continue
        if info.flag_bits & 0x1:
            raise BadUpload(f"{zip_name} is password protected.")
        unpacked[0] += info.file_size
        if info.file_size > MAX_PDF_BYTES or unpacked[0] > MAX_UNPACKED_BYTES:
            raise BadUpload(f"{path.name} in {zip_name} is too large (30 MB for one PDF).")
        try:
            with archive.open(info) as part:
                content = part.read(MAX_PDF_BYTES + 1)
        except (zipfile.BadZipFile, RuntimeError, NotImplementedError) as error:
            raise BadUpload(f"{path.name} in {zip_name} can’t be opened.") from error
        if len(content) > MAX_PDF_BYTES:
            raise BadUpload(f"{path.name} in {zip_name} is larger than 30 MB.")
        if content.startswith(b"%PDF"):
            found.append((f"{zip_name}/{info.filename}", content))
    return found


def pdf_from_uploads(files: list[tuple[str, bytes]]) -> bytes:
    """The PDF to read, from files as uploaded: (name, bytes) each, a PDF or a ZIP of PDFs."""
    if sum(len(data) for _, data in files) > MAX_UPLOAD_BYTES:
        raise BadUpload("The files together are larger than 100 MB.")
    pdfs: list[tuple[str, bytes]] = []
    unpacked = [0]
    for name, data in files:
        if data.startswith(b"%PDF"):
            if len(data) > MAX_PDF_BYTES:
                raise BadUpload(f"{name} is larger than 30 MB.")
            pdfs.append((name, data))
        elif data.startswith(b"PK"):
            pdfs.extend(_inside(name, data, unpacked))
        else:
            raise BadUpload(f"{name} isn’t a PDF or a ZIP file.")
    if not pdfs:
        raise BadUpload("No PDF was found in what was uploaded.")
    if len(pdfs) > MAX_PDFS:
        raise BadUpload(f"There are {len(pdfs)} PDFs; the most that can be joined is {MAX_PDFS}.")
    if len(pdfs) == 1:
        return pdfs[0][1]
    joined = PdfWriter()
    for name, data in sorted(pdfs, key=lambda item: _natural(item[0])):
        try:
            joined.append(PdfReader(io.BytesIO(data)))
        except (PyPdfError, ValueError, OSError) as error:
            raise BadUpload(f"{name} can’t be read as a PDF.") from error
    out = io.BytesIO()
    joined.write(out)
    if out.tell() > MAX_PDF_BYTES:
        raise BadUpload("The PDFs joined are larger than 30 MB.")
    return out.getvalue()
