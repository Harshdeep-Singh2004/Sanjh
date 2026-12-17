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

const STATUS_STYLES = {
  ACTIVE: {
    label: "On Route · Clear",
    classes: "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
  },
  FOG_DELAY: {
    label: "Delayed by Dense Fog",
    classes: "border-amber-500/30 bg-amber-500/10 text-amber-200",
  },
  CHECK_IN_ARMED: {
    label: "Off-Route Check-In",
    classes: "border-orange-500/30 bg-orange-500/10 text-orange-200",
  },
  LOW_BATTERY_ALERT: {
    label: "Low Battery Pre-Alert",
    classes: "border-rose-500/30 bg-rose-500/10 text-rose-200",
  },
  ESCALATED: {
    label: "Escalation Triggered",
    classes: "border-red-500/40 bg-red-500/15 text-red-200",
  },
  COMPLETED: {
    label: "Arrived Safely",
    classes: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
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
      <div className="min-h-screen bg-[#050608] text-slate-400 flex items-center justify-center text-sm">
        Loading...
      </div>
    );
  }

  if (notFound || !trip) {
    return (
      <div className="min-h-screen bg-[#050608] text-slate-100 flex flex-col items-center justify-center p-6 text-center space-y-3">
        <AlertTriangle className="h-8 w-8 text-amber-400" />
        <h1 className="text-base font-semibold">Trip Not Found or Expired</h1>
        <Link
          to="/"
          className="px-4 py-2 rounded-xl bg-amber-400 text-slate-950 font-semibold text-xs"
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

  return (
    <div className="min-h-screen bg-[#050608] text-slate-100 flex flex-col">
      <header className="max-w-2xl w-full mx-auto px-5 pt-6 pb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-5 w-5 text-amber-400" />
          <div>
            <h1 className="text-sm font-semibold">
              {trip.traveler_name || "Traveler"} → {trip.destination || "Patiala"}
            </h1>
            <p className="text-[11px] text-slate-500">
              Guardian Watch · {trip.mode || "two_wheeler"}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={fetchTrip}
          className="px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-300 flex items-center gap-1"
        >
          <RefreshCw className="h-3 w-3" />
          Live
        </button>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-5 pb-10 space-y-4">
        <div className={`p-4 rounded-2xl border ${statusMeta.classes}`}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">{statusMeta.label}</span>
            <span className="text-[11px] opacity-75">{trip.status}</span>
          </div>
          {trip.status_reason && (
            <p className="text-xs mt-1 opacity-85">{trip.status_reason}</p>
          )}
        </div>

        {trip.briefing && (
          <section className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-300">
                Emergency Situation Briefing
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-200">
                Alerted: {guardians.length ? guardians.map((g) => g.name).join(" & ") : "2 Guardians"}
              </span>
            </div>
            <pre className="whitespace-pre-wrap font-sans text-xs text-slate-200 leading-relaxed">
              {trip.briefing}
            </pre>
          </section>
        )}

        <section className="rounded-2xl border border-white/10 overflow-hidden bg-white/[0.02]">
          <div className="h-64 w-full">
            <MapContainer
              center={[lat, lon]}
              zoom={12}
              scrollWheelZoom={false}
              className="h-full w-full dark-map-tiles"
            >
              <TileLayer
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                attribution="© Geoapify | © OpenStreetMap contributors"
              />
              {trailCoords.length > 1 && (
                <Polyline positions={trailCoords} pathOptions={{ color: "#f59e0b", weight: 4 }} />
              )}
              <CircleMarker
                center={[lat, lon]}
                radius={8}
                pathOptions={{ color: "#38bdf8", fillColor: "#38bdf8", fillOpacity: 0.9 }}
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
                      color: isTarget ? "#10b981" : "#a78bfa",
                      fillColor: isTarget ? "#10b981" : "#a78bfa",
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
          <div className="px-3.5 py-2 text-[11px] text-slate-500 flex items-center justify-between">
            <span>{target ? `Heading to: ${target.name}` : "Live pin & 24/7 safe havens"}</span>
            <span>© Geoapify | © OpenStreetMap contributors</span>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-2.5">
          <div
            className={`p-3.5 rounded-2xl border ${
              batteryLow
                ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                : "border-white/10 bg-white/[0.02]"
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Battery className="h-3.5 w-3.5" />
              Battery
            </div>
            <div className="text-lg font-semibold mt-0.5">{batteryPct}%</div>
          </div>

          <div className="p-3.5 rounded-2xl border border-white/10 bg-white/[0.02]">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Clock className="h-3.5 w-3.5" />
              Last Ping
            </div>
            <div className="text-lg font-semibold mt-0.5">{formatLastPing(trip.last_ping_at)}</div>
          </div>

          <div className="p-3.5 rounded-2xl border border-white/10 bg-white/[0.02]">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <CloudFog className="h-3.5 w-3.5" />
              Visibility
            </div>
            <div className="text-lg font-semibold mt-0.5">{trip.visibility_m ?? 180}m</div>
          </div>

          <div className="p-3.5 rounded-2xl border border-white/10 bg-white/[0.02]">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Timer className="h-3.5 w-3.5" />
              ETA
            </div>
            <div className="text-lg font-semibold mt-0.5">{trip.eta_minutes ?? 45} min</div>
          </div>
        </section>

        <div className="grid grid-cols-3 gap-2">
          <a
            href={travelerTel}
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.06] text-xs"
          >
            <PhoneCall className="h-3.5 w-3.5 text-emerald-400" />
            Traveler
          </a>
          <a
            href={otherGuardian}
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.06] text-xs"
          >
            <PhoneCall className="h-3.5 w-3.5 text-sky-400" />
            Guardian
          </a>
          <a
            href={lastPinUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.06] text-xs text-sky-200"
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
            className="w-full py-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {confirming ? "Confirming..." : "Confirm Safe Arrival"}
          </button>
        )}
      </main>
    </div>
  );
}
