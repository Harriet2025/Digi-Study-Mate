"""Free and Premium: monthly allowances, Premium-only features, and buying a pass through Paystack (faked here)."""

import hashlib
import hmac
import io
import json
from datetime import datetime, timedelta

import httpx
import pytest
from PIL import Image

from .conftest import FIXTURES
from .test_drill_and_teach import teach_and_speech  # noqa: F401  (autouse: teach-back and speech faked)
from .test_study_and_projects import _upload, fakes  # noqa: F401  (autouse: AI replaced by fakes)

SECRET = "sk_test_studymate"


def _pdf():
    return {"file": ("notes.pdf", (FIXTURES / "sample.pdf").read_bytes(), "application/pdf")}


def _photo(i: int) -> tuple[str, tuple[str, bytes, str]]:
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), (i * 20 % 255, 90, 160)).save(buf, "JPEG")
    return ("photos", (f"p{i}.jpg", buf.getvalue(), "image/jpeg"))


def _guide(c, doc_id: str) -> str:
    r = c.post("/api/guides", json={"documentId": doc_id, "pageStart": 1, "pageEnd": 3})
    assert r.status_code == 202, r.text
    return r.json()["guideId"]


def test_free_account_allowances(make_client):
    c = make_client("Free Student", premium=False)
    status = c.get("/api/billing").json()
    assert status["plan"] == "free" and status["premiumUntil"] is None and status["currency"] == "GHS"
    assert [(p["id"], p["amount"], p["days"]) for p in status["passes"]] == [("week", 1000, 7), ("month", 3000, 30), ("exam", 4000, 42)]
    assert status["limits"]["yours"]["files_per_upload"] == 3 and status["limits"]["premium"]["files_per_upload"] == 30
    assert c.get("/api/auth/me").json()["user"]["isPremium"] is False

    # Uploads: 3 files and 10 photos per set of notes.
    doc = c.post("/api/uploads", json={"title": ""}).json()["documentId"]
    for _ in range(3):
        assert c.post(f"/api/uploads/{doc}/file", files=_pdf()).status_code == 200
    r = c.post(f"/api/uploads/{doc}/file", files=_pdf())
    assert r.status_code == 402 and r.json()["error"]["code"] == "LIMIT_REACHED" and "Premium" in r.json()["error"]["message"]
    doc2 = c.post("/api/uploads", json={"title": ""}).json()["documentId"]
    assert c.post(f"/api/uploads/{doc2}/photos", files=[_photo(i) for i in range(10)]).status_code == 200
    assert c.post(f"/api/uploads/{doc2}/photos", files=[_photo(11)]).status_code == 402

    # Lessons: 3 a month. Deleting one doesn't give it back; the audio version of a lesson isn't a new lesson.
    doc_id = _upload(c)
    guides = [_guide(c, doc_id) for _ in range(3)]
    r = c.post("/api/guides", json={"documentId": doc_id})
    assert r.status_code == 402 and "3 free lessons" in r.json()["error"]["message"]
    assert c.delete(f"/api/guides/{guides[2]}").status_code == 204
    assert c.post("/api/guides", json={"documentId": doc_id}).status_code == 402
    assert c.post("/api/episodes", json={"documentId": doc_id, "targetMinutes": 3}).status_code == 402
    assert c.post("/api/episodes", json={"documentId": doc_id, "targetMinutes": 3, "guideId": guides[0]}).status_code == 202

    # Teach it back: 3 a month.
    explanation = {"explanation": "A DBMS stores data centrally so it isn't copied everywhere."}
    for _ in range(3):
        assert c.post(f"/api/guides/{guides[0]}/teach-back", json=explanation).status_code == 200
    assert c.post(f"/api/guides/{guides[0]}/teach-back", json=explanation).status_code == 402

    # Mock exams: one marked exam a month; practice mode stays free.
    assert c.post("/api/exams/mocks", json={"guideId": guides[0], "mode": "exam"}).status_code == 202
    assert c.post("/api/exams/mocks", json={"guideId": guides[0], "mode": "exam"}).status_code == 402
    assert c.post("/api/exams/mocks", json={"guideId": guides[0], "mode": "practice"}).status_code == 202

    usage = c.get("/api/billing").json()["usage"]
    assert usage == {"lessons": 3, "teachBacks": 3, "mockExams": 1}

    # Premium-only features.
    episode_id = next(e for e in c.get("/api/episodes").json() if e["status"] == "ready")["scriptId"]
    r = c.get(f"/api/episodes/{episode_id}/download")
    assert r.status_code == 402 and r.json()["error"]["code"] == "PREMIUM_REQUIRED"
    assert c.post("/api/battles", json={"guideId": guides[0]}).status_code == 402
    assert c.post("/api/ask", files={"audio": ("q.webm", b"x" * 2000, "audio/webm")}).status_code == 402


def test_lesson_voices_follow_the_plan(make_client, monkeypatch):
    from app.config import get_settings
    from app.tts import elevenlabs

    models: list[str | None] = []
    silent = (bytes([0xFF, 0xFB, 0x18, 0xC4]) + bytes(140)) * 40

    def synth(text, speaker, **kw):
        models.append(kw.get("model_id"))
        return silent

    monkeypatch.setattr(elevenlabs, "synthesize", synth)
    settings = get_settings()

    free = make_client("Free Listener", premium=False)
    assert free.post("/api/episodes", json={"documentId": _upload(free), "targetMinutes": 3}).status_code == 202
    assert models and set(models) == {settings.elevenlabs_standard_model_id}

    models.clear()
    premium = make_client("Premium Listener")
    assert premium.post("/api/episodes", json={"documentId": _upload(premium), "targetMinutes": 3}).status_code == 202
    assert models and set(models) == {settings.elevenlabs_model_id}


