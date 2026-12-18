import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BatteryWarning,
  Bike,
  Bus,
  CloudFog,
  MapPin,
  RadioTower,
  ShieldCheck,
  Snowflake,
  TrainFront,
  X,
} from "lucide-react";
import { CircleMarker, MapContainer, TileLayer, useMapEvents } from "react-leaflet";
import { isApiConfigured, startTrip } from "../lib/api";
import { findOfflineShelters } from "../lib/offlineShelters";
import { computeTravelRisk } from "../lib/travelRisk";

const GUARDIANS_STORAGE_KEY = "sanjh_guardians_v1";

const DEMO_PRESETS = [
  {
    id: "dense_fog_crawl",
    title: "Dense Fog Crawl (120m vis)",
    subtitle: "Slow on-route crawl · no false alarm",
    icon: CloudFog,
    dot: "bg-amber-500",
    mode: "two_wheeler",
    start_lat: 30.7931,
    start_lon: 76.4956,
    battery_pct: 68,
  },
  {
    id: "rural_dead_zone",
    title: "Rural Dead-Zone Timeout",
    subtitle: "Step Functions escalates on silence",
    icon: RadioTower,
    dot: "bg-blue-600",
    mode: "bus",
    start_lat: 30.6924,
    start_lon: 76.4041,
    battery_pct: 54,
  },
  {
    id: "battery_cliff",
    title: "4°C Battery Cliff",
    subtitle: "Post-dusk <15% pre-shutdown alert",
    icon: BatteryWarning,
    dot: "bg-rose-500",
    mode: "two_wheeler",
    start_lat: 30.635,
    start_lon: 76.384,
    battery_pct: 14,
  },
];

const MODES = [
  { id: "two_wheeler", label: "Two-Wheeler / Auto", icon: Bike },
  { id: "bus", label: "Bus", icon: Bus },
  { id: "train", label: "Train", icon: TrainFront },
];

function PinDropHandler({ onPick }) {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function loadSavedGuardians() {
  try {
    const raw = localStorage.getItem(GUARDIANS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return {
          g1: parsed[0] || { slot: 1, name: "", email: "", phone: "" },
          g2: parsed[1] || { slot: 2, name: "", email: "", phone: "" },
        };
      }
    }
  } catch {
    // ignore
  }
  return {
    g1: { slot: 1, name: "", email: "", phone: "" },
    g2: { slot: 2, name: "", email: "", phone: "" },
  };
}

