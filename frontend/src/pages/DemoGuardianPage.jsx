import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import {
  CircleMarker,
  MapContainer,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from "react-leaflet";
import {
  Battery,
  CheckCircle2,
  Clock,
  CloudFog,
  Navigation,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { completeTrip, getTrip } from "../lib/api";
import { buildGoogleMapsWalkingUrl } from "../lib/offlineShelters";
import {
  computeTravelRisk,
  formatEtaTime,
  formatSimClock,
  formatVisibilityTier,
  parseSimTimeToMs,
} from "../lib/travelRisk";

const STATUS_STYLES = {
  ACTIVE: { label: "On Route · Safe", classes: "border-emerald-300 bg-emerald-50 text-emerald-900" },
  FOG_DELAY: {
    label: "Delayed by Dense Fog (On Route)",
    classes: "border-amber-300 bg-amber-50 text-amber-900",
  },
  CHECK_IN_ARMED: {
    label: "Off-Route Safety Check",
    classes: "border-orange-300 bg-orange-50 text-orange-900",
  },
  LOW_BATTERY_ALERT: {
    label: "Phone Battery Critically Low (<15%)",
    classes: "border-rose-300 bg-rose-50 text-rose-900",
  },
  ESCALATED: {
    label: "Emergency Alert Sent to Guardians",
    classes: "border-red-300 bg-red-50 text-red-900",
  },
  COMPLETED: { label: "Arrived Safely", classes: "border-emerald-300 bg-emerald-50 text-emerald-900" },
};

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function FitMapToActors({ childPos, parentPos }) {
  const map = useMap();
  useEffect(() => {
    if (parentPos) {
      map.fitBounds([childPos, parentPos], { padding: [45, 45], maxZoom: 14 });
    } else {
      map.setView(childPos, map.getZoom());
    }
  }, [childPos[0], childPos[1], parentPos?.[0], parentPos?.[1], map]);
  return null;
}

function formatLastPing(ts) {
  if (!ts) return "Just now";
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000 - Number(ts)));
  if (diffSec < 60) return `${diffSec}s ago`;
  return `${Math.floor(diffSec / 60)}m ago`;
}

