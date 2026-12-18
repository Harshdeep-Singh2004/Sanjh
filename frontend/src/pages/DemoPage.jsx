import React, { useCallback, useEffect, useState } from "react";
import {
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
  const [pinTarget, setPinTarget] = useState("start"); // "start" | "dest" | "guardian"
  const [startPos, setStartPos] = useState([30.9686, 76.4733]); // IIT Ropar
  const [destPos, setDestPos] = useState([30.3398, 76.4017]); // Patiala
  const [guardianPos, setGuardianPos] = useState([30.352, 76.385]); // Guardian near Patiala

  const [travelerName, setTravelerName] = useState("Harshdeep");
  const [destinationName, setDestinationName] = useState("Patiala Bus Stand");
  const [mode, setMode] = useState("two_wheeler");
  const [demoTimeoutSec, setDemoTimeoutSec] = useState(30);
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
  const [isPostDusk, setIsPostDusk] = useState(true);
  const [autoPing, setAutoPing] = useState(true);
  const [silenceSec, setSilenceSec] = useState(0);
  const [shelters, setShelters] = useState([]);
  const [busy, setBusy] = useState(false);
  const [logMsg, setLogMsg] = useState("");

  const handleMapClick = (lat, lon) => {
    if (tripId) {
      setTravelerPos([lat, lon]);
      sendDemoHeartbeat({ lat, lon });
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

  const sendDemoHeartbeat = useCallback(
    async (overrides = {}) => {
      if (!tripId || !isApiConfigured()) return;
      const lat = overrides.lat ?? travelerPos[0];
      const lon = overrides.lon ?? travelerPos[1];
      try {
        const res = await sendHeartbeat({
          trip_id: tripId,
          lat,
          lon,
          speed_kmh: overrides.speed_kmh ?? speedKmh,
          battery_pct: overrides.battery_pct ?? batteryPct,
          visibility_override_m: overrides.visibility_override_m ?? visibilityM,
          is_post_dusk_override: overrides.is_post_dusk_override ?? isPostDusk,
          silent_escalation: Boolean(overrides.silent_escalation),
          timestamp: Math.floor(Date.now() / 1000),
        });
        setTripStatus(res.status);
        setStatusReason(res.reason || "");
        if (Array.isArray(res.shared_shelters)) setShelters(res.shared_shelters);
        setSilenceSec(0);
        setLogMsg(`Ping sent → ${formatStatusLabel(res.status)}`);
      } catch (err) {
        setLogMsg(err.message || "Heartbeat failed");
      }
    },
    [tripId, travelerPos, speedKmh, batteryPct, visibilityM, isPostDusk]
  );

  // Auto-ping loop when autoPing is ON; counts silence seconds when OFF
  useEffect(() => {
    if (!tripId || tripStatus === "COMPLETED" || tripStatus === "ESCALATED") return;
    if (autoPing) {
      const intervalMs = demoTimeoutSec <= 45 ? 8000 : 15000;
      const t = setInterval(() => {
        sendDemoHeartbeat();
      }, intervalMs);
      return () => clearInterval(t);
    }
    const secTimer = setInterval(() => {
      setSilenceSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(secTimer);
  }, [tripId, tripStatus, autoPing, demoTimeoutSec, sendDemoHeartbeat]);

  const handleStartDemo = async () => {
    setBusy(true);
    setLogMsg("");
    try {
      const res = await startTrip({
        mode,
        destination: destinationName.trim() || "Patiala",
        expected_minutes: 60,
        traveler_name: travelerName.trim() || "Traveler",
        start_lat: startPos[0],
        start_lon: startPos[1],
        dest_lat: destPos[0],
        dest_lon: destPos[1],
        battery_pct: batteryPct,
        demo_timeout_seconds: Number(demoTimeoutSec),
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
      setLogMsg(`Demo trip started (${res.trip_id}) · Timeout ${res.timeout_seconds}s`);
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
    sendDemoHeartbeat({ lat, lon });
  };

  const handleJumpOffRoute = () => {
    // Move ~1.5 km east of current position and drop speed to 0
    const nextLat = travelerPos[0] + 0.012;
    const nextLon = travelerPos[1] + 0.015;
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

  const watchUrl = tripId
    ? `/watch/${tripId}?glat=${guardianPos[0].toFixed(5)}&glon=${guardianPos[1].toFixed(5)}`
    : "#";

  return (
    <div className="min-h-[100dvh] winter-snow-bg text-[#0b162c] flex flex-col">
      <header className="bg-white/85 backdrop-blur-md border-b border-sky-200 px-4 sm:px-6 h-14 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-[#2563eb] text-white flex items-center justify-center">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <span className="font-display font-bold text-sm">Sanjh Presentation Studio</span>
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
            Reset
          </button>
        )}
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Interactive Map Column */}
        <section className="lg:col-span-7 rounded-2xl border border-sky-200 bg-white/95 overflow-hidden shadow-sm flex flex-col">
          {!tripId ? (
            <div className="p-3 border-b border-sky-100 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Click map to place:
              </span>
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
            <div className="p-3 border-b border-sky-100 flex items-center justify-between text-xs">
              <span className="font-semibold text-[#0b162c]">
                Click anywhere on the map to move {travelerName} live
              </span>
              <span className="font-mono text-sky-700">{formatStatusLabel(tripStatus)}</span>
            </div>
          )}

          <div className="h-80 sm:h-[430px] w-full">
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

        {/* Controls Column */}
        <section className="lg:col-span-5 rounded-2xl border border-sky-200 bg-white/95 p-5 space-y-4 shadow-sm">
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
                    <span className="text-slate-600 font-semibold">Demo Timeout (sec)</span>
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
                  <span className="text-slate-600 font-semibold">Guardian 1 Email (SNS)</span>
                  <input
                    type="email"
                    value={g1Email}
                    onChange={(e) => setG1Email(e.target.value)}
                    className="mt-1 w-full rounded-xl bg-sky-50 border border-sky-200 px-3 py-2"
                  />
                </label>

                <label className="block">
                  <span className="text-slate-600 font-semibold">Guardian 2 Email (SNS)</span>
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
                {busy ? "Starting Real AWS Trip..." : "Start Demo Trip →"}
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold">2. Live Traveler Control</h2>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-sky-100 text-sky-900">
                  {tripId}
                </span>
              </div>

              {statusReason && (
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-slate-700">
                  {statusReason}
                </div>
              )}

              <div className="space-y-3 text-xs">
                <label className="block">
                  <div className="flex justify-between font-semibold text-slate-700 mb-1">
                    <span>Move Along Route (Start → Dest)</span>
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
                    <span className="text-slate-600 font-semibold">Vis: {visibilityM}m</span>
                    <input
                      type="range"
                      min={50}
                      max={3000}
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

                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={isPostDusk}
                      onChange={(e) => setIsPostDusk(e.target.checked)}
                      className="accent-[#2563eb]"
                    />
                    Post-Dusk (Night)
                  </label>

                  <button
                    type="button"
                    onClick={() => setAutoPing((v) => !v)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      autoPing
                        ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                        : "bg-rose-50 border border-rose-200 text-rose-800"
                    }`}
                  >
                    {autoPing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {autoPing
                      ? "Auto-Ping ON"
                      : `Paused (${silenceSec}s / ${demoTimeoutSec}s)`}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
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

              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-sky-100">
                <a
                  href={watchUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="py-2.5 px-3 rounded-xl border border-sky-200 bg-sky-50 text-[#0b162c] text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#2563eb]" />
                  Open Guardian View
                </a>
                <a
                  href={`/ride?tripId=${encodeURIComponent(tripId)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="py-2.5 px-3 rounded-xl border border-sky-200 bg-sky-50 text-[#0b162c] text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#2563eb]" />
                  Open Traveler /ride
                </a>
              </div>

              {shelters.length > 0 && (
                <div className="pt-2 border-t border-sky-100 space-y-1.5">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    Closest Safe Places Around {travelerName}
                  </div>
                  {shelters.slice(0, 3).map((s) => (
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
