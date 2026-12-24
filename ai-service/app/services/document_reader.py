"""Turns a meeting document's bytes into page-tagged passages (D44, docs/08).

Pure functions, no I/O: the API sends the bytes, gets the passages back and stores them. The
file's text is data — nothing here interprets it. Every limit below is a guard against a file
built to exhaust memory or time (zip bombs, million-page PDFs).
"""

import io
import re
import zipfile
from dataclasses import dataclass
from typing import Literal

DocumentKind = Literal["pdf", "docx", "pptx", "text"]

MAX_BYTES = 20 * 1024 * 1024
MAX_PAGES = 500
# Uncompressed size of an Office file's parts (a docx/pptx is a zip).
MAX_UNZIPPED = 120 * 1024 * 1024
MAX_CHARS = 1_500_000
MAX_CHUNKS = 400
# A passage is about 250–400 tokens: small enough to cite precisely, big enough to make sense.
CHUNK_TARGET = 1400
CHUNK_MAX = 2000


class UnreadableDocument(Exception):
    """The file can't be read. `message` is safe to show the person who uploaded it."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Passage:
    ordinal: int
    page: int | None
    text: str


@dataclass(frozen=True)
class ReadResult:
    pages: int | None
    passages: list[Passage]


_SPACES = re.compile(r"[ \t\u00a0]+")
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def _clean(text: str) -> str:
    text = _CONTROL.sub("", text.replace("\r\n", "\n").replace("\r", "\n"))
    lines = [_SPACES.sub(" ", line).strip() for line in text.split("\n")]
    # Keep paragraph breaks (blank lines), drop runs of them.
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def _check_zip(data: bytes) -> None:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_UNZIPPED:
                raise UnreadableDocument("TOO_BIG", "This file is too large to read.")
    except zipfile.BadZipFile as exc:
        raise UnreadableDocument("BROKEN", "This file looks damaged and can't be opened.") from exc


def _pdf(data: bytes) -> tuple[int, list[tuple[int | None, str]]]:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise UnreadableDocument(
                "LOCKED", "This PDF is password-protected. Upload a copy without a password."
            )
        count = len(reader.pages)
        if count > MAX_PAGES:
            raise UnreadableDocument("TOO_BIG", f"This PDF has over {MAX_PAGES} pages.")
        return count, [(i + 1, page.extract_text() or "") for i, page in enumerate(reader.pages)]
    except UnreadableDocument:
        raise
    except (PdfReadError, ValueError, KeyError, TypeError) as exc:
        raise UnreadableDocument("BROKEN", "This PDF looks damaged and can't be opened.") from exc


def _docx(data: bytes) -> tuple[None, list[tuple[int | None, str]]]:
    import docx

    _check_zip(data)
    try:
        document = docx.Document(io.BytesIO(data))
    except Exception as exc:  # python-docx raises several unrelated types for bad files
        raise UnreadableDocument("BROKEN", "This Word file looks damaged and can't be opened.") from exc
    parts = [p.text for p in document.paragraphs]
    for table in document.tables:
        for row in table.rows:
            parts.append(" | ".join(cell.text.strip() for cell in row.cells))
    return None, [(None, "\n\n".join(parts))]


def _pptx(data: bytes) -> tuple[int, list[tuple[int | None, str]]]:
    from pptx import Presentation

    _check_zip(data)
    try:
        deck = Presentation(io.BytesIO(data))
    except Exception as exc:
        raise UnreadableDocument("BROKEN", "This PowerPoint file looks damaged and can't be opened.") from exc
    slides = list(deck.slides)
    if len(slides) > MAX_PAGES:
        raise UnreadableDocument("TOO_BIG", f"This deck has over {MAX_PAGES} slides.")
    out: list[tuple[int | None, str]] = []
    for number, slide in enumerate(slides, start=1):
        texts: list[str] = []
        for shape in slide.shapes:
            # Only some shape types have text or a table; BaseShape declares neither.
            if getattr(shape, "has_text_frame", False):
                texts.append(shape.text_frame.text)
            if getattr(shape, "has_table", False):
                for row in shape.table.rows:
                    texts.append(" | ".join(cell.text.strip() for cell in row.cells))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
            texts.append(slide.notes_slide.notes_text_frame.text)
        out.append((number, "\n\n".join(texts)))
    return len(slides), out


def _text(data: bytes) -> tuple[None, list[tuple[int | None, str]]]:
    return None, [(None, data.decode("utf-8", errors="replace"))]


def _split_long(paragraph: str) -> list[str]:
    """A paragraph over CHUNK_MAX: split at sentence ends, then hard-split what's left."""
    if len(paragraph) <= CHUNK_MAX:
        return [paragraph]
    pieces: list[str] = []
    current = ""
    for sentence in re.split(r"(?<=[.!?।])\s+", paragraph):
        while len(sentence) > CHUNK_MAX:
            pieces.append(sentence[:CHUNK_MAX])
            sentence = sentence[CHUNK_MAX:]
        if current and len(current) + 1 + len(sentence) > CHUNK_TARGET:
            pieces.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        pieces.append(current)
    return pieces


def chunk(segments: list[tuple[int | None, str]]) -> list[Passage]:
    """Paragraph-aware passages that never cross a page, so every citation has one page."""
    passages: list[Passage] = []
    for page, raw in segments:
        paragraphs = [p for block in _clean(raw).split("\n\n") for p in _split_long(block.strip()) if p]
        current = ""
        for paragraph in paragraphs:
            if current and len(current) + 2 + len(paragraph) > CHUNK_TARGET:
                passages.append(Passage(len(passages), page, current))
                current = paragraph
            else:
                current = f"{current}\n\n{paragraph}" if current else paragraph
        if current:
            passages.append(Passage(len(passages), page, current))
        if len(passages) >= MAX_CHUNKS:
            raise UnreadableDocument(
                "TOO_BIG", "This file has too much text for Pimon to read. Split it into smaller files."
            )
    return passages


_READERS = {"pdf": _pdf, "docx": _docx, "pptx": _pptx, "text": _text}


def read_document(data: bytes, kind: DocumentKind) -> ReadResult:
    if not data:
        raise UnreadableDocument("EMPTY", "This file is empty.")
    if len(data) > MAX_BYTES:
        raise UnreadableDocument("TOO_BIG", "Files can be up to 20 MB.")
    pages, segments = _READERS[kind](data)
    if sum(len(text) for _, text in segments) > MAX_CHARS:
        raise UnreadableDocument(
            "TOO_BIG", "This file has too much text for Pimon to read. Split it into smaller files."
        )
    passages = chunk(segments)
    if not passages:
        if kind == "pdf":
            raise UnreadableDocument("NO_TEXT", "This PDF has no readable text (it may be a scan).")
        raise UnreadableDocument("NO_TEXT", "This file has no text Pimon can read.")
    return ReadResult(pages=pages, passages=passages)
