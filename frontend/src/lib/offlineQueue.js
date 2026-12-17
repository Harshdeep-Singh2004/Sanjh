const QUEUE_PREFIX = "sanjh_offline_queue_";

function getKey(tripId) {
  return `${QUEUE_PREFIX}${tripId}`;
}

export function getQueuedPings(tripId) {
  if (!tripId) return [];
  try {
    const raw = localStorage.getItem(getKey(tripId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function enqueuePing(tripId, payload) {
  if (!tripId) return 0;
  const list = getQueuedPings(tripId);
  const entry = {
    ...payload,
    timestamp: payload.timestamp || Math.floor(Date.now() / 1000),
  };
  list.push(entry);
  list.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  try {
    localStorage.setItem(getKey(tripId), JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
  return list.length;
}

export async function flushQueuedPings(tripId, sendFn) {
  const list = getQueuedPings(tripId);
  if (!list.length) return { flushed: 0, remaining: 0 };

  const sorted = [...list].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  const remaining = [];
  let flushed = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    try {
      await sendFn(sorted[i]);
      flushed += 1;
    } catch {
      remaining.push(...sorted.slice(i));
      break;
    }
  }

  try {
    if (remaining.length) {
      localStorage.setItem(getKey(tripId), JSON.stringify(remaining));
    } else {
      localStorage.removeItem(getKey(tripId));
    }
  } catch {
    // ignore storage errors
  }
  return { flushed, remaining: remaining.length };
}
