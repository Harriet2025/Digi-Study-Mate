"""The daily drill: about ten minutes of flashcards and quick questions from the student's own lessons.

Cards that are due come first (spaced repetition), topped up with the ones the student finds hardest. Questions come
from the quizzes of their study spaces, favouring ones they got wrong. Finishing the drill keeps the streak alive.
"""

import random
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth.scoping import current_user_id
from ..flashcards.service import _ready_cards, card_json, list_cards
from ..models import Flashcard, QuizAttempt, QuizQuestion, StudyEvent, StudyGuide
from .streak import MILESTONES, streak_status

DRILL_MINUTES = 10
DRILL_CARDS = 12
MIN_CARDS = 6
DRILL_QUESTIONS = 5


def _cards(db: Session) -> list[Flashcard]:
    cards = list_cards(db, episode_id=None, due_only=True, limit=DRILL_CARDS)
    if len(cards) < MIN_CARDS:
        # Not much is due: practise the ones that have been hardest, least recently seen first.
        seen = {c.id for c in cards}
        extra = db.scalars(
            _ready_cards(select(Flashcard))
            .where(Flashcard.id.not_in(seen) if seen else Flashcard.id.is_not(None))
            .order_by(Flashcard.lapses.desc(), Flashcard.ease.asc(), Flashcard.last_reviewed_at.asc())
            .limit(MIN_CARDS - len(cards))
        )
        cards += list(extra)
    return cards


def _questions(db: Session, rng: random.Random) -> list[tuple[QuizQuestion, StudyGuide]]:
    guides = list(db.scalars(select(StudyGuide).where(StudyGuide.status == "ready").order_by(StudyGuide.created_at.desc()).limit(20)))
    if not guides:
        return []
    by_guide = {g.id: g for g in guides}
    questions = list(db.scalars(select(QuizQuestion).where(QuizQuestion.guide_id.in_(by_guide))))

    # Questions the student answered wrong in their latest attempt at each quiz. Answers are stored in question order.
    latest: dict[str, QuizAttempt] = {}
    for attempt in db.scalars(select(QuizAttempt).where(QuizAttempt.guide_id.in_(by_guide)).order_by(QuizAttempt.created_at)):
        latest[attempt.guide_id] = attempt
    missed: set[int] = set()
    for guide_id, attempt in latest.items():
        in_order = sorted((q for q in questions if q.guide_id == guide_id), key=lambda q: q.position)
        missed |= {q.id for q, chosen in zip(in_order, attempt.answers) if chosen != q.correct_index}

    wrong = [q for q in questions if q.id in missed]
    rest = [q for q in questions if q.id not in missed]
    rng.shuffle(wrong)
    rng.shuffle(rest)
    chosen = (wrong[:3] + rest)[:DRILL_QUESTIONS]
    rng.shuffle(chosen)
    return [(q, by_guide[q.guide_id]) for q in chosen]


def todays_drill(db: Session) -> dict:
    # The same questions all day, so reloading the page doesn't reshuffle them.
    rng = random.Random(f"{current_user_id()}:{date.today().isoformat()}")
    return {
        "minutes": DRILL_MINUTES,
        "streak": streak_status(db),
        "cards": [card_json(c) for c in _cards(db)],
        "questions": [
            {
                "id": q.id,
                "guideId": guide.id,
                "lessonTitle": guide.title,
                "question": q.question,
                "options": q.options,
                "correctIndex": q.correct_index,
                "explanation": q.explanation,
            }
            for q, guide in _questions(db, rng)
        ],
    }


def complete_drill(db: Session, *, cards: int, questions: int, correct: int) -> dict:
    """Counts today for the streak. Returns the new streak and, the first time a milestone is reached, that milestone."""
    before = streak_status(db)
    db.add(StudyEvent(kind="drill", ref_id=f"{cards}:{questions}:{correct}", amount=1))
    db.commit()
    after = streak_status(db)
    reached = after["current"] if not before["activeToday"] and after["current"] in MILESTONES else None
    return {"streak": after, "milestone": reached}
