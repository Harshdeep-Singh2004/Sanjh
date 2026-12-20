import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { CircleMarker, MapContainer, TileLayer, useMap } from "react-leaflet";
import {
  Battery,
  CheckCircle2,
  Clock,
  CloudFog,
  EyeOff,
  Hand,
  MapPin,
  MessageCircle,
  Navigation,
  PhoneCall,
  SlidersHorizontal,
  Sunrise,
  X,
} from "lucide-react";
import { completeTrip, getTrip, sendHeartbeat } from "../lib/api";
import {
  computeTravelRisk,
  formatEtaTime,
  formatSimClock,
  formatSunsetDisplay,
  formatVisibilityTier,
  parseSimTimeToMs,
} from "../lib/travelRisk";

function RecenterMap({ lat, lon }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lon], map.getZoom(), { animate: true });
  }, [lat, lon, map]);
  return null;
}

export default function DemoRidePage() {
  const { tripId } = useParams();
  const [trip, setTrip] = useState(null);
  const [stealthMode, setStealthMode] = useState(false);
  const [holding, setHolding] = useState(false);
  const [flickerCue, setFlickerCue] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmCompleteOpen, setConfirmCompleteOpen] = useState(false);
  const [checkInCountdown, setCheckInCountdown] = useState(null);
  const [toastMsg, setToastMsg] = useState("");

  const holdTimerRef = useRef(null);
  const lastTapRef = useRef(0);
  const checkInDismissedAtRef = useRef(0);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 3000);
  };

  const pollTrip = useCallback(async () => {
    if (!tripId) return;
    try {
      const data = await getTrip(tripId);
      setTrip(data);
    } catch {
      // ignore transient poll errors
    }
  }, [tripId]);

  useEffect(() => {
    pollTrip();
    const timer = setInterval(pollTrip, 2000);
    return () => clearInterval(timer);
  }, [pollTrip]);

  const status = trip?.status || "ACTIVE";
  const visibilityM = Number(trip?.visibility_m ?? 1000);
  const isPostDusk = Boolean(trip?.is_post_dusk);

  // Arm 60s Safety Check modal when PC Demo triggers CHECK_IN_ARMED
  useEffect(() => {
    if (status === "CHECK_IN_ARMED") {
      if (checkInCountdown === null && Date.now() - checkInDismissedAtRef.current > 60000) {
        setCheckInCountdown(60);
      }
    } else if (checkInCountdown !== null) {
      setCheckInCountdown(null);
    }
  }, [status, checkInCountdown]);

  useEffect(() => {
    if (checkInCountdown === null) return;
    if (checkInCountdown <= 0) {
      setCheckInCountdown(null);
      sendHeartbeat({
        trip_id: tripId,
        lat: trip?.last_lat ?? 30.9686,
        lon: trip?.last_lon ?? 76.4733,
        speed_kmh: trip?.speed_kmh ?? 0,
        battery_pct: trip?.battery_pct ?? 70,
        silent_escalation: true,
      }).then(pollTrip);
      return;
    }
    const t = setTimeout(() => setCheckInCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => clearTimeout(t);
  }, [checkInCountdown, tripId, trip, pollTrip]);

  const triggerSilentHold = async () => {
    setHolding(false);
    setFlickerCue(true);
    setTimeout(() => setFlickerCue(false), 350);
    if (navigator.vibrate) {
      try {
        navigator.vibrate([120, 60, 120]);
      } catch {
        // ignore
      }
    }
    await sendHeartbeat({
      trip_id: tripId,
      lat: trip?.last_lat ?? 30.9686,
      lon: trip?.last_lon ?? 76.4733,
      speed_kmh: trip?.speed_kmh ?? 0,
      battery_pct: trip?.battery_pct ?? 70,
      silent_escalation: true,
    });
    pollTrip();
    showToast("Silent alert sent to guardians");
  };

  const handleRingPointerDown = () => {
    setHolding(true);
    clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(triggerSilentHold, 3000);
  };

  const cancelHold = () => {
    setHolding(false);
    clearTimeout(holdTimerRef.current);
  };

  const handleStealthPointerDown = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      clearTimeout(holdTimerRef.current);
      setHolding(false);
      setStealthMode(false);
      return;
    }
    lastTapRef.current = now;
    handleRingPointerDown();
  };

  const handleComplete = async () => {
    await completeTrip({ trip_id: tripId, completed_by: trip?.traveler_name || "Traveler" });
    setConfirmCompleteOpen(false);
    pollTrip();
  };

  if (!trip) {
    return (
      <div className="min-h-[100dvh] winter-snow-bg flex items-center justify-center text-sm text-slate-600">
        Connecting to Demo Ride ({tripId})...
      </div>
    );
  }

  if (status === "COMPLETED") {
    return (
      <div className="fixed inset-0 z-50 bg-emerald-600 text-white flex flex-col items-center justify-center p-6 text-center space-y-5">
        <div className="h-20 w-20 rounded-full bg-white/20 flex items-center justify-center">
          <CheckCircle2 className="h-12 w-12 text-white" />
        </div>
        <div className="space-y-2 max-w-sm">
          <h1 className="font-display text-3xl font-bold">Reached Safely!</h1>
          <p className="text-sm text-emerald-50">
            Your watch is closed and safe-arrival emails have been sent to your guardians.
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

  if (stealthMode) {
    return (
      <div
        onPointerDown={handleStealthPointerDown}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
        onPointerLeave={cancelHold}
        className={`fixed inset-0 bg-[#000000] select-none flex flex-col items-center justify-center p-6 transition-opacity duration-200 ${
          flickerCue ? "opacity-40" : "opacity-100"
        }`}
      >
        <div className="text-center space-y-2 pointer-events-none">
          <div className="h-2 w-2 rounded-full bg-teal-400/50 mx-auto" />
          <p className="text-xs text-slate-600">
            {holding ? "Hold 3s for Silent Alert..." : "Stealth Mode · Cloud Watching"}
          </p>
          <p className="text-[11px] text-slate-700">Hold 3s to alert · Double-tap to exit</p>
        </div>
      </div>
    );
  }

  const lat = Number(trip.last_lat ?? 30.9686);
  const lon = Number(trip.last_lon ?? 76.4733);
  const sunsetIst = formatSunsetDisplay(trip.sunset_ist);
  const batteryPct = Number(trip.battery_pct ?? 72);
  const etaMinutes = Number(trip.eta_minutes ?? trip.expected_minutes ?? 60);
  const shelters = trip.shared_shelters || [];
  const guardians = trip.guardians || [];
  const g1 = guardians[0] || { name: "Guardian 1" };
  const g2 = guardians[1] || { name: "Guardian 2" };
  const watchLink = `${window.location.origin}/demo_guardian/${tripId}`;

  const centerTitle =
    status === "ESCALATED"
      ? "EMERGENCY\nALERT SENT"
      : status === "LOW_BATTERY_ALERT"
      ? "LOW BATTERY\nALERT"
      : status === "CHECK_IN_ARMED"
      ? "SAFETY\nCHECK"
      : status === "FOG_DELAY"
      ? "DENSE FOG\nWATCH"
      : "ACTIVE\nWATCH";

  const simNowMs = parseSimTimeToMs(trip.demo_sim_time);
  const simClockLabel = formatSimClock(trip.demo_sim_time);
  const risk = computeTravelRisk({ etaMinutes, sunsetRaw: sunsetIst, visibilityM, baseNowMs: simNowMs });
  const badgeStyle =
    risk.level === "red"
      ? "border-rose-300 bg-rose-50/95 text-rose-800"
      : risk.level === "amber"
      ? "border-amber-300 bg-amber-50/95 text-amber-900"
      : "border-emerald-300 bg-emerald-50/95 text-emerald-800";

  return (
    <div className="relative min-h-[100dvh] w-full overflow-hidden winter-snow-bg text-[#0b162c] flex flex-col">
      <div className="fixed inset-0 z-0 pointer-events-none">
        <MapContainer
          center={[lat, lon]}
          zoom={14}
          zoomControl={false}
          attributionControl={false}
          dragging={false}
          scrollWheelZoom={false}
          className="h-full w-full opacity-45"
        >
          <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <RecenterMap lat={lat} lon={lon} />
          <CircleMarker
            center={[lat, lon]}
            radius={9}
            pathOptions={{ color: "#2563eb", fillColor: "#2563eb", fillOpacity: 0.9 }}
          />
        </MapContainer>
        <div className="absolute inset-0 bg-gradient-to-b from-[#e8f4ff]/85 via-[#d8ebff]/55 to-[#e2f0ff]/90" />
      </div>

      <div className="relative z-10 flex-1 max-w-md w-full mx-auto px-4 sm:px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col justify-between">
        <div className="space-y-3">
          <header className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="text-xl font-extrabold tracking-tight text-[#0b162c]">Sanjh</span>
              <span className="h-2 w-2 rounded-full bg-[#2563eb] -mt-2" />
            </div>

            <div className="flex items-center gap-2">
              {simClockLabel && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-indigo-200 bg-indigo-50/90 text-indigo-800 text-xs font-semibold shadow-sm">
                  {simClockLabel}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-amber-300 bg-amber-50/90 text-amber-900 text-xs font-semibold shadow-sm">
                <Sunrise className="h-3.5 w-3.5 text-amber-600" />
                Sunset {sunsetIst}
              </span>
              <button
                type="button"
                onClick={() => setStealthMode(true)}
                className="p-2 rounded-full border border-sky-200 bg-white/90 text-slate-700 shadow-sm"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="p-2 rounded-full border border-sky-200 bg-white/90 text-slate-700 shadow-sm"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          <div className="flex items-center justify-between gap-2 px-4 py-3 rounded-2xl border border-sky-200/90 bg-white/90 backdrop-blur-md text-sm text-[#0b162c] shadow-sm">
            <div className="flex items-center gap-2.5 min-w-0">
              <MapPin className="h-4 w-4 text-[#2563eb] shrink-0" />
              <span className="truncate font-medium">To: {trip.destination || "Patiala"}</span>
            </div>
            <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-[11px] font-semibold text-sky-900">
              <CloudFog className="h-3 w-3 text-[#2563eb]" />
              {trip.temperature_c != null ? `${trip.temperature_c}°C · ` : ""}
              {visibilityM >= 1000 ? `${(visibilityM / 1000).toFixed(1)} km` : `${visibilityM}m`} ·{" "}
              {formatVisibilityTier(visibilityM, isPostDusk)}
            </span>
          </div>

          <div className={`px-3.5 py-2 rounded-xl border text-xs font-semibold shadow-sm ${badgeStyle}`}>
            {risk.badgeText}
          </div>

          {toastMsg && (
            <div className="px-3.5 py-2 rounded-xl border border-blue-200 bg-white/95 text-blue-900 text-xs font-medium text-center shadow-sm">
              {toastMsg}
            </div>
          )}
        </div>

        <div className="my-4 sm:my-6 flex items-center justify-center">
          <button
            type="button"
            onPointerDown={handleRingPointerDown}
            onPointerUp={cancelHold}
            onPointerCancel={cancelHold}
            onPointerLeave={cancelHold}
            onContextMenu={(e) => e.preventDefault()}
            className={`relative h-52 w-52 sm:h-60 sm:w-60 rounded-full flex items-center justify-center select-none touch-none transition-transform duration-200 ${
              holding ? "scale-95" : "scale-100"
            } ${flickerCue ? "opacity-40" : "opacity-100"}`}
          >
            <span className="absolute inset-0 rounded-full border-2 border-blue-500/80 shadow-[0_0_32px_rgba(37,99,235,0.22)]" />
            <span className="absolute inset-3.5 rounded-full border-2 border-teal-500/85 bg-white/90 backdrop-blur-md shadow-[inset_0_0_24px_rgba(20,184,166,0.12)]" />
            <span className="relative z-10 flex flex-col items-center text-center px-6">
              <Hand className="h-7 w-7 text-[#2563eb] mb-2" />
              <span className="font-display text-2xl font-bold tracking-wide text-[#0b162c] whitespace-pre-line leading-tight">
                {centerTitle}
              </span>
              <span className="mt-2 text-xs text-slate-600 font-medium">
                {holding ? "Keep holding..." : "Hold 3s for Silent Alert"}
              </span>
            </span>
          </button>
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl border border-sky-200/90 bg-white/90 flex items-center gap-3 shadow-sm">
              <div className="h-9 w-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                <Battery className="h-4 w-4 text-amber-600" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 font-medium">Battery</div>
                <div className="text-lg font-bold text-[#0b162c] leading-tight">{batteryPct}%</div>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl border border-sky-200/90 bg-white/90 flex items-center gap-3 shadow-sm">
              <div className="h-9 w-9 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center shrink-0">
                <Clock className="h-4 w-4 text-[#2563eb]" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 font-medium">ETA</div>
                <div className="text-lg font-bold text-[#0b162c] leading-tight">
                  {formatEtaTime(etaMinutes, simNowMs)}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="py-3 px-3 rounded-xl border border-sky-300 bg-white/90 text-[#0b162c] font-semibold text-xs flex items-center justify-center gap-1.5 shadow-sm"
            >
              <MapPin className="h-4 w-4 text-[#2563eb]" />
              Find Safe House
            </button>
            <button
              type="button"
              onClick={() => setConfirmCompleteOpen(true)}
              className="py-3 px-3 rounded-xl bg-[#2563eb] text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow-md"
            >
              <CheckCircle2 className="h-4 w-4" />
              I&apos;ve Reached Safely
            </button>
          </div>
        </div>
      </div>

      {drawerOpen && (
        <div className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-sm flex items-end justify-center">
          <div className="w-full max-w-md rounded-t-3xl border-t border-sky-200 bg-white p-5 space-y-4 max-h-[85vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#0b162c]">Safety Controls &amp; Safe Havens</h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-lg bg-sky-50 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Track my live Sanjh route: ${watchLink}`)}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp {g1.name}
              </a>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Track my live Sanjh route: ${watchLink}`)}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp {g2.name}
              </a>
            </div>
            <div className="space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                Nearest Safe Places (Shared with Guardians)
              </div>
              {shelters.slice(0, 5).map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl bg-sky-50/70 border border-sky-200 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-[#0b162c] truncate">{s.name}</div>
                    <div className="text-[11px] text-slate-600">
                      {s.category} · {s.distance_m ?? Math.round(s.distance_km * 1000)}m ·{" "}
                      {s.opening_hours || "24/7"}
                    </div>
                  </div>
                  <div className="shrink-0 flex items-center gap-1.5">
                    {(s.phone || s.emergency_phone) && (
                      <a
                        href={`tel:${s.phone || s.emergency_phone}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold"
                      >
                        <PhoneCall className="h-3 w-3" />
                        {s.phone ? "Call" : `Call ${s.emergency_phone}`}
                      </a>
                    )}
                    <a
                      href={s.maps_url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => {
                        sendHeartbeat({ trip_id: tripId, lat, lon, safe_house_target: s });
                        showToast(`Heading to ${s.name}`);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-semibold"
                    >
                      <Navigation className="h-3 w-3" />
                      Walk
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {confirmCompleteOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-emerald-200 bg-white p-6 space-y-4 shadow-2xl text-center">
            <h2 className="font-display text-xl font-bold text-[#0b162c]">
              Are you sure you&apos;ve reached safely?
            </h2>
            <p className="text-xs text-slate-600">
              This will close your safety watch and send a safe-arrival confirmation email.
            </p>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmCompleteOpen(false)}
                className="py-3 px-3 rounded-xl border border-sky-200 bg-sky-50 text-slate-700 font-semibold text-xs"
              >
                No, Continue
              </button>
              <button
                type="button"
                onClick={handleComplete}
                className="py-3 px-3 rounded-xl bg-emerald-600 text-white font-semibold text-xs"
              >
                Yes, I&apos;m Safe
              </button>
            </div>
          </div>
        </div>
      )}

      {checkInCountdown !== null && (
        <div className="fixed inset-0 z-40 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-amber-300 bg-white p-6 space-y-4 shadow-2xl text-center">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-mono font-semibold">
              SAFETY CHECK
            </div>
            <h2 className="font-display text-xl font-bold text-[#0b162c]">Are you okay?</h2>
            <p className="text-xs text-slate-600">
              You appear stopped away from your planned route. Tap within{" "}
              <span className="font-mono font-bold text-rose-600">{checkInCountdown}s</span> or your
              guardians will be alerted.
            </p>
            <div className="text-3xl font-mono font-extrabold text-[#2563eb]">
              {checkInCountdown}s
            </div>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  checkInDismissedAtRef.current = Date.now();
                  setCheckInCountdown(null);
                  showToast("Check-in confirmed");
                }}
                className="py-3 px-3 rounded-xl bg-[#2563eb] text-white font-semibold text-xs"
              >
                I&apos;m Safe
              </button>
              <button
                type="button"
                onClick={() => {
                  setCheckInCountdown(null);
                  triggerSilentHold();
                }}
                className="py-3 px-3 rounded-xl bg-rose-600 text-white font-semibold text-xs"
              >
                Alert Now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
