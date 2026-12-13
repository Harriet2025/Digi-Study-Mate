"""Studying together in a room: split topics (each member explains part of a shared lesson for everyone)
and listen together (a host plays an audio lesson and every member hears the same moment).

Like the rest of the room code, these read across users, so they run unscoped and check membership themselves.
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..auth.scoping import acting_as
from ..episodes.service import download_episode, get_episode
from ..errors import AppError
from ..models import GuideSection, ListenSession, RoomShare, RoomTopic, StudyEvent, StudyGuide, StudyRoom, User
from ..study.teach import assess_explanation
from .service import _membership, display_name

#: How many parts of one shared lesson a member can hold at once, so a few keen people don't take everything.
MAX_CLAIMS_PER_SHARE = 3
#: A listener whose player hasn't checked in for this long is no longer counted as listening.
LISTENER_TIMEOUT = timedelta(seconds=20)
#: A session nobody has touched for this long is treated as over.
SESSION_IDLE = timedelta(hours=3)


def _utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


# ---------------------------------------------------------------------------
# Split topics
# ---------------------------------------------------------------------------


def _share(db: Session, room: StudyRoom, share_id: str) -> RoomShare:
    share = next((s for s in room.shares if s.id == share_id), None)
    if share is None:
        raise AppError("NOT_FOUND", 404, "That shared lesson is no longer in this room.")
    return share


def _sections(db: Session, guide_id: str) -> list[GuideSection]:
    return list(db.scalars(select(GuideSection).where(GuideSection.guide_id == guide_id).order_by(GuideSection.position)))


def topic_counts(db: Session, shares: list[RoomShare]) -> dict[str, dict]:
    """For each share: how many parts its lesson has, how many are claimed and how many explained."""
    if not shares:
        return {}
    guide_ids = {s.guide_id for s in shares}
    totals = dict(
        db.execute(
            select(GuideSection.guide_id, func.count()).where(GuideSection.guide_id.in_(guide_ids)).group_by(GuideSection.guide_id)
        ).all()
    )
    claimed: dict[str, list[int]] = {s.id: [0, 0] for s in shares}
    for share_id, explained_at in db.execute(
        select(RoomTopic.share_id, RoomTopic.explained_at).where(RoomTopic.share_id.in_(claimed.keys()))
    ).all():
        claimed[share_id][0] += 1
        claimed[share_id][1] += explained_at is not None
    return {s.id: {"total": totals.get(s.guide_id, 0), "claimed": claimed[s.id][0], "explained": claimed[s.id][1]} for s in shares}


def _topic_json(t: RoomTopic, names: dict[str, str], me: str) -> dict:
    data = {
        "userId": t.user_id,
        "name": names.get(t.user_id, "A former member"),
        "isMe": t.user_id == me,
        "explained": t.explained_at is not None,
    }
    if t.explained_at is not None:
        data.update(
            {
                "inputMode": t.input_mode,
                "explanation": t.explanation,
                "score": t.score,
                "explainedAt": t.explained_at.isoformat(),
                **(t.result or {}),
            }
        )
    return data


def share_topics(db: Session, user: User, room_id: str, share_id: str) -> dict:
    with acting_as(None):
        room, _ = _membership(db, room_id, user.id)
        share = _share(db, room, share_id)
        sections = _sections(db, share.guide_id)
        claims = {t.section_id: t for t in db.scalars(select(RoomTopic).where(RoomTopic.share_id == share.id))}
        ids = {t.user_id for t in claims.values()}
        names = {u.id: display_name(u) for u in db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}
        return {
            "shareId": share.id,
            "title": share.title,
            "isOwner": room.owner_id == user.id,
            "maxClaims": MAX_CLAIMS_PER_SHARE,
            "myClaims": sum(t.user_id == user.id for t in claims.values()),
            "topics": [
                {
                    "sectionId": s.id,
                    "position": s.position,
                    "title": s.title,
                    "claim": _topic_json(claims[s.id], names, user.id) if s.id in claims else None,
                }
                for s in sections
            ],
        }


def claim_topic(db: Session, user: User, room_id: str, share_id: str, section_id: int) -> None:
    with acting_as(None):
        room, _ = _membership(db, room_id, user.id)
        share = _share(db, room, share_id)
        if not any(s.id == section_id for s in _sections(db, share.guide_id)):
            raise AppError("NOT_FOUND", 404, "That part of the lesson doesn't exist.")
        taken = db.scalar(select(RoomTopic).where(RoomTopic.share_id == share.id, RoomTopic.section_id == section_id))
        if taken is not None:
            if taken.user_id == user.id:
                return
            raise AppError("TAKEN", 409, "Someone else has already taken this part.")
        mine = db.scalar(select(func.count()).select_from(RoomTopic).where(RoomTopic.share_id == share.id, RoomTopic.user_id == user.id))
        if mine >= MAX_CLAIMS_PER_SHARE:
            raise AppError("TOO_MANY", 409, f"You can hold {MAX_CLAIMS_PER_SHARE} parts of a lesson at a time. Explain or let go of one first.")
        db.add(RoomTopic(room_id=room.id, share_id=share.id, section_id=section_id, user_id=user.id))
        db.commit()


def release_topic(db: Session, user: User, room_id: str, share_id: str, section_id: int) -> None:
    """The member who took a part can let it go; the room owner can free a part someone took and never explained."""
    with acting_as(None):
        room, _ = _membership(db, room_id, user.id)
        share = _share(db, room, share_id)
        topic = db.scalar(select(RoomTopic).where(RoomTopic.share_id == share.id, RoomTopic.section_id == section_id))
        if topic is None:
            return
        if topic.user_id != user.id and room.owner_id != user.id:
            raise AppError("FORBIDDEN", 403, "Only the person who took this part, or the room owner, can free it.")
        db.delete(topic)
        db.commit()


def topic_guide(db: Session, user: User, room_id: str, share_id: str, section_id: int) -> tuple[StudyGuide, RoomTopic]:
    """The shared lesson and the member's own claim on one part of it (raises if it isn't theirs)."""
    with acting_as(None):
        room, _ = _membership(db, room_id, user.id)
        share = _share(db, room, share_id)
        topic = db.scalar(select(RoomTopic).where(RoomTopic.share_id == share.id, RoomTopic.section_id == section_id))
        if topic is None or topic.user_id != user.id:
            raise AppError("NOT_CLAIMED", 409, "Take this part first, then explain it.")
        guide = db.get(StudyGuide, share.guide_id)
        if guide is None:
            raise AppError("NOT_FOUND", 404, "That shared lesson is no longer available.")
        guide.sections  # load while unscoped  # noqa: B018
        return guide, topic


def explain_topic(db: Session, user: User, room_id: str, share_id: str, section_id: int, explanation: str, input_mode: str) -> None:
    guide, topic = topic_guide(db, user, room_id, share_id, section_id)
    explanation, _, score, data = assess_explanation(guide, section_id, explanation, input_mode)
    with acting_as(None):
        topic.input_mode, topic.explanation, topic.score, topic.result = input_mode, explanation, score, data
        topic.explained_at = _utcnow()
        db.add(StudyEvent(user_id=user.id, kind="teach", ref_id=guide.id, amount=1))
        db.commit()


# ---------------------------------------------------------------------------
# Listen together
# ---------------------------------------------------------------------------


def _is_live(s: ListenSession, now: datetime) -> bool:
    return not s.ended and now - s.state_at < SESSION_IDLE


def _position(s: ListenSession, now: datetime) -> float:
    if not s.playing:
        return s.position_sec
    pos = s.position_sec + (now - s.state_at).total_seconds()
    return min(pos, s.duration_sec) if s.duration_sec else pos


def live_session(db: Session, room_id: str) -> ListenSession | None:
    now = _utcnow()
    for s in db.scalars(
        select(ListenSession).where(ListenSession.room_id == room_id, ListenSession.ended.is_(False)).order_by(ListenSession.created_at.desc())
    ):
        if _is_live(s, now):
            return s
    return None


def session_summary(db: Session, s: ListenSession, user_id: str) -> dict:
    now = _utcnow()
    host = db.get(User, s.host_id)
    listening = [uid for uid, seen in (s.listeners or {}).items() if now - datetime.fromisoformat(seen) < LISTENER_TIMEOUT]
    names = {u.id: display_name(u) for u in db.scalars(select(User).where(User.id.in_(listening)))} if listening else {}
    return {
        "sessionId": s.id,
        "title": s.title,
        "hostName": display_name(host) if host else "A former member",
        "isHost": s.host_id == user_id,
        "playing": s.playing and _position(s, now) < (s.duration_sec or float("inf")),
        "position": round(_position(s, now), 2),
        "durationSec": s.duration_sec,
        "ended": not _is_live(s, now),
        "listeners": sorted(names.values()),
        "audioUrl": f"/api/rooms/{s.room_id}/listen/{s.id}/audio",
    }


def start_listen(db: Session, user: User, room_id: str, episode_id: str) -> dict:
    # The audio lesson must be the host's own (normal per-user scoping) and finished.
    episode = get_episode(db, episode_id)
    if episode.status != "ready" or not episode.segments:
        raise AppError("NOT_READY", 409, "That audio lesson isn't ready yet.")
    title, duration = episode.title, float(episode.total_duration_sec or 0)
    with acting_as(None):
        room, _ = _membership(db, room_id, user.id)
        current = live_session(db, room.id)
        if current is not None and current.host_id != user.id:
            raise AppError("BUSY", 409, "Someone is already playing a lesson in this room. Join them, or wait for it to end.")
        if current is not None:
            current.ended = True
        now = _utcnow()
        session = ListenSession(
            room_id=room.id,
            host_id=user.id,
            episode_id=episode_id,
            title=title[:300],
            duration_sec=duration,
            playing=False,
            position_sec=0,
            state_at=now,
            listeners={user.id: now.isoformat()},
        )
        db.add(session)
        db.commit()
        return session_summary(db, session, user.id)


def _session(db: Session, room_id: str, session_id: str) -> ListenSession:
    s = db.get(ListenSession, session_id)
    if s is None or s.room_id != room_id:
        raise AppError("NOT_FOUND", 404, "That listening session has ended.")
    return s


def listen_state(db: Session, user: User, room_id: str, session_id: str) -> dict:
    """Where the lesson is right now. Each call also marks the caller as listening."""
    with acting_as(None):
        _membership(db, room_id, user.id)
        s = _session(db, room_id, session_id)
        if _is_live(s, _utcnow()):
            s.listeners = {**(s.listeners or {}), user.id: _utcnow().isoformat()}
            db.commit()
        return session_summary(db, s, user.id)


def control_listen(db: Session, user: User, room_id: str, session_id: str, *, playing: bool, position: float) -> dict:
    with acting_as(None):
        _membership(db, room_id, user.id)
        s = _session(db, room_id, session_id)
        if s.host_id != user.id:
            raise AppError("FORBIDDEN", 403, "Only the person who started the lesson can play, pause or skip.")
        if not _is_live(s, _utcnow()):
            raise AppError("ENDED", 409, "This listening session has ended.")
        s.playing = playing
        s.position_sec = max(0.0, min(position, s.duration_sec or position))
        s.state_at = _utcnow()
        db.commit()
        return session_summary(db, s, user.id)


def end_listen(db: Session, user: User, room_id: str, session_id: str) -> None:
    with acting_as(None):
        room, _ = _membership(db, room_id, user.id)
        s = _session(db, room_id, session_id)
        if user.id not in (s.host_id, room.owner_id):
            raise AppError("FORBIDDEN", 403, "Only the person who started the lesson, or the room owner, can end it.")
        s.ended, s.playing = True, False
        db.commit()


def listen_audio(db: Session, user: User, room_id: str, session_id: str) -> tuple[bytes, str]:
    """The whole lesson as one MP3, read from the host's account for room members."""
    with acting_as(None):
        _membership(db, room_id, user.id)
        s = _session(db, room_id, session_id)
        host_id, episode_id = s.host_id, s.episode_id
    with acting_as(host_id):
        return download_episode(db, episode_id)
