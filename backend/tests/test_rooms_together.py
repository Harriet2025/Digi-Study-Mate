"""Studying together in rooms: split topics, listen together, and the Premium class ranking."""

from .test_drill_and_teach import FAKE_TEACH, teach_and_speech  # noqa: F401  (autouse: teach-back AI and speech faked)
from .test_study_and_projects import _upload, fakes  # noqa: F401  (autouse: AI replaced by fakes)


def _room_with_share(owner, friend) -> tuple[str, str, str]:
    doc_id = _upload(owner)
    gid = owner.post("/api/guides", json={"documentId": doc_id, "pageStart": 1, "pageEnd": 3}).json()["guideId"]
    room = owner.post("/api/rooms", json={"name": "Split crew"}).json()
    friend.post("/api/rooms/join", json={"code": room["joinCode"]})
    room = owner.post(f"/api/rooms/{room['roomId']}/shares", json={"guideId": gid}).json()
    return room["roomId"], room["shares"][0]["shareId"], gid


def test_split_topics(make_client):
    owner, friend = make_client("Ama Owner"), make_client("Kofi Friend")
    room_id, share_id, _ = _room_with_share(owner, friend)
    base = f"/api/rooms/{room_id}/shares/{share_id}/topics"

    topics = friend.get(base).json()
    assert topics["topics"] and all(t["claim"] is None for t in topics["topics"])
    first = topics["topics"][0]["sectionId"]
    assert make_client("Outsider").get(base).status_code == 404

    # Claim a part; nobody else can take it; explaining needs a claim.
    topics = friend.post(f"{base}/{first}/claim").json()
    assert topics["myClaims"] == 1 and topics["topics"][0]["claim"]["isMe"] and not topics["topics"][0]["claim"]["explained"]
    assert owner.post(f"{base}/{first}/claim").status_code == 409
    assert owner.post(f"{base}/{first}/explain", json={"explanation": "x " * 20}).status_code == 409
    assert friend.post(f"{base}/999999/claim").status_code == 404

    # Typed explanation: the feedback is shared with the whole room.
    r = friend.post(f"{base}/{first}/explain", json={"explanation": "A DBMS stores all the data in one place so it isn't copied everywhere."})
    assert r.status_code == 200, r.text
    seen = owner.get(base).json()["topics"][0]["claim"]
    assert seen["explained"] and seen["score"] == 100 and seen["name"] == "Kofi F." and not seen["isMe"]
    assert seen["betterExplanation"] == FAKE_TEACH["betterExplanation"] and seen["inputMode"] == "typed"
    assert owner.get(f"/api/rooms/{room_id}").json()["shares"][0]["topics"]["explained"] == 1

    # Only the claimer or the room owner can free a part; leaving frees unexplained claims.
    second = topics["topics"][1]["sectionId"]
    friend.post(f"{base}/{second}/claim")
    assert make_client("Stranger").delete(f"{base}/{second}/claim").status_code == 404
    assert friend.delete(f"/api/rooms/{room_id}/membership").status_code == 204
    left = owner.get(base).json()["topics"]
    assert left[1]["claim"] is None and left[0]["claim"]["explained"]  # explanations stay for the room

    # Spoken explanation of the freed part, by the owner.
    owner.post(f"{base}/{second}/claim")
    r = owner.post(f"{base}/{second}/explain", files={"audio": ("talk.webm", b"\x1a\x45\xdf\xa3" * 50, "audio/webm")})
    assert r.status_code == 200, r.text
    assert r.json()["topics"][1]["claim"]["inputMode"] == "spoken"


def test_listen_together(make_client):
    host, friend = make_client("Esi Host"), make_client("Yaw Listener", premium=False)
    room_id, _, gid = _room_with_share(host, friend)
    doc_id = host.get(f"/api/guides/{gid}").json()["documentId"]
    assert host.post("/api/episodes", json={"documentId": doc_id, "pageStart": 1, "pageEnd": 3, "targetMinutes": 3, "guideId": gid}).status_code == 202
    episode_id = next(e for e in host.get("/api/episodes").json() if e["status"] == "ready")["scriptId"]

    # Free members can listen but not start; nobody can play someone else's lesson.
    assert friend.post(f"/api/rooms/{room_id}/listen", json={"episodeId": episode_id}).json()["error"]["code"] == "PREMIUM_REQUIRED"
    assert make_client("Rich Stranger").post(f"/api/rooms/{room_id}/listen", json={"episodeId": episode_id}).status_code == 404

    session = host.post(f"/api/rooms/{room_id}/listen", json={"episodeId": episode_id}).json()
    sid = session["sessionId"]
    assert session["isHost"] and not session["playing"] and session["position"] == 0 and session["durationSec"] > 0
    assert friend.get(f"/api/rooms/{room_id}").json()["listening"]["sessionId"] == sid

    # The listener gets the host's audio through the room and shows up as listening.
    audio = friend.get(session["audioUrl"])
    assert audio.status_code == 200 and audio.headers["content-type"] == "audio/mpeg" and len(audio.content) > 1000
    state = friend.get(f"/api/rooms/{room_id}/listen/{sid}").json()
    assert not state["isHost"] and set(state["listeners"]) == {"Esi H.", "Yaw L."}

    # Only the host controls playback.
    assert friend.put(f"/api/rooms/{room_id}/listen/{sid}", json={"playing": True, "position": 0}).status_code == 403
    state = host.put(f"/api/rooms/{room_id}/listen/{sid}", json={"playing": False, "position": 1.0}).json()
    assert state["position"] == 1.0 and not state["playing"]
    assert friend.get(f"/api/rooms/{room_id}/listen/{sid}").json()["position"] == 1.0

    assert friend.delete(f"/api/rooms/{room_id}/listen/{sid}").status_code == 403
    assert host.delete(f"/api/rooms/{room_id}/listen/{sid}").status_code == 204
    assert friend.get(f"/api/rooms/{room_id}").json()["listening"] is None
    assert host.put(f"/api/rooms/{room_id}/listen/{sid}", json={"playing": True, "position": 0}).status_code == 409


def test_full_ranking_is_premium(make_client):
    owner = make_client("Rank Owner")
    room = owner.post("/api/rooms", json={"name": "Ranked"}).json()
    free = make_client("Free Member", premium=False)
    free.post("/api/rooms/join", json={"code": room["joinCode"]})
    for i in range(4):
        make_client(f"Member {i}").post("/api/rooms/join", json={"code": room["joinCode"]})

    full = owner.get(f"/api/rooms/{room['roomId']}").json()
    assert full["fullRanking"] and len(full["leaderboard"]) == full["rankedCount"] == 6

    limited = free.get(f"/api/rooms/{room['roomId']}").json()
    assert not limited["fullRanking"] and limited["rankedCount"] == 6
    names = [b["name"] for b in limited["leaderboard"]]
    assert "Free M." in names and len(names) <= 4
    assert all(b["rank"] <= 3 or b["name"] == "Free M." for b in limited["leaderboard"])
