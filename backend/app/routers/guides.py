import re
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from ..ask.service import MAX_AUDIO_BYTES, transcribe
from ..auth.deps import guest_limit
from ..billing.service import check_allowance, record_usage, require_premium
from ..auth.scoping import as_current_user
from ..config import get_settings
from ..db import get_db
from ..errors import AppError
from ..exams.summary import mark_summary_started, render_summary_pdf, run_summary_job, summary_status
from ..flashcards.service import card_json, deck_stats, list_cards
from ..models import ChatMessage, StudyGuide
from ..watch.service import queue_watch, run_watch_job, watch_json
from ..study.teach import MAX_EXPLANATION_CHARS, evaluate_teach_back, list_teach_backs
from ..guides.service import (
    chat,
    delete_guide,
    get_guide,
    grade_quiz,
    guide_detail,
    guide_summary,
    queue_guide,
    regenerate_practice,
    run_guide_job,
)

router = APIRouter(prefix="/api/guides", tags=["study spaces"])


class CreateGuideBody(BaseModel):
    documentId: str = Field(min_length=36, max_length=36)
    pageStart: int | None = Field(default=None, ge=1)
    pageEnd: int | None = Field(default=None, ge=1)
    title: str | None = Field(default=None, max_length=300)
    level: Literal["beginner", "intermediate", "advanced"] = "intermediate"
    language: Literal["en", "fr", "es", "pt", "de"] = "en"

    @model_validator(mode="after")
    def check_range(self) -> "CreateGuideBody":
        if self.pageStart and self.pageEnd and self.pageEnd < self.pageStart:
            raise ValueError("pageEnd must be greater than or equal to pageStart")
        return self


@router.post("", status_code=202)
def create(body: CreateGuideBody, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)) -> dict:
    """Start making a study space (guided lesson, diagrams, flashcards, quiz, resources) in the background."""
    guest_limit(request, db.scalar(select(func.count(StudyGuide.id))) or 0, 1)
    check_allowance(db, "lesson")
    page_start, page_end = body.pageStart, body.pageEnd
    if request.state.user.is_guest:
        # A guest's trial lesson covers a limited number of pages so it's ready quickly.
        page_start = page_start or 1
        page_end = min(page_end or page_start + 999, page_start + get_settings().guest_max_pages - 1)
    guide = queue_guide(
        db,
        document_id=body.documentId,
        page_start=page_start,
        page_end=page_end,
        title=body.title,
        level=body.level,
        language=body.language,
    )
    record_usage(db, "lesson", guide.id)
    background.add_task(as_current_user(run_guide_job), guide.id)
    return guide_summary(guide)


@router.get("/{guide_id}")
def show(guide_id: str, db: Session = Depends(get_db)) -> dict:
    return guide_detail(db, get_guide(db, guide_id))


@router.delete("/{guide_id}", status_code=204)
def delete(guide_id: str, db: Session = Depends(get_db)) -> Response:
    delete_guide(db, guide_id)
    return Response(status_code=204)


class QuizBody(BaseModel):
    answers: list[int] = Field(min_length=1, max_length=20)


@router.post("/{guide_id}/quiz")
def quiz(guide_id: str, body: QuizBody, db: Session = Depends(get_db)) -> dict:
    """Grade the end-of-lesson quiz and return the score, rating and explanations."""
    return grade_quiz(db, guide_id, body.answers)


class ChatBody(BaseModel):
    message: str = Field(min_length=1, max_length=2_000)


