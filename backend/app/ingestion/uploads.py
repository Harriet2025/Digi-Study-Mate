"""One set of study notes built from several files: any number of PDFs, PowerPoints and photos.

The browser sends the files one request at a time (so no request is large or slow):

    start_upload()      → a Document in "uploading" state
    add_file()          → a PDF/PPTX is extracted straight away and appended as the next pages
    add_photos()        → photos are straightened, shrunk and saved; they become pages, read later
    finish_upload()     → ready at once, or "processing" while a background job reads the photos

Reading photos uses the vision model, which on Groq's free tier manages about three photos a minute,
so it runs in the background (read_pending_photos) and saves after every photo: progress shows in the
app, and a restart carries on where it stopped (resume_unfinished).
"""

import logging
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, sessionmaker

from ..ai.groq import groq_read_image
from ..auth.scoping import acting_as
from ..billing.plans import FREE
from ..billing.service import limits as account_limits
from ..config import get_settings
from ..db import get_engine
from ..errors import AppError
from ..models import Document, DocumentChunk
from .chunk import chunk_pages
from .images import READ_PROMPT, clean_reading, prepare_image
from .service import extract_and_chunk
from .types import ExtractedPage, ValidatedUpload

logger = logging.getLogger("study_mate.uploads")

#: Limits for one set of notes.
# The most anyone can add to one set of notes (Premium); free accounts have lower limits (billing/plans.py).
MAX_FILES = 30
MAX_PHOTOS = 150
MAX_TOTAL_PAGES = 1_500
#: Photos per request from the browser (keeps each request small).
PHOTOS_PER_REQUEST = 10

KIND_TO_SOURCE = {"pdf": "pdf", "pptx": "pptx", "photo": "images"}


def photo_dir(document_id: str) -> Path:
    return get_settings().media_dir / "uploads" / document_id


def _photo_path(document_id: str, page: int) -> Path:
    return photo_dir(document_id) / f"{page:04d}.jpg"


def _uploading(db: Session, document_id: str) -> Document:
    document = db.get(Document, document_id)
    if document is None:
        raise AppError("NOT_FOUND", 404, "That upload doesn't exist.")
    if document.status != "uploading":
        raise AppError("UPLOAD_FINISHED", 409, "These notes are already saved. Start a new upload to add more files.")
    return document


def _next_chunk_index(db: Session, document_id: str) -> int:
    return (db.scalar(select(func.max(DocumentChunk.chunk_index)).where(DocumentChunk.document_id == document_id)) or 0) + 1


def _allowance(db: Session, field: str) -> tuple[int, bool]:
    """(how many this account may add to one set of notes, whether that's the free allowance)."""
    limits = account_limits(db)
    return getattr(limits, field), limits is FREE


def _over_limit(free: bool, allowed: int, what: str) -> AppError:
    if free:
        return AppError("LIMIT_REACHED", 402, f"Free accounts can add up to {allowed:,} {what} to one set of notes. Go Premium to add more.")
    return AppError("TOO_MANY_FILES", 400, f"Add up to {allowed:,} {what} to one set of notes. Start a second set for the rest.")


def _check_room(db: Session, document: Document, new_pages: int) -> None:
    allowed, free = _allowance(db, "pages_per_upload")
    if document.page_count + new_pages > allowed:
        raise _over_limit(free, allowed, "pages")


# --- Building --------------------------------------------------------------------------------------


def start_upload(db: Session, title: str | None) -> Document:
    document = Document(
        filename=(title or "").strip()[:255] or "",
        mime_type="application/octet-stream",
        source_type="combined",
        byte_size=0,
        page_count=0,
        chunk_count=0,
        status="uploading",
        progress=0,
        parts=[],
    )
    db.add(document)
    db.commit()
    return document


