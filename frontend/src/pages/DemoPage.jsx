import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Circle,
  CircleMarker,
  MapContainer,
  Polyline,
  TileLayer,
  Tooltip,
  useMapEvents,
} from "react-leaflet";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Navigation,
  Pause,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
} from "lucide-react";
import { completeTrip, isApiConfigured, sendHeartbeat, startTrip } from "../lib/api";
import { formatStatusLabel } from "../lib/travelRisk";

function MapClickHandler({ onMapClick }) {
  useMapEvents({
    click(e) {
      onMapClick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

export default function DemoPage() {
  const [pinTarget, setPinTarget] = useState("start"); // setup: "start"|"dest"|"guardian"; active: "traveler"|"guardian"
  const [activeMoveTarget, setActiveMoveTarget] = useState("traveler");
  const [startPos, setStartPos] = useState([30.9686, 76.4733]); // IIT Ropar
  const [destPos, setDestPos] = useState([30.3398, 76.4017]); // Patiala
  const [guardianPos, setGuardianPos] = useState([30.352, 76.385]);

  const [travelerName, setTravelerName] = useState("Harshdeep");
  const [destinationName, setDestinationName] = useState("Patiala Bus Stand");
  const [mode, setMode] = useState("two_wheeler");
  const [demoTimeoutSec, setDemoTimeoutSec] = useState(30);
  const [pingIntervalSec, setPingIntervalSec] = useState(8);
  const [offRouteRadiusM, setOffRouteRadiusM] = useState(600);
  const [g1Email, setG1Email] = useState("HarshDSingh7689+guardian1@gmail.com");
  const [g2Email, setG2Email] = useState("HarshDSingh7689+guardian2@gmail.com");

  // Active demo trip state
  const [tripId, setTripId] = useState("");
  const [tripStatus, setTripStatus] = useState("ACTIVE");
  const [statusReason, setStatusReason] = useState("");
  const [travelerPos, setTravelerPos] = useState([30.9686, 76.4733]);
  const [routePct, setRoutePct] = useState(0);
  const [speedKmh, setSpeedKmh] = useState(35);
  const [visibilityM, setVisibilityM] = useState(1200);
  const [batteryPct, setBatteryPct] = useState(72);
  const [simTime, setSimTime] = useState("17:30");
  const [expectedMinutes, setExpectedMinutes] = useState(60);
  const [isPostDusk, setIsPostDusk] = useState(true);
  const [autoPing, setAutoPing] = useState(true);
  const [silenceSec, setSilenceSec] = useState(0);
  const [shelters, setShelters] = useState([]);
  const [busy, setBusy] = useState(false);
  const [logMsg, setLogMsg] = useState("");
  const slideTimerRef = useRef(null);

  const sendDemoHeartbeat = useCallback(
    async (overrides = {}) => {
      if (!tripId || !isApiConfigured()) return;
      const lat = overrides.lat ?? travelerPos[0];
      const lon = overrides.lon ?? travelerPos[1];
      const gLat = overrides.demo_guardian_lat ?? guardianPos[0];
      const gLon = overrides.demo_guardian_lon ?? guardianPos[1];
      try {
        const res = await sendHeartbeat({
          trip_id: tripId,
          lat,
          lon,
          speed_kmh: overrides.speed_kmh ?? speedKmh,
          battery_pct: overrides.battery_pct ?? batteryPct,
          visibility_override_m: overrides.visibility_override_m ?? visibilityM,
          is_post_dusk_override: overrides.is_post_dusk_override ?? isPostDusk,
          demo_sim_time: overrides.demo_sim_time ?? simTime,
          silent_escalation: Boolean(overrides.silent_escalation),
          demo_off_route_m: overrides.demo_off_route_m ?? offRouteRadiusM,
          demo_guardian_lat: gLat,
          demo_guardian_lon: gLon,
          timestamp: Math.floor(Date.now() / 1000),
        });
        setTripStatus(res.status);
        setStatusReason(res.reason || "");
        if (Array.isArray(res.shared_shelters)) setShelters(res.shared_shelters);
        setSilenceSec(0);
        setLogMsg(`Synced → ${formatStatusLabel(res.status)}`);
      } catch (err) {
        setLogMsg(err.message || "Heartbeat failed");
      }
    },
    [tripId, travelerPos, guardianPos, speedKmh, batteryPct, visibilityM, isPostDusk, simTime, offRouteRadiusM]
  );

  const applySimTime = (nextTime, syncNow = false) => {
    setSimTime(nextTime);
    const dusk = nextTime >= "17:25" || nextTime < "06:00";
    setIsPostDusk(dusk);
    if (syncNow && tripId) {
      sendDemoHeartbeat({ demo_sim_time: nextTime, is_post_dusk_override: dusk });
    }
  };

  const handleMapClick = (lat, lon) => {
    if (tripId) {
      if (activeMoveTarget === "guardian") {
        setGuardianPos([lat, lon]);
        sendDemoHeartbeat({ demo_guardian_lat: lat, demo_guardian_lon: lon });
      } else {
        setTravelerPos([lat, lon]);
        sendDemoHeartbeat({ lat, lon });
      }
      return;
    }
    if (pinTarget === "start") {
      setStartPos([lat, lon]);
      setTravelerPos([lat, lon]);
    } else if (pinTarget === "dest") {
      setDestPos([lat, lon]);
    } else {
      setGuardianPos([lat, lon]);
    }
  };

  // Auto-ping loop using Ping Time Controller interval; counts silence seconds when paused
  useEffect(() => {
    if (!tripId || tripStatus === "COMPLETED" || tripStatus === "ESCALATED") return;
    if (autoPing) {
      const t = setInterval(() => {
        sendDemoHeartbeat();
      }, Number(pingIntervalSec) * 1000);
      return () => clearInterval(t);
    }
    const secTimer = setInterval(() => {
      setSilenceSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(secTimer);
  }, [tripId, tripStatus, autoPing, pingIntervalSec, sendDemoHeartbeat]);

  const handleStartDemo = async () => {
    setBusy(true);
    setLogMsg("");
    try {
      const res = await startTrip({
        mode,
        destination: destinationName.trim() || "Patiala",
        expected_minutes: Number(expectedMinutes) || 60,
        traveler_name: travelerName.trim() || "Traveler",
        start_lat: startPos[0],
        start_lon: startPos[1],
        dest_lat: destPos[0],
        dest_lon: destPos[1],
        battery_pct: batteryPct,
        demo_timeout_seconds: Number(demoTimeoutSec),
        demo_off_route_m: Number(offRouteRadiusM),
        demo_guardian_lat: guardianPos[0],
        demo_guardian_lon: guardianPos[1],
        demo_sim_time: simTime,
        guardians: [
          { slot: 1, name: "Guardian 1", email: g1Email.trim(), phone: "+919876543210" },
          { slot: 2, name: "Guardian 2", email: g2Email.trim(), phone: "+919876500000" },
        ],
      });
      setTripId(res.trip_id);
      setTripStatus("ACTIVE");
      setTravelerPos(startPos);
      setShelters(Array.isArray(res.shared_shelters) ? res.shared_shelters : []);
      setRoutePct(0);
      setSilenceSec(0);
      setAutoPing(true);
      setLogMsg(`Started (${res.trip_id}) · Timeout ${res.timeout_seconds}s`);
      // Sync initial simulated time & weather immediately
      sendHeartbeat({
        trip_id: res.trip_id,
        lat: startPos[0],
        lon: startPos[1],
        speed_kmh: speedKmh,
        battery_pct: batteryPct,
        visibility_override_m: visibilityM,
        is_post_dusk_override: isPostDusk,
        demo_sim_time: simTime,
        demo_off_route_m: offRouteRadiusM,
        demo_guardian_lat: guardianPos[0],
        demo_guardian_lon: guardianPos[1],
        timestamp: Math.floor(Date.now() / 1000),
      }).catch(() => {});
    } catch (err) {
      setLogMsg(err.message || "Failed to start demo trip");
    } finally {
      setBusy(false);
    }
  };

  const handleRouteSlide = (pct) => {
    setRoutePct(pct);
    const f = pct / 100;
    const lat = startPos[0] + (destPos[0] - startPos[0]) * f;
    const lon = startPos[1] + (destPos[1] - startPos[1]) * f;
    setTravelerPos([lat, lon]);
    clearTimeout(slideTimerRef.current);
    slideTimerRef.current = setTimeout(() => {
      sendDemoHeartbeat({ lat, lon });
    }, 250);
  };

  const handleJumpOffRoute = () => {
    const offsetDeg = Math.max(0.008, (Number(offRouteRadiusM) + 400) / 111000);
    const nextLat = travelerPos[0] + offsetDeg;
    const nextLon = travelerPos[1] + offsetDeg;
    setTravelerPos([nextLat, nextLon]);
    setSpeedKmh(0);
    setVisibilityM(120);
    sendDemoHeartbeat({ lat: nextLat, lon: nextLon, speed_kmh: 0, visibility_override_m: 120 });
  };

  const handleComplete = async () => {
    if (!tripId) return;
    await completeTrip({ trip_id: tripId, completed_by: "Demo Presenter" });
    setTripStatus("COMPLETED");
    setAutoPing(false);
    setLogMsg("Trip marked Arrived Safely");
  };

  const phone1Url = tripId ? `${window.location.origin}/demo_ride/${tripId}` : "";
  const phone2Url = tripId ? `${window.location.origin}/demo_guardian/${tripId}` : "";

  const copyUrl = (url, label) => {
    navigator.clipboard?.writeText(url);
    setLogMsg(`Copied ${label} URL`);
  };

  return (
    <div className="min-h-[100dvh] winter-snow-bg text-[#0b162c] flex flex-col">
      <header className="bg-white/85 backdrop-blur-md border-b border-sky-200 px-4 sm:px-6 h-14 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-[#2563eb] text-white flex items-center justify-center">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <span className="font-display font-bold text-sm">Sanjh PC Remote Studio</span>
            <span className="ml-2 text-[11px] font-mono px-2 py-0.5 rounded bg-sky-100 text-sky-900">
              /demo
            </span>
          </div>
        </div>
        {tripId && (
          <button
            type="button"
            onClick={() => {
              setTripId("");
              setAutoPing(true);
              setSilenceSec(0);
              setLogMsg("");
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-sky-200 bg-white text-xs font-semibold text-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            New Demo
          </button>
        )}
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Interactive Map Column */}
        <section className="lg:col-span-7 rounded-2xl border border-sky-200 bg-white/95 overflow-hidden shadow-sm flex flex-col">
          {!tripId ? (
            <div className="p-3 border-b border-sky-100 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">Click map to place:</span>
              <div className="flex gap-1.5">
                {[
                  { id: "start", label: "Traveler Start" },
                  { id: "dest", label: "Destination" },
                  { id: "guardian", label: "Guardian Pin" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPinTarget(opt.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      pinTarget === opt.id
                        ? "bg-[#2563eb] text-white"
                        : "bg-sky-50 text-slate-700 border border-sky-200"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-3 border-b border-sky-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-slate-600">Click map to move:</span>
                <button
                  type="button"
                  onClick={() => setActiveMoveTarget("traveler")}
                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                    activeMoveTarget === "traveler"
                      ? "bg-[#2563eb] text-white"
                      : "bg-sky-50 text-slate-700 border border-sky-200"
                  }`}
                >
                  Traveler
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMoveTarget("guardian")}
                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                    activeMoveTarget === "guardian"
                      ? "bg-amber-500 text-white"
                      : "bg-sky-50 text-slate-700 border border-sky-200"
                  }`}
                >
                  Guardian
                </button>
              </div>
              <span className="font-mono text-sky-800 font-semibold">
                {formatStatusLabel(tripStatus)}
              </span>
            </div>
          )}

          <div className="h-80 sm:h-[480px] w-full">
            <MapContainer center={startPos} zoom={9} className="h-full w-full">
              <TileLayer
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                attribution="© Geoapify | © OpenStreetMap contributors"
              />
              <MapClickHandler onMapClick={handleMapClick} />

              <Polyline
                positions={[startPos, destPos]}
                pathOptions={{ color: "#2563eb", weight: 3, dashArray: "6 6" }}
              />
              <Polyline
                positions={[guardianPos, tripId ? travelerPos : startPos]}
                pathOptions={{ color: "#f59e0b", weight: 2, dashArray: "4 6" }}
              />

              {/* Off-Route Radius visual ring around current traveler position */}
              <Circle
                center={tripId ? travelerPos : startPos}
                radius={Number(offRouteRadiusM)}
                pathOptions={{ color: "#2563eb", fillColor: "#3b82f6", fillOpacity: 0.08, weight: 1 }}
              />

              <CircleMarker
                center={startPos}
                radius={7}
                pathOptions={{ color: "#0284c7", fillColor: "#38bdf8", fillOpacity: 0.9 }}
              >
                <Tooltip permanent direction="left">
                  <span className="text-[10px] font-semibold">Start</span>
                </Tooltip>
              </CircleMarker>

              <CircleMarker
                center={destPos}
                radius={7}
                pathOptions={{ color: "#059669", fillColor: "#10b981", fillOpacity: 0.9 }}
              >
                <Tooltip permanent direction="right">
                  <span className="text-[10px] font-semibold">Dest</span>
                </Tooltip>
              </CircleMarker>

              <CircleMarker
                center={guardianPos}
                radius={8}
                pathOptions={{ color: "#d97706", fillColor: "#f59e0b", fillOpacity: 0.95 }}
              >
                <Tooltip permanent direction="top">
                  <span className="text-[10px] font-semibold">Guardian</span>
                </Tooltip>
              </CircleMarker>

              {tripId && (
                <CircleMarker
                  center={travelerPos}
                  radius={10}
                  pathOptions={{ color: "#1d4ed8", fillColor: "#2563eb", fillOpacity: 1 }}
                >
                  <Tooltip permanent direction="top">
                    <span className="text-[11px] font-bold">{travelerName} (Live)</span>
                  </Tooltip>
                </CircleMarker>
              )}

              {tripId &&
                shelters.map((s) => (
                  <CircleMarker
                    key={s.id}
                    center={[Number(s.lat), Number(s.lon)]}
                    radius={6}
                    pathOptions={{ color: "#7c3aed", fillColor: "#8b5cf6", fillOpacity: 0.9 }}
                  >
                    <Tooltip direction="bottom">
                      <span className="text-[10px] font-medium">
                        {s.name} ({s.distance_m ?? Math.round(s.distance_km * 1000)}m)
                      </span>
                    </Tooltip>
                  </CircleMarker>
                ))}
            </MapContainer>
          </div>
        </section>

        {/* PC Remote Control Column */}
        <section className="lg:col-span-5 rounded-2xl border border-sky-200 bg-white/95 p-5 space-y-4 shadow-sm overflow-y-auto">
          {!tripId ? (
            <>
              <h2 className="font-display text-lg font-bold">1. Configure Demo Trip</h2>
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="text-slate-600 font-semibold">Traveler Name</span>
                    <input
                      type="text"
                      value={travelerName}
                      onChange={(e) => setTravelerName(e.target.value)}
                      className="mt-1 w-full rounded-xl bg-sky-50 border border-sky-200 px-3 py-2"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-600 font-semibold">Destination Label</span>
                    <input
                      type="text"
                      value={destinationName}
                      onChange={(e) => setDestinationName(e.target.value)}
                      className="mt-1 w-full rounded-xl bg-sky-50 border border-sky-200 px-3 py-2"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="text-slate-600 font-semibold">Mode</span>
                    <select
                      value={mode}
                      onChange={(e) => setMode(e.target.value)}
                      className="mt-1 w-full rounded-xl bg-sky-50 border border-sky-200 px-3 py-2"
                    >
                      <option value="two_wheeler">Two-Wheeler / Auto</option>
                      <option value="bus">Bus</option>
                      <option value="train">Train</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-slate-600 font-semibold">Cloud Timeout (sec)</span>
                    <input
                      type="number"
                      min={15}
                      max={300}
                      value={demoTimeoutSec}
                      onChange={(e) => setDemoTimeoutSec(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 font-mono"
                    />
                  </label>
                </div>

                <label className="block">
                  <div className="flex justify-between font-semibold text-slate-600 mb-1">
                    <span>Off-Route Radius</span>
                    <span className="font-mono">{offRouteRadiusM}m</span>
                  </div>
                  <input
                    type="range"
                    min={200}
                    max={3000}
                    step={100}
                    value={offRouteRadiusM}
                    onChange={(e) => setOffRouteRadiusM(Number(e.target.value))}
                    className="w-full accent-[#2563eb]"
                  />
                </label>

                <div className="block space-y-2 p-2.5 rounded-xl bg-sky-50 border border-sky-200">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-700 font-semibold">Simulated Current Time</span>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                        isPostDusk
                          ? "bg-indigo-600 text-white"
                          : "bg-amber-100 text-amber-900 border border-amber-200"
                      }`}
                    >
                      {isPostDusk ? "After Sunset" : "Daylight"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="time"
                      value={simTime}
                      onChange={(e) => applySimTime(e.target.value, false)}
                      className="w-full rounded-lg bg-white border border-sky-200 px-2.5 py-1.5 font-mono text-xs"
                    />
                    <div className="flex items-center gap-1 rounded-lg bg-white border border-sky-200 px-2 py-1">
                      <select
                        value={Math.floor(expectedMinutes / 60)}
                        onChange={(e) =>
                          setExpectedMinutes(Number(e.target.value) * 60 + (expectedMinutes % 60))
                        }
                        className="bg-transparent text-xs font-mono outline-none"
                      >
                        {[0, 1, 2, 3, 4, 5, 6].map((h) => (
                          <option key={h} value={h}>
                            {String(h).padStart(2, "0")}h
                          </option>
                        ))}
                      </select>
                      <span className="text-slate-400 font-bold">:</span>
                      <select
                        value={expectedMinutes % 60}
                        onChange={(e) =>
                          setExpectedMinutes(Math.floor(expectedMinutes / 60) * 60 + Number(e.target.value))
                        }
                        className="bg-transparent text-xs font-mono outline-none"
                      >
                        {[0, 10, 15, 20, 30, 45, 50].map((m) => (
                          <option key={m} value={m}>
                            {String(m).padStart(2, "0")}m
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {[
                      { label: "11:30 AM", val: "11:30" },
                      { label: "5:15 PM", val: "17:15" },
                      { label: "5:30 PM", val: "17:30" },
                      { label: "7:30 PM", val: "19:30" },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => applySimTime(preset.val, false)}
                        className={`py-1 rounded-md text-[10px] font-semibold transition ${
                          simTime === preset.val
                            ? "bg-[#2563eb] text-white"
                            : "bg-white text-slate-600 border border-sky-200 hover:text-[#0b162c]"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block">
                  <span className="text-slate-600 font-semibold">Guardian 1 Email</span>
                  <input
                    type="email"
                    value={g1Email}
                    onChange={(e) => setG1Email(e.target.value)}
                    className="mt-1 w-full rounded-xl bg-sky-50 border border-sky-200 px-3 py-2"
                  />
                </label>

                <label className="block">
                  <span className="text-slate-600 font-semibold">Guardian 2 Email</span>
                  <input
                    type="email"
                    value={g2Email}
                    onChange={(e) => setG2Email(e.target.value)}
                    className="mt-1 w-full rounded-xl bg-sky-50 border border-sky-200 px-3 py-2"
                  />
                </label>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleStartDemo}
                className="w-full py-3 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-semibold text-sm shadow-md"
              >
                {busy ? "Starting Demo Trip..." : "Start Demo & Get 2 Phone URLs →"}
              </button>
            </>
          ) : (
            <>
              {/* 2 Phone URLs Box */}
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 space-y-2 text-xs">
                <div className="font-bold text-[#0b162c]">Open These 2 Links on Your Phones:</div>
                <div className="flex items-center justify-between gap-2 bg-white px-2.5 py-2 rounded-lg border border-sky-200">
                  <a
                    href={phone1Url}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate font-mono text-[11px] text-[#2563eb] font-semibold flex items-center gap-1"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    Phone 1: /demo_ride/{tripId}
                  </a>
                  <button
                    type="button"
                    onClick={() => copyUrl(phone1Url, "Phone 1")}
                    className="shrink-0 p-1 rounded bg-sky-50 text-slate-600 hover:text-[#0b162c]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 bg-white px-2.5 py-2 rounded-lg border border-sky-200">
                  <a
                    href={phone2Url}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate font-mono text-[11px] text-[#2563eb] font-semibold flex items-center gap-1"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    Phone 2: /demo_guardian/{tripId}
                  </a>
                  <button
                    type="button"
                    onClick={() => copyUrl(phone2Url, "Phone 2")}
                    className="shrink-0 p-1 rounded bg-sky-50 text-slate-600 hover:text-[#0b162c]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {statusReason && (
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-slate-700">
                  {statusReason}
                </div>
              )}

              {/* Journey + Radius + Fog + Speed + Battery + Ping Time Controllers */}
              <div className="space-y-3 text-xs">
                <label className="block">
                  <div className="flex justify-between font-semibold text-slate-700 mb-1">
                    <span>Journey Slider (Start → Dest)</span>
                    <span className="font-mono">{routePct}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={routePct}
                    onChange={(e) => handleRouteSlide(Number(e.target.value))}
                    className="w-full accent-[#2563eb]"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between font-semibold text-slate-700 mb-1">
                    <span>Off-Route Radius</span>
                    <span className="font-mono">{offRouteRadiusM}m</span>
                  </div>
                  <input
                    type="range"
                    min={200}
                    max={3000}
                    step={100}
                    value={offRouteRadiusM}
                    onChange={(e) => setOffRouteRadiusM(Number(e.target.value))}
                    className="w-full accent-[#2563eb]"
                  />
                </label>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block">
                    <span className="text-slate-600 font-semibold">Speed: {speedKmh}</span>
                    <input
                      type="range"
                      min={0}
                      max={80}
                      value={speedKmh}
                      onChange={(e) => setSpeedKmh(Number(e.target.value))}
                      className="w-full accent-[#2563eb]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-600 font-semibold">Fog: {visibilityM}m</span>
                    <input
                      type="range"
                      min={50}
                      max={6000}
                      step={50}
                      value={visibilityM}
                      onChange={(e) => setVisibilityM(Number(e.target.value))}
                      className="w-full accent-[#2563eb]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-600 font-semibold">Bat: {batteryPct}%</span>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      value={batteryPct}
                      onChange={(e) => setBatteryPct(Number(e.target.value))}
                      className="w-full accent-[#2563eb]"
                    />
                  </label>
                </div>

                {/* Ping Time Controller */}
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">
                      Ping Interval: <span className="font-mono">{pingIntervalSec}s</span>
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">
                      Timeout: {demoTimeoutSec}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={3}
                    max={30}
                    value={pingIntervalSec}
                    onChange={(e) => setPingIntervalSec(Number(e.target.value))}
                    className="w-full accent-[#2563eb]"
                  />
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700">Simulated Time</span>
                      <input
                        type="time"
                        value={simTime}
                        onChange={(e) => applySimTime(e.target.value, true)}
                        className="rounded-lg bg-white border border-sky-200 px-2 py-1 font-mono text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {[
                        { label: "11:30 AM", val: "11:30" },
                        { label: "5:15 PM", val: "17:15" },
                        { label: "5:30 PM", val: "17:30" },
                        { label: "7:30 PM", val: "19:30" },
                      ].map((preset) => (
                        <button
                          key={preset.val}
                          type="button"
                          onClick={() => applySimTime(preset.val, true)}
                          className={`py-1 rounded-md text-[10px] font-semibold transition ${
                            simTime === preset.val
                              ? "bg-indigo-600 text-white"
                              : "bg-white text-slate-600 border border-sky-200 hover:text-[#0b162c]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setAutoPing((v) => !v)}
                      className={`w-full inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        autoPing
                          ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                          : "bg-rose-50 border border-rose-200 text-rose-800"
                      }`}
                    >
                      {autoPing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      {autoPing ? "Auto-Ping ON" : `Paused (${silenceSec}s / ${demoTimeoutSec}s)`}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => sendDemoHeartbeat()}
                  className="py-2.5 px-3 rounded-xl bg-[#2563eb] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send Ping Now
                </button>
                <button
                  type="button"
                  onClick={handleJumpOffRoute}
                  className="py-2.5 px-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  Step Off-Route
                </button>
                <button
                  type="button"
                  onClick={() => sendDemoHeartbeat({ silent_escalation: true })}
                  className="py-2.5 px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Silent SOS
                </button>
                <button
                  type="button"
                  onClick={handleComplete}
                  className="py-2.5 px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Safe Arrival
                </button>
              </div>

              {shelters.length > 0 && (
                <div className="pt-2 border-t border-sky-100 space-y-1.5">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    Closest Safe Places Around {travelerName}
                  </div>
                  {shelters.slice(0, 5).map((s) => (
                    <div
                      key={s.id}
                      className="px-3 py-2 rounded-xl bg-sky-50/70 border border-sky-200 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0b162c] truncate">{s.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {s.category} · {s.distance_m ?? Math.round(s.distance_km * 1000)}m ·{" "}
                          {s.opening_hours || "24/7"}
                        </div>
                      </div>
                      <a
                        href={s.maps_url}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 text-[11px] font-semibold text-[#2563eb] hover:underline"
                      >
                        Walk
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {logMsg && (
            <div className="text-[11px] font-mono text-sky-900 bg-sky-50 border border-sky-200 rounded-xl px-3 py-2">
              {logMsg}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
