import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CircleMarker, MapContainer, TileLayer, useMap } from "react-leaflet";
import {
  Battery,
  BatteryWarning,
  CheckCircle2,
  Clock,
  ExternalLink,
  EyeOff,
  Hand,
  MapPin,
  MessageCircle,
  Navigation,
  PhoneCall,
  SlidersHorizontal,
  Sunrise,
  WifiOff,
  X,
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

function RecenterMap({ lat, lon }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lon], map.getZoom(), { animate: true });
  }, [lat, lon, map]);
  return null;
}

function formatEtaTime(etaMinutes) {
  const target = new Date(Date.now() + (Number(etaMinutes) || 45) * 60000);
  return target.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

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
  const [visibilityM, setVisibilityM] = useState(trip?.weather?.visibility_m ?? 180);
  const [sunsetIst, setSunsetIst] = useState(trip?.weather?.sunset_ist || "5:22 PM");
  const [isPostDusk, setIsPostDusk] = useState(trip?.weather?.is_post_dusk ?? true);
  const [batteryPct, setBatteryPct] = useState(trip?.battery_pct ?? 42);
  const [etaMinutes, setEtaMinutes] = useState(trip?.expected_minutes ?? 45);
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [simulatorTouched, setSimulatorTouched] = useState(false);
  const [stopIndex, setStopIndex] = useState(1);
  const [toastMsg, setToastMsg] = useState("");

  const holdTimerRef = useRef(null);
  const wakeLockRef = useRef(null);
  const lastTapRef = useRef(0);
  const watchUrl = `${window.location.origin}/watch/${tripId}`;

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 3500);
  };

  // Hydrate from backend
  useEffect(() => {
    if (!tripId || !isApiConfigured()) return;
    getTrip(tripId)
      .then((data) => {
        setTrip((prev) => ({ ...prev, ...data }));
        if (data.status) setStatus(data.status);
        if (data.visibility_m != null) setVisibilityM(data.visibility_m);
        if (data.sunset_ist) setSunsetIst(data.sunset_ist);
        if (data.battery_pct != null) setBatteryPct(data.battery_pct);
        if (data.eta_minutes != null) setEtaMinutes(data.eta_minutes);
        if (data.last_lat != null && data.last_lon != null) {
          setLat(Number(data.last_lat));
          setLon(Number(data.last_lon));
        }
        if (data.shared_shelters?.length) setShelters(data.shared_shelters);
      })
      .catch(() => {});
  }, [tripId]);

  // Live geolocation for background map when not in a demo preset
  useEffect(() => {
    if (trip?.demo_preset || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setLat(pos.coords.latitude);
        setLon(pos.coords.longitude);
        if (pos.coords.speed != null) {
          setSpeedKmh(Math.round(pos.coords.speed * 3.6));
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [trip?.demo_preset]);

  // Device battery where supported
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
      const useOverrides = simulatorTouched || overrides.visibility_override_m !== undefined || overrides.is_post_dusk_override !== undefined;
      const payload = {
        trip_id: tripId,
        lat: overrides.lat ?? lat,
        lon: overrides.lon ?? lon,
        speed_kmh: overrides.speed_kmh ?? speedKmh,
        battery_pct: overrides.battery_pct ?? batteryPct,
        ...(useOverrides
          ? {
              visibility_override_m: overrides.visibility_override_m ?? visibilityM,
              is_post_dusk_override: overrides.is_post_dusk_override ?? isPostDusk,
            }
          : {}),
        silent_escalation: Boolean(overrides.silent_escalation),
        ...(overrides.safe_house_target ? { safe_house_target: overrides.safe_house_target } : {}),
        timestamp: Math.floor(Date.now() / 1000),
      };

      if (!navigator.onLine || !isApiConfigured()) {
        if (!navigator.onLine) {
          const count = enqueuePing(tripId, payload);
          setQueuedCount(count);
          showToast(`Offline · queued ping #${count}`);
          return null;
        }
        if (payload.silent_escalation) setStatus("ESCALATED");
        else if (payload.is_post_dusk_override && payload.battery_pct < 15)
          setStatus("LOW_BATTERY_ALERT");
        else if (payload.visibility_override_m < 200 && payload.speed_kmh <= 28)
          setStatus("FOG_DELAY");
        else setStatus("ACTIVE");
        return null;
      }

      try {
        const res = await sendHeartbeat(payload);
        setStatus(res.status);
        if (res.visibility_m != null) setVisibilityM(res.visibility_m);
        if (res.is_post_dusk != null) setIsPostDusk(res.is_post_dusk);
        if (res.eta_minutes != null) setEtaMinutes(res.eta_minutes);
        if (res.shared_shelters?.length) setShelters(res.shared_shelters);
        return res;
      } catch {
        const count = enqueuePing(tripId, payload);
        setQueuedCount(count);
        showToast(`Queued ping #${count} locally`);
        return null;
      }
    },
    [tripId, lat, lon, speedKmh, batteryPct, visibilityM, isPostDusk, simulatorTouched]
  );

  // Automatic 30s live GPS heartbeat on real commutes (non-preset)
  useEffect(() => {
    if (!tripId || trip?.demo_preset || !isApiConfigured()) return;
    if (status === "COMPLETED" || status === "ESCALATED") return;
    const timer = setInterval(() => {
      dispatchHeartbeat();
    }, 30000);
    return () => clearInterval(timer);
  }, [tripId, trip?.demo_preset, status, dispatchHeartbeat]);

  // Offline queue auto-flush
  useEffect(() => {
    const handleOnline = async () => {
      setOnline(true);
      if (isApiConfigured() && tripId) {
        const { flushed } = await flushQueuedPings(tripId, sendHeartbeat);
        setQueuedCount(getQueuedPings(tripId).length);
        if (flushed > 0) showToast(`Flushed ${flushed} queued ping(s)`);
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

  // Wake Lock in Stealth Mode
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
        .then((s) => {
          wakeLockRef.current = s;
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
    showToast("Silent escalation sent to guardians");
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

  const handleFindSafeHouse = async () => {
    setDrawerOpen(true);
    const res = await getSafeHouses(lat, lon, tripId);
    if (res?.shelters?.length) {
      setShelters(res.shelters);
    }
  };

  const handleSimulateBatteryDrop = async () => {
    setBatteryPct(12);
    setIsPostDusk(true);
    await dispatchHeartbeat({ battery_pct: 12, is_post_dusk_override: true });
    showToast("Cold battery <15% pre-alert sent");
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
    showToast("Safe arrival confirmed!");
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
            {holding ? "Hold 3s for Silent Alert..." : "Stealth OLED Mode · Cloud Watching"}
          </p>
          <p className="text-[11px] text-slate-700">Hold 3s to alert · Double-tap to exit</p>
        </div>
      </div>
    );
  }

  const centerTitle =
    status === "ESCALATED"
      ? "ALERT\nSENT"
      : status === "COMPLETED"
      ? "ARRIVED\nSAFELY"
      : status === "FOG_DELAY"
      ? "FOG\nWATCH"
      : "ACTIVE\nWATCH";

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-[#050608] text-slate-100 flex flex-col">
      {/* Live Current-Location Background Map */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <MapContainer
          center={[lat, lon]}
          zoom={14}
          zoomControl={false}
          attributionControl={false}
          dragging={false}
          scrollWheelZoom={false}
          className="h-full w-full dark-map-tiles opacity-40"
        >
          <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <RecenterMap lat={lat} lon={lon} />
          <CircleMarker
            center={[lat, lon]}
            radius={8}
            pathOptions={{ color: "#2dd4bf", fillColor: "#2dd4bf", fillOpacity: 0.9 }}
          />
        </MapContainer>
        {/* Dark vignette for clean readability */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#050608]/85 via-[#050608]/60 to-[#050608]/95" />
      </div>

      {/* Foreground Minimal UI */}
      <div className="relative z-10 flex-1 max-w-md w-full mx-auto px-5 pt-6 pb-6 flex flex-col justify-between">
        {/* Top Bar + Destination Pill */}
        <div className="space-y-4">
          <header className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="text-xl font-bold tracking-tight text-white">Sanjh</span>
              <span className="h-2 w-2 rounded-full bg-amber-400 -mt-2" />
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-300 text-xs font-medium backdrop-blur-md">
                <Sunrise className="h-3.5 w-3.5" />
                Sunset {sunsetIst}
              </span>
              <button
                type="button"
                onClick={() => setStealthMode(true)}
                title="Stealth OLED Mode"
                className="p-2 rounded-full border border-white/10 bg-black/50 hover:bg-white/10 text-slate-300 backdrop-blur-md"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                title="Controls & Guardians"
                className="p-2 rounded-full border border-white/10 bg-black/50 hover:bg-white/10 text-slate-300 backdrop-blur-md"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          {/* Destination Pill */}
          <div className="flex items-center gap-2.5 px-4 py-3 rounded-2xl border border-white/10 bg-[#0d1017]/80 backdrop-blur-md text-sm text-slate-200">
            <MapPin className="h-4 w-4 text-slate-400 shrink-0" />
            <span className="truncate">To: {trip?.destination || "Patiala Bus Stand"}</span>
          </div>

          {!online && (
            <div className="px-3.5 py-2 rounded-xl border border-amber-500/30 bg-amber-500/15 text-amber-200 text-xs flex items-center gap-2 backdrop-blur-md">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              Offline · {queuedCount} ping(s) queued
            </div>
          )}

          {toastMsg && (
            <div className="px-3.5 py-2 rounded-xl border border-teal-500/30 bg-teal-500/15 text-teal-200 text-xs text-center backdrop-blur-md">
              {toastMsg}
            </div>
          )}
        </div>

        {/* Center Dual-Ring Hero Button */}
        <div className="my-6 flex items-center justify-center">
          <button
            type="button"
            onPointerDown={handleRingPointerDown}
            onPointerUp={cancelHold}
            onPointerCancel={cancelHold}
            onPointerLeave={cancelHold}
            className={`relative h-60 w-60 rounded-full flex items-center justify-center select-none transition-transform duration-200 ${
              holding ? "scale-95" : "scale-100"
            } ${flickerCue ? "opacity-40" : "opacity-100"}`}
          >
            {/* Outer Amber Glow Ring */}
            <span className="absolute inset-0 rounded-full border-2 border-amber-400/80 shadow-[0_0_32px_rgba(251,191,36,0.35)]" />
            {/* Inner Teal Glow Ring */}
            <span className="absolute inset-3.5 rounded-full border-2 border-teal-400/85 bg-[#0b1016]/85 backdrop-blur-md shadow-[inset_0_0_24px_rgba(45,212,191,0.2)]" />

            <span className="relative z-10 flex flex-col items-center text-center px-6">
              <Hand className="h-7 w-7 text-slate-300 mb-2" />
              <span className="text-2xl font-bold tracking-wide text-white whitespace-pre-line leading-tight">
                {centerTitle}
              </span>
              <span className="mt-2 text-xs text-slate-400">
                {holding ? "Keep holding..." : "Hold 3s for Silent Alert"}
              </span>
            </span>
          </button>
        </div>

        {/* Bottom 2 Telemetry Cards + Action Buttons */}
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleSimulateBatteryDrop}
              title="Tap to simulate cold battery <15%"
              className="text-left p-3.5 rounded-2xl border border-amber-500/25 bg-[#0d1017]/85 backdrop-blur-md flex items-center gap-3 hover:border-amber-400/50 transition"
            >
              <div className="h-9 w-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <Battery className="h-4 w-4 text-amber-400" />
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Battery</div>
                <div className="text-lg font-bold text-white leading-tight">{batteryPct}%</div>
              </div>
            </button>

            <div className="p-3.5 rounded-2xl border border-teal-500/25 bg-[#0d1017]/85 backdrop-blur-md flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center shrink-0">
                <Clock className="h-4 w-4 text-teal-400" />
              </div>
              <div>
                <div className="text-[11px] text-slate-400">ETA</div>
                <div className="text-lg font-bold text-white leading-tight">
                  {formatEtaTime(etaMinutes)}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleFindSafeHouse}
              className="py-3 px-3 rounded-xl border border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 font-medium text-xs flex items-center justify-center gap-1.5 backdrop-blur-md"
            >
              <MapPin className="h-4 w-4" />
              Find Safe House
            </button>

            <button
              type="button"
              onClick={handleCompleteTrip}
              className="py-3 px-3 rounded-xl bg-teal-400 hover:bg-teal-300 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5"
            >
              <CheckCircle2 className="h-4 w-4" />
              I&apos;ve Reached Safely
            </button>
          </div>
        </div>
      </div>

      {/* Slide-Up Drawer for Safe Houses, WhatsApp Guardians, 112 & Simulator */}
      {drawerOpen && (
        <div className="fixed inset-0 z-30 bg-black/75 backdrop-blur-sm flex items-end justify-center">
          <div className="w-full max-w-md rounded-t-3xl border-t border-white/15 bg-[#0b0e14] p-5 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Safety Controls &amp; Safe Havens</h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-lg bg-white/5 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* WhatsApp Guardians */}
            <div className="grid grid-cols-2 gap-2">
              <a
                href={buildWhatsAppLink(g1.name)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-xs font-medium"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">WhatsApp {g1.name}</span>
              </a>
              <a
                href={buildWhatsAppLink(g2.name)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-xs font-medium"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">WhatsApp {g2.name}</span>
              </a>
            </div>

            {/* Call 112 + Battery <15% + Guardian View */}
            <div className="grid grid-cols-3 gap-2">
              <a
                href="tel:112"
                className="flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs font-medium"
              >
                <PhoneCall className="h-3.5 w-3.5" />
                Call 112
              </a>
              <button
                type="button"
                onClick={handleSimulateBatteryDrop}
                className="flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-white/5 border border-white/10 text-slate-200 text-xs"
              >
                <BatteryWarning className="h-3.5 w-3.5 text-rose-400" />
                &lt;15% Test
              </button>
              <Link
                to={`/watch/${tripId}`}
                className="flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-white/5 border border-white/10 text-slate-200 text-xs"
              >
                <ExternalLink className="h-3.5 w-3.5 text-amber-400" />
                Watch
              </Link>
            </div>

            {/* Nearest 24/7 Safe Havens */}
            <div className="space-y-2">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Nearest 24/7 Safe Havens (Shared with Guardians)
              </div>
              {shelters.slice(0, 3).map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl bg-black/40 border border-white/10 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-white truncate">{s.name}</div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {s.category} · {s.distance_km} km
                    </div>
                  </div>
                  <a
                    href={s.maps_url}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => {
                      dispatchHeartbeat({ safe_house_target: s });
                      showToast(`Heading to ${s.name}`);
                    }}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-500/15 border border-teal-500/30 text-teal-200 text-xs"
                  >
                    <Navigation className="h-3 w-3" />
                    Walk
                  </a>
                </div>
              ))}
            </div>

            {/* Corridor & Fog Simulator */}
            <div className="p-3 rounded-xl bg-black/30 border border-white/10 space-y-2.5 text-xs">
              <div className="text-slate-300 font-medium">
                Corridor Simulator ({CORRIDOR_STOPS[stopIndex].label})
              </div>
              <input
                type="range"
                min={0}
                max={CORRIDOR_STOPS.length - 1}
                value={stopIndex}
                onChange={(e) => {
                  const idx = Number(e.target.value);
                  setSimulatorTouched(true);
                  setStopIndex(idx);
                  setLat(CORRIDOR_STOPS[idx].lat);
                  setLon(CORRIDOR_STOPS[idx].lon);
                }}
                className="w-full accent-amber-400"
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="text-slate-400">
                  Vis: {visibilityM}m
                  <input
                    type="range"
                    min={50}
                    max={2000}
                    step={10}
                    value={visibilityM}
                    onChange={(e) => {
                      setSimulatorTouched(true);
                      setVisibilityM(Number(e.target.value));
                    }}
                    className="w-full accent-amber-400"
                  />
                </label>
                <label className="text-slate-400">
                  Speed: {speedKmh} km/h
                  <input
                    type="range"
                    min={0}
                    max={80}
                    value={speedKmh}
                    onChange={(e) => {
                      setSimulatorTouched(true);
                      setSpeedKmh(Number(e.target.value));
                    }}
                    className="w-full accent-amber-400"
                  />
                </label>
              </div>
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-slate-400">
                  <input
                    type="checkbox"
                    checked={isPostDusk}
                    onChange={(e) => {
                      setSimulatorTouched(true);
                      setIsPostDusk(e.target.checked);
                    }}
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
          </div>
        </div>
      )}
    </div>
  );
}
