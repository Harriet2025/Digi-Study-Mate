import shutil

from fastapi import APIRouter, BackgroundTasks, Depends, File, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from ..auth.deps import members_only
from ..auth.scoping import as_current_user
from ..db import get_db
from ..errors import AppError
from ..ingestion.images import MAX_IMAGE_BYTES
from ..ingestion.service import ingest_document
from ..ingestion.pages import page_picture
from ..ingestion.uploads import add_file, add_photos, finish_upload, photo_dir, read_pending_photos, retry_upload, start_upload
from ..ingestion.validate import MAX_FILE_BYTES, validate_upload
from ..models import Document, Episode, StudyEvent
from ..tts.audio import episode_dir

router = APIRouter(prefix="/api", tags=["documents"])


def document_json(d: Document) -> dict:
    parts = d.parts or []
    return {
        "documentId": d.id,
        "filename": d.filename,
        "sourceType": d.source_type,
        "pageCount": d.page_count,
        "chunkCount": d.chunk_count,
        "status": d.status,
        "progress": d.progress,
        "error": d.error_message,
        "parts": [
            {"filename": p["filename"], "kind": p["kind"], "pageStart": p["pageStart"], "pageEnd": p["pageEnd"]} for p in parts
        ],
        "photosRead": sum(p.get("read", p["pageEnd"] - p["pageStart"] + 1) for p in parts if p["kind"] == "photo"),
        "photoCount": sum(p["pageEnd"] - p["pageStart"] + 1 for p in parts if p["kind"] == "photo"),
        "createdAt": d.created_at.isoformat() if d.created_at else None,
    }


def _read_file(file: UploadFile) -> bytes:
    data = file.file.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise AppError("FILE_TOO_LARGE", 413, f"“{file.filename}” is larger than {MAX_FILE_BYTES // (1024 * 1024)} MB.")
    return data


@router.post("/upload", status_code=201, dependencies=[Depends(members_only)])
def upload_document(file: UploadFile = File(...), db: Session = Depends(get_db)) -> dict:
    """Upload one .pdf or .pptx (max 25 MB). Extracts, cleans and chunks the text and stores it. Needs a full account."""
    upload = validate_upload(file.filename, file.content_type, _read_file(file))
    document, total_tokens = ingest_document(db, upload)
    db.add(StudyEvent(kind="upload", ref_id=document.id, amount=1))
    db.commit()
    return {**document_json(document), "totalTokens": total_tokens}


# --- Several files and photos as one set of notes ------------------------------------------------------
# start → add files (one PDF/PPTX per request) and photos (up to 10 per request) → finish.


class StartBody(BaseModel):
    title: str = Field("", max_length=200)


@router.post("/uploads", status_code=201, dependencies=[Depends(members_only)])
def start(body: StartBody, db: Session = Depends(get_db)) -> dict:
    return document_json(start_upload(db, body.title))


@router.post("/uploads/{document_id}/file", dependencies=[Depends(members_only)])
def upload_file(document_id: str, file: UploadFile = File(...), db: Session = Depends(get_db)) -> dict:
    """Adds one PDF or PowerPoint; its pages come after the ones already added."""
    upload = validate_upload(file.filename, file.content_type, _read_file(file))
    return document_json(add_file(db, document_id, upload))


@router.post("/uploads/{document_id}/photos", dependencies=[Depends(members_only)])
async def upload_photos(document_id: str, photos: list[UploadFile] = File(...), db: Session = Depends(get_db)) -> dict:
    """Adds up to 10 photos of slides or notes (JPG, PNG or WebP). Each becomes a page, read after finishing."""
    images = [(p.filename or "photo.jpg", await p.read(MAX_IMAGE_BYTES + 1)) for p in photos[:11]]
    return document_json(await run_in_threadpool(add_photos, db, document_id, images))


@router.post("/uploads/{document_id}/finish", dependencies=[Depends(members_only)])
def finish(document_id: str, background: BackgroundTasks, db: Session = Depends(get_db)) -> dict:
    """Saves the notes. Photos are then read in the background; poll GET /api/documents/{id} for progress."""
    document, needs_reading = finish_upload(db, document_id)
    db.add(StudyEvent(kind="upload", ref_id=document.id, amount=1))
    db.commit()
    if needs_reading:
        background.add_task(as_current_user(read_pending_photos), document.id)
    return document_json(document)


@router.post("/documents/{document_id}/retry", dependencies=[Depends(members_only)])
def retry(document_id: str, background: BackgroundTasks, db: Session = Depends(get_db)) -> dict:
    """Carries on reading photos after a failure; pages already read are kept."""
    document = retry_upload(db, document_id)
    background.add_task(as_current_user(read_pending_photos), document.id)
    return document_json(document)


@router.get("/documents")
def list_documents(db: Session = Depends(get_db)) -> list[dict]:
    query = select(Document).where(Document.status != "uploading").order_by(Document.created_at.desc()).limit(100)
    return [document_json(d) for d in db.scalars(query)]


@router.get("/documents/{document_id}")
def get_document(document_id: str, db: Session = Depends(get_db)) -> dict:
    document = db.get(Document, document_id)
    if document is None:
        raise AppError("NOT_FOUND", 404, "That document doesn't exist.")
    return document_json(document)


@router.delete("/documents/{document_id}", status_code=204)
def delete_document(document_id: str, db: Session = Depends(get_db)) -> Response:
    """Deletes a document with its chunks, lessons (and their audio files) and practice sets."""
    document = db.get(Document, document_id)
    if document is None:
        raise AppError("NOT_FOUND", 404, "That document doesn't exist.")
    episodes = list(db.scalars(select(Episode).where(Episode.document_id == document_id)))
    if any(e.status in ("queued", "processing") for e in episodes):
        raise AppError("BUSY", 409, "A lesson from this document is still being made. Try again when it's finished.")
    for e in episodes:
        db.delete(e)
    db.delete(document)
    db.commit()
    for e in episodes:
        shutil.rmtree(episode_dir(e.id), ignore_errors=True)
    shutil.rmtree(photo_dir(document_id), ignore_errors=True)
    return Response(status_code=204)


@router.get("/documents/{document_id}/pages/{page}")
def page_picture_file(document_id: str, page: int, db: Session = Depends(get_db)) -> FileResponse:
    """A picture of one page of the student's notes (photos, and PDF pages), for Watch mode."""
    document = db.get(Document, document_id)
    picture = page_picture(document, page) if document is not None and page >= 1 else None
    if picture is None:
        raise AppError("NOT_FOUND", 404, "There's no picture of that page.")
    return FileResponse(picture, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})