export default function LandingPage() {
  const navigate = useNavigate();
  const initial = loadSavedGuardians();
  const [showDemo, setShowDemo] = useState(
    () => new URLSearchParams(window.location.search).get("demo") === "1"
  );

  const [destination, setDestination] = useState("Patiala Bus Stand");
  const [destCoords, setDestCoords] = useState(null);
  const [mapPickerOpen, setMapPickerOpen] = useState(false);
  const [pinPos, setPinPos] = useState([30.3398, 76.4017]);
  const [destSuggestions, setDestSuggestions] = useState([
    { display_name: "Patiala Bus Stand, Patiala, Punjab", lat: 30.3398, lon: 76.4017 },
    { display_name: "IIT Ropar, Rupnagar, Punjab", lat: 30.9686, lon: 76.4733 },
    { display_name: "ISBT Sector 43, Chandigarh", lat: 30.7194, lon: 76.7484 },
    { display_name: "Sirhind Junction Railway Station, Punjab", lat: 30.6311, lon: 76.3812 },
    { display_name: "Thapar Institute, Patiala, Punjab", lat: 30.3564, lon: 76.3647 },
  ]);
  const [showDestMenu, setShowDestMenu] = useState(false);
  const [durationHours, setDurationHours] = useState(1);
  const [durationMinutes, setDurationMinutes] = useState(0);
  const expectedMinutes = durationHours * 60 + durationMinutes;
  const [mode, setMode] = useState("two_wheeler");
  const [travelerName, setTravelerName] = useState("Harshdeep");
  const [travelerPhone, setTravelerPhone] = useState("");
  const [g1, setG1] = useState(initial.g1);
  const [g2, setG2] = useState(initial.g2);
  const [loadingKey, setLoadingKey] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(GUARDIANS_STORAGE_KEY, JSON.stringify([g1, g2]));
    } catch {
      // ignore
    }
  }, [g1, g2]);

  useEffect(() => {
    const q = destination.trim();
    if (q.length < 3) return;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&countrycodes=in&limit=6&addressdetails=1&q=${encodeURIComponent(
            q
          )}`
        );
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          setDestSuggestions(data);
        }
      } catch {
        // keep default suggestions if offline
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [destination]);

  const handleMapPinPick = async (lat, lon) => {
    setPinPos([lat, lon]);
    setDestCoords({ lat, lon });
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}`
      );
      const data = await res.json();
      if (data?.display_name) {
        const shortLabel = data.display_name.split(",").slice(0, 3).join(", ");
        setDestination(shortLabel);
        return;
      }
    } catch {
      // fallback to coordinates
    }
    setDestination(`${lat.toFixed(4)}, ${lon.toFixed(4)}`);
  };

  const buildGuardiansPayload = (allowDemoDefaults = false) => {
    const primary = {
      slot: 1,
      name: g1.name.trim() || (allowDemoDefaults ? "Primary Guardian" : ""),
      email: g1.email.trim() || (allowDemoDefaults ? "guardian1@example.com" : ""),
      phone: g1.phone.trim() || (allowDemoDefaults ? "+919876543210" : ""),
    };
    const list = [primary];
    if (g2.name.trim() || g2.email.trim() || g2.phone.trim()) {
      list.push({
        slot: 2,
        name: g2.name.trim() || "Secondary Guardian",
        email: g2.email.trim(),
        phone: g2.phone.trim(),
      });
    } else if (allowDemoDefaults) {
      list.push({
        slot: 2,
        name: "Hostel Contact",
        email: "guardian2@example.com",
        phone: "+919876500000",
      });
    }
    return list;
  };

  const launchTrip = async ({ preset = null } = {}) => {
    setError("");
    if (!preset && (!g1.name.trim() || !g1.email.trim() || !g1.phone.trim())) {
      setError("Guardian 1 name, email, and phone are required.");
      return;
    }

    const key = preset ? preset.id : "custom";
    setLoadingKey(key);
    const guardians = buildGuardiansPayload(Boolean(preset));

    let liveCoords = null;
    let liveBattery = null;
    if (!preset) {
      if (navigator.geolocation) {
        liveCoords = await new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
            () => resolve(null),
            { enableHighAccuracy: true, timeout: 3500, maximumAge: 10000 }
          );
        });
      }
      if (navigator.getBattery) {
        try {
          const bat = await navigator.getBattery();
          if (typeof bat.level === "number") liveBattery = Math.round(bat.level * 100);
        } catch {
          // ignore
        }
      }
    }

    const payload = {
      mode: preset ? preset.mode : mode,
      destination: destination.trim() || "Patiala",
      ...(destCoords ? { dest_lat: destCoords.lat, dest_lon: destCoords.lon } : {}),
      expected_minutes: Number(expectedMinutes) || 60,
      traveler_name: travelerName.trim() || "Traveler",
      traveler_phone: travelerPhone.trim(),
      guardians,
      ...(preset
        ? {
            demo_preset: preset.id,
            start_lat: preset.start_lat,
            start_lon: preset.start_lon,
            battery_pct: preset.battery_pct,
          }
        : {
            ...(liveCoords ? { start_lat: liveCoords.lat, start_lon: liveCoords.lon } : {}),
            ...(liveBattery != null ? { battery_pct: liveBattery } : {}),
          }),
    };

    try {
      let tripResult;
      if (isApiConfigured()) {
        tripResult = await startTrip(payload);
      } else {
        tripResult = {
          trip_id: `demo-${Date.now().toString(36)}`,
          status: "ACTIVE",
          mode: payload.mode,
          timeout_seconds: 120,
          shared_shelters: findOfflineShelters(
            payload.start_lat || 30.9686,
            payload.start_lon || 76.4733,
            3
          ),
          local_preview: true,
        };
      }

      sessionStorage.setItem(
        `sanjh_trip_${tripResult.trip_id}`,
        JSON.stringify({ ...payload, ...tripResult })
      );
      navigate(`/ride?tripId=${encodeURIComponent(tripResult.trip_id)}`);
    } catch (err) {
      setError(err.message || "Unable to start trip.");
    } finally {
      setLoadingKey("");
    }
  };

  const risk = computeTravelRisk({
    etaMinutes: expectedMinutes,
    sunsetRaw: "17:25",
    visibilityM: 1000,
  });

  return (
    <div className="min-h-[100dvh] winter-snow-bg text-[#0b162c] flex flex-col">
      {/* Crisp Winter Hacks Top Navbar */}
      <header className="sticky top-0 z-20 bg-white/85 backdrop-blur-md border-b border-sky-200/80">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-[#2563eb] text-white flex items-center justify-center shadow-sm">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <span className="text-base font-bold tracking-tight text-[#0b162c]">
              Sanjh <span className="text-sky-600 font-normal text-sm">साँझ</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowDemo((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[11px] font-semibold uppercase tracking-wider text-sky-900 transition"
            >
              {showDemo ? "Hide Demo" : "Judge Demo"}
            </button>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {isApiConfigured() ? "AWS Live" : "Local"}
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Hero Header */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-sky-200 text-[11px] font-mono uppercase tracking-wider text-sky-900 shadow-sm">
              <Snowflake className="h-3 w-3 text-sky-600" />
              Winter Commute Companion
            </span>
            <span className="px-3 py-1 rounded-full bg-white/90 border border-sky-200 text-[11px] font-mono uppercase tracking-wider text-slate-600 shadow-sm">
              AWS Step Functions · Zero Login
            </span>
          </div>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-[#0b162c] leading-[1.05]">
            SANJH SAFETY WATCH
          </h1>
          <p className="text-sm text-slate-600 max-w-xl leading-relaxed">
            Cloud-backed winter travel safety. Even if your phone loses signal in dense fog or powers
            off in the cold, AWS keeps watching and alerts your guardians automatically.
          </p>
        </section>

        {/* 3 One-Click Demo Presets (toggled via Judge Demo or ?demo=1) */}
        {showDemo && (
          <section className="space-y-2.5">
            <p className="text-[11px] font-mono uppercase tracking-widest text-sky-900/70">
              1-Click Judge Demo Presets
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {DEMO_PRESETS.map((preset) => {
                const Icon = preset.icon;
                const isBusy = loadingKey === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={Boolean(loadingKey)}
                    onClick={() => launchTrip({ preset })}
                    className="text-left p-4 rounded-2xl border border-sky-200 bg-white/90 hover:bg-white hover:border-blue-400 shadow-sm transition disabled:opacity-50"
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0b162c]">
                      <span className={`h-2 w-2 rounded-full ${preset.dot}`} />
                      <Icon className="h-3.5 w-3.5 text-sky-700" />
                      <span className="truncate">{isBusy ? "Starting..." : preset.title}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-600 leading-snug">
                      {preset.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Crisp Frosted White Trip Setup Card */}
        <section className="rounded-2xl border border-sky-200/90 bg-white/90 backdrop-blur-md p-5 sm:p-6 space-y-5 shadow-lg shadow-sky-900/5">
          <div className="flex items-center justify-between border-b border-sky-100 pb-3">
            <h2 className="text-sm font-bold text-[#0b162c] uppercase tracking-wider font-mono">
              Start Protected Commute
            </h2>
            <span className="text-[11px] font-medium text-sky-700">Live GPS &amp; Weather</span>
          </div>

          {error && (
            <div className="p-3 rounded-xl border border-rose-300 bg-rose-50 text-rose-800 text-xs font-medium">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="relative">
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Destination (Place, Street, or Pin)
                </label>
                <button
                  type="button"
                  onClick={() => setMapPickerOpen(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563eb] hover:underline"
                >
                  <MapPin className="h-3 w-3" />
                  Drop Pin on Map
                </button>
              </div>
              <input
                type="text"
                value={destination}
                onFocus={() => setShowDestMenu(true)}
                onBlur={() => setTimeout(() => setShowDestMenu(false), 180)}
                onChange={(e) => {
                  setDestination(e.target.value);
                  setShowDestMenu(true);
                }}
                placeholder="Search landmark, street, or area..."
                className="w-full rounded-xl bg-sky-50/70 border border-sky-200 px-3.5 py-2.5 text-sm text-[#0b162c] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
              />
              {showDestMenu && destSuggestions.length > 0 && (
                <div className="absolute z-20 left-0 right-0 mt-1 rounded-xl border border-sky-200 bg-white shadow-xl max-h-56 overflow-y-auto">
                  {destSuggestions.map((place, idx) => {
                    const label = (place.display_name || "").split(",").slice(0, 3).join(", ");
                    return (
                      <button
                        key={`${label}-${idx}`}
                        type="button"
                        onMouseDown={() => {
                          setDestination(label);
                          if (place.lat && place.lon) {
                            setDestCoords({ lat: Number(place.lat), lon: Number(place.lon) });
                            setPinPos([Number(place.lat), Number(place.lon)]);
                          }
                          setShowDestMenu(false);
                        }}
                        className="w-full text-left px-3.5 py-2.5 text-xs font-medium text-slate-800 hover:bg-sky-50 border-b border-sky-100 last:border-b-0"
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Expected Duration (HH : MM)
              </label>
              <div className="flex items-center gap-1.5 rounded-xl bg-sky-50/70 border border-sky-200 px-3 py-2 focus-within:border-blue-500 focus-within:bg-white">
                <select
                  aria-label="Duration hours"
                  value={durationHours}
                  onChange={(e) => setDurationHours(Number(e.target.value))}
                  className="bg-transparent text-sm font-mono font-semibold text-[#0b162c] focus:outline-none cursor-pointer"
                >
                  {Array.from({ length: 13 }, (_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, "0")} hr
                    </option>
                  ))}
                </select>
                <span className="font-mono font-bold text-slate-400">:</span>
                <select
                  aria-label="Duration minutes"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="bg-transparent text-sm font-mono font-semibold text-[#0b162c] focus:outline-none cursor-pointer"
                >
                  {[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => (
                    <option key={m} value={m}>
                      {String(m).padStart(2, "0")} min
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Your Name
              </label>
              <input
                type="text"
                value={travelerName}
                onChange={(e) => setTravelerName(e.target.value)}
                placeholder="Your name"
                className="w-full rounded-xl bg-sky-50/70 border border-sky-200 px-3.5 py-2.5 text-sm text-[#0b162c] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Your Phone (optional)
              </label>
              <input
                type="tel"
                value={travelerPhone}
                onChange={(e) => setTravelerPhone(e.target.value)}
                placeholder="+91..."
                className="w-full rounded-xl bg-sky-50/70 border border-sky-200 px-3.5 py-2.5 text-sm text-[#0b162c] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
              />
            </div>
          </div>

          {/* Transport Mode */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
              Transport Mode
            </label>
            <div className="grid grid-cols-3 gap-2 p-1 rounded-xl bg-sky-50 border border-sky-200">
              {MODES.map((m) => {
                const Icon = m.icon;
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition ${
                      active
                        ? "bg-[#2563eb] text-white shadow-sm"
                        : "text-slate-600 hover:text-[#0b162c]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span className="truncate">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2 Guardians */}
          <div className="space-y-3">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-700">Guardian 1 (Required)</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Name"
                  value={g1.name}
                  onChange={(e) => setG1({ ...g1, name: e.target.value })}
                  className="rounded-xl bg-sky-50/70 border border-sky-200 px-3 py-2 text-xs text-[#0b162c] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={g1.email}
                  onChange={(e) => setG1({ ...g1, email: e.target.value })}
                  className="rounded-xl bg-sky-50/70 border border-sky-200 px-3 py-2 text-xs text-[#0b162c] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                />
                <input
                  type="tel"
                  placeholder="Phone"
                  value={g1.phone}
                  onChange={(e) => setG1({ ...g1, phone: e.target.value })}
                  className="rounded-xl bg-sky-50/70 border border-sky-200 px-3 py-2 text-xs text-[#0b162c] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-slate-500">Guardian 2 (Optional)</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Name"
                  value={g2.name}
                  onChange={(e) => setG2({ ...g2, name: e.target.value })}
                  className="rounded-xl bg-sky-50/70 border border-sky-200 px-3 py-2 text-xs text-[#0b162c] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={g2.email}
                  onChange={(e) => setG2({ ...g2, email: e.target.value })}
                  className="rounded-xl bg-sky-50/70 border border-sky-200 px-3 py-2 text-xs text-[#0b162c] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                />
                <input
                  type="tel"
                  placeholder="Phone"
                  value={g2.phone}
                  onChange={(e) => setG2({ ...g2, phone: e.target.value })}
                  className="rounded-xl bg-sky-50/70 border border-sky-200 px-3 py-2 text-xs text-[#0b162c] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                />
              </div>
            </div>
          </div>

          {/* ETA vs Sunset Risk Preview Badge */}
          <div
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold ${
              risk.level === "red"
                ? "border-rose-300 bg-rose-50 text-rose-800"
                : risk.level === "amber"
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-emerald-300 bg-emerald-50 text-emerald-800"
            }`}
          >
            {risk.badgeText} · ETA {risk.etaLabel}
          </div>

          <button
            type="button"
            disabled={Boolean(loadingKey)}
            onClick={() => launchTrip()}
            className="w-full py-3.5 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-semibold text-sm shadow-md shadow-blue-600/20 transition disabled:opacity-50"
          >
            {loadingKey === "custom" ? "Starting Cloud Watch..." : "Start Protected Commute →"}
          </button>
        </section>
      </main>

      <footer className="py-5 text-center text-[11px] text-slate-600">
        © Geoapify | © OpenStreetMap contributors
      </footer>

      {/* Drop Pin Map Picker Modal */}
      {mapPickerOpen && (
        <div className="fixed inset-0 z-30 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-sky-200 bg-white overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-sky-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#0b162c]">Tap Anywhere to Drop Destination Pin</h3>
                <p className="text-[11px] text-slate-500 truncate max-w-xs">{destination}</p>
              </div>
              <button
                type="button"
                onClick={() => setMapPickerOpen(false)}
                className="p-1.5 rounded-lg bg-sky-50 text-slate-600 hover:text-[#0b162c]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="h-72 w-full">
              <MapContainer center={pinPos} zoom={13} className="h-full w-full">
                <TileLayer
                  url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                  attribution="© OpenStreetMap contributors"
                />
                <PinDropHandler onPick={handleMapPinPick} />
                <CircleMarker
                  center={pinPos}
                  radius={9}
                  pathOptions={{ color: "#2563eb", fillColor: "#2563eb", fillOpacity: 0.9 }}
                />
              </MapContainer>
            </div>
            <div className="p-3 border-t border-sky-100 flex justify-end">
              <button
                type="button"
                onClick={() => setMapPickerOpen(false)}
                className="px-4 py-2 rounded-xl bg-[#2563eb] text-white text-xs font-semibold"
              >
                Confirm Pin
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
