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
  WifiOff,
} from "lucide-react";
import { completeTrip, getSafeHouses, getTrip, isApiConfigured, sendHeartbeat } from "../lib/api";
import { enqueuePing, flushQueuedPings, getQueuedPings } from "../lib/offlineQueue";
import { findOfflineShelters } from "../lib/offlineShelters";

const CORRIDOR_STOPS = [
  { label: "IIT Ropar", lat: 30.9686, lon: 76.4733 },
  { label: "Morinda", lat: 30.7931, lon: 76.4956 },
  { label: "Bassi Pathana", lat: 30.6924, lon: 76.4041 },
  { label: "Sirhind", lat: 30.635, lon: 76.384 },
  { label: "Patiala", lat: 30.3398, lon: 76.4017 },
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
  const [statusReason, setStatusReason] = useState("Cloud watching");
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
          setActionMsg(`Offline · queued ping #${count}`);
          return null;
        }
        if (payload.silent_escalation) {
          setStatus("ESCALATED");
          setStatusReason("Silent escalation sent");
        } else if (payload.is_post_dusk_override && payload.battery_pct < 15) {
          setStatus("LOW_BATTERY_ALERT");
          setStatusReason("Post-dusk battery <15%");
        } else if (payload.visibility_override_m < 200 && payload.speed_kmh <= 28) {
          setStatus("FOG_DELAY");
          setStatusReason(`Fog crawl (${payload.visibility_override_m}m)`);
        } else {
          setStatus("ACTIVE");
          setStatusReason("On route");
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
        setActionMsg(`Queued ping #${count} locally`);
        return null;
      }
    },
    [tripId, lat, lon, speedKmh, batteryPct, visibilityM, isPostDusk]
  );

  useEffect(() => {
    const handleOnline = async () => {
      setOnline(true);
      if (isApiConfigured() && tripId) {
        const { flushed } = await flushQueuedPings(tripId, sendHeartbeat);
        setQueuedCount(getQueuedPings(tripId).length);
        if (flushed > 0) setActionMsg(`Flushed ${flushed} queued ping(s)`);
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
    setActionMsg("Silent escalation sent");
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
    setHolding(true);
    clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(triggerSilentHold, 3000);
  };

  const cancelStealthHold = () => {
    setHolding(false);
    clearTimeout(holdTimerRef.current);
  };

  const handleFindSafeHouse = async () => {
    const res = await getSafeHouses(lat, lon, tripId);
    if (res?.shelters?.length) {
      setShelters(res.shelters);
      setActionMsg(res.offline ? "Showing offline safe havens" : "Updated nearest safe havens");
    }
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
    setStatusReason("Arrived safely");
    setActionMsg("Trip closed safely");
  };

  const guardians = trip?.guardians || [];
  const g1 = guardians[0] || { name: "Guardian 1" };
  const g2 = guardians[1] || { name: "Guardian 2" };
  const buildWhatsAppLink = (name) =>
    `https://wa.me/?text=${encodeURIComponent(
      `Hi ${name}, track my live Sanjh route here: ${watchUrl}`
    )}`;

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
        <div className="text-center space-y-2 pointer-events-none">
          <div className="h-2 w-2 rounded-full bg-emerald-500/50 mx-auto" />
          <p className="text-xs text-slate-600">
            {holding ? "Hold 3s for silent alert..." : "Stealth Mode · Cloud Watching"}
          </p>
          <p className="text-[11px] text-slate-700">Hold 3s to alert · Double-tap to exit</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050608] text-slate-100 flex flex-col">
      <header className="max-w-xl w-full mx-auto px-5 pt-6 pb-4 flex items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-base font-semibold">Sanjh</span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-amber-300">
              {status}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">{statusReason}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-slate-400 flex items-center gap-1">
            <CloudFog className="h-3.5 w-3.5 text-amber-400" />
            {visibilityM}m · {sunsetIst}
          </span>
          <button
            type="button"
            onClick={() => setStealthMode(true)}
            className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs flex items-center gap-1.5"
          >
            <EyeOff className="h-3.5 w-3.5" />
            Stealth
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-xl w-full mx-auto px-5 pb-10 space-y-4">
        {!online && (
          <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" />
            Offline · {queuedCount} ping(s) queued
          </div>
        )}

        {actionMsg && (
          <div className="px-3.5 py-2.5 rounded-xl border border-white/10 bg-white/[0.03] text-xs text-slate-300">
            {actionMsg}
          </div>
        )}

        {/* WhatsApp Share */}
        <div className="grid grid-cols-2 gap-2.5">
          <a
            href={buildWhatsAppLink(g1.name)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-200 text-xs font-medium"
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">WhatsApp {g1.name}</span>
          </a>
          <a
            href={buildWhatsAppLink(g2.name)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-200 text-xs font-medium"
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">WhatsApp {g2.name}</span>
          </a>
        </div>

        {/* Emergency Row */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleFindSafeHouse}
            className="flex items-center justify-center gap-2 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs"
          >
            <MapPin className="h-4 w-4" />
            Find Safe House
          </button>
          <a
            href="tel:112"
            className="flex items-center justify-center gap-2 py-3 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 font-semibold text-xs"
          >
            <PhoneCall className="h-4 w-4" />
            Call 112
          </a>
        </div>

        {/* Cold Battery Drop + Guardian Dashboard */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleSimulateBatteryDrop}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] text-xs text-slate-300"
          >
            <BatteryWarning className="h-3.5 w-3.5 text-rose-400" />
            Battery &lt;15%
          </button>
          <Link
            to={`/watch/${tripId}`}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] text-xs text-slate-300"
          >
            <ExternalLink className="h-3.5 w-3.5 text-amber-400" />
            Guardian View
          </Link>
        </div>

        {/* Nearest 24/7 Safe Havens */}
        <section className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 space-y-2.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="uppercase tracking-wider">Nearest 24/7 Safe Havens</span>
            <span>{batteryPct}% battery</span>
          </div>
          <div className="space-y-2">
            {shelters.slice(0, 3).map((s) => (
              <div
                key={s.id}
                className="p-3 rounded-xl bg-black/40 border border-white/5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-100 truncate">{s.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {s.category} · {s.distance_km} km
                  </div>
                </div>
                <a
                  href={s.maps_url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => {
                    dispatchHeartbeat({ safe_house_target: s });
                    setActionMsg(`Heading to ${s.name}`);
                  }}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-sky-200"
                >
                  <Navigation className="h-3 w-3" />
                  Walk
                </a>
              </div>
            ))}
          </div>
        </section>

        {/* Collapsible Simulator */}
        <section className="rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
          <button
            type="button"
            onClick={() => setScrubberOpen((v) => !v)}
            className="w-full px-4 py-2.5 flex items-center justify-between text-xs text-slate-400 hover:text-slate-200"
          >
            <span>Corridor &amp; Fog Simulator</span>
            {scrubberOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {scrubberOpen && (
            <div className="px-4 pb-4 pt-2 border-t border-white/5 space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">
                  Stop: <span className="text-slate-200">{CORRIDOR_STOPS[stopIndex].label}</span>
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
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-slate-400">
                  <input
                    type="checkbox"
                    checked={isPostDusk}
                    onChange={(e) => setIsPostDusk(e.target.checked)}
                    className="accent-amber-400"
                  />
                  Post-Dusk
                </label>
                <button
                  type="button"
                  onClick={() => dispatchHeartbeat()}
                  className="px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950 font-semibold"
                >
                  Send Ping
                </button>
              </div>
            </div>
          )}
        </section>

        <button
          type="button"
          onClick={handleCompleteTrip}
          className="w-full py-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2"
        >
          <CheckCircle2 className="h-4 w-4" />
          I&apos;ve Reached Safely
        </button>
      </main>
    </div>
  );
}
