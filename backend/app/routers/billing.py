import json
import logging

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..billing import paystack
from ..billing.service import billing_status, checkout, confirm_payment, payment_json
from ..db import get_db
from ..errors import AppError

router = APIRouter(prefix="/api/billing", tags=["billing"])
#: Paystack calls this one itself, so it can't need a signed-in user; its signature proves it came from Paystack.
webhook_router = APIRouter(prefix="/api/billing", tags=["billing"])
logger = logging.getLogger("study_mate.billing")


@router.get("")
def status(db: Session = Depends(get_db)) -> dict:
    """Free or Premium, the passes on sale, and what's been used this month."""
    return billing_status(db)


class CheckoutBody(BaseModel):
    plan: str


@router.post("/checkout")
def start_checkout(body: CheckoutBody, db: Session = Depends(get_db)) -> dict:
    """Starts paying for a pass. Send the student to authorizationUrl (Paystack: mobile money or card)."""
    return checkout(db, body.plan)


@router.get("/verify")
def verify(reference: str = Query(min_length=6, max_length=64), db: Session = Depends(get_db)) -> dict:
    """After paying, Paystack sends the student back with ?reference=…; this confirms it and turns Premium on."""
    return {"payment": payment_json(confirm_payment(db, reference)), "billing": billing_status(db)}


@webhook_router.post("/webhook")
async def webhook(request: Request, db: Session = Depends(get_db)) -> Response:
    body = await request.body()
    if not paystack.valid_signature(body, request.headers.get("x-paystack-signature")):
        raise AppError("FORBIDDEN", 401, "Invalid signature.")
    event = json.loads(body or b"{}")
    reference = (event.get("data") or {}).get("reference")
    if event.get("event") == "charge.success" and isinstance(reference, str):
        try:
            confirm_payment(db, reference)
        except AppError as err:
            # Not one of ours, or Paystack was briefly unreachable: the return page will confirm it instead.
            logger.warning("Webhook for %s not applied: %s", reference, err.message)
    return Response(status_code=200)
