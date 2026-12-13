from datetime import date

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..study.planner import add_exam, mark_task, plan, remove_exam, update_exam

router = APIRouter(prefix="/api/plan", tags=["exam planner"])


@router.get("")
def get_plan(db: Session = Depends(get_db)) -> dict:
    """The student's exams with countdowns, and what to study each day for the next week."""
    return plan(db)


class ExamBody(BaseModel):
    course: str = Field(min_length=1, max_length=200)
    examDate: date
    guideIds: list[str] = Field(default_factory=list, max_length=50)


@router.post("/exams", status_code=201)
def new_exam(body: ExamBody, db: Session = Depends(get_db)) -> dict:
    add_exam(db, body.course, body.examDate, body.guideIds)
    return plan(db)


@router.put("/exams/{exam_id}")
def edit_exam(exam_id: str, body: ExamBody, db: Session = Depends(get_db)) -> dict:
    update_exam(db, exam_id, body.course, body.examDate, body.guideIds)
    return plan(db)


@router.delete("/exams/{exam_id}", status_code=204)
def delete_exam(exam_id: str, db: Session = Depends(get_db)) -> Response:
    remove_exam(db, exam_id)
    return Response(status_code=204)


class TaskBody(BaseModel):
    key: str = Field(min_length=10, max_length=120)
    done: bool


@router.post("/tasks")
def tick(body: TaskBody, db: Session = Depends(get_db)) -> dict:
    mark_task(db, body.key, body.done)
    return {"key": body.key, "done": body.done}
