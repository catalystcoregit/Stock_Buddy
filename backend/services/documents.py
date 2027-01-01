"""Reads .pdf, .docx and .txt strategy files and produces the checks shown in the "PDF validation" card."""
from __future__ import annotations

import io
import re
import zipfile
from dataclasses import dataclass, field
from typing import Any, Optional

import pymupdf
from docx import Document as DocxDocument

from config import ApiError

MAX_BYTES = 10 * 1024 * 1024
MAX_PAGES = 200
MIN_TEXT_CHARS = 20
MIME = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "txt": "text/plain",
}


@dataclass
class ParsedDocument:
    kind: str
    size: int
    pages: list[str] = field(default_factory=list)
    page_count: Optional[int] = None
    problem: Optional[ApiError] = None
    warnings: list[str] = field(default_factory=list)

    @property
    def text_chars(self) -> int:
        return sum(len(p.strip()) for p in self.pages)


def _kind(filename: str, data: bytes) -> str:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in MIME:
        raise ApiError(415, "UNSUPPORTED_TYPE", "Only PDF, DOCX and TXT files are accepted.")
    if ext == "pdf" and b"%PDF-" not in data[:1024]:
        raise ApiError(400, "NOT_A_PDF", "This file is not a valid PDF.")
    if ext == "docx" and not data.startswith(b"PK"):
        raise ApiError(400, "NOT_A_DOCX", "This file is not a valid Word document.")
    return ext


def _read_pdf(data: bytes, doc: ParsedDocument) -> None:
    try:
        pdf = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:
        raise ApiError(422, "PDF_UNREADABLE", "The PDF could not be opened. It may be damaged.") from exc
    with pdf:
        if pdf.needs_pass:
            raise ApiError(422, "PDF_LOCKED", "The PDF is password-protected. Remove the password and try again.")
        doc.page_count = pdf.page_count
        if pdf.page_count > MAX_PAGES:
            raise ApiError(413, "TOO_MANY_PAGES", f"The PDF has {pdf.page_count} pages. The limit is {MAX_PAGES}.")
        doc.pages = [page.get_text("text") for page in pdf]


def _read_docx(data: bytes, doc: ParsedDocument) -> None:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if sum(i.file_size for i in archive.infolist()) > 100 * 1024 * 1024:
                raise ApiError(413, "FILE_TOO_LARGE", "The Word document is too large once unpacked.")
            if "docProps/app.xml" in archive.namelist():
                found = re.search(rb"<Pages>(\d+)</Pages>", archive.read("docProps/app.xml"))
                doc.page_count = int(found.group(1)) if found else None
        word = DocxDocument(io.BytesIO(data))
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(422, "DOCX_UNREADABLE", "The Word document could not be opened. It may be damaged.") from exc
    lines = [p.text for p in word.paragraphs]
    lines += [" | ".join(c.text for c in row.cells) for table in word.tables for row in table.rows]
    doc.pages = ["\n".join(lines)]


def _read_txt(data: bytes, doc: ParsedDocument) -> None:
    if data[:2] not in (b"\xff\xfe", b"\xfe\xff") and any(b < 9 or 13 < b < 32 and b != 27 for b in data):
        raise ApiError(400, "NOT_TEXT", "This file is not plain text. Save it as a .txt, .pdf or .docx document and try again.")
    encodings = ("utf-16",) if data[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig", "cp1252")
    for encoding in encodings:
        try:
            doc.pages, doc.page_count = [data.decode(encoding)], 1
            return
        except UnicodeDecodeError:
            continue
    raise ApiError(422, "TXT_UNREADABLE", "The text file uses an unknown encoding. Save it as UTF-8 and try again.")


def parse_document(filename: str, data: bytes) -> ParsedDocument:
    """Never raises for a bad file: the reason is in `.problem`, so it can be shown as a failed check."""
    doc = ParsedDocument(kind=filename.rsplit(".", 1)[-1].lower(), size=len(data))
    try:
        if not data:
            raise ApiError(400, "EMPTY_FILE", "The file is empty.")
        if len(data) > MAX_BYTES:
            raise ApiError(413, "FILE_TOO_LARGE", "The file is larger than 10 MB.")
        doc.kind = _kind(filename, data)
        {"pdf": _read_pdf, "docx": _read_docx, "txt": _read_txt}[doc.kind](data, doc)
        if doc.text_chars < MIN_TEXT_CHARS:
            raise ApiError(422, "NO_TEXT_LAYER", "No selectable text was found. Scanned or image-only files are not supported.")
        blank = [i for i, p in enumerate(doc.pages, 1) if len(p.strip()) < 3]
        if blank:
            doc.warnings.append(f"No text on page(s) {', '.join(map(str, blank[:10]))}. Rules in images there were not read.")
    except ApiError as exc:
        doc.problem = exc
    return doc


def validation_report(doc: ParsedDocument) -> dict[str, Any]:
    code = doc.problem.code if doc.problem else None
    size = f"{doc.size / 1048576:.1f} MB" if doc.size >= 1048576 else f"{max(1, round(doc.size / 1024))} KB"
    bad_format = code in ("UNSUPPORTED_TYPE", "NOT_A_PDF", "NOT_A_DOCX", "NOT_TEXT", "EMPTY_FILE")
    has_text = doc.text_chars >= MIN_TEXT_CHARS

    def check(key: str, label: str, value: str, status: str) -> dict[str, str]:
        return {"key": key, "label": label, "value": value, "status": status}

    return {
        "ok": doc.problem is None,
        "kind": doc.kind,
        "sizeBytes": doc.size,
        "pageCount": doc.page_count,
        "textChars": doc.text_chars,
        "message": doc.problem.message if doc.problem else None,
        "warnings": doc.warnings,
        "checks": [
            check("format", "File format", doc.kind.upper()[:8] or "Unknown", "fail" if bad_format else "pass"),
            check("size", "File size", f"{size} of 10 MB", "fail" if code == "FILE_TOO_LARGE" else "pass"),
            check("pages", "Page count", str(doc.page_count) if doc.page_count else "Not stored in file",
                  "fail" if code == "TOO_MANY_PAGES" else "pass" if doc.page_count else "warn"),
            check("text", "Selectable text", f"{doc.text_chars:,} characters" if has_text else "None found",
                  "fail" if not has_text else "warn" if doc.warnings else "pass"),
            check("status", "Status", "Ready to extract" if doc.problem is None else "Cannot be used", "pass" if doc.problem is None else "fail"),
        ],
    }


def tagged_pages(doc: ParsedDocument) -> list[str]:
    return [f"[Page {i}]\n{text.strip()}" for i, text in enumerate(doc.pages, 1) if text.strip()]
