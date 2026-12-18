import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  CircleMarker,
  MapContainer,
  Polyline,
  Popup,
  TileLayer,
} from "react-leaflet";
import {
  AlertTriangle,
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
import { completeTrip, getTrip, isApiConfigured } from "../lib/api";
import { buildGoogleMapsWalkingUrl } from "../lib/offlineShelters";
import { computeTravelRisk, formatEtaTime } from "../lib/travelRisk";

const STATUS_STYLES = {
  ACTIVE: {
    label: "On Route · Clear",
    classes: "border-emerald-300 bg-emerald-50 text-emerald-900",
  },
  FOG_DELAY: {
    label: "Delayed by Dense Fog",
    classes: "border-amber-300 bg-amber-50 text-amber-900",
  },
  CHECK_IN_ARMED: {
    label: "Off-Route Check-In",
    classes: "border-orange-300 bg-orange-50 text-orange-900",
  },
  LOW_BATTERY_ALERT: {
    label: "Low Battery Pre-Alert",
    classes: "border-rose-300 bg-rose-50 text-rose-900",
  },
  ESCALATED: {
    label: "Escalation Triggered",
    classes: "border-red-300 bg-red-50 text-red-900",
  },
  COMPLETED: {
    label: "Arrived Safely",
    classes: "border-emerald-300 bg-emerald-50 text-emerald-900",
  },
};

function formatLastPing(ts) {
  if (!ts) return "Just now";
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000 - Number(ts)));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return new Date(Number(ts) * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function WatchPage() {
  const { tripId } = useParams();
  const [trip, setTrip] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const fetchTrip = useCallback(async () => {
    if (!tripId) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    if (!isApiConfigured()) {
      try {
        const cached = sessionStorage.getItem(`sanjh_trip_${tripId}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          setTrip((prev) => ({
            ...parsed,
            last_lat: prev?.last_lat ?? parsed.start_lat ?? 30.7931,
            last_lon: prev?.last_lon ?? parsed.start_lon ?? 76.4956,
            trail: prev?.trail ?? [
              { lat: parsed.start_lat ?? 30.7931, lon: parsed.start_lon ?? 76.4956 },
            ],
            visibility_m: parsed.weather?.visibility_m ?? 150,
            eta_minutes: parsed.expected_minutes ?? 45,
          }));
          setNotFound(false);
        } else {
          setNotFound(true);
        }
      } catch {
        setNotFound(true);
      }
      setLoading(false);
      return;
    }

    try {
      const data = await getTrip(tripId);
      setTrip(data);
      setNotFound(false);
    } catch {
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  }, [tripId]);

  useEffect(() => {
    fetchTrip();
    const timer = setInterval(fetchTrip, 4000);
    return () => clearInterval(timer);
  }, [fetchTrip]);

  const handleConfirmSafeArrival = async () => {
    setConfirming(true);
    const guardianLabel = trip?.guardians?.[0]?.name || "Guardian";
    if (isApiConfigured()) {
      try {
        await completeTrip({ trip_id: tripId, completed_by: guardianLabel });
        await fetchTrip();
      } catch {
        // ignore
      }
    } else {
      setTrip((prev) =>
        prev
          ? {
              ...prev,
              status: "COMPLETED",
              status_reason: `Safe arrival confirmed by ${guardianLabel}`,
            }
          : prev
      );
    }
    setConfirming(false);
  };

  if (loading) {
    return (
      <div className="min-h-[100dvh] winter-snow-bg text-slate-600 flex items-center justify-center text-sm">
        Loading guardian dashboard...
      </div>
    );
  }

  if (notFound || !trip) {
    return (
      <div className="min-h-[100dvh] winter-snow-bg text-[#0b162c] flex flex-col items-center justify-center p-6 text-center space-y-3">
        <AlertTriangle className="h-8 w-8 text-amber-600" />
        <h1 className="text-base font-bold">Trip Not Found or Expired</h1>
        <Link
          to="/"
          className="px-4 py-2 rounded-xl bg-[#2563eb] text-white font-semibold text-xs"
        >
          Back to Sanjh
        </Link>
      </div>
    );
  }

  const statusMeta = STATUS_STYLES[trip.status] || STATUS_STYLES.ACTIVE;
  const lat = Number(trip.last_lat ?? 30.7931);
  const lon = Number(trip.last_lon ?? 76.4956);
  const trailCoords = (trip.trail || []).map((p) => [Number(p.lat), Number(p.lon)]);
  const shelters = trip.shared_shelters || [];
  const target = trip.safe_house_target;
  const guardians = trip.guardians || [];
  const batteryPct = Number(trip.battery_pct ?? 68);
  const batteryLow = batteryPct < 15;
  const lastPinUrl = buildGoogleMapsWalkingUrl(lat, lon);
  const travelerTel = trip.traveler_phone ? `tel:${trip.traveler_phone}` : "tel:112";
  const otherGuardian = guardians[1]?.phone
    ? `tel:${guardians[1].phone}`
    : guardians[0]?.phone
    ? `tel:${guardians[0].phone}`
    : "tel:112";

  const risk = computeTravelRisk({
    etaMinutes: trip.eta_minutes ?? 45,
    sunsetRaw: trip.sunset_ist || "17:25",
    visibilityM: trip.visibility_m ?? 180,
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
                Zero-Login Watch · {trip.mode || "two_wheeler"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={fetchTrip}
            className="px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-900 flex items-center gap-1"
          >
            <RefreshCw className="h-3 w-3" />
            Live
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 sm:px-5 py-5 pb-10 space-y-4">
        <div className={`p-4 rounded-2xl border shadow-sm ${statusMeta.classes}`}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold">{statusMeta.label}</span>
            <span className="text-[11px] font-mono opacity-80">{trip.status}</span>
          </div>
          {trip.status_reason && (
            <p className="text-xs mt-1 opacity-90">{trip.status_reason}</p>
          )}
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
                .map((line) => line.trim())
                .filter((line) => line && !line.toLowerCase().startsWith("live "))
                .map((line, idx) => (
                  <p key={idx}>{line}</p>
                ))}
            </div>
          </section>
        )}

        <section className="rounded-2xl border border-sky-200 overflow-hidden bg-white/95 shadow-sm">
          <div className="h-64 w-full">
            <MapContainer
              center={[lat, lon]}
              zoom={12}
              scrollWheelZoom={false}
              className="h-full w-full"
            >
              <TileLayer
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                attribution="© Geoapify | © OpenStreetMap contributors"
              />
              {trailCoords.length > 1 && (
                <Polyline positions={trailCoords} pathOptions={{ color: "#2563eb", weight: 4 }} />
              )}
              <CircleMarker
                center={[lat, lon]}
                radius={8}
                pathOptions={{ color: "#2563eb", fillColor: "#2563eb", fillOpacity: 0.9 }}
              >
                <Popup>
                  Last Pin ({lat.toFixed(4)}, {lon.toFixed(4)})
                </Popup>
              </CircleMarker>

              {shelters.map((s) => {
                const isTarget = target && target.id === s.id;
                return (
                  <CircleMarker
                    key={s.id}
                    center={[Number(s.lat), Number(s.lon)]}
                    radius={isTarget ? 8 : 5}
                    pathOptions={{
                      color: isTarget ? "#10b981" : "#7c3aed",
                      fillColor: isTarget ? "#10b981" : "#7c3aed",
                      fillOpacity: 0.85,
                    }}
                  >
                    <Popup>
                      {s.name} ({s.distance_km} km){isTarget ? " — Heading Here" : ""}
                    </Popup>
                  </CircleMarker>
                );
              })}
            </MapContainer>
          </div>
          <div className="px-3.5 py-2 text-[11px] text-slate-500 flex items-center justify-between border-t border-sky-100">
            <span>{target ? `Heading to: ${target.name}` : "Live pin & 24/7 safe havens"}</span>
            <span>© Geoapify | © OpenStreetMap contributors</span>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-2.5">
          <div
            className={`p-3.5 rounded-2xl border shadow-sm ${
              batteryLow
                ? "border-rose-300 bg-rose-50 text-rose-900"
                : "border-sky-200 bg-white/90"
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
            <div className="text-lg font-bold mt-0.5">{trip.visibility_m ?? 180}m</div>
          </div>

          <div className="p-3.5 rounded-2xl border border-sky-200 bg-white/90 shadow-sm">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-medium">
              <Timer className="h-3.5 w-3.5" />
              ETA
            </div>
            <div className="text-lg font-bold mt-0.5">{formatEtaTime(trip.eta_minutes ?? 45)}</div>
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
            href={travelerTel}
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-sky-200 bg-white/90 hover:bg-white text-xs font-semibold text-[#0b162c] shadow-sm"
          >
            <PhoneCall className="h-3.5 w-3.5 text-emerald-600" />
            Traveler
          </a>
          <a
            href={otherGuardian}
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-sky-200 bg-white/90 hover:bg-white text-xs font-semibold text-[#0b162c] shadow-sm"
          >
            <PhoneCall className="h-3.5 w-3.5 text-[#2563eb]" />
            Guardian
          </a>
          <a
            href={lastPinUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-sky-200 bg-white/90 hover:bg-white text-xs font-semibold text-[#2563eb] shadow-sm"
          >
            <Navigation className="h-3.5 w-3.5" />
            Last Pin
          </a>
        </div>

        {trip.status !== "COMPLETED" && (
          <button
            type="button"
            disabled={confirming}
            onClick={handleConfirmSafeArrival}
            className="w-full py-3.5 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-md shadow-blue-600/20 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {confirming ? "Confirming..." : "Confirm Safe Arrival"}
          </button>
        )}
      </main>
    </div>
  );
}
