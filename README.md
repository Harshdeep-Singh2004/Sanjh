# Sanjh (साँझ) — Cloud-Backed Winter Commute Safety Companion

> **Built for Amazon Winter Hacks 2026** *(Bharat Builds Tour by WeMakeDevs & AWS Builder Center)*

- **Live Web App (AWS Amplify Hosting):** https://main.d484azkd6ignu.amplifyapp.com
- **Interactive Judge Demo Studio:** https://main.d484azkd6ignu.amplifyapp.com/demo

---

## 1. The Problem: Why Phone-Only Safety Apps Fail in Winter

In North Indian winter commutes, four real-world conditions break traditional safety apps at the exact moment a traveler needs help:

1. **Early Winter Sunsets (~5:20 PM IST)** — Darkness hits during peak evening commutes.
2. **Dense Highway Fog (<150m–200m visibility)** — Vehicles crawl slowly on-route, causing false alarms in naive speed-based trackers, while real off-route stops go unnoticed.
3. **Rural Cellular Dead Zones** — Signal drops along inter-city highways.
4. **Cold-Induced Battery Drops** — Lithium-ion batteries plummet below 15% and shut down abruptly in near-freezing weather.

**Distributed-systems flaw:** Standard safety apps run their monitoring timers **on the user's phone**. When the phone loses signal or powers off, the safety timer dies with it.

---

## 2. The Solution: Move the Safety State Machine to the Cloud

**Sanjh** moves the dead-man's switch off the phone and into **AWS Step Functions (`waitForTaskToken`)**.

- Every heartbeat from `/ride` sends `SendTaskSuccess` to reset the cloud timer.
- If the traveler's phone loses signal, closes, or dies past the transport-mode timeout (**10 min** Two-Wheeler/Auto, **15 min** Bus, **25 min** Train), **AWS Step Functions catches `States.Timeout`** and escalates automatically—no phone required.
- Generates a calm 3-line **Emergency Situation Briefing**, finds nearby safe places within **1 km**, emails **2 guardians** via **Amazon SNS**, and updates the **zero-login `/watch/:tripId` dashboard**.

---

## 3. Architecture Diagram

```mermaid
flowchart LR
    T["Traveler Phone (/ride)<br/>React + Leaflet + Offline Queue"] -->|HTTPS JSON| API["AWS Lambda (sanjh-api)<br/>Function URL + CORS"]
    G["Guardian Browser (/watch/:tripId)<br/>Zero-Login Live Map"] -->|Poll GET /trip/id| API

    API -->|Put / Get / Update TTL| DDB[("Amazon DynamoDB<br/>SanjhTrips")]
    API -->|StartExecution / SendTaskSuccess| SFN["AWS Step Functions<br/>waitForTaskToken Loop"]
    API -->|Weather and Sunset| OM["Open-Meteo API"]
    API -->|1 km Safe Places| GEO["Geoapify Places API<br/>Offline JSON Fallback"]

    SFN -->|WaitForHeartbeat| ST["Lambda: store_token.py"]
    SFN -->|Timeout / Low Battery / SOS| ESC["Lambda: escalation.py<br/>Groq llama-3.1-8b-instant / Bedrock Ready"]
    ESC -->|Save Briefing and Shelters| DDB
    ESC -->|Publish Alert| SNS["Amazon SNS<br/>SanjhAlerts to 2 Guardians"]
```

---

## 4. Key Features

