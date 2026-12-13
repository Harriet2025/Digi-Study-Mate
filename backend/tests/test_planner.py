"""Exam countdown planner."""

from datetime import date, datetime, timedelta

from .test_study_and_projects import _upload, fakes  # noqa: F401  (autouse: AI replaced by fakes)


def _guide(c, doc_id: str) -> str:
    r = c.post("/api/guides", json={"documentId": doc_id})
    assert r.status_code == 202, r.text
    return r.json()["guideId"]


def test_tasks_follow_the_countdown():
    from app.models import ExamDate, StudyGuide
    from app.study.planner import tasks_for

    today = date.today()
    exam = ExamDate(id="e1", course="Biology", exam_date=today + timedelta(days=10), guide_ids=["g1", "g2"], created_at=datetime.now())
    guides = [StudyGuide(id="g1", title="Cells"), StudyGuide(id="g2", title="Genes")]
    kinds = lambda d: [t["kind"] for t in tasks_for(exam, guides, today + timedelta(days=d), today)]  # noqa: E731

    assert kinds(0) == ["learn", "quiz"] and kinds(1) == ["learn", "quiz"] and kinds(2) == ["learn", "teach"]
    assert [tasks_for(exam, guides, today + timedelta(days=d), today)[0]["href"] for d in range(3)] == [
        "/study/g1?tab=learn",
        "/study/g2?tab=learn",
        "/study/g1?tab=learn",
    ]
    assert kinds(7) == ["mock", "flashcards"] and kinds(9) == ["summary", "drill", "mock"] and kinds(10) == ["exam"] and kinds(11) == []
    assert [t["kind"] for t in tasks_for(exam, [], today, today)] == ["setup"]


def test_planning_exams(make_client):
    c = make_client("Planner")
    doc = _upload(c)
    g1, g2 = _guide(c, doc), _guide(c, doc)
    today = date.today()

    assert c.post("/api/plan/exams", json={"course": "Old", "examDate": (today - timedelta(days=1)).isoformat()}).status_code == 400
    r = c.post("/api/plan/exams", json={"course": "Databases", "examDate": (today + timedelta(days=10)).isoformat(), "guideIds": [g1, g2, g1, "not-mine"]})
    assert r.status_code == 201, r.text
    plan = r.json()
    exam = plan["exams"][0]
    assert exam["daysLeft"] == 10 and [g["guideId"] for g in exam["guides"]] == [g1, g2]
    assert len(plan["days"]) == 7 and plan["days"][0]["date"] == today.isoformat()
    assert [t["kind"] for t in plan["days"][0]["tasks"]] == ["learn", "quiz"]

    # A nearer exam comes first each day; the later one gets a single task until it's close.
    r = c.post("/api/plan/exams", json={"course": "Statistics", "examDate": (today + timedelta(days=2)).isoformat(), "guideIds": [g2]})
    day0 = r.json()["days"][0]["tasks"]
    assert [(t["course"], t["kind"]) for t in day0] == [("Statistics", "mock"), ("Statistics", "flashcards"), ("Databases", "learn")]
    assert [t["kind"] for t in r.json()["days"][2]["tasks"]][0] == "exam"

    # Ticking tasks off.
    key = day0[2]["key"]
    assert c.post("/api/plan/tasks", json={"key": key, "done": True}).status_code == 200
    assert next(t for t in c.get("/api/plan").json()["days"][0]["tasks"] if t["key"] == key)["done"] is True
    assert c.post("/api/plan/tasks", json={"key": key, "done": False}).status_code == 200
    assert next(t for t in c.get("/api/plan").json()["days"][0]["tasks"] if t["key"] == key)["done"] is False
    assert make_client("Nosy Planner").post("/api/plan/tasks", json={"key": key, "done": True}).status_code == 404

    # Editing and removing.
    stats = next(e for e in c.get("/api/plan").json()["exams"] if e["course"] == "Statistics")
    r = c.put(f"/api/plan/exams/{stats['id']}", json={"course": "Statistics II", "examDate": (today + timedelta(days=20)).isoformat(), "guideIds": []})
    assert next(e for e in r.json()["exams"] if e["id"] == stats["id"])["course"] == "Statistics II"
    assert c.delete(f"/api/plan/exams/{stats['id']}").status_code == 204
    assert [e["course"] for e in c.get("/api/plan").json()["exams"]] == ["Databases"]
