"""Lambda Function URL API router for Sanjh."""

from __future__ import annotations

import json
import os
import time
import uuid
from decimal import Decimal
from typing import Any

import boto3
from botocore.exceptions import ClientError

from backend.corridor import (
    build_trip_route_config,
    classify_heartbeat,
    compute_battery_drop_rate,
    get_timeout_seconds,
)
from backend.shelters import find_nearest_shelters
from backend.weather import get_weather_context

CORS_HEADERS = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
}

MAX_TRAIL_POINTS = 100
DEFAULT_START_LAT = 30.9686
DEFAULT_START_LON = 76.4733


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


def _json_response(status_code: int, body: dict[str, Any]) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": CORS_HEADERS,
        "body": json.dumps(body, default=str),
    }


def _get_table():
    table_name = os.environ.get("DYNAMODB_TABLE", "SanjhTrips")
    region = os.environ.get("AWS_REGION", "ap-south-1")
    return boto3.resource("dynamodb", region_name=region).Table(table_name)


def _send_task_success_safe(task_token: str | None, payload: dict[str, Any]) -> bool:
    if not task_token:
        return False
    region = os.environ.get("AWS_REGION", "ap-south-1")
    sfn = boto3.client("stepfunctions", region_name=region)
    try:
        sfn.send_task_success(taskToken=task_token, output=json.dumps(payload))
        return True
    except ClientError:
        return False


def _sanitize_guardians(raw_guardians: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_guardians, list):
        return []
    cleaned: list[dict[str, Any]] = []
    for idx, g in enumerate(raw_guardians[:2], start=1):
        if not isinstance(g, dict):
            continue
        name = str(g.get("name") or "").strip()
        phone = str(g.get("phone") or "").strip()
        email = str(g.get("email") or "").strip()
        if not (name or phone or email):
            continue
        cleaned.append(
            {
                "slot": int(g.get("slot") or idx),
                "name": name or f"Guardian {idx}",
                "phone": phone,
                "email": email,
            }
        )
    return cleaned


def handle_trip_start(body: dict[str, Any]) -> dict[str, Any]:
    trip_id = str(body.get("trip_id") or uuid.uuid4().hex[:12])
    mode = str(body.get("mode") or "two_wheeler").strip().lower()
    if mode not in {"two_wheeler", "bus", "train"}:
        mode = "two_wheeler"

    destination = str(body.get("destination") or "Patiala").strip()
    expected_minutes = int(body.get("expected_minutes") or 60)
    demo_preset = body.get("demo_preset")
    demo_preset = str(demo_preset).strip() if demo_preset else None

    guardians = _sanitize_guardians(body.get("guardians"))
    traveler_name = str(body.get("traveler_name") or "Traveler").strip()
    traveler_phone = str(body.get("traveler_phone") or "").strip()

    lat = float(body.get("start_lat") or DEFAULT_START_LAT)
    lon = float(body.get("start_lon") or DEFAULT_START_LON)
    dest_lat = float(body["dest_lat"]) if body.get("dest_lat") is not None else None
    dest_lon = float(body["dest_lon"]) if body.get("dest_lon") is not None else None
    battery_pct = float(body.get("battery_pct") or (14 if demo_preset == "battery_cliff" else 78))

    now_ts = int(time.time())
    raw_demo_timeout = body.get("demo_timeout_seconds")
    if raw_demo_timeout is not None:
        timeout_seconds = max(15, min(3600, int(raw_demo_timeout)))
    else:
        timeout_seconds = get_timeout_seconds(mode, demo_preset=demo_preset)
    weather = get_weather_context(lat=lat, lon=lon, demo_preset=demo_preset)
    shelters = find_nearest_shelters(lat=lat, lon=lon, limit=5)

    item: dict[str, Any] = {
        "trip_id": trip_id,
        "status": "ACTIVE",
        "mode": mode,
        "destination": destination,
        "expected_minutes": expected_minutes,
        "eta_minutes": expected_minutes,
        "demo_preset": demo_preset or "",
        "timeout_seconds": timeout_seconds,
        "traveler_name": traveler_name,
        "traveler_phone": traveler_phone,
        "guardians": guardians,
        "start_lat": lat,
        "start_lon": lon,
        "dest_lat": dest_lat,
        "dest_lon": dest_lon,
        "last_lat": lat,
        "last_lon": lon,
        "speed_kmh": 0.0,
        "deviation_m": 0.0,
        "battery_pct": battery_pct,
        "battery_drop_rate": 0.0,
        "visibility_m": weather["visibility_m"],
        "temperature_c": weather.get("temperature_c"),
        "is_post_dusk": weather["is_post_dusk"],
        "sunset_ist": weather["sunset_ist"],
        "trail": [{"lat": lat, "lon": lon, "ts": now_ts, "speed_kmh": 0.0}],
        "shared_shelters": shelters,
        "safe_house_target": None,
        "briefing": None,
        "status_reason": "Trip started",
        "created_at": now_ts,
        "last_ping_at": now_ts,
        "expires_at": now_ts + 86400,
    }

    table = _get_table()
    table.put_item(Item=_to_dynamodb(item))

    sm_arn = os.environ.get("STATE_MACHINE_ARN", "").strip()
    if sm_arn:
        region = os.environ.get("AWS_REGION", "ap-south-1")
        sfn = boto3.client("stepfunctions", region_name=region)
        exec_resp = sfn.start_execution(
            stateMachineArn=sm_arn,
            name=f"sanjh-{trip_id}-{now_ts}",
            input=json.dumps({"trip_id": trip_id, "timeout_seconds": timeout_seconds}),
        )
        table.update_item(
            Key={"trip_id": trip_id},
            UpdateExpression="SET execution_arn = :ea",
            ExpressionAttributeValues={":ea": exec_resp["executionArn"]},
        )

    return _json_response(
        200,
        {
            "trip_id": trip_id,
            "status": "ACTIVE",
            "mode": mode,
            "timeout_seconds": timeout_seconds,
            "watch_path": f"/watch/{trip_id}",
            "shared_shelters": shelters,
            "weather": weather,
        },
    )


