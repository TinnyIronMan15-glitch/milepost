import { API_BASE, DAILY_SEARCH_LIMIT, WEATHER_BASE } from './config.js';
import {
  RAIL_MODES, cityJourneys, cleanStation, dayKey, haversineKm, journeysOnDay, moveTrain, parseItinerary, parseTrainLeg, similarDay, stationTimeToUtc, tripLeg, withFullRun,
} from './model.js';

const MODES = RAIL_MODES.join(',');
const LANGUAGE = 'en';

export class ApiError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

const MESSAGES = {
  offline: 'You appear to be offline. Connect to the internet and try again.',
  busy: 'The train data service is busy. Wait a minute and try again.',
  server: 'The train data service had a problem. Try again in a few minutes.',
  limit: `You have reached today's limit of ${DAILY_SEARCH_LIMIT} searches. It resets tomorrow.`,
  window: 'Timetables for that date are not available. To add a train you have already taken, open Passport and tap Add a past train.',
  missing: 'This train is no longer in the timetable data.',
};

const memory = new Map();
let timetableStart = ''; // first date the service still holds, once it has told us

function fromCache(key) {
  const hit = memory.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  memory.delete(key);
  return null;
}

function toCache(key, value, ttlSeconds) {
  if (memory.size > 80) memory.delete(memory.keys().next().value);
  memory.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
}

async function get(path, params, { signal, ttl = 0 } = {}) {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') query.set(k, v);
  const url = `${API_BASE}${path}?${query}`;
  if (ttl) {
    const cached = fromCache(url);
    if (cached) return cached;
  }
  let res;
  try {
    res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(navigator.onLine === false ? 'offline' : 'server', navigator.onLine === false ? MESSAGES.offline : MESSAGES.server);
  }
  if (res.status === 429) throw new ApiError('busy', MESSAGES.busy);
  if (res.status === 404) throw new ApiError('missing', MESSAGES.missing);
  if (res.status === 400) {
    // The service names the dates it holds: "outside of loaded timetable window [2026-11-24 00:00, ...".
    const start = (await res.text()).match(/timetable window \[(\d{4}-\d{2}-\d{2})/)?.[1];
    if (start) { timetableStart = start; throw new ApiError('window', MESSAGES.window); }
  }
  if (!res.ok) throw new ApiError('server', MESSAGES.server);
  const data = await res.json();
  if (ttl) toCache(url, data, ttl);
  return data;
}

/* Search counting. Journey searches are the expensive request for the data service. */

const countKey = 'milepost.searches';

function countSearch() {
  const today = new Date().toISOString().slice(0, 10);
  let record = { day: today, n: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(countKey) || 'null');
    if (saved?.day === today) record = saved;
  } catch { /* private mode: no count kept */ }
  if (record.n >= DAILY_SEARCH_LIMIT) throw new ApiError('limit', MESSAGES.limit);
  record.n += 1;
  try { localStorage.setItem(countKey, JSON.stringify(record)); } catch { /* ignore */ }
}

/* Requests */

export async function searchStations(text, signal) {
  const matches = await get('/v1/geocode', { text, type: 'STOP', mode: MODES, numResults: 10, language: LANGUAGE }, { signal, ttl: 3600 });
  const stations = matches.filter((m) => m.type === 'STOP').map((m) => ({
    id: m.id,
    name: cleanStation(m.name),
    lat: m.lat,
    lon: m.lon,
    tz: m.tz || '',
    country: m.country || '',
    area: (m.areas || []).find((a) => a.default)?.name || m.areas?.[0]?.name || '',
  }));
  return uniqueStations(stations);
}

const REGION_LEVEL = 4;

// Cities and towns, for people who remember where they went but not which station.
// Their id is a coordinate, which the journey search accepts in place of a station.
export async function searchCities(text, signal) {
  const matches = await get('/v1/geocode', { text, type: 'PLACE', numResults: 8, language: LANGUAGE }, { signal, ttl: 3600 });
  return matches.filter((m) => /^(place|city|town|village)/.test(m.category || '')).slice(0, 3).map((m) => ({
    id: `${m.lat},${m.lon}`,
    name: m.name,
    lat: m.lat,
    lon: m.lon,
    tz: m.tz || '',
    country: m.country || '',
    area: (m.areas || []).find((a) => a.adminLevel === REGION_LEVEL)?.name || '',
    city: true,
  }));
}