@pytest.fixture
def paystack(monkeypatch):
    """A fake Paystack. `state["verify"]` is what verifying a payment returns."""
    from app.billing import paystack as client
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "paystack_secret_key", SECRET)
    state: dict = {"initialized": [], "verify": {}, "verify_calls": 0}

    def fake_request(method, url, **kwargs):
        request = httpx.Request(method, url)
        assert kwargs["headers"]["Authorization"] == f"Bearer {SECRET}"
        if url.endswith("/transaction/initialize"):
            state["initialized"].append(kwargs["json"])
            data = {"authorization_url": f"https://checkout.paystack.com/{kwargs['json']['reference']}", "reference": kwargs["json"]["reference"]}
            return httpx.Response(200, json={"status": True, "data": data}, request=request)
        state["verify_calls"] += 1
        reference = url.rsplit("/", 1)[1]
        return httpx.Response(200, json={"status": True, "data": {"reference": reference, **state["verify"]}}, request=request)

    monkeypatch.setattr(client.httpx, "request", fake_request)
    return state


def _signed(body: dict) -> tuple[bytes, dict]:
    raw = json.dumps(body).encode()
    return raw, {"x-paystack-signature": hmac.new(SECRET.encode(), raw, hashlib.sha512).hexdigest(), "content-type": "application/json"}


def test_payments_need_a_key(make_client):
    c = make_client("Early Student", premium=False)
    assert c.get("/api/billing").json()["paymentsReady"] is False
    r = c.post("/api/billing/checkout", json={"plan": "month"})
    assert r.status_code == 503 and r.json()["error"]["code"] == "PAYMENTS_OFF"


def test_buying_a_pass_with_mobile_money(make_client, paystack):
    c = make_client("Paying Student", premium=False)
    me = c.get("/api/auth/me").json()["user"]
    assert c.get("/api/billing").json()["paymentsReady"] is True
    assert c.post("/api/billing/checkout", json={"plan": "year"}).status_code == 400

    r = c.post("/api/billing/checkout", json={"plan": "month"})
    assert r.status_code == 200, r.text
    reference = r.json()["reference"]
    assert r.json()["authorizationUrl"].endswith(reference)
    sent = paystack["initialized"][-1]
    assert sent["amount"] == 3000 and sent["currency"] == "GHS" and sent["email"] == me["email"]
    assert "mobile_money" in sent["channels"] and sent["callback_url"].endswith("/premium/thanks")

    # Closed the Paystack page without paying: nothing changes.
    paystack["verify"] = {"status": "abandoned", "amount": 3000, "currency": "GHS"}
    r = c.get(f"/api/billing/verify?reference={reference}")
    assert r.json()["payment"]["status"] == "pending" and r.json()["billing"]["plan"] == "free"

    # Less than the price (shouldn't happen, but never grant it).
    paystack["verify"] = {"status": "success", "amount": 100, "currency": "GHS", "channel": "mobile_money"}
    assert c.get(f"/api/billing/verify?reference={reference}").json()["billing"]["plan"] == "free"

    # Paid: Premium for 30 days, granted once even if the return page and the webhook both confirm it.
    paystack["verify"] = {"status": "success", "amount": 3000, "currency": "GHS", "channel": "mobile_money"}
    r = c.get(f"/api/billing/verify?reference={reference}")
    assert r.json()["payment"]["status"] == "success" and r.json()["billing"]["plan"] == "premium"
    until = datetime.fromisoformat(r.json()["billing"]["premiumUntil"])
    assert timedelta(days=29, hours=23) < until - datetime.now() <= timedelta(days=30)
    calls = paystack["verify_calls"]
    raw, headers = _signed({"event": "charge.success", "data": {"reference": reference}})
    assert c.post("/api/billing/webhook", content=raw, headers=headers).status_code == 200
    assert c.get(f"/api/billing/verify?reference={reference}").json()["billing"]["premiumUntil"] == until.isoformat()
    assert paystack["verify_calls"] == calls  # already confirmed: Paystack isn't asked again
    assert c.get("/api/auth/me").json()["user"]["isPremium"] is True

    # A week bought while Premium adds on to the end; the webhook alone is enough.
    reference2 = c.post("/api/billing/checkout", json={"plan": "week"}).json()["reference"]
    paystack["verify"] = {"status": "success", "amount": 1000, "currency": "GHS", "channel": "card"}
    raw, headers = _signed({"event": "charge.success", "data": {"reference": reference2}})
    assert c.post("/api/billing/webhook", content=raw, headers=headers).status_code == 200
    assert datetime.fromisoformat(c.get("/api/billing").json()["premiumUntil"]) == until + timedelta(days=7)

    # Webhooks must be signed by Paystack; other students can't confirm someone else's payment.
    assert c.post("/api/billing/webhook", content=raw, headers={**headers, "x-paystack-signature": "forged"}).status_code == 401
    assert make_client("Someone Else").get(f"/api/billing/verify?reference={reference}").status_code == 404

    # With Premium the free allowances are gone.
    doc = c.post("/api/uploads", json={"title": ""}).json()["documentId"]
    for _ in range(4):
        assert c.post(f"/api/uploads/{doc}/file", files=_pdf()).status_code == 200
