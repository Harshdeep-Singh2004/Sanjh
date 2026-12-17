# Project: Sanjh (साँझ) — Cloud-Backed Winter Commute Safety Companion

## 1. What This App Is For & Main Aim (Amazon Winter Hacks, Dec 17–20, 2026)
- **Event:** Winter Hacks (Bharat Builds Tour by WeMakeDevs & AWS Builder Center).
- **Competition criteria to optimize for:** Idea & Impact, Built on AWS, Design & Usability, Execution, and the under-3-minute YouTube Demo Video (judges score strictly what is visible in the video and deployed HTTPS link; no live pitch).
- **Core problem (distributed-systems framing):** Standard safety apps run monitoring timers on the user's phone. In North Indian winter commutes—post-5:20 PM sunsets, <150m dense highway fog, rural cellular dead zones, and cold-induced lithium-ion battery drops—client-side timers die right when the device fails.
- **Core thesis:** Move the safety state machine off the phone and into **AWS Step Functions (`waitForTaskToken`)**. Even if the traveler's phone loses signal or powers off, the cloud keeps watching, invokes **Amazon Bedrock** to synthesize a calm 3-line emergency briefing, finds nearby 24/7 safe havens, and alerts **2 guardians** via **Amazon SNS** while also rendering the briefing directly on the zero-login tracking dashboard.
- **Demo corridor:** Rupnagar (IIT Ropar) → Sirhind → Patiala, while live shelter lookup works anywhere in India via Geoapify Places API with a local JSON offline backup.
- **User experience goal:** A cold-testing judge on desktop Chrome, Safari, or iOS must be able to click one preset button on `/` and see the full end-to-end flow without typing coordinates, logging in, or confirming an email inbox.
- **Developer AWS context:** I am new to AWS console setup and deployment. Whenever AWS Console clicks, IAM policies, or CLI credentials are required, give short, exact step-by-step instructions and wait for my confirmation before proceeding.

## 2. Complete Functional Scope

### MUST BUILD
1. **2 Guardians (Primary + Secondary/Nearby):**
   - DynamoDB stores a `guardians` array of up to 2 contacts (`slot: 1` parent/family, required; `slot: 2` friend/hostel contact/nearby relative, optional). Saved in `localStorage` for repeat rides.
   - `/ride` shows two side-by-side **WhatsApp Share** buttons (`https://wa.me/?text=...`) carrying the `/watch/:tripId` link.
   - Both guardians receive SNS email alerts when subscribed to the topic, both names appear in the `/watch/:tripId` "Alerted" badge, and either guardian can close the trip via `Confirm Safe Arrival`.
2. **Transport Mode Adaptation:**
   - Selector on `/` for `two_wheeler` (Two-Wheeler / Auto / Cab), `bus`, and `train`.
   - Adjusts corridor deviation logic, bus-stop dwell tolerance, and Step Functions dead-zone timeouts: `600s` (`two_wheeler`), `900s` (`bus`), `1500s` (`train`) in live mode; `120s` in demo presets; `20s–30s` when `TEST_MODE=true`.
3. **Fog-Crawl vs. Off-Route Disambiguation:**
   - Cross-checks GPS speed and corridor distance against **Open-Meteo** visibility (`<200m` = dense fog) and daily `sunset` (`Asia/Kolkata`).
   - Slow on-route movement in dense fog sets `FOG_DELAY` calmly (updated ETA, no false alarm). Unexpected off-route stop in low visibility sets `CHECK_IN_ARMED` (60s check-in prompt on `/ride`).
4. **Cold Battery Cliff Pre-Alert:**
   - Reads `navigator.getBattery()` where available (e.g., Android Chrome).
   - Also provides an explicit manual **`Simulate Cold Battery Drop (<15%)`** button on `/ride` so judges on iOS Safari, Firefox, or desktop browsers can trigger the alert directly.
   - Post-dusk drop below `15%` triggers `LOW_BATTERY_ALERT` → Bedrock briefing → SNS email before shutdown.
5. **Cloud Dead-Zone Escalation (`waitForTaskToken` Callback Loop):**
   - `WaitForHeartbeat` invokes `store_token.py` via `arn:aws:states:::lambda:invoke.waitForTaskToken` with `TimeoutSecondsPath: "$.timeout_seconds"`.
   - Normal heartbeats call `sfn.send_task_success({"event": "HEARTBEAT"})`, looping back in `CheckHeartbeatEvent` to issue a fresh token and reset the timer.
   - Silence past `timeout_seconds` catches `States.Timeout` → `DeadZoneTimeout` → `EscalateWithBedrock` → `NotifyGuardian` (`sns:publish`).
   - `LOW_BATTERY` and `SILENT_ESCALATION` also route directly to `EscalateWithBedrock`.
