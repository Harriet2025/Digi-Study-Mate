"""The few Paystack calls Study Mate needs: start a payment, check a payment, and check a webhook's signature.
https://paystack.com/docs/api/transaction/"""

import hashlib
import hmac
from typing import Any

import httpx

from ..config import get_settings
from ..errors import AppError

API = "https://api.paystack.co"


def _key() -> str:
    key = get_settings().paystack_secret_key
    if not key:
        raise AppError("PAYMENTS_OFF", 503, "Payments aren't switched on yet. Please try again later.")
    return key


def _call(method: str, path: str, **kwargs: Any) -> dict[str, Any]:
    try:
        response = httpx.request(method, f"{API}{path}", headers={"Authorization": f"Bearer {_key()}"}, timeout=30, **kwargs)
    except httpx.HTTPError as err:
        raise AppError("PAYMENT_PROVIDER_DOWN", 502, "We couldn't reach the payment service. Please try again.", detail=repr(err)) from err
    body = response.json() if response.headers.get("content-type", "").startswith("application/json") else {}
    if response.status_code >= 400 or not body.get("status"):
        raise AppError(
            "PAYMENT_FAILED", 502, "The payment service didn't accept that. Please try again.", detail=f"{response.status_code} {body.get('message')}"
        )
    return body["data"]


def initialize(*, email: str, amount: int, currency: str, reference: str, callback_url: str, metadata: dict[str, Any]) -> str:
    """Starts a payment; returns the Paystack checkout page to send the student to (mobile money or card)."""
    data = _call(
        "POST",
        "/transaction/initialize",
        json={
            "email": email,
            "amount": amount,
            "currency": currency,
            "reference": reference,
            "callback_url": callback_url,
            "channels": ["mobile_money", "card"],
            "metadata": metadata,
        },
    )
    return data["authorization_url"]


def verify(reference: str) -> dict[str, Any]:
    """The payment as Paystack sees it: status ("success", "abandoned", "failed"…), amount, currency, channel, paid_at."""
    return _call("GET", f"/transaction/verify/{reference}")


def valid_signature(body: bytes, signature: str | None) -> bool:
    """Webhooks are signed with HMAC-SHA512 of the raw body, keyed with the secret key."""
    key = get_settings().paystack_secret_key
    if not key or not signature:
        return False
    expected = hmac.new(key.encode(), body, hashlib.sha512).hexdigest()
    return hmac.compare_digest(expected, signature)
