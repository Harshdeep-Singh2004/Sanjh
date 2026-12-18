"""Automated backend unit test suite for Sanjh (pytest + moto + unittest.mock)."""

from __future__ import annotations

import json
import os
import sys
import urllib.error
from io import BytesIO
from pathlib import Path
from unittest.mock import MagicMock, patch

import boto3
import pytest
from botocore.exceptions import ClientError
from moto import mock_aws

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend import corridor, escalation, lambda_function, shelters, store_token  # noqa: E402

REGION = "ap-south-1"
TABLE_NAME = "SanjhTrips"


@pytest.fixture
def aws_env(monkeypatch):
    monkeypatch.setenv("AWS_REGION", REGION)
    monkeypatch.setenv("AWS_DEFAULT_REGION", REGION)
    monkeypatch.setenv("DYNAMODB_TABLE", TABLE_NAME)
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("GROQ_API_KEY", "")
    monkeypatch.setenv("GEOAPIFY_API_KEY", "")
    monkeypatch.setenv("STATE_MACHINE_ARN", "")


def _create_trips_table():
    ddb = boto3.resource("dynamodb", region_name=REGION)
    return ddb.create_table(
        TableName=TABLE_NAME,
        KeySchema=[{"AttributeName": "trip_id", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "trip_id", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )


def _api_event(method: str, path: str, body: dict | None = None, query: dict | None = None) -> dict:
    return {
        "requestContext": {"http": {"method": method}},
        "rawPath": path,
        "body": json.dumps(body) if body is not None else "",
        "queryStringParameters": query or {},
    }


def test_1_normal_daylight_transit():
    status, event, reason, dev_m = corridor.classify_heartbeat(
        mode="two_wheeler",
        lat=30.7931,
        lon=76.4956,
        speed_kmh=42.0,
        visibility_m=6000.0,
        is_post_dusk=False,
        battery_pct=82.0,
    )
    assert status == "ACTIVE"
    assert event == "HEARTBEAT"
    assert dev_m < 200.0
    assert "On route" in reason


def test_2_on_route_dense_fog_crawl_no_escalation():
    status, event, reason, _ = corridor.classify_heartbeat(
        mode="two_wheeler",
        lat=30.7931,
        lon=76.4956,
        speed_kmh=14.0,
        visibility_m=110.0,
        is_post_dusk=True,
        battery_pct=65.0,
    )
    assert status == "FOG_DELAY"
    assert event == "HEARTBEAT"
    assert "fog" in reason.lower()


def test_3_unexpected_off_route_stop_in_fog():
    status, event, reason, dev_m = corridor.classify_heartbeat(
        mode="bus",
        lat=30.7500,
        lon=76.7200,
        speed_kmh=0.0,
        visibility_m=120.0,
        is_post_dusk=True,
        battery_pct=60.0,
    )
    assert status == "CHECK_IN_ARMED"
    assert event == "HEARTBEAT"
    assert dev_m > 900.0
    assert "Off-route" in reason


def test_4_three_second_hold_silent_escalation():
    status, event, _, _ = corridor.classify_heartbeat(
        mode="two_wheeler",
        lat=30.6350,
        lon=76.3840,
        speed_kmh=25.0,
        visibility_m=1500.0,
        is_post_dusk=False,
        battery_pct=70.0,
        silent_escalation=True,
    )
    assert status == "ESCALATED"
    assert event == "SILENT_ESCALATION"


def test_5_post_dusk_cold_battery_cliff():
    status, event, reason, _ = corridor.classify_heartbeat(
        mode="train",
        lat=30.6350,
        lon=76.3840,
        speed_kmh=45.0,
        visibility_m=800.0,
        is_post_dusk=True,
        battery_pct=12.0,
    )
    assert status == "LOW_BATTERY_ALERT"
    assert event == "LOW_BATTERY"
    assert "12%" in reason


@mock_aws
def test_6_store_token_guard_when_already_completed(aws_env):
    table = _create_trips_table()
    table.put_item(Item={"trip_id": "trip-done-1", "status": "COMPLETED"})

    mock_sfn = MagicMock()
    with patch("backend.store_token.boto3.client", return_value=mock_sfn):
        res = store_token.lambda_handler({"trip_id": "trip-done-1", "task_token": "tok-abc"})

    assert res["completed_immediately"] is True
    assert res["stored"] is False
    mock_sfn.send_task_success.assert_called_once()
    payload = json.loads(mock_sfn.send_task_success.call_args.kwargs["output"])
    assert payload["event"] == "COMPLETED"


@mock_aws
def test_7_late_queued_heartbeat_catches_expired_token(aws_env):
    table = _create_trips_table()
    table.put_item(
        Item={
            "trip_id": "trip-late-1",
            "status": "ACTIVE",
            "mode": "two_wheeler",
            "last_lat": "30.7931",
            "last_lon": "76.4956",
            "battery_pct": 70,
            "last_ping_at": 1700000000,
            "timeout_seconds": 120,
            "demo_preset": "dense_fog_crawl",
            "task_token": "expired-token-xyz",
            "trail": [],
        }
    )

    expired_err = ClientError(
        {"Error": {"Code": "TaskTimedOut", "Message": "Task timed out"}},
        "SendTaskSuccess",
    )
    mock_sfn = MagicMock()
    mock_sfn.send_task_success.side_effect = expired_err

    with (
        patch("backend.lambda_function.boto3.client", return_value=mock_sfn),
        patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline")),
    ):
        resp = lambda_function.lambda_handler(
            _api_event(
                "POST",
                "/trip/heartbeat",
                {"trip_id": "trip-late-1", "lat": 30.7931, "lon": 76.4956, "speed_kmh": 14.0, "battery_pct": 68},
            )
        )

    assert resp["statusCode"] == 200
    body = json.loads(resp["body"])
    assert body["task_token_dispatched"] is False
    assert body["status"] == "FOG_DELAY"


@mock_aws
def test_8_escalation_bedrock_fallback_and_subject_sanitization(aws_env):
    table = _create_trips_table()
    table.put_item(
        Item={
            "trip_id": "trip-esc-1",
            "status": "ACTIVE",
            "traveler_name": "Harshdeep\n\r\tSingh " + ("X" * 120),
            "last_lat": "30.6350",
            "last_lon": "76.3840",
            "speed_kmh": 10,
            "deviation_m": 50,
            "visibility_m": 120,
            "battery_pct": 11,
            "battery_drop_rate": 2,
        }
    )

    mock_bedrock = MagicMock()
    mock_bedrock.converse.side_effect = RuntimeError("Bedrock throttled")

    with patch("backend.escalation.boto3.client", return_value=mock_bedrock):
        out = escalation.escalate_trip("trip-esc-1", "DEAD_ZONE_TIMEOUT")

    assert len(out["sns_subject"]) < 100
    assert "\n" not in out["sns_subject"]
    assert "\r" not in out["sns_subject"]
    assert len(out["briefing"].splitlines()) == 3
    saved = table.get_item(Key={"trip_id": "trip-esc-1"})["Item"]
    assert saved["briefing"] == out["briefing"]
    assert len(saved["shared_shelters"]) == 3


def test_9_shelters_geoapify_lon_first_and_json_fallback(monkeypatch):
    geoapify_payload = {
        "features": [
            {
                "properties": {
                    "place_id": "gp-1",
                    "name": "Sirhind Police Post",
                    "categories": ["service.police"],
                    "formatted": "GT Road, Sirhind",
                },
                "geometry": {"coordinates": [76.3840, 30.6350]},
            }
        ]
    }
    captured_urls: list[str] = []

    def fake_urlopen(req, timeout=4.0):
        captured_urls.append(req.full_url)
        resp = MagicMock()
        resp.read.return_value = json.dumps(geoapify_payload).encode("utf-8")
        resp.__enter__ = lambda s: s
        resp.__exit__ = lambda s, *a: False
        return resp

    monkeypatch.setenv("GEOAPIFY_API_KEY", "test-key-123")
    with patch("urllib.request.urlopen", side_effect=fake_urlopen):
        live_res = shelters.find_nearest_shelters(30.6350, 76.3840, limit=3)

    assert len(live_res) == 1
    assert live_res[0]["source"] == "geoapify"
    # Verify longitude-first ordering in filter=circle:lon,lat and bias=proximity:lon,lat
    assert "circle%3A76.384%2C30.635" in captured_urls[0]
    assert "proximity%3A76.384%2C30.635" in captured_urls[0]

    with patch("urllib.request.urlopen", side_effect=urllib.error.URLError("timeout")):
        fb_res = shelters.find_nearest_shelters(30.6350, 76.3840, limit=3)

    assert len(fb_res) == 3
    assert all(item["source"] == "offline_fallback" for item in fb_res)
    assert all("google.com/maps/dir/" in item["maps_url"] for item in fb_res)


@mock_aws
def test_10_two_guardians_public_read_and_guardian_complete(aws_env):
    table = _create_trips_table()

    with patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline")):
        start_resp = lambda_function.lambda_handler(
            _api_event(
                "POST",
                "/trip/start",
                {
                    "mode": "two_wheeler",
                    "destination": "Patiala",
                    "expected_minutes": 60,
                    "demo_preset": "rural_dead_zone",
                    "guardians": [
                        {"slot": 1, "name": "Mom", "email": "mom@example.com", "phone": "+919876543210"},
                        {"slot": 2, "name": "Hostel Friend", "email": "friend@example.com", "phone": "+919876500000"},
                    ],
                },
            )
        )

    assert start_resp["statusCode"] == 200
    trip_id = json.loads(start_resp["body"])["trip_id"]
    table.update_item(
        Key={"trip_id": trip_id},
        UpdateExpression="SET task_token = :tt, execution_arn = :ea",
        ExpressionAttributeValues={":tt": "secret-token", ":ea": "arn:aws:states:ap-south-1:123:exec:x"},
    )

    get_resp = lambda_function.lambda_handler(_api_event("GET", f"/trip/{trip_id}"))
    assert get_resp["statusCode"] == 200
    public_data = json.loads(get_resp["body"])
    assert len(public_data["guardians"]) == 2
    assert "task_token" not in public_data
    assert "execution_arn" not in public_data

    mock_sfn = MagicMock()
    with patch("backend.lambda_function.boto3.client", return_value=mock_sfn):
        comp_resp = lambda_function.lambda_handler(
            _api_event("POST", "/trip/complete", {"trip_id": trip_id, "completed_by": "Hostel Friend"})
        )

    assert comp_resp["statusCode"] == 200
    comp_data = json.loads(comp_resp["body"])
    assert comp_data["status"] == "COMPLETED"
    assert comp_data["completed_by"] == "Hostel Friend"
    mock_sfn.send_task_success.assert_called_once()


def test_11_custom_route_corridor_no_false_offroute():
    # Chandigarh -> Mohali custom route should NOT compare against Rupnagar-Patiala.
    trip = {
        "mode": "two_wheeler",
        "start_lat": 30.7333,
        "start_lon": 76.7794,
        "dest_lat": 30.7046,
        "dest_lon": 76.7179,
    }
    waypoints, threshold_m, skip = corridor.build_trip_route_config(trip)
    assert skip is False
    assert waypoints is not None

    # Midpoint on Chandigarh-Mohali route in dense fog -> FOG_DELAY, NOT CHECK_IN_ARMED
    st_on, ev_on, _, dev_on = corridor.classify_heartbeat(
        mode="two_wheeler",
        lat=30.7190,
        lon=76.7486,
        speed_kmh=12.0,
        visibility_m=120.0,
        is_post_dusk=True,
        battery_pct=70.0,
        off_route_threshold_m=threshold_m,
        route_waypoints=waypoints,
        skip_corridor_check=skip,
    )
    assert (st_on, ev_on) == ("FOG_DELAY", "HEARTBEAT")
    assert dev_on < 200.0

    # Far off the Chandigarh-Mohali route in fog -> CHECK_IN_ARMED
    st_off, ev_off, _, dev_off = corridor.classify_heartbeat(
        mode="two_wheeler",
        lat=30.7800,
        lon=76.8500,
        speed_kmh=0.0,
        visibility_m=120.0,
        is_post_dusk=True,
        battery_pct=70.0,
        off_route_threshold_m=threshold_m,
        route_waypoints=waypoints,
        skip_corridor_check=skip,
    )
    assert (st_off, ev_off) == ("CHECK_IN_ARMED", "HEARTBEAT")
    assert dev_off > threshold_m