export default function DemoGuardianPage() {
  const { tripId } = useParams();
  const [trip, setTrip] = useState(null);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const pollTrip = useCallback(async () => {
    if (!tripId) return;
    try {
      const data = await getTrip(tripId);
      setTrip(data);
    } catch {
      // ignore
    }
  }, [tripId]);

  useEffect(() => {
    pollTrip();
    const t = setInterval(pollTrip, 2000);
    return () => clearInterval(t);
  }, [pollTrip]);

  const handleConfirm = async () => {
    setConfirming(true);
    await completeTrip({ trip_id: tripId, completed_by: "Guardian" });
    await pollTrip();
    setConfirmModalOpen(false);
    setConfirming(false);
  };

  if (!trip) {
    return (
      <div className="min-h-[100dvh] winter-snow-bg flex items-center justify-center text-sm text-slate-600">
        Connecting to Guardian Watch ({tripId})...
      </div>
    );
  }

  if (trip.status === "COMPLETED") {
    return (
      <div className="fixed inset-0 z-50 bg-emerald-600 text-white flex flex-col items-center justify-center p-6 text-center space-y-5">
        <div className="h-20 w-20 rounded-full bg-white/20 flex items-center justify-center">
          <CheckCircle2 className="h-12 w-12 text-white" />
        </div>
        <div className="space-y-2 max-w-sm">
          <h1 className="font-display text-3xl font-bold">Arrived Safely!</h1>
          <p className="text-sm text-emerald-50">
            {trip.traveler_name || "Traveler"} has reached safely. The cloud watch is closed and
            confirmation emails have been sent.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            window.close();
            window.location.href = "/";
          }}
          className="px-6 py-3 rounded-xl bg-white text-emerald-800 font-bold text-sm shadow-lg"
        >
          Close Window
        </button>
      </div>
    );
  }

  const statusMeta = STATUS_STYLES[trip.status] || STATUS_STYLES.ACTIVE;
  const lat = Number(trip.last_lat ?? 30.9686);
  const lon = Number(trip.last_lon ?? 76.4733);
  const parentPos =
    trip.demo_guardian_lat != null && trip.demo_guardian_lon != null
      ? [Number(trip.demo_guardian_lat), Number(trip.demo_guardian_lon)]
      : null;
  const trailCoords = (trip.trail || []).map((p) => [Number(p.lat), Number(p.lon)]);
  const shelters = trip.shared_shelters || [];
  const target = trip.safe_house_target;
  const guardians = trip.guardians || [];
  const batteryPct = Number(trip.battery_pct ?? 72);
  const lastPinUrl = buildGoogleMapsWalkingUrl(lat, lon);

  const simNowMs = parseSimTimeToMs(trip.demo_sim_time);
  const simClockLabel = formatSimClock(trip.demo_sim_time);
  const risk = computeTravelRisk({
    etaMinutes: trip.eta_minutes ?? 60,
    sunsetRaw: trip.sunset_ist || "17:25",
    visibilityM: trip.visibility_m ?? 1000,
    baseNowMs: simNowMs,
  });

  return (
    <div className="min-h-[100dvh] winter-snow-bg text-[#0b162c] flex flex-col">
      <header className="sticky top-0 z-20 bg-white/85 backdrop-blur-md border-b border-sky-200/80">
        <div className="max-w-2xl mx-auto px-4 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-[#2563eb] text-white flex items-center justify-center">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-[#0b162c]">
                {trip.traveler_name || "Traveler"} → {trip.destination || "Patiala"}
              </h1>
              <p className="text-[11px] text-slate-500">
                Zero-Login Watch · {trip.mode}
                {simClockLabel ? ` · ${simClockLabel}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={pollTrip}
            className="px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-900 flex items-center gap-1"
          >
            <RefreshCw className="h-3 w-3" />
            Live
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 sm:px-5 py-5 pb-10 space-y-4">
        <div className={`p-4 rounded-2xl border shadow-sm ${statusMeta.classes}`}>
          <span className="text-sm font-bold">{statusMeta.label}</span>
          {trip.status_reason && <p className="text-xs mt-1 opacity-90">{trip.status_reason}</p>}
        </div>

        {trip.briefing && (
          <section className="rounded-2xl border border-rose-200 bg-white/95 p-4 space-y-2 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-rose-700">
                Emergency Situation Briefing
              </span>
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                Alerted: {guardians.length ? guardians.map((g) => g.name).join(" & ") : "2 Guardians"}
              </span>
            </div>
            <div className="space-y-1.5 text-xs text-slate-700 leading-relaxed break-words">
              {trip.briefing
                .split("\n")
                .map((l) => l.trim())
                .filter((l) => l && !l.toLowerCase().startsWith("live "))
                .map((l, idx) => (
                  <p key={idx}>{l}</p>
                ))}
            </div>
          </section>
        )}

        <section className="rounded-2xl border border-sky-200 overflow-hidden bg-white/95 shadow-sm">
          <div className="h-72 w-full">
            <MapContainer center={[lat, lon]} zoom={13} scrollWheelZoom={false} className="h-full w-full">
              <TileLayer
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                attribution="© Geoapify | © OpenStreetMap contributors"
              />
              <FitMapToActors childPos={[lat, lon]} parentPos={parentPos} />
              {trailCoords.length > 1 && (
                <Polyline positions={trailCoords} pathOptions={{ color: "#2563eb", weight: 4 }} />
              )}
              {parentPos && (
                <Polyline
                  positions={[parentPos, [lat, lon]]}
                  pathOptions={{ color: "#f59e0b", weight: 3, dashArray: "6 8" }}
                />
              )}
              <CircleMarker
                center={[lat, lon]}
                radius={10}
                pathOptions={{ color: "#1d4ed8", fillColor: "#2563eb", fillOpacity: 0.95 }}
              >
                <Tooltip permanent direction="top" offset={[0, -8]}>
                  <span className="font-semibold text-[11px]">{trip.traveler_name} (Live)</span>
                </Tooltip>
              </CircleMarker>
              {parentPos && (
                <CircleMarker
                  center={parentPos}
                  radius={9}
                  pathOptions={{ color: "#d97706", fillColor: "#f59e0b", fillOpacity: 0.95 }}
                >
                  <Tooltip permanent direction="top" offset={[0, -8]}>
                    <span className="font-semibold text-[11px]">You (Guardian)</span>
                  </Tooltip>
                </CircleMarker>
              )}
              {shelters.map((s) => {
                const isTarget = target && target.id === s.id;
                return (
                  <CircleMarker
                    key={s.id}
                    center={[Number(s.lat), Number(s.lon)]}
                    radius={isTarget ? 9 : 6}
                    pathOptions={{
                      color: isTarget ? "#059669" : "#7c3aed",
                      fillColor: isTarget ? "#10b981" : "#8b5cf6",
                      fillOpacity: 0.9,
                    }}
                  >
                    <Tooltip permanent={Boolean(isTarget)} direction="bottom" offset={[0, 6]}>
                      <span className="text-[10px] font-medium">
                        {isTarget
                          ? `Heading Here: ${s.name}`
                          : `Safe House: ${s.name} (${s.distance_m ?? Math.round(s.distance_km * 1000)}m)`}
                      </span>
                    </Tooltip>
                    <Popup>
                      {s.name} ({s.distance_km} km)
                    </Popup>
                  </CircleMarker>
                );
              })}
            </MapContainer>
          </div>
          <div className="px-3.5 py-2.5 text-[11px] text-slate-600 space-y-1 border-t border-sky-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#0b162c]">
                {parentPos
                  ? `Distance from you to ${trip.traveler_name}: ${haversineKm(
                      parentPos[0],
                      parentPos[1],
                      lat,
                      lon
                    ).toFixed(1)} km`
                  : "Live pin & safe places"}
              </span>
              <span className="text-slate-400">© Geoapify | © OpenStreetMap contributors</span>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-2.5">
          <div
            className={`p-3.5 rounded-2xl border shadow-sm ${
              batteryPct < 15 ? "border-rose-300 bg-rose-50 text-rose-900" : "border-sky-200 bg-white/90"
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-medium">
              <Battery className="h-3.5 w-3.5" />
              Battery
            </div>
            <div className="text-lg font-bold mt-0.5">{batteryPct}%</div>
          </div>
          <div className="p-3.5 rounded-2xl border border-sky-200 bg-white/90 shadow-sm">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-medium">
              <Clock className="h-3.5 w-3.5" />
              Last Ping
            </div>
            <div className="text-lg font-bold mt-0.5">{formatLastPing(trip.last_ping_at)}</div>
          </div>
          <div className="p-3.5 rounded-2xl border border-sky-200 bg-white/90 shadow-sm">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-medium">
              <CloudFog className="h-3.5 w-3.5" />
              Visibility
            </div>
            <div className="text-base font-bold mt-0.5">
              {(trip.visibility_m ?? 1000) >= 1000
                ? `${((trip.visibility_m ?? 1000) / 1000).toFixed(1)} km`
                : `${trip.visibility_m ?? 1000}m`}{" "}
              <span className="text-xs font-semibold text-sky-700">
                · {formatVisibilityTier(trip.visibility_m ?? 1000, trip.is_post_dusk)}
              </span>
            </div>
          </div>
          <div className="p-3.5 rounded-2xl border border-sky-200 bg-white/90 shadow-sm">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-medium">
              <Timer className="h-3.5 w-3.5" />
              ETA
            </div>
            <div className="text-lg font-bold mt-0.5">{formatEtaTime(trip.eta_minutes ?? 60, simNowMs)}</div>
          </div>
        </section>

        <div
          className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold shadow-sm ${
            risk.level === "red"
              ? "border-rose-300 bg-rose-50 text-rose-800"
              : risk.level === "amber"
              ? "border-amber-300 bg-amber-50 text-amber-900"
              : "border-emerald-300 bg-emerald-50 text-emerald-800"
          }`}
        >
          {risk.badgeText}
        </div>

        <div className="grid grid-cols-3 gap-2">
          <a
            href={trip.traveler_phone ? `tel:${trip.traveler_phone}` : "tel:112"}
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-sky-200 bg-white/90 text-xs font-semibold text-[#0b162c]"
          >
            <PhoneCall className="h-3.5 w-3.5 text-emerald-600" />
            Traveler
          </a>
          <a
            href={guardians[1]?.phone ? `tel:${guardians[1].phone}` : "tel:112"}
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-sky-200 bg-white/90 text-xs font-semibold text-[#0b162c]"
          >
            <PhoneCall className="h-3.5 w-3.5 text-[#2563eb]" />
            Guardian
          </a>
          <a
            href={lastPinUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-sky-200 bg-white/90 text-xs font-semibold text-[#2563eb]"
          >
            <Navigation className="h-3.5 w-3.5" />
            Last Pin
          </a>
        </div>

        <button
          type="button"
          onClick={() => setConfirmModalOpen(true)}
          className="w-full py-3.5 rounded-xl bg-[#2563eb] text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-md"
        >
          <CheckCircle2 className="h-4 w-4" />
          Confirm Safe Arrival
        </button>
      </main>

      {confirmModalOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-emerald-200 bg-white p-6 space-y-4 shadow-2xl text-center">
            <h2 className="font-display text-xl font-bold text-[#0b162c]">Confirm Safe Arrival?</h2>
            <p className="text-xs text-slate-600">
              Are you sure {trip.traveler_name || "the traveler"} has arrived safely?
            </p>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmModalOpen(false)}
                className="py-3 px-3 rounded-xl border border-sky-200 bg-sky-50 text-slate-700 font-semibold text-xs"
              >
                No, Continue
              </button>
              <button
                type="button"
                disabled={confirming}
                onClick={handleConfirm}
                className="py-3 px-3 rounded-xl bg-emerald-600 text-white font-semibold text-xs"
              >
                {confirming ? "Closing..." : "Yes, Confirmed"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
