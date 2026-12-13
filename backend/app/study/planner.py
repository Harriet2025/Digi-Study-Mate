"""Exam countdown planner: the student enters their exams and dates; this works out what to study each day.

No AI: the plan follows simple, predictable rules, so it's instant and free.
- Far from the exam: go through the course's lessons in turn: revise one, then test it (quiz or teach it back).
- The last few days: a full mock exam, the hardest flashcards and the summary sheets.
- The day before: summaries, the daily drill and a practice exam. On the day: a calm last look.
Several exams share each day; the nearest exam gets the most tasks.
"""

from datetime import date, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..errors import AppError
from ..models import ExamDate, PlanTaskDone, StudyGuide

PLAN_DAYS = 7
MAX_EXAMS = 12
MAX_DAYS_AHEAD = 366


def _task(exam: ExamDate, day: date, n: int, kind: str, title: str, detail: str, href: str, minutes: int) -> dict:
    return {
        "key": f"{exam.id}:{day.isoformat()}:{n}",
        "examId": exam.id,
        "course": exam.course,
        "kind": kind,
        "title": title,
        "detail": detail,
        "href": href,
        "minutes": minutes,
    }


def tasks_for(exam: ExamDate, guides: list[StudyGuide], day: date, today: date) -> list[dict]:
    """What to do for one exam on one day."""
    days_left = (exam.exam_date - day).days
    if days_left < 0:
        return []
    t = lambda n, *args: _task(exam, day, n, *args)  # noqa: E731
    if days_left == 0:
        return [t(0, "exam", f"{exam.course} exam today", "Have a calm last look at your summary sheets. You've prepared for this.", "/library", 15)]

    if not guides:
        return [t(0, "setup", f"Make a lesson for {exam.course}", "Upload your slides or notes so the plan can include them.", "/upload", 10)]

    first = guides[0]
    if days_left == 1:
        return [
            t(0, "summary", f"Read your {exam.course} summary sheets", "One page per lesson: the key ideas and terms.", f"/study/{first.id}?tab=summary", 20),
            t(1, "drill", "Do today's drill", "Flashcards and quick questions to warm up your memory.", "/drill", 10),
            t(2, "mock", f"Practice exam for {exam.course}", "Questions with instant feedback. No timer.", "/exams", 20),
        ]
    if days_left <= 3:
        return [
            t(0, "mock", f"Timed mock exam for {exam.course}", "Sit it like the real thing, then read the feedback.", "/exams", 40),
            t(1, "flashcards", "Review your hardest flashcards", "The ones you keep forgetting come up first.", "/flashcards", 15),
        ]

    # Go through the lessons in turn, counted from when the exam was added, so each day carries on from the last.
    start = exam.created_at.date() if exam.created_at else today
    turn = max(0, (day - start).days)
    guide = guides[turn % len(guides)]
    round_number = turn // len(guides)
    tasks = [t(0, "learn", f"Revise “{guide.title}”", "Go through the lesson or watch it.", f"/study/{guide.id}?tab=learn", 20)]
    if round_number % 2 == 0:
        tasks.append(t(1, "quiz", f"Quiz yourself on “{guide.title}”", "Find out what's sticking.", f"/study/{guide.id}?tab=quiz", 10))
    else:
        tasks.append(t(1, "teach", f"Teach back “{guide.title}”", "Explain it out loud and see what you missed.", f"/study/{guide.id}?tab=learn", 10))
    return tasks


def _guides(db: Session, exam: ExamDate) -> list[StudyGuide]:
    found = {g.id: g for g in db.scalars(select(StudyGuide).where(StudyGuide.id.in_(exam.guide_ids or []), StudyGuide.status == "ready"))}
    return [found[i] for i in exam.guide_ids or [] if i in found]


