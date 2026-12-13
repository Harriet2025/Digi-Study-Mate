"""Upload pipeline: extract → clean → chunk → store in MySQL."""

from sqlalchemy.orm import Session

from ..errors import AppError
from ..models import Document, DocumentChunk
from .chunk import chunk_pages
from .extract_pdf import extract_pdf
from .extract_pptx import extract_pptx
from .types import ExtractedDocument, TextChunk, ValidatedUpload


def extract_and_chunk(upload: ValidatedUpload) -> tuple[ExtractedDocument, list[TextChunk]]:
    document = extract_pdf(upload.data) if upload.source_type == "pdf" else extract_pptx(upload.data)
    chunks = chunk_pages(document.pages)
    if not chunks:
        raise AppError(
            "NO_TEXT_CONTENT",
            422,
            "No text was found in this PDF. If it is a scanned document, it needs OCR before it can be used."
            if upload.source_type == "pdf"
            else "No text was found in this presentation.",
        )
    return document, chunks


def ingest_document(db: Session, upload: ValidatedUpload) -> tuple[Document, int]:
    """Stores the document and its chunks in one transaction. Returns the document and total tokens."""
    extracted, chunks = extract_and_chunk(upload)
    return _store(db, upload.filename, upload.mime_type, upload.source_type, len(upload.data), extracted, chunks)


def _store(
    db: Session, filename: str, mime_type: str, source_type: str, byte_size: int, extracted: ExtractedDocument, chunks: list[TextChunk]
) -> tuple[Document, int]:
    document = Document(
        filename=filename,
        mime_type=mime_type,
        source_type=source_type,
        byte_size=byte_size,
        page_count=extracted.page_count,
        chunk_count=len(chunks),
    )
    document.chunks = [
        DocumentChunk(
            chunk_index=c.index,
            content=c.content,
            token_count=c.token_count,
            page_start=c.page_start,
            page_end=c.page_end,
        )
        for c in chunks
    ]
    db.add(document)
    db.commit()  # all-or-nothing: if any chunk fails, nothing is saved
    return document, sum(c.token_count for c in chunks)


def load_document_text(
    db: Session, document_id: str, page_start: int | None = None, page_end: int | None = None
) -> tuple[Document, str]:
    """Loads a document's chunks (optionally a page range) as text with page markers the AI can cite."""
    document = db.get(Document, document_id)
    if document is None:
        raise AppError("NOT_FOUND", 404, "That document doesn't exist.")
    if document.status != "ready":
        raise AppError(
            "NOT_READY",
            409,
            "Your notes couldn't be read. Upload them again." if document.status == "failed" else "Your notes are still being read. Try again in a few minutes.",
        )

    unit = unit_label(document)
    selected = [
        c
        for c in document.chunks
        if (page_start is None or c.page_end >= page_start) and (page_end is None or c.page_start <= page_end)
    ]
    if not selected:
        raise AppError("EMPTY_INPUT", 422, "There's no text in that page range.")

    def label(c: DocumentChunk) -> str:
        return f"[{unit} {c.page_start}]" if c.page_start == c.page_end else f"[{unit}s {c.page_start}–{c.page_end}]"

    # Notes made from several files: say where each file starts, so the AI can connect and cite them.
    parts = document.parts if len(document.parts or []) > 1 else []
    blocks, current = [], None
    for c in selected:
        part = next((p for p in parts if p["pageStart"] <= c.page_start <= p["pageEnd"]), None)
        if part is not None and part is not current:
            name = "Photos of slides or notes" if part["kind"] == "photo" else part["filename"]
            blocks.append(f"=== From {name} ({unit.lower()}s {part['pageStart']}–{part['pageEnd']}) ===")
            current = part
        blocks.append(f"{label(c)}\n{c.content}")
    return document, "\n\n".join(blocks)


def unit_label(document: Document) -> str:
    """What one page of these notes is called in markers the AI cites: Page, Slide or Photo."""
    return {"pptx": "Slide", "images": "Photo"}.get(document.source_type, "Page")
