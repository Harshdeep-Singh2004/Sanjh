"""Emergency situation briefing (Bedrock converse / Groq fallback) and DynamoDB persistence."""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from decimal import Decimal
from typing import Any

import boto3

from backend.shelters import find_nearest_shelters

GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions"

HUMAN_TRIGGER_LABELS = {
    "DEAD_ZONE_TIMEOUT": "No Signal / Phone Unreachable",
    "LOW_BATTERY": "Phone Battery Critically Low (<15%)",
    "SILENT_ESCALATION": "Silent Emergency Alert Triggered",
}


def format_trigger_label(trigger_reason: str) -> str:
    return HUMAN_TRIGGER_LABELS.get(trigger_reason, trigger_reason.replace("_", " ").title())


def reverse_geocode_landmark(lat: float, lon: float, timeout: float = 2.5) -> str:
    """Resolve coordinates to a readable nearby landmark/street using Nominatim."""
    url = f"https://nominatim.openstreetmap.org/reverse?format=json&lat={lat:.5f}&lon={lon:.5f}"
    req = urllib.request.Request(
        url,
        headers={"Accept": "application/json", "User-Agent": "Sanjh-Safety-Backend/1.0"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        display = str(data.get("display_name") or "").strip()
        if display:
            parts = [p.strip() for p in display.split(",") if p.strip()]
            return ", ".join(parts[:3])
    except (urllib.error.URLError, TimeoutError, ValueError, OSError):
        pass
    return f"{lat:.4f}, {lon:.4f}"


def sanitize_sns_subject(raw_subject: str) -> str:
    """Return UTF-8 single-line SNS subject strictly under 100 characters."""
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", raw_subject)
    collapsed = " ".join(cleaned.split())
    return collapsed[:95] if collapsed else "Sanjh Safety Alert"


def _to_dynamodb(value: Any) -> Any:
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: _to_dynamodb(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_to_dynamodb(v) for v in value]
    return value


def _from_dynamodb(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    if isinstance(value, dict):
        return {k: _from_dynamodb(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_from_dynamodb(v) for v in value]
    return value


def build_deterministic_briefing(
    *,
    trigger_reason: str,
    lat: float,
    lon: float,
    speed_kmh: float,
    deviation_m: float,
    visibility_m: float,
    battery_pct: float,
    drop_rate_pct_min: float,
    shelters: list[dict[str, Any]],
    watch_url: str,
) -> str:
    """Return a calm, fact-only 3-line fallback briefing."""
    vis_str = f"{visibility_m / 1000:.1f} km" if visibility_m >= 1000 else f"{int(round(visibility_m))}m"
    human_reason = format_trigger_label(trigger_reason)
    line1 = (
        f"Alert ({human_reason}): Last seen at {lat:.4f}, {lon:.4f} "
        f"({speed_kmh:.0f} km/h, {vis_str} visibility, {int(round(battery_pct))}% battery)."
    )
    top2 = shelters[:2]
    if top2:
        haven_parts = [f"{s['name']} ({s['distance_km']} km)" for s in top2]
        line2 = "Nearest 24/7 safe havens: " + " and ".join(haven_parts) + "."
    else:
        line2 = "Nearest 24/7 safe havens: Check live dashboard map for nearby shelters."
    line3 = f"Live dashboard: {watch_url}"
    return "\n".join([line1, line2, line3])


def _build_llm_prompt(context: dict[str, Any]) -> str:
    shelters_text = "; ".join(
        f"{s['name']} ({s['category']}, {s['distance_km']} km, {s['address']})"
        for s in context["shelters"][:2]
    )
    return (
        "Write a calm, fact-only 3-line emergency situation briefing for a traveler's family. "
        "Do not speculate or use alarmist language. Exactly 3 short lines:\n"
        "Line 1: Trigger reason, last coordinates, speed, route deviation, visibility, battery %, drop rate (%/min).\n"
        "Line 2: The 2 nearest 24/7 safe havens (name, category, distance, address).\n"
        "Line 3: Live tracking link.\n\n"
        f"Data:\n"
        f"- Trigger: {context['trigger_reason']}\n"
        f"- Last pin: {context['lat']:.5f}, {context['lon']:.5f}\n"
        f"- Speed: {context['speed_kmh']:.1f} km/h | Off-route: {int(round(context['deviation_m']))} m\n"
        f"- Visibility: {int(round(context['visibility_m']))} m | Battery: {int(round(context['battery_pct']))}% "
        f"(drop {context['drop_rate_pct_min']:.1f}%/min)\n"
        f"- 2 Nearest Safe Havens: {shelters_text}\n"
        f"- Watch URL: {context['watch_url']}\n"
    )


def _call_bedrock_converse(prompt: str) -> str | None:
    region = os.environ.get("BEDROCK_REGION", "us-east-1").strip()
    model_id = os.environ.get("BEDROCK_MODEL_ID", "amazon.nova-micro-v1:0").strip()
    client = boto3.client("bedrock-runtime", region_name=region)
    resp = client.converse(
        modelId=model_id,
        messages=[{"role": "user", "content": [{"text": prompt}]}],
        inferenceConfig={"maxTokens": 240, "temperature": 0.1},
    )
    contents = resp.get("output", {}).get("message", {}).get("content", [])
    text = "".join(part.get("text", "") for part in contents).strip()
    return text or None


def _call_groq_chat(prompt: str, api_key: str) -> str | None:
    model = os.environ.get("GROQ_MODEL", "llama-3.1-8b-instant").strip()
    body = json.dumps(
        {
            "model": model,
            "messages": [
                {
                    "role": "system",
                    "content": "You write calm, factual 3-line safety briefings. Output only the 3 lines.",
                },
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.1,
            "max_tokens": 240,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        GROQ_CHAT_URL,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "Sanjh-Safety-Backend/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5.0) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    choices = data.get("choices") or []
    if not choices:
        return None
    text = (choices[0].get("message") or {}).get("content", "").strip()
    return text or None


def generate_briefing(context: dict[str, Any]) -> str:
    """Generate 3-line briefing via Groq or Bedrock, with deterministic fallback."""
    prompt = _build_llm_prompt(context)
    groq_key = os.environ.get("GROQ_API_KEY", "").strip()
    use_bedrock = os.environ.get("USE_BEDROCK", "").strip().lower() in {"1", "true", "yes"}

    if groq_key and not use_bedrock:
        try:
            text = _call_groq_chat(prompt, groq_key)
            if text:
                return text
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, OSError):
            pass

    try:
        text = _call_bedrock_converse(prompt)
        if text:
            return text
    except Exception:
        pass

    return build_deterministic_briefing(**context)


def escalate_trip(
    trip_id: str,
    trigger_reason: str,
    table_name: str | None = None,
    region_name: str | None = None,
) -> dict[str, Any]:
    """Build briefing + safe havens, persist to DynamoDB, and return SNS payload."""
    tbl_name = table_name or os.environ.get("DYNAMODB_TABLE", "SanjhTrips")
    aws_region = region_name or os.environ.get("AWS_REGION", "ap-south-1")
    dynamodb = boto3.resource("dynamodb", region_name=aws_region)
    table = dynamodb.Table(tbl_name)

    res = table.get_item(Key={"trip_id": trip_id})
    trip = _from_dynamodb(res.get("Item") or {})

    lat = float(trip.get("last_lat") or 30.6350)
    lon = float(trip.get("last_lon") or 76.3840)
    speed_kmh = float(trip.get("speed_kmh") or 0.0)
    deviation_m = float(trip.get("deviation_m") or 0.0)
    visibility_m = float(trip.get("visibility_m") or 150.0)
    battery_pct = float(trip.get("battery_pct") or 12.0)
    drop_rate = float(trip.get("battery_drop_rate") or 0.0)
    app_base = os.environ.get("APP_BASE_URL", "https://sanjh.example.com").rstrip("/")
    watch_url = f"{app_base}/watch/{trip_id}"

    shelters = find_nearest_shelters(lat=lat, lon=lon, limit=3)

    context = {
        "trigger_reason": trigger_reason,
        "lat": lat,
        "lon": lon,
        "speed_kmh": speed_kmh,
        "deviation_m": deviation_m,
        "visibility_m": visibility_m,
        "battery_pct": battery_pct,
        "drop_rate_pct_min": drop_rate,
        "shelters": shelters,
        "watch_url": watch_url,
    }
    briefing = generate_briefing(context)

    new_status = "LOW_BATTERY_ALERT" if trigger_reason == "LOW_BATTERY" else "ESCALATED"
    table.update_item(
        Key={"trip_id": trip_id},
        UpdateExpression=(
            "SET #st = :st, briefing = :br, shared_shelters = :sh, escalation_reason = :rs"
        ),
        ExpressionAttributeNames={"#st": "status"},
        ExpressionAttributeValues=_to_dynamodb(
            {
                ":st": new_status,
                ":br": briefing,
                ":sh": shelters,
                ":rs": trigger_reason,
            }
        ),
    )

    traveler_name = trip.get("traveler_name") or "Traveler"
    human_reason = format_trigger_label(trigger_reason)
    landmark = reverse_geocode_landmark(lat, lon)
    sns_subject = sanitize_sns_subject(
        f"Sanjh Alert: {traveler_name} - {human_reason}"
    )

    haven_lines = "\n".join(
        f"  {idx}. {s['name']} ({s['category'].upper()}, {s['distance_km']} km, {s.get('opening_hours', '24/7')})\n"
        f"     Address: {s['address']}"
        + (f"\n     Phone: {s['phone']}" if s.get("phone") else (f"\n     Emergency: {s['emergency_phone']}" if s.get("emergency_phone") else ""))
        + f"\n     Walk: {s['maps_url']}"
        for idx, s in enumerate(shelters[:2], start=1)
    ) or "  Check live dashboard map for nearby 24/7 safe havens."

    sns_message = (
        f"SANJH SAFETY ALERT — {traveler_name.upper()}\n"
        f"==================================================\n\n"
        f"ALERT REASON : {human_reason}\n"
        f"NEAR LOCATION: {landmark}\n"
        f"COORDINATES  : {lat:.5f}, {lon:.5f}\n"
        f"GOOGLE MAPS  : https://www.google.com/maps?q={lat:.5f},{lon:.5f}\n"
        f"TELEMETRY    : {speed_kmh:.1f} km/h | Visibility {int(round(visibility_m))}m | Battery {int(round(battery_pct))}%\n\n"
        f"SITUATION SUMMARY\n"
        f"-----------------\n"
        f"{briefing}\n\n"
        f"NEAREST SAFE PLACES\n"
        f"-------------------\n"
        f"{haven_lines}\n\n"
        f"LIVE GUARDIAN DASHBOARD (NO LOGIN)\n"
        f"----------------------------------\n"
        f"{watch_url}\n"
    )

    return {
        "trip_id": trip_id,
        "status": new_status,
        "sns_subject": sns_subject,
        "sns_message": sns_message,
        "briefing": briefing,
        "shared_shelters": shelters,
        "watch_url": watch_url,
    }


def lambda_handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """AWS Lambda entrypoint invoked by Step Functions EscalateWithBedrock state."""
    trip_id = str(event.get("trip_id") or "")
    trigger_reason = str(event.get("event") or event.get("reason") or "DEAD_ZONE_TIMEOUT")
    return escalate_trip(trip_id=trip_id, trigger_reason=trigger_reason)