def handle_trip_heartbeat(body: dict[str, Any]) -> dict[str, Any]:
    trip_id = str(body.get("trip_id") or "").strip()
    if not trip_id:
        return _json_response(400, {"error": "trip_id is required"})

    table = _get_table()
    res = table.get_item(Key={"trip_id": trip_id})
    trip = _from_dynamodb(res.get("Item") or {})
    if not trip:
        return _json_response(404, {"error": "Trip not found"})

    if str(trip.get("status", "")).upper() == "COMPLETED":
        return _json_response(200, {"trip_id": trip_id, "status": "COMPLETED", "ignored": True})

    now_ts = int(body.get("timestamp") or time.time())
    lat = float(body.get("lat") if body.get("lat") is not None else trip.get("last_lat", DEFAULT_START_LAT))
    lon = float(body.get("lon") if body.get("lon") is not None else trip.get("last_lon", DEFAULT_START_LON))
    speed_kmh = float(body.get("speed_kmh") if body.get("speed_kmh") is not None else 0.0)
    battery_pct = float(
        body.get("battery_pct") if body.get("battery_pct") is not None else trip.get("battery_pct", 50.0)
    )
    silent_escalation = bool(body.get("silent_escalation", False))
    safe_house_target = body.get("safe_house_target")

    drop_rate = compute_battery_drop_rate(
        prev_pct=trip.get("battery_pct"),
        curr_pct=battery_pct,
        prev_ts=trip.get("last_ping_at"),
        curr_ts=now_ts,
    )

    demo_preset = trip.get("demo_preset") or None
    weather = get_weather_context(
        lat=lat,
        lon=lon,
        demo_preset=demo_preset,
        visibility_override_m=body.get("visibility_override_m"),
        is_post_dusk_override=body.get("is_post_dusk_override"),
    )

    route_waypoints, off_route_threshold_m, skip_corridor_check = build_trip_route_config(trip)
    status, callback_event, reason, deviation_m = classify_heartbeat(
        mode=str(trip.get("mode") or "two_wheeler"),
        lat=lat,
        lon=lon,
        speed_kmh=speed_kmh,
        visibility_m=weather["visibility_m"],
        is_post_dusk=weather["is_post_dusk"],
        battery_pct=battery_pct,
        silent_escalation=silent_escalation,
        off_route_threshold_m=off_route_threshold_m,
        route_waypoints=route_waypoints,
        skip_corridor_check=skip_corridor_check,
    )

    trail = list(trip.get("trail") or [])
    trail.append({"lat": lat, "lon": lon, "ts": now_ts, "speed_kmh": speed_kmh})
    if len(trail) > MAX_TRAIL_POINTS:
        trail = trail[-MAX_TRAIL_POINTS:]

    eta_minutes = int(trip.get("eta_minutes") or trip.get("expected_minutes") or 45)
    if status == "FOG_DELAY":
        eta_minutes = max(eta_minutes, int((trip.get("expected_minutes") or 45) * 1.4))

    shelters = find_nearest_shelters(lat=lat, lon=lon, limit=5)

    update_expr = (
        "SET #st = :st, last_lat = :lat, last_lon = :lon, speed_kmh = :spd, "
        "deviation_m = :dev, battery_pct = :bat, battery_drop_rate = :bdr, "
        "visibility_m = :vis, temperature_c = :tmp, is_post_dusk = :dusk, trail = :trl, "
        "last_ping_at = :ts, eta_minutes = :eta, status_reason = :rsn, "
        "shared_shelters = :sh"
    )
    expr_values: dict[str, Any] = {
        ":st": status,
        ":lat": lat,
        ":lon": lon,
        ":spd": speed_kmh,
        ":dev": deviation_m,
        ":bat": battery_pct,
        ":bdr": drop_rate,
        ":vis": weather["visibility_m"],
        ":tmp": weather.get("temperature_c"),
        ":dusk": weather["is_post_dusk"],
        ":trl": trail,
        ":ts": now_ts,
        ":eta": eta_minutes,
        ":rsn": reason,
        ":sh": shelters,
    }
    if safe_house_target is not None:
        update_expr += ", safe_house_target = :sht"
        expr_values[":sht"] = safe_house_target

    table.update_item(
        Key={"trip_id": trip_id},
        UpdateExpression=update_expr,
        ExpressionAttributeNames={"#st": "status"},
        ExpressionAttributeValues=_to_dynamodb(expr_values),
    )

    timeout_seconds = int(trip.get("timeout_seconds") or 120)
    token_sent = _send_task_success_safe(
        trip.get("task_token"),
        {"event": callback_event, "trip_id": trip_id, "timeout_seconds": timeout_seconds},
    )

    return _json_response(
        200,
        {
            "trip_id": trip_id,
            "status": status,
            "callback_event": callback_event,
            "reason": reason,
            "deviation_m": deviation_m,
            "battery_drop_rate": drop_rate,
            "visibility_m": weather["visibility_m"],
            "temperature_c": weather.get("temperature_c"),
            "is_post_dusk": weather["is_post_dusk"],
            "eta_minutes": eta_minutes,
            "shared_shelters": shelters,
            "task_token_dispatched": token_sent,
        },
    )