def add_file(db: Session, document_id: str, upload: ValidatedUpload) -> Document:
    """Extracts a PDF/PPTX and appends its pages after the ones already uploaded."""
    document = _uploading(db, document_id)
    parts = list(document.parts or [])
    allowed, free = _allowance(db, "files_per_upload")
    if len(parts) >= allowed:
        raise _over_limit(free, allowed, "files")
    extracted, chunks = extract_and_chunk(upload)
    _check_room(db, document, extracted.page_count)

    offset, index = document.page_count, _next_chunk_index(db, document.id)
    for i, c in enumerate(chunks):
        db.add(
            DocumentChunk(
                document_id=document.id,
                chunk_index=index + i,
                content=c.content,
                token_count=c.token_count,
                page_start=c.page_start + offset,
                page_end=c.page_end + offset,
            )
        )
    part = {"filename": upload.filename, "kind": upload.source_type, "pageStart": offset + 1, "pageEnd": offset + extracted.page_count}
    if upload.source_type == "pdf":
        # Kept so Watch mode can show the student's own pages (see ingestion/pages.py).
        stored = f"files/{len(parts):02d}.pdf"
        (photo_dir(document.id) / "files").mkdir(parents=True, exist_ok=True)
        (photo_dir(document.id) / stored).write_bytes(upload.data)
        part["stored"] = stored
    parts.append(part)
    document.parts = parts
    document.page_count += extracted.page_count
    document.chunk_count += len(chunks)
    document.byte_size += len(upload.data)
    db.commit()
    return document


def add_photos(db: Session, document_id: str, images: list[tuple[str, bytes]]) -> Document:
    """Saves photos (each becomes one page) to be read when the upload is finished."""
    document = _uploading(db, document_id)
    if not images:
        raise AppError("EMPTY_FILE", 400, "Choose at least one photo.")
    if len(images) > PHOTOS_PER_REQUEST:
        raise AppError("TOO_MANY_FILES", 400, f"Send up to {PHOTOS_PER_REQUEST} photos per request.")
    parts = list(document.parts or [])
    photos_so_far = sum(p["pageEnd"] - p["pageStart"] + 1 for p in parts if p["kind"] == "photo")
    allowed, free = _allowance(db, "photos_per_upload")
    if photos_so_far + len(images) > allowed:
        raise _over_limit(free, allowed, "photos")
    _check_room(db, document, len(images))

    prepared = [prepare_image(data) for _, data in images]  # fail fast on a file that isn't a photo
    folder = photo_dir(document.id)
    folder.mkdir(parents=True, exist_ok=True)
    first = document.page_count + 1
    for i, jpeg in enumerate(prepared):
        _photo_path(document.id, first + i).write_bytes(jpeg)

    last = first + len(prepared) - 1
    if parts and parts[-1]["kind"] == "photo" and parts[-1]["pageEnd"] == first - 1:
        parts[-1] = {**parts[-1], "pageEnd": last}  # photos added in several requests stay one part
    else:
        parts.append({"filename": "Photos", "kind": "photo", "pageStart": first, "pageEnd": last, "pending": True, "read": 0})
    document.parts = parts
    document.page_count = last
    document.byte_size += sum(len(p) for p in prepared)
    db.commit()
    return document


def finish_upload(db: Session, document_id: str) -> tuple[Document, bool]:
    """Names the notes and makes them ready, or "processing" when photos still need reading.

    Returns (document, whether read_pending_photos must run).
    """
    document = _uploading(db, document_id)
    parts = document.parts or []
    if not parts:
        raise AppError("EMPTY_FILE", 400, "Add at least one file or photo first.")
    kinds = {p["kind"] for p in parts}
    document.source_type = KIND_TO_SOURCE[next(iter(kinds))] if len(kinds) == 1 else "combined"
    document.mime_type = {"pdf": "application/pdf", "images": "image/jpeg"}.get(document.source_type, "application/octet-stream")
    if not document.filename:
        files = [p["filename"] for p in parts if p["kind"] != "photo"]
        if not files:
            document.filename = "Photos of slides"
        elif len(parts) == 1:
            document.filename = files[0].rsplit(".", 1)[0][:255]
        else:
            document.filename = f"{files[0].rsplit('.', 1)[0]} + {len(parts) - 1} more"[:255]
    if _pending_pages(document):
        document.status, document.progress = "processing", 0
        db.commit()
        return document, True
    _complete(db, document)
    return document, False


