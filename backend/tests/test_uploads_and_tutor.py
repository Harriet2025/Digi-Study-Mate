"""Several PDFs and many photos as one set of notes; long notes; the tutor's web search and answer format (AI faked)."""

import io

import pytest
from PIL import Image

from .conftest import FIXTURES
from .test_study_and_projects import captured_chat_prompts, fakes  # noqa: F401  (autouse: chat AI replaced by fakes)

PDF = (FIXTURES / "sample.pdf").read_bytes()  # 6 pages
pages_read: list[int] = []


@pytest.fixture(autouse=True)
def fake_vision(monkeypatch):
    from app.ingestion import uploads

    pages_read.clear()
    real_read = uploads._read

    def read(document_id: str, page: int) -> str:
        pages_read.append(page)
        return real_read(document_id, page)

    monkeypatch.setattr(uploads, "groq_read_image", lambda jpeg, prompt, **kw: "Photo of a slide about the Krebs cycle")
    monkeypatch.setattr(uploads, "_read", read)


def _photo() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (1600, 1200), (250, 250, 250)).save(buf, "JPEG")
    return buf.getvalue()


def _add_photos(client, doc_id: str, count: int) -> None:
    for start in range(0, count, 10):
        n = min(10, count - start)
        r = client.post(f"/api/uploads/{doc_id}/photos", files=[("photos", (f"p{start + i}.jpg", _photo(), "image/jpeg")) for i in range(n)])
        assert r.status_code == 200, r.text


def test_several_pdfs_and_photos_become_one_set_of_notes(client):
    doc_id = client.post("/api/uploads", json={"title": ""}).json()["documentId"]
    assert client.post(f"/api/uploads/{doc_id}/file", files={"file": ("week1.pdf", PDF, "application/pdf")}).status_code == 200
    _add_photos(client, doc_id, 3)
    r = client.post(f"/api/uploads/{doc_id}/file", files={"file": ("week2.pdf", PDF, "application/pdf")})
    assert r.json()["pageCount"] == 15

    # Not in the library until it's finished; can't make a lesson from it yet.
    assert all(d["documentId"] != doc_id for d in client.get("/api/library").json()["documents"])
    assert client.post("/api/guides", json={"documentId": doc_id}).status_code == 409

    client.post(f"/api/uploads/{doc_id}/finish")
    doc = client.get(f"/api/documents/{doc_id}").json()
    assert doc["status"] == "ready" and doc["sourceType"] == "combined" and doc["filename"] == "week1 + 2 more"
    assert [(p["kind"], p["pageStart"], p["pageEnd"]) for p in doc["parts"]] == [("pdf", 1, 6), ("photo", 7, 9), ("pdf", 10, 15)]
    assert pages_read == [7, 8, 9] and doc["photosRead"] == 3
    assert any(d["documentId"] == doc_id and d["status"] == "ready" for d in client.get("/api/library").json()["documents"])
    assert client.post(f"/api/uploads/{doc_id}/file", files={"file": ("x.pdf", PDF, "application/pdf")}).status_code == 409

    # The text keeps page order across files and says where each file starts.
    from sqlalchemy.orm import Session

    from app.db import get_engine
    from app.ingestion.service import load_document_text

    with Session(get_engine()) as db:
        _, text = load_document_text(db, doc_id)
    assert text.index("=== From week1.pdf") < text.index("=== From Photos") < text.index("=== From week2.pdf")
    assert "[Page 8]\nPhoto of a slide" in text

    gid = client.post("/api/guides", json={"documentId": doc_id}).json()["guideId"]
    assert client.get(f"/api/guides/{gid}").json()["status"] == "ready"


def test_fifty_photos_are_read_in_the_background(client):
    from app.ingestion.uploads import photo_dir

    doc_id = client.post("/api/uploads", json={"title": "Biochem photos"}).json()["documentId"]
    _add_photos(client, doc_id, 50)
    assert len(list(photo_dir(doc_id).glob("*.jpg"))) == 50
    finished = client.post(f"/api/uploads/{doc_id}/finish").json()
    assert finished["status"] == "processing" and finished["photoCount"] == 50
    doc = client.get(f"/api/documents/{doc_id}").json()
    assert doc["status"] == "ready" and doc["pageCount"] == 50 and doc["sourceType"] == "images"
    assert sorted(pages_read) == list(range(1, 51))
    assert len(list(photo_dir(doc_id).glob("*.jpg"))) == 50  # kept for Watch mode; deleted with the notes


