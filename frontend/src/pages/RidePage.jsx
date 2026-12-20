import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CircleMarker, MapContainer, TileLayer, useMap } from "react-leaflet";
import {
  Battery,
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
import {
  computeTravelRisk,
  formatEtaTime,
  formatSunsetDisplay,
  formatVisibilityTier,
} from "../lib/travelRisk";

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
  const [toastMsg, setToastMsg] = useState("");
  const [checkInCountdown, setCheckInCountdown] = useState(null);
  const [confirmCompleteOpen, setConfirmCompleteOpen] = useState(false);
  const checkInDismissedAtRef = useRef(0);

  const holdTimerRef = useRef(null);
  const wakeLockRef = useRef(null);
  const lastTapRef = useRef(0);
  const lowBatteryAlertedRef = useRef(false);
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

  // Device battery where supported (initial read + live levelchange listener)
  useEffect(() => {
    if (!navigator.getBattery) return;
    let mounted = true;
    let batteryObj = null;
    const handleLevelChange = () => {
      if (mounted && batteryObj && typeof batteryObj.level === "number") {
        setBatteryPct(Math.round(batteryObj.level * 100));
      }
    };
    navigator
      .getBattery()
      .then((bat) => {
        if (!mounted) return;
        batteryObj = bat;
        handleLevelChange();
        bat.addEventListener("levelchange", handleLevelChange);
      })
      .catch(() => {});
    return () => {
      mounted = false;
      if (batteryObj) {
        batteryObj.removeEventListener("levelchange", handleLevelChange);
      }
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
        else if ((payload.is_post_dusk_override || isPostDusk) && payload.battery_pct < 15)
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
    [tripId, lat, lon, speedKmh, batteryPct]
  );

  // Arm 60-second check-in modal whenever backend classifies CHECK_IN_ARMED
  useEffect(() => {
    if (status === "CHECK_IN_ARMED") {
      if (checkInCountdown === null && Date.now() - checkInDismissedAtRef.current > 300000) {
        setCheckInCountdown(60);
        if (navigator.vibrate) {
          try {
            navigator.vibrate([150, 80, 150]);
          } catch {
            // ignore
          }
        }
      }
    } else if (checkInCountdown !== null) {
      setCheckInCountdown(null);
    }
  }, [status, checkInCountdown]);

  useEffect(() => {
    if (checkInCountdown === null) return;
    if (checkInCountdown <= 0) {
      setCheckInCountdown(null);
      dispatchHeartbeat({ silent_escalation: true });
      showToast("No check-in response — alerted guardians");
      return;
    }
    const timer = setTimeout(() => {
      setCheckInCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [checkInCountdown, dispatchHeartbeat]);

  // Automatic post-dusk low-battery (<15%) alert dispatch as soon as battery drops below 15%
  useEffect(() => {
    if (!tripId || trip?.demo_preset) return;
    if (status === "COMPLETED" || status === "ESCALATED" || status === "LOW_BATTERY_ALERT") return;
    if (isPostDusk && batteryPct < 15 && !lowBatteryAlertedRef.current) {
      lowBatteryAlertedRef.current = true;
      dispatchHeartbeat({ battery_pct: batteryPct });
      showToast(`Post-dusk low battery (${batteryPct}%) · guardian alert sent`);
    } else if (batteryPct >= 15) {
      lowBatteryAlertedRef.current = false;
    }
  }, [tripId, trip?.demo_preset, status, isPostDusk, batteryPct, dispatchHeartbeat]);

  // Automatic live GPS heartbeat: 8s when TEST_MODE timeout <= 60s, else 30s
  useEffect(() => {
    if (!tripId || trip?.demo_preset || !isApiConfigured()) return;
    if (status === "COMPLETED" || status === "ESCALATED") return;
    const timeoutSec = Number(trip?.timeout_seconds || 120);
    const intervalMs = timeoutSec <= 60 ? 8000 : 30000;
    // Send an immediate ping on /ride open so Step Functions timer resets right away
    dispatchHeartbeat();
    const timer = setInterval(() => {
      dispatchHeartbeat();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [tripId, trip?.demo_preset, trip?.timeout_seconds, status, dispatchHeartbeat]);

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
    setConfirmCompleteOpen(false);
    setStatus("COMPLETED");
  };

  const handleCloseWindow = () => {
    window.close();
    window.location.href = "/";
  };

  const guardians = trip?.guardians || [];
  const g1 = guardians[0] || { name: "Guardian 1" };
  const g2 = guardians[1] || { name: "Guardian 2" };
  const buildWhatsAppLink = (name) =>
    `https://wa.me/?text=${encodeURIComponent(
      `Hi ${name}, track my live Sanjh route here: ${watchUrl}`
    )}`;

  if (status === "COMPLETED") {
    return (
      <div className="fixed inset-0 z-50 bg-emerald-600 text-white flex flex-col items-center justify-center p-6 text-center space-y-5">
        <div className="h-20 w-20 rounded-full bg-white/20 flex items-center justify-center">
          <CheckCircle2 className="h-12 w-12 text-white" />
        </div>
        <div className="space-y-2 max-w-sm">
          <h1 className="font-display text-3xl font-bold">Reached Safely!</h1>
          <p className="text-sm text-emerald-50 leading-relaxed">
            Your cloud watch is closed and safe-arrival emails have been sent to your guardians.
          </p>
        </div>
        <button
          type="button"
          onClick={handleCloseWindow}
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
            {holding ? "Hold 3s for Silent Alert..." : "Stealth OLED Mode · Cloud Watching"}
          </p>
          <p className="text-[11px] text-slate-700">Hold 3s to alert · Double-tap to exit</p>
        </div>
      </div>
    );
  }

  const centerTitle =
    status === "ESCALATED"
      ? "EMERGENCY\nALERT SENT"
      : status === "LOW_BATTERY_ALERT"
      ? "LOW BATTERY\nALERT"
      : status === "CHECK_IN_ARMED"
      ? "SAFETY\nCHECK"
      : status === "COMPLETED"
      ? "ARRIVED\nSAFELY"
      : status === "FOG_DELAY"
      ? "DENSE FOG\nWATCH"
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
                ? `${(visibilityM / 1000).toFixed(1)} km`
                : `${visibilityM}m`}{" "}
              · {formatVisibilityTier(visibilityM, isPostDusk)}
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
            <div className="p-3.5 rounded-2xl border border-sky-200/90 bg-white/90 backdrop-blur-md flex items-center gap-3 shadow-sm">
              <div className="h-9 w-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                <Battery className="h-4 w-4 text-amber-600" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 font-medium">Battery</div>
                <div className="text-lg font-bold text-[#0b162c] leading-tight">{batteryPct}%</div>
              </div>
            </div>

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
              onClick={() => setConfirmCompleteOpen(true)}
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

            {/* Call 112 + Guardian View */}
            <div className="grid grid-cols-2 gap-2">
              <a
                href="tel:112"
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold"
              >
                <PhoneCall className="h-3.5 w-3.5" />
                Call 112
              </a>
              <Link
                to={`/watch/${tripId}`}
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-sky-50 border border-sky-200 text-slate-700 text-xs font-semibold"
              >
                <ExternalLink className="h-3.5 w-3.5 text-[#2563eb]" />
                Guardian Watch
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

          </div>
        </div>
      )}

      {/* Confirm Safe Arrival (Yes / No) Modal */}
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
                onClick={handleCompleteTrip}
                className="py-3 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs"
              >
                Yes, I&apos;m Safe
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 60-Second Off-Route Check-In Modal (CHECK_IN_ARMED) */}
      {checkInCountdown !== null && (
        <div className="fixed inset-0 z-40 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-amber-300 bg-white p-6 space-y-4 shadow-2xl text-center">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-mono font-semibold">
              SAFETY CHECK
            </div>
            <h2 className="font-display text-xl font-bold text-[#0b162c]">Are you okay?</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              {visibilityM < 200
                ? "You stopped away from your route in low visibility."
                : "You appear stopped away from your planned route."}{" "}
              Tap below within{" "}
              <span className="font-mono font-bold text-rose-600">{checkInCountdown}s</span> to
              confirm you&apos;re safe, or we&apos;ll alert your guardians.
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
                  setStatus("ACTIVE");
                  showToast("Check-in confirmed — watch resumed");
                }}
                className="py-3 px-3 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-semibold text-xs"
              >
                I&apos;m Safe
              </button>
              <button
                type="button"
                onClick={() => {
                  setCheckInCountdown(null);
                  dispatchHeartbeat({ silent_escalation: true });
                  showToast("Alert sent to guardians");
                }}
                className="py-3 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs"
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