def retry_upload(db: Session, document_id: str) -> Document:
    """Carries on reading photos after a failure (pages already read are kept)."""
    document = db.get(Document, document_id)
    if document is None:
        raise AppError("NOT_FOUND", 404, "That document doesn't exist.")
    if document.status != "failed" or not _pending_pages(document):
        raise AppError("NOT_RETRYABLE", 409, "There's nothing to retry for these notes.")
    if not all(_photo_path(document.id, page).exists() for page in _pending_pages(document)):
        raise AppError("NOT_RETRYABLE", 409, "The photos are no longer here. Please upload them again.")
    document.status, document.error_message = "processing", None
    db.commit()
    return document


# --- Reading photos in the background -----------------------------------------------------------------------


def _pending_pages(document: Document) -> list[int]:
    pages = []
    for part in document.parts or []:
        if part["kind"] == "photo" and part.get("pending"):
            pages += range(part["pageStart"] + part.get("read", 0), part["pageEnd"] + 1)
    return pages


def _photo_total(document: Document) -> int:
    return sum(p["pageEnd"] - p["pageStart"] + 1 for p in document.parts or [] if p["kind"] == "photo" and p.get("pending"))


def _workers() -> int:
    """One photo at a time on a small tokens-per-minute plan (they'd only queue); three otherwise."""
    limit = get_settings().groq_tpm_limit
    return 1 if limit and limit < 30_000 else 3


def _read(document_id: str, page: int) -> str:
    # Many attempts: on the free tier the job often waits for the per-minute allowance to refill.
    return clean_reading(groq_read_image(_photo_path(document_id, page).read_bytes(), READ_PROMPT, attempts=10))


def read_pending_photos(document_id: str) -> None:
    """Background job: reads every photo not read yet, saving after each, then marks the notes ready."""
    db = sessionmaker(bind=get_engine(), expire_on_commit=False)()
    try:
        document = db.get(Document, document_id)
        if document is None or document.status != "processing":
            return
        with acting_as(document.user_id):
            _read_all(db, document)
    except Exception as err:
        logger.exception("reading photos for %s failed", document_id)
        db.rollback()
        document = db.get(Document, document_id)
        if document is not None:
            message = err.message if isinstance(err, AppError) else "Something went wrong while reading your photos."
            document.status, document.error_message = "failed", f"{message} Use “Try again” to carry on."[:500]
            db.commit()
    finally:
        db.close()


def _read_all(db: Session, document: Document) -> None:
    total = _photo_total(document)
    workers = _workers()
    with ThreadPoolExecutor(max_workers=workers) as pool:
        while pending := _pending_pages(document):
            batch = pending[:workers]
            texts = list(pool.map(lambda page: _read(document.id, page), batch))
            db.refresh(document)
            if document.status != "processing":
                return  # deleted or changed meanwhile
            index = _next_chunk_index(db, document.id)
            for page, text in zip(batch, texts):
                for c in chunk_pages([ExtractedPage(number=page, text=text)]):
                    db.add(
                        DocumentChunk(
                            document_id=document.id,
                            chunk_index=index,
                            content=c.content,
                            token_count=c.token_count,
                            page_start=page,
                            page_end=page,
                        )
                    )
                    index += 1
                    document.chunk_count += 1
            parts = [dict(p) for p in document.parts or []]
            for part in parts:
                if part["kind"] == "photo" and part.get("pending"):
                    done = sum(1 for page in batch if part["pageStart"] <= page <= part["pageEnd"])
                    part["read"] = part.get("read", 0) + done
                    if part["pageStart"] + part["read"] > part["pageEnd"]:
                        part.pop("pending", None)
            document.parts = parts
            document.progress = min(99, round(100 * (total - len(_pending_pages(document))) / max(1, total)))
            db.commit()
    _complete(db, document)


