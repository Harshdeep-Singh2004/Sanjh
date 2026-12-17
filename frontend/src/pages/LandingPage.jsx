import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BatteryWarning,
  Bike,
  Bus,
  CloudFog,
  RadioTower,
  ShieldCheck,
  TrainFront,
  UserPlus,
} from "lucide-react";
import { isApiConfigured, startTrip } from "../lib/api";
import { findOfflineShelters } from "../lib/offlineShelters";

const GUARDIANS_STORAGE_KEY = "sanjh_guardians_v1";

const DEMO_PRESETS = [
  {
    id: "dense_fog_crawl",
    title: "Dense Fog Crawl (120m vis)",
    subtitle: "Slow on-route crawl in <150m fog — stays calm without false alarm",
    icon: CloudFog,
    accent: "border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200",
    mode: "two_wheeler",
    start_lat: 30.7931,
    start_lon: 76.4956,
    battery_pct: 68,
  },
  {
    id: "rural_dead_zone",
    title: "Rural Dead-Zone Timeout",
    subtitle: "Cloud Step Functions waitForTaskToken escalates if signal drops",
    icon: RadioTower,
    accent: "border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200",
    mode: "bus",
    start_lat: 30.6924,
    start_lon: 76.4041,
    battery_pct: 54,
  },
  {
    id: "battery_cliff",
    title: "4°C Battery Cliff",
    subtitle: "Post-dusk battery <15% fires pre-shutdown briefing & shelter pins",
    icon: BatteryWarning,
    accent: "border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200",
    mode: "two_wheeler",
    start_lat: 30.635,
    start_lon: 76.384,
    battery_pct: 14,
  },
];

const MODES = [
  { id: "two_wheeler", label: "Two-Wheeler / Auto / Cab", icon: Bike, timeout: "10m" },
  { id: "bus", label: "Bus", icon: Bus, timeout: "15m" },
  { id: "train", label: "Train", icon: TrainFront, timeout: "25m" },
];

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
    // ignore storage parse errors
  }
  return {
    g1: { slot: 1, name: "", email: "", phone: "" },
    g2: { slot: 2, name: "", email: "", phone: "" },
  };
}

