"""Study streaks: a day counts when the student did real studying (a drill, reviews, a quiz, a minute of listening…)."""

from collections import defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import STUDY_EVENT_KINDS, StudyEvent

#: Streak lengths worth celebrating.
MILESTONES = (3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 365)


def daily_totals(db: Session, since: datetime | None = None) -> dict[date, dict[str, float]]:
    """Per day, the amount of each kind of study event (seconds for listening, a count otherwise)."""
    per_day: dict[date, dict[str, float]] = defaultdict(lambda: dict.fromkeys(STUDY_EVENT_KINDS, 0.0))
    query = select(StudyEvent.kind, StudyEvent.amount, StudyEvent.created_at)
    if since is not None:
        query = query.where(StudyEvent.created_at >= since)
    for kind, amount, created in db.execute(query):
        per_day[created.date()][kind] += amount
    return per_day


def is_active(day: dict[str, float]) -> bool:
    """Uploading alone doesn't count; listening counts from a minute."""
    return day["listen"] >= 60 or any(day[k] for k in STUDY_EVENT_KINDS if k not in ("listen", "upload"))


def streak_lengths(active_days: set[date], today: date) -> tuple[int, int]:
    """(current streak, longest streak). The current streak survives until the end of today."""
    current = 0
    day = today if today in active_days else today - timedelta(days=1)
    while day in active_days:
        current += 1
        day -= timedelta(days=1)

    longest = run = 0
    previous: date | None = None
    for d in sorted(active_days):
        run = run + 1 if previous and d - previous == timedelta(days=1) else 1
        longest = max(longest, run)
        previous = d
    return current, longest


def streak_status(db: Session, per_day: dict[date, dict[str, float]] | None = None) -> dict:
    """The flame shown in the header and on the drill: current and longest streak, and whether today is done."""
    per_day = daily_totals(db) if per_day is None else per_day
    today = date.today()
    active_days = {d for d, v in per_day.items() if is_active(v)}
    current, longest = streak_lengths(active_days, today)
    next_milestone = next((m for m in MILESTONES if m > current), None)
    return {
        "current": current,
        "longest": longest,
        "activeToday": today in active_days,
        "drillDoneToday": bool(per_day.get(today, {}).get("drill")),
        "nextMilestone": next_milestone,
        # The last 7 days, oldest first, for the row of little flames.
        "week": [
            {"date": (today - timedelta(days=offset)).isoformat(), "active": (today - timedelta(days=offset)) in active_days}
            for offset in range(6, -1, -1)
        ],
    }
