import { STATES } from '../data/india.js';

const EARTH_RADIUS_KM = 6371;

/** GeoJSON point, the shape both adapters store. */
export function point(lat, lng) {
  return { type: 'Point', coordinates: [Number(lng), Number(lat)] };
}

export function coordsOf(location) {
  const c = location?.coordinates;
  if (!Array.isArray(c) || c.length !== 2) return null;
  const [lng, lat] = c.map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

/** Great-circle distance in km. */
export function haversineKm(a, b) {
  if (!a || !b) return Infinity;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export const stateNames = () => STATES.map((s) => s.name);

export function statesLookup() {
  const map = new Map();
  for (const state of STATES) map.set(state.name.toLowerCase(), state);
  return map;
}

const STATE_INDEX = statesLookup();

export function citiesInState(stateName) {
  const state = STATE_INDEX.get(String(stateName ?? '').trim().toLowerCase());
  if (!state) return [];
  return state.cities.map(([city]) => ({ city, state: state.name }));
}

/** Find a city by name, optionally constrained to a state. Returns coords or null. */
export function findCity(cityName, stateName) {
  const needle = String(cityName ?? '').trim().toLowerCase();
  if (!needle) return null;

  const stateFilter = stateName
    ? STATE_INDEX.get(String(stateName).trim().toLowerCase())
    : null;

  const pool = stateFilter ? [stateFilter] : STATES;
  for (const state of pool) {
    for (const [city, lat, lng] of state.cities) {
      if (city.toLowerCase() === needle) return { city, state: state.name, lat, lng };
    }
  }
  return null;
}

/** Coordinates for a city, falling back to the state centroid then to null. */
export function coordsForArea(cityName, stateName) {
  const hit = findCity(cityName, stateName);
  if (hit) return { lat: hit.lat, lng: hit.lng, city: hit.city, state: hit.state };

  const state = statewide(stateName);
  if (state) return { lat: state.lat, lng: state.lng, city: '', state: state.name };
  return null;
}

export function statewide(stateName) {
  const needle = String(stateName ?? '').trim().toLowerCase();
  if (!needle) return null;
  return STATE_INDEX.get(needle) ?? null;
}

/** Type-ahead over "city" and "city, state" queries. */
export function searchCities(query, limit = 10) {
  const needle = String(query ?? '').trim().toLowerCase();
  if (needle.length < 2) return [];

  const starts = [];
  const contains = [];

  for (const state of STATES) {
    for (const [city, lat, lng] of state.cities) {
      const lower = city.toLowerCase();
      if (!lower.includes(needle)) continue;
      const hit = { city, state: state.name, label: `${city}, ${state.name}`, lat, lng };
      (lower.startsWith(needle) ? starts : contains).push(hit);
    }
  }

  return [...starts, ...contains].slice(0, limit);
}

/** "Banjara Hills, Hyderabad, Telangana, India" */
export function formatAddress({ locality, city, state } = {}) {
  const parts = [locality, city, state].map((p) => String(p ?? '').trim()).filter(Boolean);
  return parts.length ? `${parts.join(', ')}, India` : '';
}