export default function LandingPage() {
  const navigate = useNavigate();
  const initial = loadSavedGuardians();

  const [destination, setDestination] = useState("Patiala");
  const [expectedMinutes, setExpectedMinutes] = useState(60);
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
      // ignore storage quota errors
    }
  }, [g1, g2]);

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
      setError("Please fill Guardian 1 name, email, and phone (or click a 1-click Demo Preset above).");
      return;
    }

    const key = preset ? preset.id : "custom";
    setLoadingKey(key);
    const guardians = buildGuardiansPayload(Boolean(preset));
    const payload = {
      mode: preset ? preset.mode : mode,
      destination: destination.trim() || "Patiala",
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
        : {}),
    };

    try {
      let tripResult;
      if (isApiConfigured()) {
        tripResult = await startTrip(payload);
      } else {
        const localId = `demo-${Date.now().toString(36)}`;
        tripResult = {
          trip_id: localId,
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
      setError(err.message || "Unable to start trip. Check API connection.");
    } finally {
      setLoadingKey("");
    }
  };

  return (
    <div className="min-h-screen bg-[#050608] text-slate-100 flex flex-col">
      <header className="border-b border-slate-800/80 bg-[#080a0f]/90 backdrop-blur">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
              <ShieldCheck className="h-5 w-5 text-amber-400" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">
                Sanjh <span className="text-amber-400 font-normal text-sm">साँझ</span>
              </h1>
              <p className="text-xs text-slate-400">
                Cloud-backed winter commute safety · Rupnagar → Sirhind → Patiala
              </p>
            </div>
          </div>
          <span className="text-[11px] px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 text-slate-300">
            {isApiConfigured() ? "AWS Cloud Connected" : "Local Preview Mode"}
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-6 space-y-6">
        {/* 3 One-Click Demo Presets */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              1-Click Judge Demo Presets
            </h2>
            <span className="text-xs text-slate-500">Zero login · Instant /ride</span>
          </div>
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
                  className={`text-left p-3.5 rounded-xl border transition ${preset.accent} disabled:opacity-50`}
                >
                  <div className="flex items-center gap-2 font-medium text-sm">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{isBusy ? "Starting..." : preset.title}</span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-300/80 leading-relaxed">
                    {preset.subtitle}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Trip Setup Form */}
        <section className="rounded-2xl border border-slate-800 bg-[#0b0e14] p-5 space-y-5">
          <h2 className="text-base font-semibold">Start Custom Winter Commute</h2>

          {error && (
            <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-200 text-xs">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Destination</label>
              <input
                type="text"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="Patiala"
                className="w-full rounded-lg bg-[#06080c] border border-slate-800 px-3 py-2 text-sm focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Expected Duration (mins)</label>
              <input
                type="number"
                min={10}
                max={600}
                value={expectedMinutes}
                onChange={(e) => setExpectedMinutes(e.target.value)}
                className="w-full rounded-lg bg-[#06080c] border border-slate-800 px-3 py-2 text-sm focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Your Name</label>
              <input
                type="text"
                value={travelerName}
                onChange={(e) => setTravelerName(e.target.value)}
                placeholder="Traveler name"
                className="w-full rounded-lg bg-[#06080c] border border-slate-800 px-3 py-2 text-sm focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Your Phone (optional)</label>
              <input
                type="tel"
                value={travelerPhone}
                onChange={(e) => setTravelerPhone(e.target.value)}
                placeholder="+91..."
                className="w-full rounded-lg bg-[#06080c] border border-slate-800 px-3 py-2 text-sm focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          {/* Transport Mode */}
          <div>
            <label className="block text-xs text-slate-400 mb-2">
              Transport Mode (adjusts cloud dead-zone & deviation thresholds)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {MODES.map((m) => {
                const Icon = m.icon;
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`flex items-center justify-between px-3 py-2.5 rounded-xl border text-xs font-medium transition ${
                      active
                        ? "border-amber-400 bg-amber-500/15 text-amber-200"
                        : "border-slate-800 bg-[#06080c] text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-4 w-4" />
                      {m.label}
                    </span>
                    <span className="text-[10px] text-slate-400">{m.timeout}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2 Guardians */}
          <div className="space-y-3 pt-1">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <UserPlus className="h-4 w-4 text-amber-400" />
              <span>2 Guardians (saved locally for repeat rides)</span>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-800 bg-[#06080c] space-y-2.5">
              <div className="text-xs font-medium text-amber-300">
                Guardian 1 — Primary (Required)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  placeholder="Name (e.g., Mom)"
                  value={g1.name}
                  onChange={(e) => setG1({ ...g1, name: e.target.value })}
                  className="rounded-lg bg-[#0b0e14] border border-slate-800 px-3 py-2 text-xs focus:outline-none focus:border-amber-400"
                />
                <input
                  type="email"
                  placeholder="Email (SNS alert)"
                  value={g1.email}
                  onChange={(e) => setG1({ ...g1, email: e.target.value })}
                  className="rounded-lg bg-[#0b0e14] border border-slate-800 px-3 py-2 text-xs focus:outline-none focus:border-amber-400"
                />
                <input
                  type="tel"
                  placeholder="Phone (+91...)"
                  value={g1.phone}
                  onChange={(e) => setG1({ ...g1, phone: e.target.value })}
                  className="rounded-lg bg-[#0b0e14] border border-slate-800 px-3 py-2 text-xs focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-800/80 bg-[#06080c] space-y-2.5">
              <div className="text-xs font-medium text-slate-400">
                Guardian 2 — Nearby / Hostel Contact (Optional)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  placeholder="Name"
                  value={g2.name}
                  onChange={(e) => setG2({ ...g2, name: e.target.value })}
                  className="rounded-lg bg-[#0b0e14] border border-slate-800 px-3 py-2 text-xs focus:outline-none focus:border-amber-400"
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={g2.email}
                  onChange={(e) => setG2({ ...g2, email: e.target.value })}
                  className="rounded-lg bg-[#0b0e14] border border-slate-800 px-3 py-2 text-xs focus:outline-none focus:border-amber-400"
                />
                <input
                  type="tel"
                  placeholder="Phone (+91...)"
                  value={g2.phone}
                  onChange={(e) => setG2({ ...g2, phone: e.target.value })}
                  className="rounded-lg bg-[#0b0e14] border border-slate-800 px-3 py-2 text-xs focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(loadingKey)}
            onClick={() => launchTrip()}
            className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition disabled:opacity-50"
          >
            {loadingKey === "custom" ? "Starting Cloud Watch..." : "Start Protected Commute →"}
          </button>
        </section>
      </main>

      <footer className="border-t border-slate-900 py-4 text-center text-xs text-slate-500">
        © Geoapify | © OpenStreetMap contributors
      </footer>
    </div>
  );
}
