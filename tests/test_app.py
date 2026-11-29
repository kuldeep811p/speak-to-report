import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.pop("ANTHROPIC_API_KEY", None)  # tests must pass with no key

from app import app  # noqa: E402
from classifier import classify_rules, find_landmark  # noqa: E402


class ClassifierTests(unittest.TestCase):
    def test_english_pothole_is_high_urgency(self):
        r = classify_rules("There is a huge pothole near the main market temple. It's causing accidents.")
        self.assertEqual(r["category"], "road")
        self.assertEqual(r["urgency"], "high")
        self.assertEqual(r["landmark"], "main market temple")
        self.assertEqual(r["department"], "Roads Department")

    def test_hindi_streetlight(self):
        r = classify_rules("बस स्टॉप के पास की बत्ती दो हफ्ते से खराब है")
        self.assertEqual(r["category"], "streetlight")
        self.assertEqual(r["urgency"], "medium")

    def test_hinglish_landmark_and_category(self):
        text = "road pe bada gadda hai, mandir ke paas"
        self.assertEqual(find_landmark(text), "mandir")
        self.assertEqual(classify_rules(text)["category"], "road")

    def test_hinglish_landmark_skips_verbs(self):
        self.assertEqual(find_landmark("bijli ka khamba gir gaya hai school ke paas"), "school")

    def test_garbage_and_water(self):
        self.assertEqual(classify_rules("कचरा कई दिनों से नहीं उठा")["category"], "garbage")
        self.assertEqual(classify_rules("Water pipeline is leaking")["category"], "water")

    def test_unclear_text_has_low_confidence(self):
        self.assertLess(classify_rules("hello")["confidence"], 0.5)
        self.assertEqual(classify_rules("something is wrong here today")["category"], "other")


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def test_pages_load(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        self.assertEqual(self.client.get("/officer").status_code, 200)
        self.assertTrue(self.client.get("/api/health").get_json()["ok"])

    def test_starts_without_any_key(self):
        self.assertFalse(self.client.get("/api/config").get_json()["ai_enabled"])

    def test_seed_data_is_present(self):
        rows = self.client.get("/api/complaints").get_json()
        self.assertGreaterEqual(len(rows), 8)
        self.assertEqual(rows[0]["urgency"], "high")  # high urgency first

    def test_report_then_check_status(self):
        text = "There is a huge pothole near the main market temple. It's causing accidents."
        info = self.client.post("/api/classify", json={"text": text, "lang": "en"}).get_json()
        created = self.client.post("/api/complaints", json={
            "text": text, "lang": "en", "category": info["category"], "urgency": info["urgency"],
            "lat": 23.26, "lng": 77.41}).get_json()
        cid = created["id"]
        self.assertEqual(self.client.get(f"/api/complaints/{cid}").get_json()["status"], "New")
        self.client.post(f"/api/complaints/{cid}/status", json={"status": "Resolved"})
        self.assertEqual(self.client.get(f"/api/complaints/{cid}").get_json()["status"], "Resolved")

    def test_officer_can_add_note_and_assign(self):
        r = self.client.post("/api/complaints/1043/status", json={"note": "Crew arrives tomorrow", "assigned_to": "Team A"})
        self.assertEqual(r.status_code, 200)
        c = self.client.get("/api/complaints/1043").get_json()
        self.assertEqual(c["note"], "Crew arrives tomorrow")
        self.assertEqual(c["assigned_to"], "Team A")
        self.assertEqual(self.client.post("/api/complaints/1043/status", json={}).status_code, 400)

    def test_gps_accuracy_is_stored(self):
        cid = self.client.post("/api/complaints", json={
            "text": "pothole near temple", "category": "road", "urgency": "low",
            "lat": 23.5, "lng": 77.6, "accuracy": 12.5}).get_json()["id"]
        self.assertEqual(self.client.get(f"/api/complaints/{cid}").get_json()["accuracy"], 12.5)

    def test_approximate_location_is_not_pinned(self):
        cid = self.client.post("/api/complaints", json={
            "text": "pothole near bus stand", "category": "road", "urgency": "low", "landmark": "bus stand",
            "lat": 23.2599, "lng": 77.4126, "accuracy": 200000}).get_json()["id"]
        c = self.client.get(f"/api/complaints/{cid}").get_json()
        self.assertIsNone(c["lat"])
        self.assertEqual(c["location_quality"], "approximate")
        self.assertEqual(c["landmark"], "bus stand")

    def test_duplicates_within_100_metres_are_counted(self):
        for _ in range(2):
            self.client.post("/api/complaints", json={
                "text": "pothole near temple", "category": "road", "urgency": "low", "lat": 23.30, "lng": 77.50})
        rows = self.client.get("/api/complaints").get_json()
        near = [c for c in rows if c["lat"] == 23.30]
        self.assertTrue(all(c["duplicates"] >= 1 for c in near))

    def test_bad_input_is_rejected(self):
        self.assertEqual(self.client.post("/api/classify", json={}).status_code, 400)
        self.assertEqual(self.client.post("/api/complaints", json={"text": "x", "category": "nope"}).status_code, 400)
        self.assertEqual(self.client.post("/api/complaints/1040/status", json={"status": "Done"}).status_code, 400)
        self.assertEqual(self.client.get("/api/complaints/99999").status_code, 404)


if __name__ == "__main__":
    unittest.main()
