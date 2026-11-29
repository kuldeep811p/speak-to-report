# Speak-to-Report

A voice-first civic grievance tool for India. A citizen presses one button and speaks a complaint
(for example, a pothole near a market temple). The app understands it, reads the summary back,
files the complaint with the right department, and speaks a complaint ID. The citizen can later
ask by voice what happened to the complaint. Built by Team Dhwani for Build for Bharat, Round 2.

Theme: Public infrastructure and civic services.

## Run it

You need Docker. One command:

```bash
docker compose up --build
```

Then open:

- Citizen app: http://localhost:3000
- Officer dashboard: http://localhost:3000/officer

No API keys and no `.env` file are needed. The app starts and shows its main screen without them.

Without Docker (Python 3.10+):

```bash
pip install -r requirements.txt
python app.py
```

## Try the core flow

1. Open http://localhost:3000 in Chrome or Edge and allow the microphone.
2. Pick Hindi or English, press the big microphone button, and say a complaint, for example:
   "There is a huge pothole near the main market temple. It's causing accidents."
3. The app shows the transcript, category, urgency and department, then reads the summary back.
4. Say "yes" (or tap Yes). The app speaks a complaint ID.
5. Open the officer dashboard to see the new complaint on the table and map. Change its status.
6. Back in the citizen app, press "Check my complaint" to hear the new status.

No microphone? Use the "Try a sample" buttons or the typed box. Every step also works with the
Yes/No buttons and typing, so the demo never depends on the microphone.

## How it works

- Speech in and out: the browser's built-in speech recognition and speech synthesis
  (hi-IN and en-IN). No key is needed.
- Understanding: built-in rules for Hindi (Devanagari and Hinglish) and English find the category
  (road, streetlight, garbage, water, other), urgency, and landmark. Accidents, schools, hospitals
  and danger words make a complaint high urgency.
- Optional AI upgrade: if `ANTHROPIC_API_KEY` is set (see `.env.example`), a model refines the
  category, urgency and landmark. If the key is missing or the call fails, the rules are used.
- Routing: a fixed table maps each category to a department.
- Location: phone GPS, with the spoken landmark as backup.
- Officer page: table, filters and map, plus real actions: Start work, Mark resolved, Reopen,
  assign a team, and write a note. The citizen hears the note when they check their complaint.
  A note shows when similar complaints are within 100 metres. Eight sample complaints are pre-loaded.
- Data is kept in memory, so it resets when the app restarts. There is no login.

## Location

The app asks the browser for the real GPS location when the page opens and again for each report,
and shows "Location found (±N m)" on screen. Each complaint stores the coordinates, and the officer
page links to the exact spot in Maps. If location is blocked or unavailable, the app asks the user
to say a landmark instead.

For location to work:

- Open the app at `http://localhost:3000` on the same computer, or over HTTPS. Browsers block
  location on plain `http://` addresses such as `http://192.168.x.x:3000` from a phone.
- Click Allow when the browser asks. On Windows, also turn on Settings > Privacy > Location.
- Laptops without GPS estimate location from Wi-Fi or the internet connection, so accuracy can be
  hundreds of metres or even 100+ km. If the browser reports a guess wider than 1 km, the app says the
  location is approximate, asks for a landmark, and the officer page shows "Approximate only" instead of
  pinning a wrong place. Phones are much more accurate.
- Sample complaints use fixed example coordinates around Bhopal.

## Languages

Hindi and English are built and tested. The language picker lists nine more Indian languages marked
"Coming soon". Adding one means adding its recognition code, its spoken phrases in `static/app.js`,
and its keywords in `classifier.py`.

## Tests

```bash
python -m unittest discover -s tests -v
```

## Dependencies and risks

| Dependency | Used for | If it gets costly or stops working |
|---|---|---|
| Browser speech recognition (Chrome, Edge) | Listening | Typed box and sample buttons still work; a paid speech service can be swapped in later |
| Browser speech synthesis | Speaking | Every message is also shown as text |
| Optional AI model (API key) | Better understanding | Built-in rules take over automatically |
| OpenStreetMap tiles and Leaflet (officer map) | Map | The table and filters still work offline |

## Known limits

- The language is chosen with the picker; automatic language detection is planned.
- Keyword rules miss unusual wording; the optional AI model improves this.
- Speech recognition accuracy depends on the browser, noise and accent.
- No login in this prototype: anyone who can open the app can also open the officer page at /officer. Officer login and roles are planned.
- Complaint data is kept in memory and resets when the app restarts. A database is planned.
- Complaint IDs are sequential, and the status check works for any ID. Random IDs are planned.
- Prototype only: not connected to any government system.

## Project layout

```
app.py              Flask server and API
classifier.py       Rules and optional AI for understanding complaints
templates/          Citizen page and officer page
static/             app.js (voice flow), officer.js, style.css
tests/              Unit and API tests
Dockerfile, docker-compose.yml, requirements.txt, .env.example
```