6. **Amazon Bedrock Emergency Situation Briefing:**
   - Calls Bedrock `converse()` using `BEDROCK_REGION` and `BEDROCK_MODEL_ID` to generate a calm, fact-only 3-line briefing covering: trigger reason, last coordinates, speed, route deviation, visibility, battery %, drop rate (`%/min`), the 2 nearest 24/7 safe havens (name, category, distance, address), and the `/watch/:tripId` link.
   - Includes a deterministic 3-line fallback string if Bedrock fails or throttles.
   - Persists `briefing` and `shared_shelters` on the `SanjhTrips` DynamoDB record so `/watch/:tripId` displays them immediately without requiring inbox access.
7. **Automatic Live + Offline Safe Shelter Lookup:**
   - Backend `shelters.py` queries **Geoapify Places API** (`categories=service.police,healthcare,service.vehicle.fuel`, `filter=circle:lon,lat,3000`, `bias=proximity:lon,lat` — **longitude FIRST**).
   - Falls back to bundled `backend/data/shelters_ropar_patiala.json` if `GEOAPIFY_API_KEY` is missing, times out, or returns zero results.
   - Frontend bundles `frontend/src/data/shelters_ropar_patiala.json` so `Find Safe House` still works offline using GPS + local Haversine sorting.
   - The exact same nearest 2–3 shelters are shown on both `/ride` and `/watch/:tripId`, with keyless Google Maps walking links (`https://www.google.com/maps/dir/?api=1&destination=LAT,LON&travelmode=walking`).
   - Tapping `Navigate Now` sends `safe_house_target` via `POST /trip/heartbeat` so guardians see which shelter the traveler is heading toward.
8. **Stealth Low-Power Ride Mode (`/ride`):**
   - Pure-black `#000000` OLED dimmer view that keeps the tab open via Screen Wake Lock API (`navigator.wakeLock.request('screen')`) when supported.
   - Uses pointer events (`onPointerDown`, `onPointerUp`, `onPointerCancel`, `onPointerLeave`) for a 3-second hold that silently sends `SILENT_ESCALATION` (works on both touchscreens and desktop mouse clicks). Gives a short `navigator.vibrate()` pulse where supported plus a faint opacity-flicker cue. Double-tap exits back to full controls.
9. **Direct Emergency Row on `/ride`:**
   - `Find Safe House` button + `Call 112` (`tel:112`) link + `I've Reached Safely` button.
   - Offline ping queue stores GPS heartbeats in `localStorage` when `!navigator.onLine` and flushes them in timestamp order on reconnect.
10. **Zero-Login Guardian Dashboard (`/watch/:tripId`):**
    - Polls `GET /trip/{id}` and shows: color-coded plain-language status banner, Bedrock Emergency Situation Briefing card + "Alerted" 2-guardian badge, dark Leaflet/OpenStreetMap map (trail, live dot, `shared_shelters`, `safe_house_target`), 2×2 telemetry grid (`Battery`, `Last Ping`, `Visibility`, `ETA`), `Call Traveler` (`tel:`), `Call Other Guardian` (`tel:`), `Navigate to Last Pin`, and `Confirm Safe Arrival`.
11. **3 One-Click Demo Presets on `/`:**
    - `Dense Fog Crawl (120m vis)`
    - `Rural Dead-Zone Timeout`
    - `4°C Battery Cliff`
    - Clicking any preset creates a real trip using Rupnagar–Sirhind–Patiala data and routes straight into `/ride`.

### EXPLICIT EXCLUSIONS (DO NOT BUILD)
- NO loud siren or bright flashing strobe button.
- NO ephemeral community hazard pins.
- NO runtime calls to public Overpass API or OSRM.
- NO login/signup screens for travelers or guardians.
- NO `requests` package in backend (use Python stdlib `urllib.request`).
- NO API keys, AWS secrets, or `GEOAPIFY_API_KEY` inside `frontend/`.