const plainName = (s) => s.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

// Several feeds can list the same station. Same name in the same place counts as one.
export function uniqueStations(stations) {
  const kept = [];
  for (const s of stations) {
    const same = kept.some((k) => plainName(k.name) === plainName(s.name) && haversineKm([k.lat, k.lon], [s.lat, s.lon]) < 1);
    if (!same) kept.push(s);
  }
  return kept;
}

// How far a station may be from the middle of a city, as 45 minutes by bike. Walking misses
// stations on the edge of town, such as Kingston, Ontario.
const CITY_REACH = 2700;
const isCity = (id) => /^-?[\d.]+,-?[\d.]+$/.test(id); // a city's id is its coordinate

const cityParams = (cityFrom, cityTo) => ({
  ...(cityFrom ? { preTransitModes: 'BIKE', maxPreTransitTime: CITY_REACH } : {}),
  ...(cityTo ? { postTransitModes: 'BIKE', maxPostTransitTime: CITY_REACH } : {}),
});

export async function planJourneys(query, signal) {
  const { from, to, time, cursor } = query;
  const cityFrom = isCity(from), cityTo = isCity(to);
  const params = {
    fromPlace: from,
    toPlace: to,
    // Someone in the city may already be at the station, so look from earlier and drop what has left.
    time: cityFrom ? new Date(+new Date(time) - CITY_REACH * 1000).toISOString() : time,
    searchWindow: cityFrom ? CITY_REACH * 2 : undefined,
    ...cityParams(cityFrom, cityTo),
    transitModes: MODES,
    numItineraries: 8,
    pageCursor: cursor,
    language: LANGUAGE,
    detailedTransfers: false,
  };
  const key = `plan|${JSON.stringify(params)}`;
  const cached = fromCache(key);
  if (cached) return cached;
  countSearch();
  const data = await get('/v6/plan', params, { signal });
  const tidy = (list) => (cityFrom || cityTo ? cityJourneys(list, { cityFrom, cityTo, after: cityFrom && !cursor ? +new Date(time) : 0 }) : list);
  const result = {
    from: data.from,
    to: data.to,
    itineraries: tidy((data.itineraries || []).map(parseItinerary).filter(Boolean)),
    next: data.nextPageCursor || '',
    previous: data.previousPageCursor || '',
  };
  if (!result.itineraries.length && data.itineraries?.length && !cursor && result.next) return planJourneys({ ...query, cursor: result.next }, signal);
  toCache(key, result, 120);
  return result;
}

async function searchDay(from, to, date, signal) {
  const params = {
    fromPlace: from.id,
    toPlace: to.id,
    // Starts early enough to reach a train that leaves just after midnight.
    time: new Date(+new Date(stationTimeToUtc(date, '00:00', from.tz)) - (from.city ? CITY_REACH * 1000 : 0)).toISOString(),
    searchWindow: 86400 + (from.city ? CITY_REACH : 0),
    transitModes: MODES,
    numItineraries: 5,
    language: LANGUAGE,
    detailedTransfers: false,
    detailedLegs: false, // no route lines: a busy day is 10 times smaller without them
    ...cityParams(from.city, to.city),
  };
  const key = `day|${JSON.stringify(params)}`;
  const cached = fromCache(key);
  if (cached) return cached;
  countSearch();
  const data = await get('/v6/plan', params, { signal });
  const itineraries = (data.itineraries || []).map(parseItinerary).filter(Boolean);
  toCache(key, itineraries, 900);
  return itineraries;
}

