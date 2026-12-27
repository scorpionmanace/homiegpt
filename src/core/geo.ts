import type { BoundingBox, Point } from './types.js';

const EARTH_MILES = 3958.8;
const MILES_PER_DEGREE_LAT = 69;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function milesBetween(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_MILES * Math.asin(Math.sqrt(h));
}

/** The smallest box holding every point, widened by `miles` on each side. */
export function boxAround(points: Point[], miles: number): BoundingBox {
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  const dLat = miles / MILES_PER_DEGREE_LAT;
  const widest = Math.max(Math.abs(south), Math.abs(north));
  const dLng = miles / (MILES_PER_DEGREE_LAT * Math.cos(rad(widest)));
  return {
    south: south - dLat,
    north: north + dLat,
    west: Math.min(...lngs) - dLng,
    east: Math.max(...lngs) + dLng,
  };
}

export function nearest<T extends Point>(from: Point, places: T[]): { place: T; miles: number } | null {
  let best: { place: T; miles: number } | null = null;
  for (const place of places) {
    const miles = milesBetween(from, place);
    if (!best || miles < best.miles) best = { place, miles };
  }
  return best;
}
