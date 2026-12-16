"""Study rooms (shared study spaces, leaderboards) and live quiz battles."""

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from ..ask.service import transcribe
from ..auth.scoping import as_current_user
from ..billing.service import check_allowance, record_usage, require_premium
from ..errors import AppError
from ..social.quiz import create_file_battle, write_questions
from ..social.together import (
    claim_topic,
    control_listen,
    end_listen,
    explain_topic,
    listen_audio,
    listen_state,
    release_topic,
    share_topics,
    start_listen,
    topic_guide,
)
from ..study.teach import MAX_EXPLANATION_CHARS
from .guides import _read_recording
from ..db import get_db
from ..social.service import (
    answer_battle,
    battle_state,
    battle_summary,
    create_battle,
    create_room,
    join_battle,
    join_room,
    leave_room,
    my_battles,
    my_rooms,
    room_detail,
    save_share,
    set_leaderboard_visibility,
    share_guide,
    start_battle,
)

router = APIRouter(prefix="/api", tags=["social"])


class RoomBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    course: str | None = Field(default=None, max_length=200)


class CodeBody(BaseModel):
    code: str = Field(min_length=4, max_length=12)


@router.get("/rooms")
def rooms(request: Request, db: Session = Depends(get_db)) -> list[dict]:
    return my_rooms(db, request.state.user)


@router.post("/rooms", status_code=201)
def new_room(body: RoomBody, request: Request, db: Session = Depends(get_db)) -> dict:
    room = create_room(db, request.state.user, name=body.name, course=body.course)
    return room_detail(db, request.state.user, room.id)


@router.post("/rooms/join")
def join(body: CodeBody, request: Request, db: Session = Depends(get_db)) -> dict:
    room = join_room(db, request.state.user, body.code)
    return room_detail(db, request.state.user, room.id)


@router.get("/rooms/{room_id}")
def room(room_id: str, request: Request, db: Session = Depends(get_db)) -> dict:
    return room_detail(db, request.state.user, room_id)


class ShareBody(BaseModel):
    guideId: str = Field(min_length=36, max_length=36)


@router.post("/rooms/{room_id}/shares")
def share(room_id: str, body: ShareBody, request: Request, db: Session = Depends(get_db)) -> dict:
    share_guide(db, request.state.user, room_id, body.guideId)
    return room_detail(db, request.state.user, room_id)


@router.post("/rooms/{room_id}/shares/{share_id}/save")
def save(room_id: str, share_id: str, request: Request, db: Session = Depends(get_db)) -> dict:
    """Copies the shared study space into your library (your own private copy)."""
    return {"guideId": save_share(db, request.state.user, room_id, share_id)}


class VisibilityBody(BaseModel):
    onLeaderboard: bool


@router.put("/rooms/{room_id}/leaderboard")
def visibility(room_id: str, body: VisibilityBody, request: Request, db: Session = Depends(get_db)) -> dict:
    set_leaderboard_visibility(db, request.state.user, room_id, body.onLeaderboard)
    return room_detail(db, request.state.user, room_id)


@router.delete("/rooms/{room_id}/membership", status_code=204)
def leave(room_id: str, request: Request, db: Session = Depends(get_db)) -> Response:
    leave_room(db, request.state.user, room_id)
    return Response(status_code=204)


# --- Split topics --------------------------------------------------------------


@router.get("/rooms/{room_id}/shares/{share_id}/topics")
def topics(room_id: str, share_id: str, request: Request, db: Session = Depends(get_db)) -> dict:
    """The parts of a shared lesson, who has taken each, and the explanations already given."""
    return share_topics(db, request.state.user, room_id, share_id)


@router.post("/rooms/{room_id}/shares/{share_id}/topics/{section_id}/claim")
def claim(room_id: str, share_id: str, section_id: int, request: Request, db: Session = Depends(get_db)) -> dict:
    claim_topic(db, request.state.user, room_id, share_id, section_id)
    return share_topics(db, request.state.user, room_id, share_id)


@router.delete("/rooms/{room_id}/shares/{share_id}/topics/{section_id}/claim")
def release(room_id: str, share_id: str, section_id: int, request: Request, db: Session = Depends(get_db)) -> dict:
    release_topic(db, request.state.user, room_id, share_id, section_id)
    return share_topics(db, request.state.user, room_id, share_id)


class ExplainBody(BaseModel):
    explanation: str = Field(min_length=1, max_length=MAX_EXPLANATION_CHARS)