// Every train between two places on a past date. When that date's timetable is gone, or the
// operator has already withdrawn it, returns the trains of a similar day moved onto the date.
export async function trainsOnDate({ from, to, date }, signal) {
  const place = { cityFrom: !!from.city, cityTo: !!to.city };
  if (!timetableStart || date >= timetableStart) {
    try {
      const found = journeysOnDay(await searchDay(from, to, date, signal), { ...place, date, before: Date.now() });
      if (found.length) return { similar: '', journeys: found };
    } catch (err) {
      if (err.kind !== 'window') throw err;
    }
  }
  const today = dayKey(new Date().toISOString(), from.tz);
  if (date === today) return { similar: '', journeys: [] };
  const similar = similarDay(date, today);
  const journeys = journeysOnDay(await searchDay(from, to, similar, signal), { ...place, date: similar });
  return { similar, journeys };
}

// The full record of a train picked from trainsOnDate: route line, every stop, and the right date.
export async function completePastTrain(train, { similar, date }, signal) {
  let full = train;
  try {
    const leg = await fetchRun(train.tripId, signal);
    if (leg) full = withFullRun(train, leg);
  } catch { /* the train still counts, with its distance measured stop to stop */ }
  return similar ? moveTrain(full, similar, date) : full;
}

// One train's full run with its latest times. Far lighter on the service than a journey search.
export async function fetchRun(tripId, signal) {
  const data = await get('/v6/trip', { tripId, language: LANGUAGE }, { signal, ttl: 45 });
  return tripLeg(data, tripId);
}

export async function fetchRunAsTrain(tripId, signal) {
  const leg = await fetchRun(tripId, signal);
  if (!leg) throw new ApiError('missing', MESSAGES.missing);
  return parseTrainLeg(leg);
}

// Arrivals at a station around a time. Used to record how a watched train ran.
export async function fetchArrivals({ stopId, time, windowSeconds }, signal) {
  const data = await get('/v6/stoptimes', {
    stopId, time, arriveBy: true, window: windowSeconds, n: 1, mode: MODES, language: LANGUAGE, withAlerts: false,
  }, { signal, ttl: 300 });
  return data.stopTimes || [];
}

// A live board for one station, or for every station around a point.
export async function fetchBoard({ stopId, center, km, arriving, cursor }, signal) {
  const data = await get('/v6/stoptimes', {
    ...(stopId ? { stopId, radius: 200 } : { center, radius: km * 1000 }),
    ...(arriving ? { arriveBy: true, direction: 'LATER' } : {}),
    time: new Date().toISOString(), n: 30, mode: MODES, language: LANGUAGE, withAlerts: false, pageCursor: cursor,
  }, { signal });
  return { items: data.stopTimes || [], next: data.nextPageCursor || '' };
}

const FORECAST_DAYS = 15;

// The forecast for one place and hour. Weather is an extra, so any problem just means none is shown.
export async function fetchWeather({ lat, lon, iso, fahrenheit }, signal) {
  const at = +new Date(iso);
  if (at < Date.now() - 3600000 || at > Date.now() + FORECAST_DAYS * 86400000) return null;
  const hour = new Date(Math.round(at / 3600000) * 3600000).toISOString().slice(0, 13) + ':00';
  const query = new URLSearchParams({
    latitude: lat.toFixed(2), longitude: lon.toFixed(2), hourly: 'temperature_2m,precipitation_probability,weather_code',
    start_hour: hour, end_hour: hour, timezone: 'GMT', temperature_unit: fahrenheit ? 'fahrenheit' : 'celsius',
  });
  const url = `${WEATHER_BASE}?${query}`;
  const cached = fromCache(url);
  if (cached) return cached;
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const h = (await res.json()).hourly;
    if (h?.temperature_2m?.[0] == null) return null;
    const value = { degrees: Math.round(h.temperature_2m[0]), code: h.weather_code[0], wet: h.precipitation_probability?.[0] ?? null };
    toCache(url, value, 1800);
    return value;
  } catch { return null; }
}

export async function countryAt(lat, lon, signal) {
  try {
    const hits = await get('/v1/reverse-geocode', { place: `${lat},${lon}` }, { signal, ttl: 86400 });
    return hits.find((h) => h.country)?.country || '';
  } catch {
    return '';
  }
}
