"""Daily drill and streaks, voice questions, and teach it back."""

import json
from datetime import datetime, timedelta

import pytest

from .test_study_and_projects import _upload, fakes  # noqa: F401  (autouse: AI replaced by fakes)

FAKE_TEACH = {
    "score": 130,  # out of range on purpose: stored as 100
    "verdict": "You've got the core idea.",
    "gotRight": ["You said a DBMS stores data centrally."],
    "missed": [{"point": "Information is processed data.", "why": "It's the difference the lesson is built on."}],
    "misconceptions": [],
    "betterExplanation": "Data is raw facts; information is data that has been given meaning.",
    "followUp": "What turns data into information?",
}


@pytest.fixture(autouse=True)
def teach_and_speech(monkeypatch):
    from app.ai import groq
    from app.ask import service as ask_service

    original = groq._chat

    def chat(system, user, *, max_tokens, effort, response_format=None):
        if response_format and response_format["json_schema"]["name"] == "teach_back":
            return json.dumps(FAKE_TEACH)
        return original(system, user, max_tokens=max_tokens, effort=effort, response_format=response_format)

    monkeypatch.setattr(groq, "_chat", chat)
    monkeypatch.setattr(ask_service, "groq_transcribe", lambda audio, filename, prompt=None: " A DBMS keeps all the data in one place so everyone shares it. ")


def _guide(c) -> str:
    r = c.post("/api/guides", json={"documentId": _upload(c), "pageStart": 1, "pageEnd": 3})
    assert r.status_code == 202, r.text
    return r.json()["guideId"]


def _add_drill_days(c, *days_ago: int) -> None:
    from app.db import _session_factory
    from app.models import StudyEvent

    user_id = c.get("/api/auth/me").json()["user"]["id"]
    with _session_factory()() as db:
        for n in days_ago:
            db.add(StudyEvent(user_id=user_id, kind="drill", amount=1, created_at=datetime.now() - timedelta(days=n)))
        db.commit()


def test_daily_drill_keeps_the_streak(make_client):
    c = make_client("Drill Student")
    assert c.get("/api/streak").json()["current"] == 0
    guide_id = _guide(c)

    drill = c.get("/api/drill").json()
    assert drill["minutes"] == 10 and not drill["streak"]["drillDoneToday"]
    assert len(drill["cards"]) == 2 and drill["cards"][0]["guideId"] == guide_id
    assert len(drill["questions"]) == 5 and {"options", "correctIndex", "explanation", "lessonTitle"} <= set(drill["questions"][0])
    # The same questions all day.
    assert [q["id"] for q in c.get("/api/drill").json()["questions"]] == [q["id"] for q in drill["questions"]]

    # Two earlier days in a row, then today's drill: a 3-day streak, celebrated once.
    _add_drill_days(c, 1, 2)
    r = c.post("/api/drill/complete", json={"cards": 2, "questions": 5, "correct": 4})
    assert r.status_code == 200, r.text
    assert r.json()["milestone"] == 3
    streak = r.json()["streak"]
    assert streak["current"] == 3 and streak["activeToday"] and streak["drillDoneToday"] and streak["nextMilestone"] == 7
    assert [d["active"] for d in streak["week"]][-3:] == [True, True, True]
    assert c.post("/api/drill/complete", json={}).json()["milestone"] is None  # doing it twice doesn't celebrate twice
    assert c.get("/api/insights").json()["streak"]["current"] == 3

    # Another student sees none of this.
    other = make_client("Someone Else")
    assert other.get("/api/drill").json()["cards"] == [] and other.get("/api/drill").json()["questions"] == []
    assert other.get("/api/streak").json()["current"] == 0


def test_drill_favours_questions_answered_wrong(make_client):
    c = make_client("Quiz Student")
    guide_id = _guide(c)
    # Correct answers are i % 4; get questions 2 and 5 wrong.
    answers = [i % 4 for i in range(8)]
    answers[2], answers[5] = (answers[2] + 1) % 4, (answers[5] + 1) % 4
    assert c.post(f"/api/guides/{guide_id}/quiz", json={"answers": answers}).status_code == 200
    asked = {q["question"] for q in c.get("/api/drill").json()["questions"]}
    quiz = c.get(f"/api/guides/{guide_id}").json()["quiz"]
    assert {quiz[2]["question"], quiz[5]["question"]} <= asked


def test_voice_question_and_teach_back(make_client):
    c = make_client("Teach Student")
    guide_id = _guide(c)
    section_id = c.get(f"/api/guides/{guide_id}").json()["sections"][0]["id"]
    audio = {"audio": ("q.webm", b"\x1a\x45\xdf\xa3" + bytes(2000), "audio/webm")}

    # Spoken question → text the student can check before sending.
    r = c.post(f"/api/guides/{guide_id}/transcribe", files=audio)
    assert r.status_code == 200, r.text
    assert r.json()["text"] == "A DBMS keeps all the data in one place so everyone shares it."

    # Typed explanation.
    assert c.post(f"/api/guides/{guide_id}/teach-back", json={"explanation": "It stores data."}).status_code == 422
    r = c.post(f"/api/guides/{guide_id}/teach-back", json={"sectionId": section_id, "explanation": "A DBMS stores data centrally so it isn't copied everywhere."})
    assert r.status_code == 200, r.text
    result = r.json()
    assert result["score"] == 100 and result["sectionId"] == section_id and result["inputMode"] == "typed"
    assert result["missed"][0]["point"].startswith("Information") and result["followUp"]

    # Spoken explanation of the whole lesson.
    r = c.post(f"/api/guides/{guide_id}/teach-back", files=audio)
    assert r.status_code == 200, r.text
    assert r.json()["inputMode"] == "spoken" and r.json()["sectionId"] is None and r.json()["explanation"].startswith("A DBMS")

    assert c.post(f"/api/guides/{guide_id}/teach-back", json={"sectionId": 999999, "explanation": "A DBMS stores data centrally so it isn't copied everywhere."}).status_code == 404
    history = c.get(f"/api/guides/{guide_id}/teach-back").json()
    assert len(history) == 2 and {h["inputMode"] for h in history} == {"spoken", "typed"}
    assert c.get("/api/streak").json()["activeToday"]
    assert make_client("Nosy").get(f"/api/guides/{guide_id}/teach-back").status_code == 404
