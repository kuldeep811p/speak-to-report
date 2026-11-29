"""Speak-to-Report: voice-first civic grievance prototype (Flask)."""
import math
import os
import threading
from datetime import datetime, timedelta, timezone

from flask import Flask, jsonify, render_template, request

from classifier import CATEGORIES, classify, classify_rules, llm_enabled

app = Flask(__name__)
LOCK = threading.Lock()
COMPLAINTS = []
STATUSES = ["New", "In progress", "Resolved"]
URGENCY_RANK = {"high": 0, "medium": 1, "low": 2}
_next_id = 1048

GOOD_ACCURACY_M = 1000  # a location guess wider than this is treated as approximate

BASE_LAT, BASE_LNG = 23.2599, 77.4126  # sample data is placed around Bhopal

SEEDS = [
    ("सड़क पर बड़ा गड्ढा है, बाजार के मंदिर के पास। रोज एक्सीडेंट होते हैं।", "hi", 0.004, 0.003, "New"),
    ("The street light near the bus stand has not worked for two weeks.", "en", -0.006, 0.008, "New"),
    ("मोहल्ले में कचरा कई दिनों से नहीं उठा, बहुत बदबू है।", "hi", 0.010, -0.004, "New"),
    ("Water pipeline is leaking near the government school.", "en", -0.003, -0.009, "In progress"),
    ("bijli ka khamba gir gaya hai school ke paas, bahut khatarnak hai", "hi", 0.007, 0.011, "New"),
    ("Open drain is overflowing behind the market.", "en", -0.009, 0.002, "Resolved"),
    ("The road near the hospital is broken and full of potholes.", "en", 0.002, -0.012, "New"),
    ("नल से पानी नहीं आ रहा है पिछले तीन दिन से", "hi", -0.012, -0.006, "In progress"),
]


SEED_NOTES = {5: "Drain cleaned and cover replaced.", 3: "Pipe repair crew has been called."}
SEED_ASSIGNED = {3: "Water Supply team A", 7: "Water Supply team B", 5: "Sanitation team C"}


def now_iso(minutes_ago=0):
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).isoformat(timespec="seconds")


def seed():
    for i, (text, lang, dlat, dlng, status) in enumerate(SEEDS):
        info = classify_rules(text, lang)
        COMPLAINTS.append({
            "id": 1040 + i, "text": text, "lang": lang, "lat": BASE_LAT + dlat, "lng": BASE_LNG + dlng,
            "status": status, "created": now_iso(minutes_ago=(len(SEEDS) - i) * 37),
            "accuracy": 20, "location_quality": "gps", "note": SEED_NOTES.get(i, ""), "assigned_to": SEED_ASSIGNED.get(i, ""), **info,
        })


def distance_m(lat1, lng1, lat2, lng2):
    r = 6371000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def with_duplicates(c):
    """Count other complaints of the same category within 100 metres."""
    if c.get("lat") is None or c.get("lng") is None:
        return {**c, "duplicates": 0}
    n = sum(1 for o in COMPLAINTS if o["id"] != c["id"] and o["category"] == c["category"]
            and o.get("lat") is not None and distance_m(c["lat"], c["lng"], o["lat"], o["lng"]) <= 100)
    return {**c, "duplicates": n}


def as_float(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


@app.get("/")
def citizen():
    return render_template("index.html")


@app.get("/officer")
def officer():
    return render_template("officer.html")


@app.get("/api/health")
def health():
    return jsonify(ok=True)


@app.get("/api/config")
def config():
    return jsonify(ai_enabled=llm_enabled(), languages_enabled=["hi", "en"])


@app.post("/api/classify")
def api_classify():
    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()[:1000]
    if not text:
        return jsonify(error="text is required"), 400
    return jsonify(classify(text, data.get("lang", "hi")))


@app.post("/api/complaints")
def create_complaint():
    global _next_id
    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()[:1000]
    category = data.get("category")
    if not text or category not in CATEGORIES:
        return jsonify(error="text and a valid category are required"), 400
    urgency = data.get("urgency") if data.get("urgency") in URGENCY_RANK else "low"
    info = classify_rules(text)  # fills summaries and department consistently
    lat, lng, accuracy = as_float(data.get("lat")), as_float(data.get("lng")), as_float(data.get("accuracy"))
    quality = "none" if lat is None or lng is None else "gps"
    if quality == "gps" and accuracy is not None and accuracy > GOOD_ACCURACY_M:
        # The browser could only guess (for example from the internet connection).
        # Do not pin a wrong place on the map; the spoken landmark is used instead.
        lat, lng, quality = None, None, "approximate"
    with LOCK:
        complaint = {
            "id": _next_id, "text": text, "lang": data.get("lang", "hi"),
            "lat": lat, "lng": lng, "accuracy": accuracy, "location_quality": quality,
            "note": "", "assigned_to": "",
            "status": "New", "created": now_iso(),
            **info, "category": category, "urgency": urgency,
            "department": CATEGORIES[category]["dept"], "department_hi": CATEGORIES[category]["dept_hi"],
        }
        for key in ("summary_local", "summary_en", "landmark", "confidence"):
            if data.get(key) not in (None, ""):
                complaint[key] = data[key]
        _next_id += 1
        COMPLAINTS.append(complaint)
    return jsonify(id=complaint["id"], status=complaint["status"]), 201


@app.get("/api/complaints")
def list_complaints():
    with LOCK:
        rows = [with_duplicates(c) for c in COMPLAINTS]
    rows.sort(key=lambda c: (URGENCY_RANK[c["urgency"]], c["created"]), reverse=False)
    return jsonify(rows)


@app.get("/api/complaints/<int:cid>")
def get_complaint(cid):
    with LOCK:
        for c in COMPLAINTS:
            if c["id"] == cid:
                return jsonify(c)
    return jsonify(error="not found"), 404


@app.post("/api/complaints/<int:cid>/status")
def update_complaint(cid):
    """Officer actions: change status, add a note the citizen will hear, assign a team."""
    data = request.get_json(silent=True) or {}
    status = data.get("status")
    note = data.get("note")
    assigned = data.get("assigned_to")
    if status is not None and status not in STATUSES:
        return jsonify(error="status must be one of " + ", ".join(STATUSES)), 400
    if status is None and note is None and assigned is None:
        return jsonify(error="send a status, a note or assigned_to"), 400
    with LOCK:
        for c in COMPLAINTS:
            if c["id"] == cid:
                if status is not None:
                    c["status"] = status
                if note is not None:
                    c["note"] = str(note).strip()[:300]
                if assigned is not None:
                    c["assigned_to"] = str(assigned).strip()[:80]
                c["updated"] = now_iso()
                return jsonify(id=cid, status=c["status"], note=c["note"], assigned_to=c["assigned_to"])
    return jsonify(error="not found"), 404


seed()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 3000)))