## 3. Approved Stack, Services & Libraries
- **Frontend (`frontend/`):** React, Vite, Tailwind CSS, `react-router-dom`, `lucide-react`, `leaflet`, `react-leaflet` with OpenStreetMap tiles (MUST display `© Geoapify | © OpenStreetMap contributors` attribution). Hosted over HTTPS on **AWS Amplify Hosting**.
- **Backend (`backend/`):** Python 3.12 on **AWS Lambda** (exposed via Lambda Function URL with CORS). Uses pre-installed `boto3` + Python stdlib (`urllib.request`, `urllib.parse`, `json`, `math`, `os`, `time`, `uuid`).
- **AWS Infrastructure (`infra/`):**
  - **AWS Step Functions** (Standard Workflow, `waitForTaskToken` callback loop, `States.Timeout` catch, native `sns:publish`).
  - **Amazon DynamoDB** (single table `SanjhTrips`, partition key `trip_id` String, TTL enabled on `expires_at` Number).
  - **Amazon Bedrock** (`bedrock-runtime` `converse()` API; configurable `BEDROCK_REGION` and `BEDROCK_MODEL_ID` — test `us-east-1` with `amazon.nova-micro-v1:0` or `ap-south-1` with `apac.amazon.nova-micro-v1:0` / `amazon.nova-micro-v1:0` before finalizing).
  - **Amazon SNS** (single topic `SanjhAlerts` with email subscriptions for both guardians).
- **External Free APIs:**
  - **Open-Meteo Weather API:** `https://api.open-meteo.com/v1/forecast?latitude=...&longitude=...&current=visibility,is_day&daily=sunset&timezone=Asia/Kolkata` (note: rely on `daily.sunset` and `current.visibility`; avoid hourly block timestamps in `Asia/Kolkata` due to fractional-offset stamping issues).
  - **Geoapify Places API:** `https://api.geoapify.com/v2/places` (keyed via Lambda env var `GEOAPIFY_API_KEY`).
  - **Google Maps Universal Deep Link:** `https://www.google.com/maps/dir/?api=1&destination=LAT,LON&travelmode=walking` (keyless).
- **Testing (`tests/`):** `pytest`, `moto[dynamodb,stepfunctions,sns]`, and `unittest.mock.patch` (mock `urllib.request.urlopen`, Bedrock, and Step Functions).

## 4. Credential & Security Gate Protocol (STOP AND ASK FIRST)
- **STOP and ask me explicitly** whenever a step needs: AWS CLI credentials/account ID, region confirmation, Bedrock model access confirmation, guardian email addresses, `GEOAPIFY_API_KEY`, SNS topic ARN, deployed Lambda/Amplify URLs, or approval to create cloud resources.
- Ask for ONE small batch of items at a time, explaining in 1 line where to find each item in the console/dashboard.
- **Never** invent placeholder/fake credentials and pretend a live deployment succeeded.
- **Never** print secret keys into code files, README, logs, or commits. Store backend secrets in an ignored local `.env.backend` (for reference/scripts) and Lambda environment variables; put ONLY public `VITE_API_BASE_URL` in `frontend/.env`.
- Update `.gitignore` BEFORE any first commit.

## 5. Folder Layout & Coding Standards
- `backend/`: `lambda_function.py`, `store_token.py`, `escalation.py`, `shelters.py`, `weather.py`, `corridor.py`, `data/shelters_ropar_patiala.json`
- `frontend/`: Vite + React app (`/`, `/ride`, `/watch/:tripId`), `src/data/shelters_ropar_patiala.json`, `src/lib/api.js`, `src/lib/offlineQueue.js`, `src/lib/offlineShelters.js`, `src/components/`
- `infra/`: `state_machine.json`, `iam-policy-notes.md`, deployment template/scripts (no hardcoded secrets)
- `tests/`: `test_sanjh.py`
- **Code style:** Clean modular functions, concise comments, atomic conventional commits (`chore:`, `feat:`, `test:`, `fix:`, `docs:`).
- **Required edge-case guards:**
  1. `store_token.py` reads `SanjhTrips.status` BEFORE saving `task_token`; if `COMPLETED`, immediately calls `sfn.send_task_success({"event": "COMPLETED"})`.
  2. `send_task_success()` catches invalid/expired task token errors gracefully so late offline pings do not crash Lambda.
  3. Geoapify `filter=circle:` and `bias=proximity:` pass **longitude first** (`lon,lat`).
  4. `sns_subject` must be UTF-8 text with zero line breaks or control characters and **strictly under 100 characters** (`" ".join(s.split())[:95]`).
  5. `GET /trip/{id}` must NOT leak internal `task_token` or `execution_arn` fields.
  6. Never report tests or deployments as passing unless you ran the actual command and saw the output.
