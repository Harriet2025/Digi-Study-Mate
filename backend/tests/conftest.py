"""Tests run against a throwaway SQLite database and a temp media folder; no MySQL or API keys needed."""

import os
import tempfile
from pathlib import Path

import pytest

_TMP = Path(tempfile.mkdtemp(prefix="study_mate_test_"))
os.environ["DATABASE_URL"] = f"sqlite:///{(_TMP / 'test.db').as_posix()}"
os.environ["MEDIA_DIR"] = str(_TMP / "media")
os.environ["GROQ_API_KEY"] = "test-groq-key"
os.environ["ELEVENLABS_API_KEY"] = "test-elevenlabs-key"


def set_premium(c, days: float | None = 365) -> None:
    """Gives the signed-in user of client `c` Premium for `days` (None takes it away)."""
    from datetime import datetime, timedelta

    from app.db import _session_factory
    from app.models import User

    user_id = c.get("/api/auth/me").json()["user"]["id"]
    with _session_factory()() as db:
        user = db.get(User, user_id)
        user.premium_until = None if days is None else datetime.now() + timedelta(days=days)
        user.trial_until = None  # new accounts start on the free trial; tests choose the plan themselves
        db.commit()


@pytest.fixture(scope="session")
def client():
    from fastapi.testclient import TestClient

    from app.db import Base, get_engine
    from app.main import app

    Base.metadata.create_all(get_engine())
    with TestClient(app) as c:
        r = c.post("/api/auth/signup", json={"name": "Test Student", "email": "student@example.com", "password": "correct horse"})
        assert r.status_code == 201, r.text
        # Most tests are about features, not plans: this student has Premium (test_billing covers free accounts).
        set_premium(c)
        yield c


@pytest.fixture
def make_client(client):
    """A separate browser (own cookie jar) signed in as a new user."""
    from uuid import uuid4

    from fastapi.testclient import TestClient

    from app.main import app

    def make(name: str = "Other Student", premium: bool = True) -> TestClient:
        c = TestClient(app)
        r = c.post("/api/auth/signup", json={"name": name, "email": f"{uuid4().hex[:10]}@example.com", "password": "password123"})
        assert r.status_code == 201, r.text
        set_premium(c, 365 if premium else None)
        return c

    return make


FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture(autouse=True)
def no_real_ai_calls(monkeypatch):
    """Any AI call a test hasn't faked fails like an unreachable service, instead of going to the internet."""
    from app.ai import groq
    from app.errors import AppError

    def offline(path, **kwargs):
        raise AppError("AI_FAILED", 502, "AI is offline in tests.", detail=path)

    monkeypatch.setattr(groq, "_post", offline)


@pytest.fixture
def make_guest(client):
    """A free-trial guest left over from before trials were closed (new ones can't be started).

    Returns (browser, document_id); with_document=True gives the guest the one PDF a trial allowed.
    """

    def make(with_document: bool = False):
        from fastapi.testclient import TestClient
        from sqlalchemy.orm import Session

        from app.auth.deps import SESSION_COOKIE
        from app.auth.scoping import acting_as
        from app.auth.service import create_guest, create_session
        from app.db import get_engine
        from app.ingestion.service import ingest_document
        from app.ingestion.validate import validate_upload
        from app.main import app

        doc_id = None
        with Session(get_engine()) as db:
            guest = create_guest(db)
            token = create_session(db, guest)
            if with_document:
                with acting_as(guest.id):
                    upload = validate_upload("sample.pdf", "application/pdf", (FIXTURES / "sample.pdf").read_bytes())
                    doc_id = ingest_document(db, upload)[0].id
                    db.commit()
        browser = TestClient(app)
        browser.cookies.set(SESSION_COOKIE, token)
        return browser, doc_id

    return make