@router.post("/{guide_id}/chat")
async def ask(guide_id: str, body: ChatBody, request: Request, db: Session = Depends(get_db)) -> dict:
    """Ask the tutor a question; answers are grounded in the student's pages and cite them."""
    guest_limit(request, (db.scalar(select(func.count(ChatMessage.id))) or 0) // 2, 3)
    return await run_in_threadpool(chat, db, guide_id, body.message)


@router.post("/{guide_id}/practice")
async def remake_practice(guide_id: str, db: Session = Depends(get_db)) -> dict:
    """Make the flashcards, quiz and resources again (e.g. after a failure)."""
    guide = await run_in_threadpool(regenerate_practice, db, guide_id)
    return guide_detail(db, guide)


@router.get("/{guide_id}/summary")
def summary(guide_id: str, background: BackgroundTasks, response: Response, db: Session = Depends(get_db)) -> dict:
    """The one-page revision sheet. The first request starts writing it in the background and returns
    202 {"status": "processing"}; poll until it returns the sheet (200)."""
    status, data = summary_status(db, guide_id)
    if status == "ready":
        return {"status": "ready", **data}
    if status in ("failed", "missing"):  # a failed sheet is retried on the next request
        mark_summary_started(db, guide_id)
        background.add_task(as_current_user(run_summary_job), guide_id)
    response.status_code = 202
    return {"status": "processing"}


@router.get("/{guide_id}/summary.pdf")
def summary_pdf(guide_id: str, db: Session = Depends(get_db)) -> Response:
    status, sheet = summary_status(db, guide_id)
    if status != "ready":
        raise AppError("NOT_READY", 409, "Your revision sheet is still being written. Try again in a moment.")
    pdf = render_summary_pdf(sheet)
    name = re.sub(r"\s+", " ", re.sub(r"[^\w\s-]", " ", sheet["title"])).strip()[:60] or "summary"
    return Response(content=pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name} - revision sheet.pdf"'})


@router.get("/{guide_id}/flashcards")
def flashcards(guide_id: str, due: bool = True, db: Session = Depends(get_db)) -> dict:
    get_guide(db, guide_id)
    return {
        "cards": [card_json(c) for c in list_cards(db, episode_id=None, guide_id=guide_id, due_only=due, limit=100)],
        "stats": deck_stats(db, guide_id=guide_id),
    }


# --- Speaking instead of typing ------------------------------------------------------------------


async def _read_recording(audio) -> bytes:
    if audio is None or isinstance(audio, str):
        raise AppError("INVALID_REQUEST", 400, "No recording was received.")
    return await audio.read(MAX_AUDIO_BYTES + 1)


@router.post("/{guide_id}/transcribe")
async def transcribe_question(guide_id: str, request: Request, db: Session = Depends(get_db)) -> dict:
    """A spoken question (multipart "audio") as text, so the student can check it before it is sent to the tutor."""
    guide = get_guide(db, guide_id)
    form = await request.form()
    audio = form.get("audio")
    data = await _read_recording(audio)
    text = await run_in_threadpool(transcribe, data, audio.content_type, prompt=guide.title)
    if not text.strip():
        raise AppError("NO_SPEECH", 422, "We couldn't hear anything. Try again a little closer to the mic.")
    return {"text": text.strip()}


# --- Teach it back --------------------------------------------------------------------------------


class TeachBackBody(BaseModel):
    sectionId: int | None = Field(default=None, ge=1)
    explanation: str = Field(min_length=1, max_length=MAX_EXPLANATION_CHARS)


@router.post("/{guide_id}/teach-back")
async def teach_back(guide_id: str, request: Request, db: Session = Depends(get_db)) -> dict:
    """Typed explanation: JSON {sectionId?, explanation}. Spoken: multipart {sectionId?, audio}."""
    guide = get_guide(db, guide_id)
    if guide.status != "ready":
        raise AppError("NOT_READY", 409, "This lesson is still being made.")
    check_allowance(db, "teach_back")
    content_type = request.headers.get("content-type", "").lower()

    if content_type.startswith("multipart/form-data"):
        form = await request.form()
        raw_section = form.get("sectionId")
        try:
            section_id = int(raw_section) if isinstance(raw_section, str) and raw_section else None
        except ValueError as err:
            raise AppError("INVALID_REQUEST", 400, "sectionId must be a number.") from err
        audio = form.get("audio")
        data = await _read_recording(audio)
        text = await run_in_threadpool(transcribe, data, audio.content_type, prompt=guide.title)
        if not text.strip():
            raise AppError("NO_SPEECH", 422, "We couldn't hear an explanation. Try recording again.")
        result = await run_in_threadpool(evaluate_teach_back, db, guide, section_id, text, "spoken")
        record_usage(db, "teach_back", result["id"])
        return result

    try:
        body = TeachBackBody.model_validate(await request.json())
    except ValueError as err:
        raise AppError("INVALID_REQUEST", 400, "Send JSON with your explanation.", detail=repr(err)) from err
    result = await run_in_threadpool(evaluate_teach_back, db, guide, body.sectionId, body.explanation, "typed")
    record_usage(db, "teach_back", result["id"])
    return result


@router.get("/{guide_id}/teach-back")
def teach_backs(guide_id: str, db: Session = Depends(get_db)) -> list[dict]:
    """Earlier explanations for this lesson, newest first, with their feedback."""
    get_guide(db, guide_id)
    return list_teach_backs(db, guide_id)


# --- Watch mode -----------------------------------------------------------------------------------


class WatchBody(BaseModel):
    remake: bool = False


@router.post("/{guide_id}/watch", status_code=202)
def make_watch(guide_id: str, background: BackgroundTasks, body: WatchBody | None = None, db: Session = Depends(get_db)) -> dict:
    """Starts making the animated, narrated version of the lesson (Premium). Poll GET …/watch for progress."""
    guide = get_guide(db, guide_id)
    require_premium(db, "Watch mode")
    if queue_watch(db, guide, remake=bool(body and body.remake)):
        background.add_task(as_current_user(run_watch_job), guide.id)
    return watch_json(guide)


@router.get("/{guide_id}/watch")
def watch(guide_id: str, db: Session = Depends(get_db)) -> dict:
    """Watch mode's status and, once ready, its scenes (each with narration audio and when each item appears)."""
    return watch_json(get_guide(db, guide_id))
