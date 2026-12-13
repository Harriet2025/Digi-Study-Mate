"""What Free and Premium include, and the Premium passes on sale."""

from dataclasses import dataclass

from ..config import get_settings


@dataclass(frozen=True)
class Limits:
    #: New lessons (study spaces, or audio lessons made on their own) per calendar month; None = unlimited.
    lessons_per_month: int | None
    files_per_upload: int
    photos_per_upload: int
    pages_per_upload: int
    teach_backs_per_month: int | None
    #: Mock exams in exam mode (timed, written answers marked). Practice mode is always free.
    mock_exams_per_month: int | None


FREE = Limits(
    lessons_per_month=3,
    files_per_upload=3,
    photos_per_upload=10,
    pages_per_upload=60,
    teach_backs_per_month=3,
    mock_exams_per_month=1,
)
PREMIUM = Limits(
    lessons_per_month=None,
    files_per_upload=30,
    photos_per_upload=150,
    pages_per_upload=1_500,
    teach_backs_per_month=None,
    mock_exams_per_month=None,
)


@dataclass(frozen=True)
class Plan:
    id: str
    name: str
    days: int
    amount: int  # smallest currency unit
    note: str


def plans() -> list[Plan]:
    s = get_settings()
    return [
        Plan("week", "1 week", 7, s.price_week, "Try everything for a week."),
        Plan("month", "1 month", 30, s.price_month, "For a normal month of classes."),
        Plan("exam", "Exam season pass", 42, s.price_exam, "Six weeks, for when exams are coming."),
    ]


def plan_by_id(plan_id: str) -> Plan | None:
    return next((p for p in plans() if p.id == plan_id), None)
