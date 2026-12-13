"""Watch mode: animated, narrated scenes made from a lesson, with the student's own pages as slides."""

import json

import pytest

from .conftest import FIXTURES
from .test_study_and_projects import fakes  # noqa: F401  (autouse: AI replaced by fakes)

SCENES = {
    "scenes": [
        {
            "template": "process",
            "heading": "How data becomes information",
            "intro": "Let's follow the data.",
            "items": [
                {"label": "Collect", "detail": "Raw facts are gathered", "group": "ignored", "say": "First, raw facts are collected."},
                {"label": "Process", "detail": "They're organised", "group": "", "say": "Then they're organised and given meaning."},
                {"label": "", "detail": "no label: dropped", "group": "", "say": "Dropped."},
            ],
            "page": 3,
        },
        {
            "template": "compare",
            "heading": "Only one side",
            "intro": "A comparison with one group can't be drawn.",
            "items": [{"label": "A", "detail": "", "group": "Same", "say": "One."}, {"label": "B", "detail": "", "group": "Same", "say": "Two."}],
            "page": None,
        },
        {
            "template": "slide",
            "heading": "Your slide",
            "intro": "Here's the page from your notes.",
            "items": [{"label": "DBMS", "detail": "", "group": "", "say": "This is where the DBMS is introduced."}],
            "page": 2,
        },
        {
            "template": "slide",
            "heading": "A page that doesn't exist",
            "intro": "This page isn't in the notes.",
            "items": [{"label": "Point", "detail": "", "group": "", "say": "So it becomes points."}],
            "page": 99,
        },
    ]
}


@pytest.fixture(autouse=True)
def watch_fakes(monkeypatch):
    from app.ai import groq
    from app.tts import elevenlabs

    original = groq._chat
    silent = (bytes([0xFF, 0xFB, 0x18, 0xC4]) + bytes(140)) * 40

    def chat(system, user, *, max_tokens, effort, response_format=None):
        if response_format and response_format["json_schema"]["name"] == "watch_scenes":
            return json.dumps(SCENES)
        return original(system, user, max_tokens=max_tokens, effort=effort, response_format=response_format)

    monkeypatch.setattr(groq, "_chat", chat)
    # Each character starts 0.01 s after the one before.
    monkeypatch.setattr(elevenlabs, "synthesize_with_timestamps", lambda text, speaker, model_id=None: (silent, [i / 100 for i in range(len(text))]))


def _guide_with_pdf(c) -> tuple[str, str]:
    doc = c.post("/api/uploads", json={"title": ""}).json()["documentId"]
    pdf = (FIXTURES / "sample.pdf").read_bytes()
    assert c.post(f"/api/uploads/{doc}/file", files={"file": ("notes.pdf", pdf, "application/pdf")}).status_code == 200
    assert c.post(f"/api/uploads/{doc}/finish").status_code == 200
    r = c.post("/api/guides", json={"documentId": doc})
    assert r.status_code == 202, r.text
    return doc, r.json()["guideId"]


def test_watch_mode(make_client):
    from app.watch.service import cue_times, narration_of

    c = make_client("Watcher")
    doc, guide_id = _guide_with_pdf(c)
    assert c.get(f"/api/guides/{guide_id}/watch").json()["status"] == "none"

    # The student's own PDF pages are pictures now.
    r = c.get(f"/api/documents/{doc}/pages/2")
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg" and r.content[:2] == b"\xff\xd8"
    assert c.get(f"/api/documents/{doc}/pages/99").status_code == 404

    r = c.post(f"/api/guides/{guide_id}/watch")
    assert r.status_code == 202, r.text
    watch = c.get(f"/api/guides/{guide_id}/watch").json()
    assert watch["status"] == "ready" and watch["error"] is None
    scenes = watch["scenes"]
    templates = [s["template"] for s in scenes]
    # Opening, then for each of the 2 steps: process, compare→points, slide (page 2 is only in step 1's pages), slide 99→points; then recap.
    assert templates[0] == "title" and scenes[-1]["heading"] == "Recap"
    assert templates[1:5] == ["process", "points", "slide", "points"]
    assert templates[5:9] == ["process", "points", "points", "points"]  # step 2 is page 3 only: page 2 isn't its slide
    assert scenes[3]["page"] == 2 and scenes[1]["page"] is None
    process = scenes[1]
    assert [i["label"] for i in process["items"]] == ["Collect", "Process"] and process["items"][0]["group"] == ""
    # Items appear when the narrator starts talking about them.
    text, offsets = narration_of(process)
    assert process["narration"] == text and process["cues"] == [round(o / 100, 2) for o in offsets]
    assert process["cues"][0] < process["cues"][1] and process["duration"] > 0
    assert c.get(process["audio"]).status_code == 200

    # Asking again doesn't make it twice; remaking does.
    assert c.post(f"/api/guides/{guide_id}/watch").json()["status"] == "ready"
    assert c.post(f"/api/guides/{guide_id}/watch", json={"remake": True}).status_code == 202

    # Private, and Premium.
    other = make_client("Other Watcher")
    assert other.get(f"/api/guides/{guide_id}/watch").status_code == 404
    assert other.get(process["audio"]).status_code == 404
    assert other.get(f"/api/documents/{doc}/pages/2").status_code == 404
    free = make_client("Free Watcher", premium=False)
    _, free_guide = _guide_with_pdf(free)
    r = free.post(f"/api/guides/{free_guide}/watch")
    assert r.status_code == 402 and r.json()["error"]["code"] == "PREMIUM_REQUIRED"

    # Without timings from the voice service, cues are estimated from where each part starts.
    assert cue_times([0, 50], [], 100, 10.0) == [0.0, 5.0]