def test_photo_reading_carries_on_after_a_failure(client, monkeypatch):
    from app.errors import AppError
    from app.ingestion import uploads

    calls = {"n": 0}

    def flaky(jpeg, prompt, **kw):
        calls["n"] += 1
        if calls["n"] == 3:
            raise AppError("BUSY", 429, "The AI is busy right now.")
        return "Slide text"

    monkeypatch.setattr(uploads, "groq_read_image", flaky)
    doc_id = client.post("/api/uploads", json={}).json()["documentId"]
    _add_photos(client, doc_id, 5)
    client.post(f"/api/uploads/{doc_id}/finish")
    doc = client.get(f"/api/documents/{doc_id}").json()
    assert doc["status"] == "failed" and doc["photosRead"] == 2 and "Try again" in doc["error"]
    assert client.post("/api/guides", json={"documentId": doc_id}).status_code == 422

    assert client.post(f"/api/documents/{doc_id}/retry").status_code == 200
    doc = client.get(f"/api/documents/{doc_id}").json()
    assert doc["status"] == "ready" and doc["pageCount"] == 5
    assert pages_read == [1, 2, 3, 3, 4, 5]  # only the unread photos again
    assert client.post(f"/api/documents/{doc_id}/retry").status_code == 409


def test_lessons_wait_for_photos_still_being_read(client):
    from sqlalchemy.orm import Session

    from app.db import get_engine
    from app.ingestion.uploads import wait_until_ready
    from app.models import Document

    doc_id = client.post("/api/uploads", json={}).json()["documentId"]
    with Session(get_engine()) as db:
        doc = db.get(Document, doc_id)
        doc.status, doc.parts = "processing", [{"filename": "Photos", "kind": "photo", "pageStart": 1, "pageEnd": 4, "pending": True, "read": 1}]
        db.commit()
        seen = []

        def on_wait(done, total):
            seen.append((done, total))
            with Session(get_engine()) as other:
                other.get(Document, doc_id).status = "ready"
                other.commit()

        assert wait_until_ready(db, doc_id, on_wait).status == "ready"
        assert seen == [(1, 4)]


def test_long_notes_are_condensed_to_fit_the_ai_plan(client, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "groq_tpm_limit", 6_000)  # a small plan: about 6,000 characters per lesson
    doc_id = client.post("/api/uploads", json={"title": "Whole course"}).json()["documentId"]
    for name in ("a.pdf", "b.pdf", "c.pdf"):
        client.post(f"/api/uploads/{doc_id}/file", files={"file": (name, PDF, "application/pdf")})
    client.post(f"/api/uploads/{doc_id}/finish")

    captured_chat_prompts.clear()
    gid = client.post("/api/guides", json={"documentId": doc_id}).json()["guideId"]
    assert client.get(f"/api/guides/{gid}").json()["status"] == "ready"
    condense_calls = [p for p in captured_chat_prompts if p.startswith("<material>")]
    assert len(condense_calls) >= 2 and all(len(p) <= 14_000 for p in condense_calls)
    assert "=== From a.pdf" in condense_calls[0]


class _FakeResponse:
    def __init__(self, data: dict):
        self._data = data

    def json(self) -> dict:
        return self._data


def test_tutor_searches_the_web_cites_sources_and_skips_unwanted_tables(client, monkeypatch):
    from app.ai import groq

    doc_id = client.post("/api/uploads", json={}).json()["documentId"]
    client.post(f"/api/uploads/{doc_id}/file", files={"file": ("chem.pdf", PDF, "application/pdf")})
    client.post(f"/api/uploads/{doc_id}/finish")
    gid = client.post("/api/guides", json={"documentId": doc_id}).json()["guideId"]

    requests: list[dict] = []
    answer = (
        "**Matter** is anything that has mass and takes up space【1†L4-L6】.\n\n"
        "| State | Shape |\n|---|---|\n| Solid | Fixed |\n| Gas | Fills its container |\n\nThat's it."
    )
    tools = [
        {"index": 0, "type": "browser_search", "output": "L0: \nL1: URL:\nL2: https://exa.ai/search?q=matter\nL3: # Search Results"},
        {"index": 1, "type": "browser.open", "output": "L0: \nL1: URL: https://example.edu/matter\nL2: What is matter? | Example University\nL3: text"},
    ]

    def fake_post(path, **kwargs):
        requests.append(kwargs["json"])
        return _FakeResponse({"choices": [{"finish_reason": "stop", "message": {"content": answer, "executed_tools": tools}}]})

    monkeypatch.setattr(groq, "_post", fake_post)
    r = client.post(f"/api/guides/{gid}/chat", json={"message": "Explain matter in simple terms. Do not add tables."})
    reply = r.json()["answer"]
    assert requests[-1]["tools"] == [{"type": "browser_search"}]
    assert "|---|" not in reply["content"] and "- **Solid**: Shape: Fixed" in reply["content"]
    assert "[[1]](https://example.edu/matter)" in reply["content"] and "【" not in reply["content"]
    assert reply["sources"] == [{"title": "What is matter? | Example University", "url": "https://example.edu/matter"}]
    system = requests[-1]["messages"][0]["content"]
    assert "come first" in system and "No tables unless the student asks" in system

    # Asking for a table keeps it; sources come back with the guide's messages.
    reply = client.post(f"/api/guides/{gid}/chat", json={"message": "Now put the states of matter in a table"}).json()["answer"]
    assert "|---|" in reply["content"]
    assert client.get(f"/api/guides/{gid}").json()["messages"][1]["sources"][0]["url"] == "https://example.edu/matter"