@router.post("/rooms/{room_id}/shares/{share_id}/topics/{section_id}/explain")
async def explain(room_id: str, share_id: str, section_id: int, request: Request, db: Session = Depends(get_db)) -> dict:
    """Typed: JSON {explanation}. Spoken: multipart {audio}. The AI's feedback is shared with the room."""
    user = request.state.user
    guide, _ = topic_guide(db, user, room_id, share_id, section_id)
    check_allowance(db, "teach_back")
    if request.headers.get("content-type", "").lower().startswith("multipart/form-data"):
        audio = (await request.form()).get("audio")
        data = await _read_recording(audio)
        text = await run_in_threadpool(transcribe, data, audio.content_type, prompt=guide.title)
        if not text.strip():
            raise AppError("NO_SPEECH", 422, "We couldn't hear an explanation. Try recording again.")
        mode = "spoken"
    else:
        try:
            text = ExplainBody.model_validate(await request.json()).explanation
        except ValueError as err:
            raise AppError("INVALID_REQUEST", 400, "Send JSON with your explanation.", detail=repr(err)) from err
        mode = "typed"
    await run_in_threadpool(explain_topic, db, user, room_id, share_id, section_id, text, mode)
    record_usage(db, "teach_back", share_id)
    return share_topics(db, user, room_id, share_id)


# --- Listen together -------------------------------------------------------------


class ListenBody(BaseModel):
    episodeId: str = Field(min_length=36, max_length=36)


@router.post("/rooms/{room_id}/listen", status_code=201)
def listen(room_id: str, body: ListenBody, request: Request, db: Session = Depends(get_db)) -> dict:
    """Starting a listen-together session is Premium; joining one is free."""
    require_premium(db, "Starting a listen-together session")
    return start_listen(db, request.state.user, room_id, body.episodeId)


@router.get("/rooms/{room_id}/listen/{session_id}")
def listen_now(room_id: str, session_id: str, request: Request, db: Session = Depends(get_db)) -> dict:
    """Polled every couple of seconds by each listener's player."""
    return listen_state(db, request.state.user, room_id, session_id)


class ControlBody(BaseModel):
    playing: bool
    position: float = Field(ge=0, le=6 * 3600)


@router.put("/rooms/{room_id}/listen/{session_id}")
def control(room_id: str, session_id: str, body: ControlBody, request: Request, db: Session = Depends(get_db)) -> dict:
    return control_listen(db, request.state.user, room_id, session_id, playing=body.playing, position=body.position)


@router.delete("/rooms/{room_id}/listen/{session_id}", status_code=204)
def stop_listening(room_id: str, session_id: str, request: Request, db: Session = Depends(get_db)) -> Response:
    end_listen(db, request.state.user, room_id, session_id)
    return Response(status_code=204)


@router.get("/rooms/{room_id}/listen/{session_id}/audio")
def listen_mp3(room_id: str, session_id: str, request: Request, db: Session = Depends(get_db)) -> Response:
    audio, _ = listen_audio(db, request.state.user, room_id, session_id)
    return Response(audio, media_type="audio/mpeg", headers={"Cache-Control": "private, max-age=3600"})


# --- Battles -----------------------------------------------------------------


class BattleBody(BaseModel):
    """Either a lesson (its own quiz is used) or an uploaded file (the AI writes new questions from it)."""

    guideId: str | None = Field(default=None, min_length=36, max_length=36)
    documentId: str | None = Field(default=None, min_length=36, max_length=36)
    #: Only for files; a lesson's quiz has its own length.
    questionCount: int = Field(default=10, ge=5, le=20)
    roomId: str | None = Field(default=None, min_length=36, max_length=36)
    secondsPerQuestion: int = Field(default=20, ge=10, le=60)

    @model_validator(mode="after")
    def one_source(self) -> "BattleBody":
        if bool(self.guideId) == bool(self.documentId):
            raise ValueError("Choose either a lesson or a file.")
        return self


@router.post("/battles", status_code=201)
def new_battle(body: BattleBody, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)) -> dict:
    """Hosting a battle is Premium; joining one is free."""
    require_premium(db, "Hosting a quiz battle")
    user = request.state.user
    if body.documentId:
        battle = create_file_battle(db, user, document_id=body.documentId, room_id=body.roomId, seconds=body.secondsPerQuestion)
        background.add_task(as_current_user(write_questions), battle.id, body.documentId, body.questionCount)
        return battle_summary(battle)
    battle = create_battle(db, user, guide_id=body.guideId, room_id=body.roomId, seconds=body.secondsPerQuestion)
    return battle_summary(battle)


@router.get("/battles")
def battles(request: Request, db: Session = Depends(get_db)) -> list[dict]:
    return my_battles(db, request.state.user)


@router.post("/battles/{code}/join")
def join_a_battle(code: str, request: Request, db: Session = Depends(get_db)) -> dict:
    join_battle(db, request.state.user, code)
    return battle_state(db, request.state.user, code)


@router.post("/battles/{code}/start")
def start(code: str, request: Request, db: Session = Depends(get_db)) -> dict:
    start_battle(db, request.state.user, code)
    return battle_state(db, request.state.user, code)


@router.get("/battles/{code}")
def state(code: str, request: Request, db: Session = Depends(get_db)) -> dict:
    """Polled about once a second by every player; the phase is worked out from the shared clock."""
    return battle_state(db, request.state.user, code)


class AnswerBody(BaseModel):
    index: int = Field(ge=0, le=50)
    choice: int = Field(ge=0, le=10)


@router.post("/battles/{code}/answer")
def answer(code: str, body: AnswerBody, request: Request, db: Session = Depends(get_db)) -> dict:
    return answer_battle(db, request.state.user, code, body.index, body.choice)
