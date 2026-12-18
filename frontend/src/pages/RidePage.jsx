import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CircleMarker, MapContainer, TileLayer, useMap } from "react-leaflet";
import {
  Battery,
  BatteryWarning,
  CheckCircle2,
  Clock,
  CloudFog,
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
import { computeTravelRisk, formatEtaTime, formatSunsetDisplay } from "../lib/travelRisk";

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
  const [visibilityM, setVisibilityM] = useState(trip?.weather?.visibility_m ?? 1000);
  const [temperatureC, setTemperatureC] = useState(trip?.weather?.temperature_c ?? null);
  const [sunsetIst, setSunsetIst] = useState(formatSunsetDisplay(trip?.weather?.sunset_ist));
  const [isPostDusk, setIsPostDusk] = useState(trip?.weather?.is_post_dusk ?? false);
  const [batteryPct, setBatteryPct] = useState(trip?.battery_pct ?? 78);
  const [etaMinutes, setEtaMinutes] = useState(trip?.expected_minutes ?? 60);
  const [lat, setLat] = useState(trip?.start_lat ?? 30.9686);
  const [lon, setLon] = useState(trip?.start_lon ?? 76.4733);
  const [speedKmh, setSpeedKmh] = useState(0);
  const [shelters, setShelters] = useState(
    trip?.shared_shelters?.length
      ? trip.shared_shelters
      : findOfflineShelters(trip?.start_lat ?? 30.9686, trip?.start_lon ?? 76.4733, 3)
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
        if (data.temperature_c != null) setTemperatureC(data.temperature_c);
        if (data.sunset_ist) setSunsetIst(formatSunsetDisplay(data.sunset_ist));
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

  // Live geolocation for background map + initial shelter refresh when not in a demo preset
  const firstFixSentRef = useRef(false);
  useEffect(() => {
    if (trip?.demo_preset || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const nextLat = pos.coords.latitude;
        const nextLon = pos.coords.longitude;
        const nextSpeed = pos.coords.speed != null ? Math.round(pos.coords.speed * 3.6) : 0;
        setLat(nextLat);
        setLon(nextLon);
        setSpeedKmh(nextSpeed);

        if (!firstFixSentRef.current) {
          firstFixSentRef.current = true;
          getSafeHouses(nextLat, nextLon, tripId).then((res) => {
            if (res?.shelters?.length) setShelters(res.shelters);
          });
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [trip?.demo_preset, tripId]);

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
        if (res.temperature_c != null) setTemperatureC(res.temperature_c);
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
    <div className="relative min-h-[100dvh] w-full overflow-hidden winter-snow-bg text-[#0b162c] flex flex-col">
      {/* Live Current-Location Background Map */}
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
        {/* Crisp Winter Hacks icy-sky wash for readability */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#e8f4ff]/85 via-[#d8ebff]/55 to-[#e2f0ff]/90" />
      </div>

      {/* Foreground Minimal UI */}
      <div className="relative z-10 flex-1 max-w-md w-full mx-auto px-4 sm:px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col justify-between">
        {/* Top Bar + Destination Pill */}
        <div className="space-y-3">
          <header className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="text-xl font-extrabold tracking-tight text-[#0b162c]">Sanjh</span>
              <span className="h-2 w-2 rounded-full bg-[#2563eb] -mt-2" />
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-amber-300 bg-amber-50/90 text-amber-900 text-xs font-semibold shadow-sm backdrop-blur-md">
                <Sunrise className="h-3.5 w-3.5 text-amber-600" />
                Sunset {sunsetIst}
              </span>
              <button
                type="button"
                onClick={() => setStealthMode(true)}
                title="Stealth OLED Mode"
                className="p-2 rounded-full border border-sky-200 bg-white/90 hover:bg-white text-slate-700 shadow-sm backdrop-blur-md"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                title="Controls & Guardians"
                className="p-2 rounded-full border border-sky-200 bg-white/90 hover:bg-white text-slate-700 shadow-sm backdrop-blur-md"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          {/* Destination Pill + Live Weather Pill */}
          <div className="flex items-center justify-between gap-2 px-4 py-3 rounded-2xl border border-sky-200/90 bg-white/90 backdrop-blur-md text-sm text-[#0b162c] shadow-sm">
            <div className="flex items-center gap-2.5 min-w-0">
              <MapPin className="h-4 w-4 text-[#2563eb] shrink-0" />
              <span className="truncate font-medium">To: {trip?.destination || "Patiala Bus Stand"}</span>
            </div>
            <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-[11px] font-semibold text-sky-900">
              <CloudFog className="h-3 w-3 text-[#2563eb]" />
              {temperatureC != null ? `${temperatureC}°C · ` : ""}
              {visibilityM >= 1000
                ? `${(visibilityM / 1000).toFixed(1)} km vis`
                : `${visibilityM}m fog`}
            </span>
          </div>

          {/* Sunset + Visibility vs ETA Risk Badge */}
          {(() => {
            const risk = computeTravelRisk({
              etaMinutes,
              sunsetRaw: sunsetIst,
              visibilityM,
            });
            const badgeStyle =
              risk.level === "red"
                ? "border-rose-300 bg-rose-50/95 text-rose-800"
                : risk.level === "amber"
                ? "border-amber-300 bg-amber-50/95 text-amber-900"
                : "border-emerald-300 bg-emerald-50/95 text-emerald-800";
            return (
              <div className={`px-3.5 py-2 rounded-xl border text-xs font-semibold shadow-sm backdrop-blur-md ${badgeStyle}`}>
                {risk.badgeText}
              </div>
            );
          })()}

          {!online && (
            <div className="px-3.5 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-medium flex items-center gap-2">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              Offline · {queuedCount} ping(s) queued
            </div>
          )}

          {toastMsg && (
            <div className="px-3.5 py-2 rounded-xl border border-blue-200 bg-white/95 text-blue-900 text-xs font-medium text-center shadow-sm">
              {toastMsg}
            </div>
          )}
        </div>

        {/* Center Dual-Ring Hero Button */}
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

        {/* Bottom 2 Telemetry Cards + Action Buttons */}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleSimulateBatteryDrop}
              title="Tap to simulate cold battery <15%"
              className="text-left p-3.5 rounded-2xl border border-sky-200/90 bg-white/90 backdrop-blur-md flex items-center gap-3 hover:border-blue-400 shadow-sm transition"
            >
              <div className="h-9 w-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                <Battery className="h-4 w-4 text-amber-600" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 font-medium">Battery</div>
                <div className="text-lg font-bold text-[#0b162c] leading-tight">{batteryPct}%</div>
              </div>
            </button>

            <div className="p-3.5 rounded-2xl border border-sky-200/90 bg-white/90 backdrop-blur-md flex items-center gap-3 shadow-sm">
              <div className="h-9 w-9 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center shrink-0">
                <Clock className="h-4 w-4 text-[#2563eb]" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 font-medium">ETA</div>
                <div className="text-lg font-bold text-[#0b162c] leading-tight">
                  {formatEtaTime(etaMinutes)}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleFindSafeHouse}
              className="py-3 px-3 rounded-xl border border-sky-300 bg-white/90 hover:bg-white text-[#0b162c] font-semibold text-xs flex items-center justify-center gap-1.5 shadow-sm backdrop-blur-md"
            >
              <MapPin className="h-4 w-4 text-[#2563eb]" />
              Find Safe House
            </button>

            <button
              type="button"
              onClick={handleCompleteTrip}
              className="py-3 px-3 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow-md shadow-blue-600/20"
            >
              <CheckCircle2 className="h-4 w-4" />
              I&apos;ve Reached Safely
            </button>
          </div>
        </div>
      </div>

      {/* Slide-Up Drawer for Safe Houses, WhatsApp Guardians, 112 & Simulator */}
      {drawerOpen && (
        <div className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-sm flex items-end justify-center">
          <div className="w-full max-w-md rounded-t-3xl border-t border-sky-200 bg-white p-5 space-y-4 max-h-[85vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#0b162c]">Safety Controls &amp; Safe Havens</h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-lg bg-sky-50 text-slate-500 hover:text-[#0b162c]"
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
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">WhatsApp {g1.name}</span>
              </a>
              <a
                href={buildWhatsAppLink(g2.name)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">WhatsApp {g2.name}</span>
              </a>
            </div>

            {/* Call 112 + Battery <15% + Guardian View */}
            <div className="grid grid-cols-3 gap-2">
              <a
                href="tel:112"
                className="flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold"
              >
                <PhoneCall className="h-3.5 w-3.5" />
                Call 112
              </a>
              <button
                type="button"
                onClick={handleSimulateBatteryDrop}
                className="flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-sky-50 border border-sky-200 text-slate-700 text-xs font-medium"
              >
                <BatteryWarning className="h-3.5 w-3.5 text-rose-500" />
                &lt;15% Test
              </button>
              <Link
                to={`/watch/${tripId}`}
                className="flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-sky-50 border border-sky-200 text-slate-700 text-xs font-medium"
              >
                <ExternalLink className="h-3.5 w-3.5 text-[#2563eb]" />
                Watch
              </Link>
            </div>

            {/* Nearest 24/7 Safe Havens (1 km max priority) */}
            <div className="space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                Nearest Safe Places (≤ 1 km · Shared with Guardians)
              </div>
              {shelters.slice(0, 5).map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl bg-sky-50/70 border border-sky-200 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-[#0b162c] truncate">{s.name}</div>
                    <div className="text-[11px] text-slate-600">
                      {s.category} · {s.distance_m != null ? `${s.distance_m}m` : `${s.distance_km} km`} ·{" "}
                      {s.opening_hours || "24/7"}
                    </div>
                    {s.address && (
                      <div className="text-[11px] text-slate-500 truncate">{s.address}</div>
                    )}
                  </div>
                  <div className="shrink-0 flex items-center gap-1.5">
                    {s.phone && (
                      <a
                        href={`tel:${s.phone}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold"
                      >
                        <PhoneCall className="h-3 w-3" />
                        Call
                      </a>
                    )}
                    <a
                      href={s.maps_url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => {
                        dispatchHeartbeat({ safe_house_target: s });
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

            {/* Corridor & Fog Simulator (shown only in ?demo=1 or demo preset trips) */}
            {(trip?.demo_preset || new URLSearchParams(window.location.search).get("demo") === "1") && (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 space-y-2.5 text-xs">
                <div className="text-[#0b162c] font-semibold">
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
                  className="w-full accent-[#2563eb]"
                />
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-slate-600">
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
                      className="w-full accent-[#2563eb]"
                    />
                  </label>
                  <label className="text-slate-600">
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
                      className="w-full accent-[#2563eb]"
                    />
                  </label>
                </div>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-slate-700">
                    <input
                      type="checkbox"
                      checked={isPostDusk}
                      onChange={(e) => {
                        setSimulatorTouched(true);
                        setIsPostDusk(e.target.checked);
                      }}
                      className="accent-[#2563eb]"
                    />
                    Post-Dusk
                  </label>
                  <button
                    type="button"
                    onClick={() => dispatchHeartbeat()}
                    className="px-3 py-1.5 rounded-lg bg-[#2563eb] text-white font-semibold"
                  >
                    Send Ping
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