| Feature | How It Helps |
| :--- | :--- |
| **Cloud Dead-Zone Escalation** | AWS Step Functions `waitForTaskToken` escalates automatically if the phone goes silent (10m Two-Wheeler, 15m Bus, 25m Train). |
| **Pre-Trip Sunset & Fog Risk** | Compares AM/PM ETA against local sunset and live visibility (`Clear Daylight`, `Reaching After Sunset`, `Dense Fog Risk`). |
| **Fog-Crawl vs. Off-Route** | Slow on-route travel in `<200m` fog calmly sets `Delayed by Dense Fog` (no false alarm). Straying off-route in fog or stopping off-path triggers a **60s Safety Check** that auto-alerts if unanswered. |
| **Cold Battery Pre-Alert** | Live battery `levelchange` tracking triggers an immediate guardian briefing when post-dusk battery drops `<15%` before shutdown (with `task_token` race-safe SNS fallback). |
| **3-Second Silent Hold & Stealth OLED** | Zero loud sirens or flashing strobes. Hold the center ring—or anywhere on the pure `#000000` Stealth OLED screen—for 3 seconds to alert silently. |
| **1 km Safe Places + Emergency Calls** | Finds up to 5 nearest hospitals, police/fire stations, fuel pumps, pharmacies, shops, cafes, hotels, and transit hubs within **1 km** (2.5 km + offline JSON backup), with `112` / `108` / `101` call & walking links. |
| **Zero-Login Guardian Dashboard** | Guardians open `/watch/:tripId` with no login—viewing live trail, AI briefing, telemetry, nearby safe places, and a dashed **Guardian → Traveler** path. |
| **Interactive `/demo` Studio** | Dedicated `/demo` remote controller generating synced `/demo_ride/:tripId` and `/demo_guardian/:tripId` URLs with live Start/Dest/Guardian pins, simulated AM/PM time + duration, off-route radius, fog, battery, and ping interval controls. |

---

## 5. AWS Services & External Credits

- **AWS Amplify Hosting** — HTTPS static hosting for the React/Vite frontend (`frontend/`).
- **AWS Lambda (Python 3.12)** — `sanjh-api` (Function URL), `sanjh-store-token` (`waitForTaskToken` race-safe callback), `sanjh-escalation` (briefing + SNS formatting).
- **AWS Step Functions** — Standard workflow (`infra/state_machine.json`) with `WaitForHeartbeat`, `States.Timeout` catch, and native `sns:publish`.
- **Amazon DynamoDB** — Single-table `SanjhTrips` with 24-hour TTL (`expires_at`).
- **Amazon SNS** — `SanjhAlerts` topic delivering simultaneous alerts to 2 guardians.
- **Amazon Bedrock & Groq (`llama-3.1-8b-instant`)** — `backend/escalation.py` is built for Amazon Bedrock `converse()` (`amazon.nova-micro-v1:0`), and currently runs **Groq (`llama-3.1-8b-instant`)** at runtime because this hackathon AWS account is still under AWS's new-account verification, which temporarily restricts Bedrock model access (plus a deterministic 3-line fallback).
- **AWS IAM** — Least-privilege execution roles (`infra/iam-policy-notes.md`).
- **External APIs & Attribution:**
  - Weather & Dusk: [Open-Meteo Weather API](https://open-meteo.com/)
  - Places & Map Data: **© Geoapify | © OpenStreetMap contributors** (Nominatim + Leaflet)

---

## 6. Local Setup & Running Tests

### Backend Unit Tests (`pytest` + `moto`)
```bash
python -m pip install pytest "moto[dynamodb,stepfunctions,sns]" boto3
python -m pytest -v
```
All **11/11** unit tests in `tests/test_sanjh.py` pass (covering fog-crawl disambiguation, off-route check-in, cold battery cliff, 3s silent hold, `store_token.py` completion guard, expired token handling, Geoapify `lon,lat` params + fallback, dynamic route corridors, and 2-guardian access).

### Frontend Local Dev
```bash
cd frontend
npm install
cp ../.env.example .env   # set VITE_API_BASE_URL
npm run dev
```

---

## 7. AI Tools Used (Winter Hacks Disclosure)

In accordance with Amazon Winter Hacks submission guidelines, AI coding assistance was used during development:
- **Google Antigravity** & **Gemini** — used for architecture scaffolding, Python/React implementation, `pytest`/`moto` test generation, and AWS deployment scripting.
- **Groq (`llama-3.1-8b-instant`)** — used at runtime for generating the calm 3-line Emergency Situation Briefing while AWS new-account verification completes for Amazon Bedrock.

All code, cloud deployments, and tests were reviewed and verified by the author.
