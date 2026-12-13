from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..study.drill import complete_drill, todays_drill
from ..study.streak import streak_status

router = APIRouter(prefix="/api", tags=["daily drill"])


@router.get("/streak")
def streak(db: Session = Depends(get_db)) -> dict:
    """The study streak (the flame in the header)."""
    return streak_status(db)


@router.get("/drill")
def drill(db: Session = Depends(get_db)) -> dict:
    """Today's ten-minute drill: flashcards that are due, plus quick questions from the student's lessons."""
    return todays_drill(db)


class CompleteBody(BaseModel):
    cards: int = Field(default=0, ge=0, le=500)
    questions: int = Field(default=0, ge=0, le=500)
    correct: int = Field(default=0, ge=0, le=500)


@router.post("/drill/complete")
def complete(body: CompleteBody, db: Session = Depends(get_db)) -> dict:
    """Finishing the drill keeps the streak alive. Returns the streak and any milestone just reached."""
    return complete_drill(db, cards=body.cards, questions=body.questions, correct=min(body.correct, body.questions))