def handle_trip_complete(body: dict[str, Any]) -> dict[str, Any]:
    trip_id = str(body.get("trip_id") or "").strip()
    if not trip_id:
        return _json_response(400, {"error": "trip_id is required"})

    table = _get_table()
    res = table.get_item(Key={"trip_id": trip_id})
    trip = _from_dynamodb(res.get("Item") or {})
    if not trip:
        return _json_response(404, {"error": "Trip not found"})

    now_ts = int(time.time())
    completed_by = str(body.get("completed_by") or "traveler").strip()

    table.update_item(
        Key={"trip_id": trip_id},
        UpdateExpression=(
            "SET #st = :st, completed_at = :ca, completed_by = :cb, "
            "status_reason = :rsn REMOVE task_token"
        ),
        ExpressionAttributeNames={"#st": "status"},
        ExpressionAttributeValues={
            ":st": "COMPLETED",
            ":ca": now_ts,
            ":cb": completed_by,
            ":rsn": f"Safe arrival confirmed by {completed_by}",
        },
    )

    _send_task_success_safe(
        trip.get("task_token"),
        {"event": "COMPLETED", "trip_id": trip_id},
    )

    return _json_response(
        200,
        {"trip_id": trip_id, "status": "COMPLETED", "completed_by": completed_by},
    )


