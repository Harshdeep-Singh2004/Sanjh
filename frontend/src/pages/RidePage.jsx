import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BatteryWarning,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudFog,
  ExternalLink,
  EyeOff,
  MapPin,
  MessageCircle,
  Navigation,
  PhoneCall,
  ShieldAlert,
  WifiOff,
} from "lucide-react";
import { completeTrip, getSafeHouses, getTrip, isApiConfigured, sendHeartbeat } from "../lib/api";
import { enqueuePing, flushQueuedPings, getQueuedPings } from "../lib/offlineQueue";
import { findOfflineShelters } from "../lib/offlineShelters";

const CORRIDOR_STOPS = [
  { label: "IIT Ropar (Rupnagar)", lat: 30.9686, lon: 76.4733 },
  { label: "Morinda", lat: 30.7931, lon: 76.4956 },
  { label: "Bassi Pathana", lat: 30.6924, lon: 76.4041 },
  { label: "Sirhind", lat: 30.635, lon: 76.384 },
  { label: "Patiala ISBT", lat: 30.3398, lon: 76.4017 },
];

export default function RidePage() {
  const [params] = useSearchParams();
  const tripId = params.get("tripId") || "";

  const [trip, setTrip] = useState(() => {
    try {
      const cached = sessionStorage.getItem(`sanjh_trip_${tripId}`);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });

  const [status, setStatus] = useState(trip?.status || "ACTIVE");
  const [statusReason, setStatusReason] = useState("Cloud monitoring active");
  const [visibilityM, setVisibilityM] = useState(trip?.weather?.visibility_m ?? 180);
  const [sunsetIst, setSunsetIst] = useState(trip?.weather?.sunset_ist || "17:25");
  const [isPostDusk, setIsPostDusk] = useState(trip?.weather?.is_post_dusk ?? true);
  const [batteryPct, setBatteryPct] = useState(trip?.battery_pct ?? 68);
  const [lat, setLat] = useState(trip?.start_lat ?? 30.7931);
  const [lon, setLon] = useState(trip?.start_lon ?? 76.4956);
  const [speedKmh, setSpeedKmh] = useState(14);
  const [shelters, setShelters] = useState(
    trip?.shared_shelters?.length ? trip.shared_shelters : findOfflineShelters(30.7931, 76.4956, 3)
  );
  const [online, setOnline] = useState(navigator.onLine);
  const [queuedCount, setQueuedCount] = useState(() => getQueuedPings(tripId).length);
  const [stealthMode, setStealthMode] = useState(false);
  const [holding, setHolding] = useState(false);
  const [flickerCue, setFlickerCue] = useState(false);
  const [scrubberOpen, setScrubberOpen] = useState(false);
  const [stopIndex, setStopIndex] = useState(1);
  const [actionMsg, setActionMsg] = useState("");

  const holdTimerRef = useRef(null);
  const wakeLockRef = useRef(null);
  const lastTapRef = useRef(0);

  const watchUrl = `${window.location.origin}/watch/${tripId}`;

  // Hydrate trip from backend if available
  useEffect(() => {
    if (!tripId || !isApiConfigured()) return;
    getTrip(tripId)
      .then((data) => {
        setTrip((prev) => ({ ...prev, ...data }));
        if (data.status) setStatus(data.status);
        if (data.status_reason) setStatusReason(data.status_reason);
        if (data.visibility_m != null) setVisibilityM(data.visibility_m);
        if (data.sunset_ist) setSunsetIst(data.sunset_ist);
        if (data.battery_pct != null) setBatteryPct(data.battery_pct);
        if (data.shared_shelters?.length) setShelters(data.shared_shelters);
      })
      .catch(() => {});
  }, [tripId]);

  // Read device battery where supported (Android Chrome)
  useEffect(() => {
    if (!navigator.getBattery) return;
    let mounted = true;
    navigator
      .getBattery()
      .then((bat) => {
        if (mounted && typeof bat.level === "number") {
          setBatteryPct(Math.round(bat.level * 100));
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const dispatchHeartbeat = useCallback(
    async (overrides = {}) => {
      const payload = {
        trip_id: tripId,
        lat: overrides.lat ?? lat,
        lon: overrides.lon ?? lon,
        speed_kmh: overrides.speed_kmh ?? speedKmh,
        battery_pct: overrides.battery_pct ?? batteryPct,
        visibility_override_m: overrides.visibility_override_m ?? visibilityM,
        is_post_dusk_override: overrides.is_post_dusk_override ?? isPostDusk,
        silent_escalation: Boolean(overrides.silent_escalation),
        ...(overrides.safe_house_target ? { safe_house_target: overrides.safe_house_target } : {}),
        timestamp: Math.floor(Date.now() / 1000),
      };

      if (!navigator.onLine || !isApiConfigured()) {
        if (!navigator.onLine) {
          const count = enqueuePing(tripId, payload);
          setQueuedCount(count);
          setActionMsg(`Offline — queued ping #${count} locally`);
          return null;
        }
        // Local preview mode without backend URL
        if (payload.silent_escalation) {
          setStatus("ESCALATED");
          setStatusReason("3-second silent escalation triggered (local preview)");
        } else if (payload.is_post_dusk_override && payload.battery_pct < 15) {
          setStatus("LOW_BATTERY_ALERT");
          setStatusReason("Post-dusk battery dropped below 15% (local preview)");
        } else if (payload.visibility_override_m < 200 && payload.speed_kmh <= 28) {
          setStatus("FOG_DELAY");
          setStatusReason(`Slow on-route crawl in ${payload.visibility_override_m}m fog`);
        } else {
          setStatus("ACTIVE");
          setStatusReason("On route (local preview)");
        }
        return null;
      }

      try {
        const res = await sendHeartbeat(payload);
        setStatus(res.status);
        setStatusReason(res.reason || "Heartbeat recorded");
        if (res.shared_shelters?.length) setShelters(res.shared_shelters);
        return res;
      } catch {
        const count = enqueuePing(tripId, payload);
        setQueuedCount(count);
        setActionMsg(`Network issue — queued ping #${count} locally`);
        return null;
      }
    },
    [tripId, lat, lon, speedKmh, batteryPct, visibilityM, isPostDusk]
  );

  // Online/offline listeners + auto-flush queued pings in timestamp order
  useEffect(() => {
    const handleOnline = async () => {
      setOnline(true);
      if (isApiConfigured() && tripId) {
        const { flushed } = await flushQueuedPings(tripId, sendHeartbeat);
        setQueuedCount(getQueuedPings(tripId).length);
        if (flushed > 0) setActionMsg(`Reconnected — flushed ${flushed} queued ping(s)`);
      }
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [tripId]);

  // Screen Wake Lock in Stealth Mode
  useEffect(() => {
    if (!stealthMode) {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      return;
    }
    if (navigator.wakeLock?.request) {
      navigator.wakeLock
        .request("screen")
        .then((sentinel) => {
          wakeLockRef.current = sentinel;
        })
        .catch(() => {});
    }
    return () => {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [stealthMode]);

  const triggerSilentHold = () => {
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
    dispatchHeartbeat({ silent_escalation: true });
    setActionMsg("Silent escalation sent to cloud & guardians");
  };

  const handleStealthPointerDown = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      // Double-tap exits Stealth Mode
      clearTimeout(holdTimerRef.current);
      setHolding(false);
      setStealthMode(false);
      return;
    }
    lastTapRef.current = now;
    setHolding(true);
    clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(triggerSilentHold, 3000);
  };

  const cancelStealthHold = () => {
    setHolding(false);
    clearTimeout(holdTimerRef.current);
  };

  const handleFindSafeHouse = async () => {
    setActionMsg("Finding nearest 24/7 safe havens...");
    const res = await getSafeHouses(lat, lon, tripId);
    if (res?.shelters?.length) {
      setShelters(res.shelters);
      setActionMsg(
        res.offline
          ? "Offline fallback: showing nearest bundled 24/7 safe havens"
          : "Updated nearest 24/7 safe havens"
      );
    }
  };

  const handleNavigateShelter = (shelter) => {
    dispatchHeartbeat({ safe_house_target: shelter });
    setActionMsg(`Heading to ${shelter.name} — shared with guardians`);
  };

  const handleSimulateBatteryDrop = async () => {
    setBatteryPct(12);
    setIsPostDusk(true);
    await dispatchHeartbeat({ battery_pct: 12, is_post_dusk_override: true });
    setActionMsg("Cold battery <15% pre-alert sent");
  };

  const handleCompleteTrip = async () => {
    if (isApiConfigured() && tripId) {
      try {
        await completeTrip({ trip_id: tripId, completed_by: "traveler" });
      } catch {
        // ignore
      }
    }
    setStatus("COMPLETED");
    setStatusReason("Safe arrival confirmed");
    setActionMsg("Trip closed safely. Guardians can see you arrived.");
  };

  const guardians = trip?.guardians || [];
  const g1 = guardians[0] || { name: "Guardian 1" };
  const g2 = guardians[1] || { name: "Guardian 2" };
  const buildWhatsAppLink = (guardianName) => {
    const text = `Hi ${guardianName}, I'm commuting via Sanjh. Track my live route & safe havens here (no login needed): ${watchUrl}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  };

  if (stealthMode) {
    return (
      <div
        onPointerDown={handleStealthPointerDown}
        onPointerUp={cancelStealthHold}
        onPointerCancel={cancelStealthHold}
        onPointerLeave={cancelStealthHold}
        className={`fixed inset-0 bg-[#000000] select-none flex flex-col items-center justify-center p-6 transition-opacity duration-200 ${
          flickerCue ? "opacity-40" : "opacity-100"
        }`}
      >
        <div className="text-center space-y-3 pointer-events-none">
          <div className="h-2.5 w-2.5 rounded-full bg-emerald-500/50 mx-auto" />
          <p className="text-xs text-slate-600 tracking-wide">
            {holding ? "Hold 3s for silent escalation..." : "Stealth OLED Mode · Cloud Watching"}
          </p>
          <p className="text-[11px] text-slate-700">
            Hold 3s anywhere for silent alert · Double-tap to exit
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050608] text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-slate-800/80 bg-[#080a0f]">
        <div className="max-w-2xl mx-auto px-4 py-3.5 flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-base">Sanjh Ride</span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                {status}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">{statusReason}</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 text-slate-300 flex items-center gap-1">
              <CloudFog className="h-3.5 w-3.5 text-amber-400" />
              {visibilityM}m · Dusk {sunsetIst}
            </span>
            <button
              type="button"
              onClick={() => setStealthMode(true)}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium flex items-center gap-1.5"
            >
              <EyeOff className="h-3.5 w-3.5" />
              Stealth
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-5 space-y-4">
        {!online && (
          <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200 text-xs flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              Offline mode — GPS pings are queued locally ({queuedCount} pending) and will flush on reconnect.
            </span>
          </div>
        )}

        {actionMsg && (
          <div className="p-3 rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-200 text-xs">
            {actionMsg}
          </div>
        )}

        {/* Side-by-side WhatsApp Share Buttons */}
        <div className="grid grid-cols-2 gap-2.5">
          <a
            href={buildWhatsAppLink(g1.name)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 text-xs font-medium"
          >
            <MessageCircle className="h-4 w-4 shrink-0" />
            <span className="truncate">WhatsApp {g1.name}</span>
          </a>
          <a
            href={buildWhatsAppLink(g2.name)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 text-xs font-medium"
          >
            <MessageCircle className="h-4 w-4 shrink-0" />
            <span className="truncate">WhatsApp {g2.name}</span>
          </a>
        </div>

        {/* Direct Emergency Row */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleFindSafeHouse}
            className="flex items-center justify-center gap-2 py-3 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs"
          >
            <MapPin className="h-4 w-4" />
            Find Safe House
          </button>
          <a
            href="tel:112"
            className="flex items-center justify-center gap-2 py-3 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-200 font-semibold text-xs"
          >
            <PhoneCall className="h-4 w-4" />
            Call 112
          </a>
        </div>

        {/* Cold Battery Drop Button + Guardian Link */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleSimulateBatteryDrop}
            className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-200 text-xs font-medium"
          >
            <BatteryWarning className="h-4 w-4" />
            Simulate Cold Battery Drop (&lt;15%)
          </button>
          <Link
            to={`/watch/${tripId}`}
            className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[#0b0e14] hover:bg-slate-900 border border-slate-800 text-slate-200 text-xs font-medium"
          >
            <ExternalLink className="h-4 w-4 text-amber-400" />
            Open Guardian Dashboard
          </Link>
        </div>

        {/* Shared Nearest 24/7 Safe Havens */}
        <section className="rounded-2xl border border-slate-800 bg-[#0b0e14] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Shared 24/7 Safe Havens (Visible to Guardians)
            </h2>
            <span className="text-[11px] text-slate-500">Battery: {batteryPct}%</span>
          </div>
          <div className="space-y-2.5">
            {shelters.slice(0, 3).map((s) => (
              <div
                key={s.id}
                className="p-3 rounded-xl border border-slate-800 bg-[#06080c] flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{s.name}</div>
                  <div className="text-xs text-slate-400 truncate">
                    {s.category} · {s.distance_km} km · {s.address}
                  </div>
                </div>
                <a
                  href={s.maps_url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => handleNavigateShelter(s)}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-200 text-xs font-medium"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  Navigate Now
                </a>
              </div>
            ))}
          </div>
        </section>

        {/* Collapsible Corridor / Fog / Dusk Scrubber for Demo & Testing */}
        <section className="rounded-2xl border border-slate-800 bg-[#0b0e14] overflow-hidden">
          <button
            type="button"
            onClick={() => setScrubberOpen((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-medium text-slate-300 hover:bg-slate-900/50"
          >
            <span className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              Corridor &amp; Weather Simulator (Rupnagar → Sirhind → Patiala)
            </span>
            {scrubberOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {scrubberOpen && (
            <div className="px-4 pb-4 pt-2 border-t border-slate-800/80 space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">
                  Corridor Position: <strong className="text-slate-200">{CORRIDOR_STOPS[stopIndex].label}</strong>
                </label>
                <input
                  type="range"
                  min={0}
                  max={CORRIDOR_STOPS.length - 1}
                  value={stopIndex}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setStopIndex(idx);
                    setLat(CORRIDOR_STOPS[idx].lat);
                    setLon(CORRIDOR_STOPS[idx].lon);
                  }}
                  className="w-full accent-amber-400"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Visibility ({visibilityM}m)</label>
                  <input
                    type="range"
                    min={50}
                    max={2000}
                    step={10}
                    value={visibilityM}
                    onChange={(e) => setVisibilityM(Number(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Speed ({speedKmh} km/h)</label>
                  <input
                    type="range"
                    min={0}
                    max={80}
                    value={speedKmh}
                    onChange={(e) => setSpeedKmh(Number(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={isPostDusk}
                    onChange={(e) => setIsPostDusk(e.target.checked)}
                    className="accent-amber-400"
                  />
                  Post-Dusk (after {sunsetIst} IST)
                </label>
                <button
                  type="button"
                  onClick={() => dispatchHeartbeat()}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-semibold"
                >
                  Send Heartbeat
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Bottom Safe Arrival Button */}
        <button
          type="button"
          onClick={handleCompleteTrip}
          className="w-full py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2"
        >
          <CheckCircle2 className="h-5 w-5" />
          I&apos;ve Reached Safely
        </button>
      </main>
    </div>
  );
}
