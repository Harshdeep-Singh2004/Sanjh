import sheltersData from "../data/shelters_ropar_patiala.json";

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function buildGoogleMapsWalkingUrl(lat, lon) {
  return `https://www.google.com/maps/dir/?api=1&destination=${Number(lat).toFixed(6)},${Number(lon).toFixed(6)}&travelmode=walking`;
}

export function findOfflineShelters(lat = 30.7931, lon = 76.4956, limit = 3) {
  return sheltersData
    .map((item) => {
      const distance_m = Math.round(haversineMeters(lat, lon, item.lat, item.lon));
      return {
        ...item,
        distance_m,
        distance_km: Number((distance_m / 1000).toFixed(2)),
        maps_url: buildGoogleMapsWalkingUrl(item.lat, item.lon),
        source: "offline_fallback",
      };
    })
    .sort((a, b) => a.distance_m - b.distance_m)
    .slice(0, limit);
}