def handle_get_trip(trip_id: str) -> dict[str, Any]:
    if not trip_id:
        return _json_response(400, {"error": "trip_id is required"})

    table = _get_table()
    res = table.get_item(Key={"trip_id": trip_id})
    trip = _from_dynamodb(res.get("Item") or {})
    if not trip:
        return _json_response(404, {"error": "Trip not found"})

    # Never leak internal Step Functions tokens or ARNs on public read.
    public_guardians = [
        {
            "slot": g.get("slot"),
            "name": g.get("name"),
            "phone": g.get("phone"),
        }
        for g in (trip.get("guardians") or [])
    ]

    public_view = {
        "trip_id": trip.get("trip_id"),
        "status": trip.get("status"),
        "mode": trip.get("mode"),
        "destination": trip.get("destination"),
        "traveler_name": trip.get("traveler_name"),
        "traveler_phone": trip.get("traveler_phone"),
        "guardians": public_guardians,
        "trail": trip.get("trail") or [],
        "briefing": trip.get("briefing"),
        "shared_shelters": trip.get("shared_shelters") or [],
        "safe_house_target": trip.get("safe_house_target"),
        "last_ping_at": trip.get("last_ping_at"),
        "last_lat": trip.get("last_lat"),
        "last_lon": trip.get("last_lon"),
        "speed_kmh": trip.get("speed_kmh"),
        "battery_pct": trip.get("battery_pct"),
        "battery_drop_rate": trip.get("battery_drop_rate"),
        "visibility_m": trip.get("visibility_m"),
        "temperature_c": trip.get("temperature_c"),
        "is_post_dusk": trip.get("is_post_dusk"),
        "sunset_ist": trip.get("sunset_ist"),
        "eta_minutes": trip.get("eta_minutes"),
        "escalation_reason": trip.get("escalation_reason"),
        "status_reason": trip.get("status_reason"),
        "demo_preset": trip.get("demo_preset"),
        "timeout_seconds": trip.get("timeout_seconds"),
    }
    return _json_response(200, public_view)


def handle_get_safehouses(query_params: dict[str, Any]) -> dict[str, Any]:
    try:
        lat = float(query_params.get("lat"))
        lon = float(query_params.get("lon"))
    except (TypeError, ValueError):
        return _json_response(400, {"error": "Valid lat and lon query parameters are required"})

    shelters = find_nearest_shelters(lat=lat, lon=lon, limit=5)
    trip_id = str(query_params.get("trip_id") or "").strip()
    if trip_id:
        table = _get_table()
        try:
            table.update_item(
                Key={"trip_id": trip_id},
                UpdateExpression="SET shared_shelters = :sh",
                ExpressionAttributeValues={":sh": _to_dynamodb(shelters)},
            )
        except ClientError:
            pass

    return _json_response(200, {"shelters": shelters})


def lambda_handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Unified Lambda Function URL / API Gateway HTTP router."""
    http_ctx = (event.get("requestContext") or {}).get("http") or {}
    method = str(http_ctx.get("method") or event.get("httpMethod") or "GET").upper()
    raw_path = str(event.get("rawPath") or event.get("path") or "/")
    path = raw_path.rstrip("/") or "/"

    if method == "OPTIONS":
        return {"statusCode": 204, "headers": CORS_HEADERS, "body": ""}

    raw_body = event.get("body") or "{}"
    if isinstance(raw_body, str):
        try:
            body = json.loads(raw_body) if raw_body.strip() else {}
        except ValueError:
            return _json_response(400, {"error": "Invalid JSON body"})
    elif isinstance(raw_body, dict):
        body = raw_body
    else:
        body = {}

    if method == "POST" and path == "/trip/start":
        return handle_trip_start(body)
    if method == "POST" and path == "/trip/heartbeat":
        return handle_trip_heartbeat(body)
    if method == "POST" and path == "/trip/complete":
        return handle_trip_complete(body)
    if method == "GET" and path.startswith("/trip/"):
        trip_id = path.split("/trip/", 1)[1].strip("/")
        return handle_get_trip(trip_id)
    if method == "GET" and path == "/safehouses":
        return handle_get_safehouses(event.get("queryStringParameters") or {})

    return _json_response(404, {"error": f"Route not found: {method} {path}"})
