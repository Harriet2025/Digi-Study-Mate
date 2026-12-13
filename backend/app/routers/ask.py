import json

from fastapi import APIRouter, File, Form, UploadFile
from pydantic import BaseModel, Field, ValidationError

from fastapi import Depends
from sqlalchemy.orm import Session

from ..ask.service import MAX_AUDIO_BYTES, ask
from ..billing.service import require_premium
from ..db import get_db
from ..errors import AppError

router = APIRouter(prefix="/api", tags=["ask"])


class AskContext(BaseModel):
    lectureTitle: str | None = Field(default=None, max_length=300)
    transcript: str = Field(default="", max_length=20_000)
    currentTimeSec: float | None = Field(default=None, ge=0)
    language: str = Field(default="en", max_length=10)


@router.post("/ask")
def interrupt_and_ask(audio: UploadFile = File(...), context: str = Form("{}"), db: Session = Depends(get_db)) -> dict:
    """The "Interrupt & Ask" flow: spoken question → Whisper → Alex's answer → Alex's voice (MP3, base64). Premium."""
    require_premium(db, "Talking to your tutor during a lesson")
    try:
        ctx = AskContext.model_validate(json.loads(context))
    except (json.JSONDecodeError, ValidationError) as err:
        raise AppError("INVALID_REQUEST", 400, "The playback context was invalid.", detail=repr(err)) from err

    data = audio.file.read(MAX_AUDIO_BYTES + 1)
    return ask(data, audio.content_type, ctx.transcript, ctx.lectureTitle, ctx.language)
