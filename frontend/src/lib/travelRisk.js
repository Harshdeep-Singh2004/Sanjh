export const HUMAN_STATUS_LABELS = {
  ACTIVE: "On Route · Safe",
  FOG_DELAY: "Slow in Dense Fog",
  CHECK_IN_ARMED: "Off-Route Safety Check",
  LOW_BATTERY_ALERT: "Low Battery Warning (<15%)",
  ESCALATED: "Emergency Alert Sent",
  COMPLETED: "Arrived Safely",
};

export function formatStatusLabel(status) {
  return HUMAN_STATUS_LABELS[status] || "On Route · Safe";
}

export function formatEtaTime(etaMinutes) {
  const target = new Date(Date.now() + (Number(etaMinutes) || 45) * 60000);
  return target.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true });
}

export function formatSunsetDisplay(raw) {
  if (!raw) return "5:25 PM";
  if (raw.includes("AM") || raw.includes("PM")) return raw;
  const [hStr, mStr] = raw.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return raw;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

function parseSunsetToday(raw) {
  const now = new Date();
  let hours = 17;
  let minutes = 25;

  if (raw) {
    const clean = raw.trim().toUpperCase();
    const isPM = clean.includes("PM");
    const isAM = clean.includes("AM");
    const parts = clean.replace(/AM|PM/g, "").trim().split(":");
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    if (!Number.isNaN(h) && !Number.isNaN(m)) {
      hours = h;
      minutes = m;
      if (isPM && hours < 12) hours += 12;
      if (isAM && hours === 12) hours = 0;
    }
  }

  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes, 0, 0);
}

export function computeTravelRisk({ etaMinutes = 45, sunsetRaw = "17:25", visibilityM = 1000 }) {
  const etaDate = new Date(Date.now() + (Number(etaMinutes) || 45) * 60000);
  const sunsetDate = parseSunsetToday(sunsetRaw);
  const sunsetLabel = formatSunsetDisplay(sunsetRaw);
  const etaLabel = formatEtaTime(etaMinutes);

  if (visibilityM != null && Number(visibilityM) < 200) {
    return {
      level: "red",
      etaLabel,
      sunsetLabel,
      badgeText: "🔴 Dense Fog Risk (<200m vis) — Consider Delaying or Bus/Train",
      classes: "border-rose-500/40 bg-rose-500/15 text-rose-200",
    };
  }

  if (etaDate >= sunsetDate) {
    return {
      level: "amber",
      etaLabel,
      sunsetLabel,
      badgeText: `🟡 Reaching After Sunset (${sunsetLabel})`,
      classes: "border-amber-500/40 bg-amber-500/15 text-amber-200",
    };
  }

  return {
    level: "green",
    etaLabel,
    sunsetLabel,
    badgeText: "🟢 Clear Daylight Window",
    classes: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  };
}
