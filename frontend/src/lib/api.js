import { findOfflineShelters } from "./offlineShelters";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

export function isApiConfigured() {
  return Boolean(API_BASE);
}

async function requestJson(path, options = {}) {
  if (!API_BASE) {
    throw new Error("VITE_API_BASE_URL is not configured");
  }
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function startTrip(payload) {
  return requestJson("/trip/start", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function sendHeartbeat(payload) {
  return requestJson("/trip/heartbeat", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function completeTrip(payload) {
  return requestJson("/trip/complete", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function getTrip(tripId) {
  return requestJson(`/trip/${encodeURIComponent(tripId)}`);
}

export async function getSafeHouses(lat, lon, tripId) {
  if (!navigator.onLine || !API_BASE) {
    return { shelters: findOfflineShelters(lat, lon, 3), offline: true };
  }
  try {
    const qs = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      ...(tripId ? { trip_id: tripId } : {}),
    });
    return await requestJson(`/safehouses?${qs.toString()}`);
  } catch {
    return { shelters: findOfflineShelters(lat, lon, 3), offline: true };
  }
}
