export interface GeoPoint {
  lat: number;
  lng: number;
}

export const isPointInsidePolygon = (
  point: GeoPoint,
  polygon: GeoPoint[],
): boolean => {
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i]!.lng;
    const yi = polygon[i]!.lat;
    const xj = polygon[j]!.lng;
    const yj = polygon[j]!.lat;

    const intersects =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;

    if (intersects) inside = !inside;
  }

  return inside;
};

const EARTH_RADIUS_KM = 6371;

export const haversineDistanceKm = (a: GeoPoint, b: GeoPoint): number => {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return EARTH_RADIUS_KM * 2 * Math.asin(Math.sqrt(h));
};

/// Shortest distance in metres from a point to the outline of a polygon.
/// Works on a flat local projection, which is exact enough at compound scale.
export const distanceToPolygonEdgeMeters = (
  point: GeoPoint,
  polygon: GeoPoint[],
): number => {
  const metersPerDegree = (EARTH_RADIUS_KM * 1000 * Math.PI) / 180;
  const lngScale = Math.cos((point.lat * Math.PI) / 180);
  // Polygon corners relative to the point, in metres (x east, y north).
  const local = polygon.map((p) => ({
    x: (p.lng - point.lng) * metersPerDegree * lngScale,
    y: (p.lat - point.lat) * metersPerDegree,
  }));

  let best = Infinity;
  for (let i = 0; i < local.length; i++) {
    const a = local[i]!;
    const b = local[(i + 1) % local.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    // Where the closest spot on this side is, clamped to the side itself.
    const t =
      lengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSquared));
    best = Math.min(best, Math.hypot(a.x + t * dx, a.y + t * dy));
  }
  return best;
};