def _complete(db: Session, document: Document) -> None:
    """Puts the chunks in page order (photos may have been read after later files) and marks the notes ready."""
    chunks = list(db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == document.id)))
    if not chunks:
        document.status = "failed"
        document.error_message = "We couldn't find any text. Try clearer, closer photos, or a PDF with selectable text."
        db.commit()
        return
    ordered = sorted(chunks, key=lambda c: (c.page_start, c.chunk_index))
    for i, c in enumerate(ordered):
        c.chunk_index = -(i + 1)  # two steps, so the unique (document, index) pairs never clash
    db.flush()
    for i, c in enumerate(ordered):
        c.chunk_index = i
    document.chunk_count = len(ordered)
    document.status, document.progress, document.error_message = "ready", 100, None
    db.commit()
    # The photos stay: Watch mode shows them as the student's own slides. They're deleted with the notes.


# --- Housekeeping ----------------------------------------------------------------------------------------


def resume_unfinished(db: Session) -> int:
    """At startup: carry on reading photos interrupted by a restart, and drop uploads abandoned for a day."""
    cutoff = datetime.now() - timedelta(days=1)
    stale = list(db.scalars(select(Document.id).where(Document.status == "uploading", Document.created_at < cutoff)))
    if stale:
        db.execute(delete(Document).where(Document.id.in_(stale)))
        db.commit()
        for document_id in stale:
            shutil.rmtree(photo_dir(document_id), ignore_errors=True)
    processing = list(db.scalars(select(Document.id).where(Document.status == "processing")))
    for document_id in processing:
        threading.Thread(target=read_pending_photos, args=(document_id,), daemon=True, name=f"photos-{document_id}").start()
    return len(processing)


def restart_waiting(db: Session, model, run_job) -> int:
    """At startup: lesson jobs that were only waiting for photos start again (the photos carry on being read)."""
    waiting = list(db.scalars(select(model).where(model.status.in_(("queued", "processing")), model.stage.like("photos:%"))))
    for row in waiting:

        def run(job_id=row.id, user_id=row.user_id) -> None:
            with acting_as(user_id):
                run_job(job_id)

        threading.Thread(target=run, daemon=True, name=f"resume-{row.id}").start()
    return len(waiting)


def ensure_usable(document: Document) -> None:
    """Lessons can be queued while photos are still being read (the job waits), but not from a failed or unfinished upload."""
    if document.status == "uploading":
        raise AppError("NOT_READY", 409, "Finish uploading these notes first.")
    if document.status == "failed":
        raise AppError("DOCUMENT_FAILED", 422, document.error_message or "These notes couldn't be read. Upload them again.")


def wait_until_ready(db: Session, document_id: str, on_wait, *, timeout_sec: float = 3 * 3600) -> Document:
    """For lesson jobs started while photos are still being read: waits, reporting (read, total) as it goes."""
    import time

    deadline = time.monotonic() + timeout_sec
    while True:
        document = db.get(Document, document_id)
        if document is None:
            raise AppError("NOT_FOUND", 404, "Those notes were deleted.")
        db.refresh(document)
        if document.status == "ready":
            return document
        if document.status == "failed":
            raise AppError("DOCUMENT_FAILED", 422, document.error_message or "Your notes couldn't be read.")
        if time.monotonic() > deadline:
            raise AppError("TIMEOUT", 504, "Reading your photos is taking too long. Please try again later.")
        total = _photo_total(document) or 1
        on_wait(total - len(_pending_pages(document)), total)
        time.sleep(3)
