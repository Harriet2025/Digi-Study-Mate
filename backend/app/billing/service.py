"""Free and Premium: who has Premium, what free accounts have left this month, and buying a pass with Paystack.

Premium is a pass that runs out (a week, a month, or six weeks) rather than a subscription, because mobile money
can't be charged automatically: the student approves each payment on their phone.
"""

import logging
import uuid
from dataclasses import asdict
from datetime import datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..auth.scoping import current_user_id
from ..config import get_settings
from ..errors import AppError
from ..models import Payment, UsageRecord, User
from . import paystack
from .plans import FREE, PREMIUM, Limits, plan_by_id, plans

logger = logging.getLogger("study_mate.billing")

LIMIT_MESSAGES = {
    "lesson": "You've made your {n} free lessons this month. Go Premium for unlimited lessons, or make more next month.",
    "teach_back": "You've used your {n} free teach-backs this month. Go Premium to explain as many topics as you like.",
    "mock_exam": "You've used your free marked mock exam this month. Practice mode is still free, or go Premium for unlimited mock exams.",
}
LIMIT_FIELDS = {"lesson": "lessons_per_month", "teach_back": "teach_backs_per_month", "mock_exam": "mock_exams_per_month"}


def _user(db: Session) -> User | None:
    user_id = current_user_id()
    return db.get(User, user_id) if user_id else None


def new_trial_end() -> datetime | None:
    """When the free Premium of an account made now ends (None if trials are switched off)."""
    days = get_settings().trial_days
    return datetime.now() + timedelta(days=days) if days else None


def premium_end(user: User | None) -> datetime | None:
    """When the user's Premium ends, from paid passes or the free trial; None if they don't have Premium now."""
    if user is None:
        return None
    end = max((d for d in (user.premium_until, user.trial_until) if d), default=None)
    return end if end and end > datetime.now() else None


def on_trial(user: User | None) -> bool:
    """Premium right now, and only because of the free trial."""
    return premium_end(user) is not None and not (user.premium_until and user.premium_until > datetime.now())


def user_is_premium(user: User | None) -> bool:
    return premium_end(user) is not None


def is_premium(db: Session) -> bool:
    """Whether the signed-in user (or the user a background job runs for) has Premium right now."""
    return user_is_premium(_user(db))


def limits(db: Session) -> Limits:
    return PREMIUM if is_premium(db) else FREE


def _month_start() -> datetime:
    return datetime.now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def used_this_month(db: Session, kind: str) -> int:
    return db.scalar(select(func.count(UsageRecord.id)).where(UsageRecord.kind == kind, UsageRecord.created_at >= _month_start())) or 0


def check_allowance(db: Session, kind: str) -> None:
    """Raises LIMIT_REACHED (402) if a free account has used this month's allowance of `kind`."""
    allowed = getattr(limits(db), LIMIT_FIELDS[kind])
    if allowed is not None and used_this_month(db, kind) >= allowed:
        raise AppError("LIMIT_REACHED", 402, LIMIT_MESSAGES[kind].format(n=allowed))


def record_usage(db: Session, kind: str, ref_id: str | None = None) -> None:
    db.add(UsageRecord(kind=kind, ref_id=ref_id))
    db.commit()


def require_premium(db: Session, feature: str) -> None:
    if not is_premium(db):
        raise AppError("PREMIUM_REQUIRED", 402, f"{feature} is part of Premium.")


# --- Status ----------------------------------------------------------------------------------------


def plan_json(plan) -> dict:
    return {"id": plan.id, "name": plan.name, "days": plan.days, "amount": plan.amount, "note": plan.note}


def billing_status(db: Session) -> dict:
    user = _user(db)
    ends = premium_end(user)
    premium = ends is not None
    return {
        "plan": "premium" if premium else "free",
        "premiumUntil": ends.isoformat() if ends else None,
        "onTrial": on_trial(user),
        "trialDays": get_settings().trial_days,
        "currency": get_settings().currency,
        "passes": [plan_json(p) for p in plans()],
        "limits": {"free": asdict(FREE), "premium": asdict(PREMIUM), "yours": asdict(PREMIUM if premium else FREE)},
        "usage": {
            "lessons": used_this_month(db, "lesson"),
            "teachBacks": used_this_month(db, "teach_back"),
            "mockExams": used_this_month(db, "mock_exam"),
        },
        "paymentsReady": bool(get_settings().paystack_secret_key),
    }


# --- Buying a pass ---------------------------------------------------------------------------------


def checkout(db: Session, plan_id: str) -> dict:
    """Starts a Paystack payment for a pass. The student pays on Paystack's page, then comes back to /premium/thanks."""
    plan = plan_by_id(plan_id)
    if plan is None:
        raise AppError("INVALID_REQUEST", 400, "Choose a pass.")
    user = _user(db)
    if user is None:
        raise AppError("UNAUTHENTICATED", 401, "Log in to go Premium.")
    settings = get_settings()
    payment = Payment(reference=f"sm_{uuid.uuid4().hex[:24]}", plan=plan.id, amount=plan.amount, currency=settings.currency)
    db.add(payment)
    db.commit()
    url = paystack.initialize(
        email=user.email,
        amount=plan.amount,
        currency=settings.currency,
        reference=payment.reference,
        callback_url=f"{settings.app_url.rstrip('/')}/premium/thanks",
        metadata={"plan": plan.id, "cancel_action": f"{settings.app_url.rstrip('/')}/premium"},
    )
    return {"authorizationUrl": url, "reference": payment.reference}


def confirm_payment(db: Session, reference: str) -> Payment:
    """Asks Paystack whether the payment went through and, the first time it has, adds the days to the student's Premium.
    Safe to call more than once (the return page and the webhook both call it)."""
    payment = db.get(Payment, reference)
    if payment is None:
        raise AppError("NOT_FOUND", 404, "We couldn't find that payment.")
    if payment.status == "success":
        return payment

    data = paystack.verify(reference)
    status = data.get("status")
    if status == "success" and int(data.get("amount", 0)) >= payment.amount and data.get("currency") == payment.currency:
        _grant(db, payment, data.get("channel"))
    elif status in ("failed", "reversed"):
        payment.status = "failed"
        db.commit()
    return payment


def _grant(db: Session, payment: Payment, channel: str | None) -> None:
    plan = plan_by_id(payment.plan)
    # Only one caller wins the switch from pending to success, so a pass is never added twice.
    won = db.execute(
        update(Payment).where(Payment.reference == payment.reference, Payment.status != "success").values(status="success")
    ).rowcount
    if not won or plan is None:
        db.rollback()
        db.refresh(payment)
        return
    user = db.get(User, payment.user_id)
    now = datetime.now()
    start = premium_end(user) or now  # paid days are added after any free days still left
    user.premium_until = start + timedelta(days=plan.days)
    payment.channel = (channel or "")[:30] or None
    payment.paid_at = now
    payment.premium_until = user.premium_until
    db.commit()
    db.refresh(payment)
    logger.info("Premium %s pass paid: user %s until %s", plan.id, user.id, user.premium_until)


def payment_json(payment: Payment) -> dict:
    return {
        "reference": payment.reference,
        "plan": payment.plan,
        "amount": payment.amount,
        "currency": payment.currency,
        "status": payment.status,
        "premiumUntil": payment.premium_until.isoformat() if payment.premium_until else None,
    }