def _day_tasks(db: Session, exams: list[tuple[ExamDate, list[StudyGuide]]], day: date, today: date, done: set[str]) -> list[dict]:
    tasks = []
    ahead = sorted((e for e in exams if e[0].exam_date >= day), key=lambda e: e[0].exam_date)
    for rank, (exam, guides) in enumerate(ahead):
        exam_tasks = tasks_for(exam, guides, day, today)
        if rank > 0 and (exam.exam_date - day).days > 3:
            exam_tasks = exam_tasks[:1]  # a later exam gets one task a day until it's close
        tasks += exam_tasks
    return [{**task, "done": task["key"] in done} for task in tasks]


def exam_json(exam: ExamDate, guides: list[StudyGuide], today: date) -> dict:
    return {
        "id": exam.id,
        "course": exam.course,
        "examDate": exam.exam_date.isoformat(),
        "daysLeft": (exam.exam_date - today).days,
        "guides": [{"guideId": g.id, "title": g.title} for g in guides],
    }


def plan(db: Session) -> dict:
    today = date.today()
    exams = list(db.scalars(select(ExamDate).order_by(ExamDate.exam_date)))
    with_guides = [(e, _guides(db, e)) for e in exams]
    done = set(db.scalars(select(PlanTaskDone.task_key)))
    upcoming = [(e, g) for e, g in with_guides if e.exam_date >= today]
    days = [
        {"date": (today + timedelta(days=n)).isoformat(), "tasks": _day_tasks(db, upcoming, today + timedelta(days=n), today, done)}
        for n in range(PLAN_DAYS)
    ]
    return {
        "today": today.isoformat(),
        "exams": [exam_json(e, g, today) for e, g in with_guides],
        "days": days,
    }


def _validated(db: Session, course: str, exam_date: date, guide_ids: list[str]) -> tuple[str, date, list[str]]:
    course = course.strip()[:200]
    if not course:
        raise AppError("INVALID_REQUEST", 400, "Give the exam a name, like the course it's for.")
    today = date.today()
    if exam_date < today or exam_date > today + timedelta(days=MAX_DAYS_AHEAD):
        raise AppError("INVALID_REQUEST", 400, "Choose a date between today and a year from now.")
    owned = set(db.scalars(select(StudyGuide.id).where(StudyGuide.id.in_(guide_ids))))
    return course, exam_date, [g for g in dict.fromkeys(guide_ids) if g in owned]


def add_exam(db: Session, course: str, exam_date: date, guide_ids: list[str]) -> ExamDate:
    if len(list(db.scalars(select(ExamDate.id)))) >= MAX_EXAMS:
        raise AppError("INVALID_REQUEST", 400, f"You can plan for up to {MAX_EXAMS} exams at a time. Remove a finished one first.")
    course, exam_date, guide_ids = _validated(db, course, exam_date, guide_ids)
    exam = ExamDate(course=course, exam_date=exam_date, guide_ids=guide_ids)
    db.add(exam)
    db.commit()
    return exam


def _exam(db: Session, exam_id: str) -> ExamDate:
    exam = db.get(ExamDate, exam_id)
    if exam is None:
        raise AppError("NOT_FOUND", 404, "That exam isn't in your plan.")
    return exam


def update_exam(db: Session, exam_id: str, course: str, exam_date: date, guide_ids: list[str]) -> ExamDate:
    exam = _exam(db, exam_id)
    exam.course, exam.exam_date, exam.guide_ids = _validated(db, course, exam_date, guide_ids)
    db.commit()
    return exam


def remove_exam(db: Session, exam_id: str) -> None:
    exam = _exam(db, exam_id)
    db.execute(delete(PlanTaskDone).where(PlanTaskDone.task_key.like(f"{exam.id}:%")))
    db.delete(exam)
    db.commit()


def mark_task(db: Session, key: str, done: bool) -> None:
    exam_id = key.split(":", 1)[0]
    _exam(db, exam_id)  # only the student's own tasks
    existing = db.scalar(select(PlanTaskDone).where(PlanTaskDone.task_key == key))
    if done and existing is None:
        db.add(PlanTaskDone(task_key=key[:120], created_at=datetime.now()))
    elif not done and existing is not None:
        db.delete(existing)
    db.commit()
