"""Understands a spoken civic complaint.

Default engine: built-in keyword rules for Hindi (Devanagari + Hinglish) and English.
It needs no API key. If ANTHROPIC_API_KEY is set, an LLM refines the result and the
rules stay as the fallback, so the app never depends on a paid service to start.
"""
import json
import os
import re
import urllib.request

CATEGORIES = {
    "road": {
        "dept": "Roads Department", "dept_hi": "सड़क विभाग",
        "label_en": "Road hazard (pothole)", "label_hi": "सड़क की समस्या (गड्ढा)",
        "words": ["pothole", "road", "sadak", "gadda", "gaddha", "speed breaker", "crack",
                  "गड्ढा", "गड्ढे", "गढ्ढा", "सड़क", "सडक", "रोड", "टूटी"],
    },
    "streetlight": {
        "dept": "Electricity Department", "dept_hi": "बिजली विभाग",
        "label_en": "Streetlight not working", "label_hi": "स्ट्रीटलाइट खराब है",
        "words": ["streetlight", "street light", "light", "lamp", "batti", "bijli", "khamba",
                  "andhera", "बत्ती", "लाइट", "स्ट्रीट", "खंभा", "खम्भा", "अंधेरा", "बिजली"],
    },
    "garbage": {
        "dept": "Sanitation Department", "dept_hi": "सफाई विभाग",
        "label_en": "Garbage not collected", "label_hi": "कचरा जमा है",
        "words": ["garbage", "trash", "waste", "dustbin", "kachra", "kooda", "gandagi", "smell",
                  "कचरा", "कूड़ा", "गंदगी", "बदबू", "डस्टबिन"],
    },
    "water": {
        "dept": "Water Supply Department", "dept_hi": "जल विभाग",
        "label_en": "Water or drain problem", "label_hi": "पानी या नाली की समस्या",
        "words": ["water", "pani", "leak", "pipeline", "pipe", "tap", "nal", "drain", "nali",
                  "sewage", "पानी", "नल", "लीक", "पाइप", "नाली", "सीवर"],
    },
    "other": {
        "dept": "General Help Desk", "dept_hi": "सामान्य सहायता केंद्र",
        "label_en": "Civic problem", "label_hi": "नागरिक समस्या",
        "words": [],
    },
}

HIGH_WORDS = ["accident", "injur", "danger", "dangerous", "fell", "fall", "died", "death", "school",
              "hospital", "child", "children", "emergency", "urgent", "gir ", "gir gaya", "khatarnak",
              "khatra", "bachche", "bachcha", "दुर्घटना", "एक्सीडेंट", "हादसा", "गिर", "चोट", "खतरा",
              "खतरनाक", "बच्चे", "स्कूल", "अस्पताल", "तुरंत", "जान"]
MEDIUM_WORDS = ["weeks", "week", "month", "overflow", "daily", "many days", "roz", "hafte", "kai din",
                "कई दिन", "रोज", "हफ्ते", "हफ्ता", "महीने", "ओवरफ्लो"]

STOP = {"है", "हैं", "में", "पर", "का", "की", "के", "एक", "बहुत", "बड़ा", "बड़ी", "the", "a", "an",
        "hai", "me", "mein", "pe", "par", "ka", "ki", "ke", "ek", "bahut", "bada", "badi"}

LANDMARK_PATTERNS = [
    (r"(?:near|behind|opposite|beside|next to|in front of)\s+(?:the\s+)?([a-z0-9 ]{3,40}?)"
     r"(?=[.,;!?]|\s+(?:it|and|there|which|that|because|is|has|causing|since)\b|$)", "first"),
    (r"([a-z0-9 ]{3,40}?)\s+(?:ke paas|ke pass|ke peeche|ke samne|ke saamne|ke bagal)", "last1"),
    (r"([\u0900-\u097F ]{2,60}?)\s+(?:के पास|के पीछे|के सामने|के बगल)", "last"),
]


def find_landmark(text):
    low = text.lower()
    for pattern, mode in LANDMARK_PATTERNS:
        m = re.search(pattern, low)
        if not m:
            continue
        words = [w for w in m.group(1).split() if w not in STOP]
        if not words:
            continue
        if mode == "first":
            return " ".join(words[:5])
        return " ".join(words[-1:] if mode == "last1" else words[-2:])
    return ""


def _count(text, words):
    return sum(1 for w in words if w in text)


def build(category, landmark, urgency, confidence, engine):
    c = CATEGORIES[category]
    summary_en = f"{c['label_en']} near {landmark}" if landmark else c["label_en"]
    summary_hi = f"{c['label_hi']}, {landmark} के पास" if landmark else c["label_hi"]
    return {
        "category": category, "department": c["dept"], "department_hi": c["dept_hi"],
        "summary_en": summary_en, "summary_local": summary_hi,
        "urgency": urgency, "landmark": landmark,
        "confidence": round(confidence, 2), "engine": engine,
    }


def classify_rules(text, lang="hi"):
    low = text.lower().strip()
    scores = {k: _count(low, v["words"]) for k, v in CATEGORIES.items() if k != "other"}
    category = max(scores, key=scores.get) if any(scores.values()) else "other"
    hits = scores.get(category, 0)
    landmark = find_landmark(text)
    if _count(low, HIGH_WORDS):
        urgency = "high"
    elif _count(low, MEDIUM_WORDS):
        urgency = "medium"
    else:
        urgency = "low"
    if len(low.split()) < 2:
        confidence = 0.2
    elif category == "other":
        confidence = 0.3
    else:
        confidence = min(0.95, 0.55 + 0.15 * hits + (0.05 if landmark else 0))
    return build(category, landmark, urgency, confidence, "rules")


def llm_enabled():
    return bool(os.environ.get("ANTHROPIC_API_KEY"))


def classify_llm(text):
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        return None
    body = json.dumps({
        "model": os.environ.get("LLM_MODEL", "claude-sonnet-5-5"),
        "max_tokens": 300,
        "system": ("You classify civic complaints from India (Hindi, English or mixed). Reply with JSON "
                   "only: {\"category\": \"road|streetlight|garbage|water|other\", \"urgency\": "
                   "\"low|medium|high\", \"landmark\": \"short place name or empty\", "
                   "\"confidence\": 0-1}. Urgency is high if accidents or danger are mentioned."),
        "messages": [{"role": "user", "content": text}],
    }).encode()
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages", data=body,
        headers={"content-type": "application/json", "x-api-key": key,
                 "anthropic-version": "2023-06-01"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.load(resp)
        raw = "".join(b.get("text", "") for b in data["content"])
        out = json.loads(re.sub(r"```json|```", "", raw).strip())
    except Exception:
        return None
    if out.get("category") not in CATEGORIES or out.get("urgency") not in ("low", "medium", "high"):
        return None
    return out


def classify(text, lang="hi"):
    base = classify_rules(text, lang)
    refined = classify_llm(text)
    if not refined:
        return base
    landmark = (refined.get("landmark") or base["landmark"]).strip()
    try:
        conf = float(refined.get("confidence", base["confidence"]))
    except (TypeError, ValueError):
        conf = base["confidence"]
    return build(refined["category"], landmark, refined["urgency"], conf, "llm")
