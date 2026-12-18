"""Weather & dusk visibility lookup via Open-Meteo with demo override support."""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
IST = timezone(timedelta(hours=5, minutes=30))

DEMO_WEATHER_OVERRIDES: dict[str, dict[str, Any]] = {
    "dense_fog_crawl": {"visibility_m": 120, "is_post_dusk": True},
    "rural_dead_zone": {"visibility_m": 150, "is_post_dusk": True},
    "battery_cliff": {"visibility_m": 180, "is_post_dusk": True},
}


def _parse_ist_sunset(sunset_str: str | None) -> datetime | None:
    if not sunset_str:
        return None
    try:
        dt = datetime.fromisoformat(sunset_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=IST)
        return dt
    except ValueError:
        return None


def get_weather_context(
    lat: float,
    lon: float,
    demo_preset: str | None = None,
    visibility_override_m: float | None = None,
    is_post_dusk_override: bool | None = None,
    now_ist: datetime | None = None,
    timeout: float = 4.0,
) -> dict[str, Any]:
    """Return visibility_m, is_post_dusk, sunset_ist, and source."""
    preset_cfg = DEMO_WEATHER_OVERRIDES.get((demo_preset or "").strip().lower(), {})

    if visibility_override_m is not None or is_post_dusk_override is not None or preset_cfg:
        vis = (
            float(visibility_override_m)
            if visibility_override_m is not None
            else float(preset_cfg.get("visibility_m", 1000))
        )
        post_dusk = (
            bool(is_post_dusk_override)
            if is_post_dusk_override is not None
            else bool(preset_cfg.get("is_post_dusk", False))
        )
        return {
            "visibility_m": round(vis),
            "is_post_dusk": post_dusk,
            "temperature_c": 8,
            "sunset_ist": "17:25",
            "source": "demo_override",
        }

    params = urllib.parse.urlencode(
        {
            "latitude": round(lat, 5),
            "longitude": round(lon, 5),
            "current": "visibility,is_day,temperature_2m",
            "daily": "sunset",
            "timezone": "Asia/Kolkata",
        }
    )
    url = f"{OPEN_METEO_URL}?{params}"
    try:
        req = urllib.request.Request(url, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))

        current = data.get("current") or {}
        daily = data.get("daily") or {}
        visibility_m = float(current.get("visibility", 10000.0))
        temperature_c = current.get("temperature_2m")
        is_day = current.get("is_day")

        sunset_list = daily.get("sunset") or []
        sunset_raw = sunset_list[0] if sunset_list else None
        sunset_dt = _parse_ist_sunset(sunset_raw)

        current_time = now_ist or datetime.now(IST)
        if sunset_dt is not None:
            is_post_dusk = current_time >= sunset_dt
            sunset_label = sunset_dt.strftime("%H:%M")
        else:
            is_post_dusk = is_day == 0
            sunset_label = "17:25"

        return {
            "visibility_m": round(visibility_m),
            "is_post_dusk": bool(is_post_dusk),
            "temperature_c": round(float(temperature_c), 1) if temperature_c is not None else None,
            "sunset_ist": sunset_label,
            "source": "open_meteo",
        }
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError, OSError):
        current_time = now_ist or datetime.now(IST)
        # Fallback winter dusk threshold in North India (~17:25 IST)
        is_post_dusk = current_time.hour > 17 or (current_time.hour == 17 and current_time.minute >= 25)
        return {
            "visibility_m": 1000,
            "is_post_dusk": is_post_dusk,
            "temperature_c": None,
            "sunset_ist": "17:25",
            "source": "fallback",
        }
