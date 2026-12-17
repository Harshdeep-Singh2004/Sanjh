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
} from "lucide-react";
import { isApiConfigured, startTrip } from "../lib/api";
import { findOfflineShelters } from "../lib/offlineShelters";

const GUARDIANS_STORAGE_KEY = "sanjh_guardians_v1";

const DEMO_PRESETS = [
  {
    id: "dense_fog_crawl",
    title: "Dense Fog Crawl (120m vis)",
    subtitle: "Slow on-route crawl · no false alarm",
    icon: CloudFog,
    dot: "bg-amber-400",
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
    dot: "bg-sky-400",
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
    dot: "bg-rose-400",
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
      // ignore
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
      setError("Guardian 1 name, email, and phone are required (or use a 1-click preset).");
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

  return (
    <div className="min-h-screen bg-[#050608] text-slate-100 flex flex-col">
      <header className="max-w-2xl w-full mx-auto px-5 pt-7 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-5 w-5 text-amber-400" />
          <span className="text-base font-semibold tracking-tight">
            Sanjh <span className="text-slate-500 font-normal">साँझ</span>
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isApiConfigured() ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {isApiConfigured() ? "Cloud Active" : "Local Preview"}
        </span>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-5 pb-10 space-y-6">
        {/* 3 One-Click Demo Presets */}
        <section className="space-y-2.5">
          <p className="text-[11px] uppercase tracking-widest text-slate-500">
            Quick Demo Presets
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {DEMO_PRESETS.map((preset) => {
              const Icon = preset.icon;
              const isBusy = loadingKey === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={Boolean(loadingKey)}
                  onClick={() => launchTrip({ preset })}
                  className="group text-left p-3.5 rounded-2xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] hover:border-white/20 transition disabled:opacity-50"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-100">
                    <span className={`h-1.5 w-1.5 rounded-full ${preset.dot}`} />
                    <Icon className="h-3.5 w-3.5 text-slate-400 group-hover:text-slate-200" />
                    <span className="truncate">{isBusy ? "Starting..." : preset.title}</span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-400 leading-snug">
                    {preset.subtitle}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Minimal Trip Setup Card */}
        <section className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-slate-200">New Winter Commute</h2>
            <span className="text-[11px] text-slate-500">Rupnagar → Patiala</span>
          </div>

          {error && (
            <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Destination (e.g., Patiala)"
              className="rounded-xl bg-black/40 border border-white/10 px-3.5 py-2.5 text-sm placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
            />
            <input
              type="number"
              min={10}
              max={600}
              value={expectedMinutes}
              onChange={(e) => setExpectedMinutes(e.target.value)}
              placeholder="Duration (mins)"
              className="rounded-xl bg-black/40 border border-white/10 px-3.5 py-2.5 text-sm placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
            />
            <input
              type="text"
              value={travelerName}
              onChange={(e) => setTravelerName(e.target.value)}
              placeholder="Your name"
              className="rounded-xl bg-black/40 border border-white/10 px-3.5 py-2.5 text-sm placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
            />
            <input
              type="tel"
              value={travelerPhone}
              onChange={(e) => setTravelerPhone(e.target.value)}
              placeholder="Your phone (optional)"
              className="rounded-xl bg-black/40 border border-white/10 px-3.5 py-2.5 text-sm placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
            />
          </div>

          {/* Transport Mode Segmented Control */}
          <div className="grid grid-cols-3 gap-2 p-1 rounded-xl bg-black/40 border border-white/10">
            {MODES.map((m) => {
              const Icon = m.icon;
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-medium transition ${
                    active
                      ? "bg-white/10 text-amber-300"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="truncate">{m.label}</span>
                </button>
              );
            })}
          </div>

          {/* 2 Guardians */}
          <div className="space-y-3">
            <div className="space-y-2">
              <p className="text-[11px] text-slate-400">Guardian 1 (Required)</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Name"
                  value={g1.name}
                  onChange={(e) => setG1({ ...g1, name: e.target.value })}
                  className="rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-xs placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={g1.email}
                  onChange={(e) => setG1({ ...g1, email: e.target.value })}
                  className="rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-xs placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
                />
                <input
                  type="tel"
                  placeholder="Phone"
                  value={g1.phone}
                  onChange={(e) => setG1({ ...g1, phone: e.target.value })}
                  className="rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-xs placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
                />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] text-slate-500">Guardian 2 (Optional)</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Name"
                  value={g2.name}
                  onChange={(e) => setG2({ ...g2, name: e.target.value })}
                  className="rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-xs placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={g2.email}
                  onChange={(e) => setG2({ ...g2, email: e.target.value })}
                  className="rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-xs placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
                />
                <input
                  type="tel"
                  placeholder="Phone"
                  value={g2.phone}
                  onChange={(e) => setG2({ ...g2, phone: e.target.value })}
                  className="rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-xs placeholder:text-slate-600 focus:outline-none focus:border-amber-400/60"
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(loadingKey)}
            onClick={() => launchTrip()}
            className="w-full py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-sm transition disabled:opacity-50"
          >
            {loadingKey === "custom" ? "Starting..." : "Start Protected Commute"}
          </button>
        </section>
      </main>

      <footer className="py-5 text-center text-[11px] text-slate-600">
        © Geoapify | © OpenStreetMap contributors
      </footer>
    </div>
  );
}
