import {
  Body, Equator, Horizon, Illumination, MoonPhase, Observer, SearchHourAngle, SearchMoonPhase, SearchRiseSet,
} from './vendor/astronomy.mjs';

export const DEFAULT_LOCATION = { name: 'Sugar Land, TX', lat: 29.6197, lon: -95.6349, zone: 'America/Chicago' };
export const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const TO_RAD = Math.PI / 180;
const MOON_RADIUS_KM = 1737.4;
const AU_KM = 149_597_870.7;
import { DEFAULT_CAMERA } from './cameras.mjs';
let observer, stampFormatter, clockFormatter, dateFormatter;

export function useLocation({ lat, lon, zone }) {
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) throw new RangeError('Enter valid latitude and longitude.');
  const locale = new Intl.DateTimeFormat('en-US', {timeZone: zone});

  stampFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: locale.resolvedOptions().timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
});
  clockFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: locale.resolvedOptions().timeZone, hour: 'numeric', minute: '2-digit',
});
  dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: locale.resolvedOptions().timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
});

  observer = new Observer(lat, lon, lat === DEFAULT_LOCATION.lat && lon === DEFAULT_LOCATION.lon ? 25 : 0);
}

useLocation(DEFAULT_LOCATION);

export function localParts(date) {
  const parts = Object.fromEntries(stampFormatter.formatToParts(date).map(part => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, zone: parts.timeZoneName };
}

export const formatTime = date => clockFormatter.format(date);
export const formatDate = date => dateFormatter.format(date);

export function stepDate(date, days) {
  const shifted = new Date(`${date}T12:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

export function wallTimeOptions(date, time) {
  const nominal = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(nominal)) return [];
  // Sample both offsets on DST transition days, then keep exact wall-time matches.
  const offsets = new Set([-DAY, 0, DAY].map(delta => {
    const probe = nominal + delta;
    const local = localParts(new Date(probe));
    return Date.parse(`${local.date}T${local.time}:00Z`) - probe;
  }));
  return [...offsets].map(offset => new Date(nominal - offset)).filter(candidate => {
    const local = localParts(candidate);
    return local.date === date && local.time === time;
  }).sort((a, b) => a - b);
}

function horizontal(body, date, refraction) {
  const eq = Equator(body, date, observer, true, true);
  const sky = Horizon(date, observer, eq.ra, eq.dec, refraction);
  return { altitude: sky.altitude, azimuth: sky.azimuth, distance: eq.dist };
}

export function skyAt(date) {
  const moon = horizontal(Body.Moon, date, 'normal');
  const sun = horizontal(Body.Sun, date);
  const phaseAngle = MoonPhase(date);
  const illumination = Illumination(Body.Moon, date);
  const altitude = moon.altitude * TO_RAD;
  const sunAltitude = sun.altitude * TO_RAD;
  const deltaAzimuth = (sun.azimuth - moon.azimuth) * TO_RAD;
  return {
    ...moon,
    sunAltitude: sun.altitude,
    elongation: Math.min(phaseAngle, 360 - phaseAngle),
    fraction: illumination.phase_fraction,
    phaseAngle,
    brightRight: Math.cos(sunAltitude) * Math.sin(deltaAzimuth),
    brightUp: Math.sin(sunAltitude) * Math.cos(altitude) - Math.cos(sunAltitude) * Math.sin(altitude) * Math.cos(deltaAzimuth),
    angularDiameter: 2 * Math.asin(MOON_RADIUS_KM / (moon.distance * AU_KM)),
  };
}

const altitudeAt = time => horizontal(Body.Moon, new Date(time), 'normal').altitude;

function refinePeak(transit) {
  let low = +transit - 25 * MINUTE;
  let high = +transit + 25 * MINUTE;
  for (let count = 0; count < 20; count++) {
    const third = (high - low) / 3;
    if (altitudeAt(low + third) < altitudeAt(high - third)) low += third;
    else high -= third;
  }
  return new Date((low + high) / 2);
}

function localDayBounds(date) {
  const midnight = day => {
    const [exact] = wallTimeOptions(day, '00:00');
    if (exact) return exact;
    // When midnight is skipped, find the first instant on or after the local date.
    const nominal = Date.parse(day + 'T00:00:00Z');
    let low = (nominal - DAY) / MINUTE;
    let high = (nominal + DAY) / MINUTE;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (localParts(new Date(middle * MINUTE)).date < day) low = middle;
      else high = middle;
    }
    return new Date(high * MINUTE);
  };
  const startDate = midnight(date);
  if (localParts(startDate).date !== date) return null;
  const endDate = midnight(stepDate(date, 1));
  const start = +startDate;
  const end = +endDate;
  return { startDate, endDate, start, end };
}

function moonRiseSet(bounds, direction) {
  const event = SearchRiseSet(Body.Moon, observer, direction, bounds.startDate, (bounds.end - bounds.start) / DAY)?.date;
  return event && +event >= bounds.start && +event < bounds.end ? event : null;
}

export function dayPlan(date) {
  const bounds = localDayBounds(date);
  if (!bounds) return null;
  const { endDate, start, end } = bounds;
  const samples = [];
  for (let time = start; time < end; time += 8 * MINUTE) {
    const at = new Date(time);
    samples.push({ time, moon: altitudeAt(time), sun: horizontal(Body.Sun, at).altitude });
  }
  samples.push({ time: end, moon: altitudeAt(end), sun: horizontal(Body.Sun, endDate).altitude });

  const within = date => date && +date >= start && +date < end ? date : null;

  // Upper transit is close to the maximum. Optimize locally for the Moon's changing declination.
  let searchFrom = start - 25 * MINUTE;
  let peak = null;
  while (Math.abs(observer.latitude) < 90 && searchFrom < end + 25 * MINUTE) {
    const transit = SearchHourAngle(Body.Moon, observer, 0, new Date(searchFrom)).time.date;
    if (+transit >= end + 25 * MINUTE) break;
    const candidate = within(refinePeak(transit));
    if (candidate && (!peak || altitudeAt(candidate) > altitudeAt(peak))) peak = candidate;
    searchFrom = +transit + DAY / 2;
  }
  return { start, end, samples, rise: moonRiseSet(bounds, 1), set: moonRiseSet(bounds, -1), peak };
}

// Intermediate phases are represented by the midpoint of their lunar cycle segment.
export const LUNAR_PHASES = Object.freeze([
  { angle: 0, name: 'New Moon', symbol: '🌑' },
  { angle: 45, name: 'Waxing Crescent', symbol: '🌒' },
  { angle: 90, name: 'First Quarter', symbol: '🌓' },
  { angle: 135, name: 'Waxing Gibbous', symbol: '🌔' },
  { angle: 180, name: 'Full Moon', symbol: '🌕' },
  { angle: 225, name: 'Waning Gibbous', symbol: '🌖' },
  { angle: 270, name: 'Last Quarter', symbol: '🌗' },
  { angle: 315, name: 'Waning Crescent', symbol: '🌘' },
]);

export function nextLunarPhase(angle, after) {
  if (!LUNAR_PHASES.some(phase => phase.angle === angle) || !Number.isFinite(+after)) return null;
  // Every target longitude recurs in roughly 29.5 days; 35 covers a full cycle.
  return SearchMoonPhase(angle, after, 35)?.date ?? null;
}

export function lunarCalendarDay(date) {
  const bounds = localDayBounds(date);
  if (!bounds) return null;
  const noon = wallTimeOptions(date, '12:00')[0] ?? new Date((bounds.start + bounds.end) / 2);
  const angle = MoonPhase(noon);
  return {
    phase: phaseName(angle),
    fraction: Illumination(Body.Moon, noon).phase_fraction,
    rise: moonRiseSet(bounds, 1),
    set: moonRiseSet(bounds, -1),
  };
}

export function phaseName(angle) {
  if (angle < 5 || angle > 355) return 'New Moon';
  if (angle < 84) return 'Waxing Crescent';
  if (angle <= 96) return 'First Quarter';
  if (angle < 175) return 'Waxing Gibbous';
  if (angle <= 185) return 'Full Moon';
  if (angle < 264) return 'Waning Gibbous';
  if (angle <= 276) return 'Last Quarter';
  return 'Waning Crescent';
}

export function compass(azimuth) {
  const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return directions[Math.round(azimuth / 22.5) % 16];
}

export function skyLight(sunAltitude) {
  if (sunAltitude >= -0.833) return 'Daylight';
  if (sunAltitude >= -6) return 'Civil twilight';
  if (sunAltitude >= -12) return 'Nautical twilight';
  if (sunAltitude >= -18) return 'Astro twilight';
  return 'Night';
}

export function viewingStatus(sky, clearance) {
  if (sky.altitude >= -.35 && sky.altitude < 0) {
    return { label: 'At the horizon', tone: 'caution', note: 'The Moon’s upper edge may be visible from an open spot. The chart tracks the center of the disk.' };
  }
  if (sky.altitude < 0) {
    return { label: 'Below horizon', tone: 'neutral', note: 'The Moon’s center is below the open horizon. Try a time after moonrise or before moonset.' };
  }
  if (sky.altitude < clearance) {
    return { label: 'Below clearance', tone: 'caution', note: `The Moon is above the open horizon but below your ${clearance}° clearance. Try a later or earlier time with more altitude.` };
  }
  if (sky.elongation < 11) {
    return { label: 'Too close to the Sun', tone: 'caution', note: 'The crescent is very thin and close to the Sun. Choose another time or day for a practical shot.' };
  }
  if (sky.sunAltitude >= -0.833) {
    return { label: 'Daylight visibility', tone: 'caution', note: 'The Moon clears your horizon. Look in the indicated direction and expect less contrast in daylight.' };
  }
  if (sky.sunAltitude >= -6) {
    return { label: 'Visible in twilight', tone: '', note: 'The Moon clears your horizon. Remaining twilight can help retain detail in buildings or the landscape.' };
  }
  if (sky.altitude < 10) {
    return { label: 'Visible low in the sky', tone: 'caution', note: 'The Moon clears your horizon at a low angle. Haze and air turbulence can soften lunar detail.' };
  }
  if (sky.fraction < .06) {
    return { label: 'Thin crescent', tone: 'caution', note: 'The Moon clears your horizon. A thin crescent can be difficult to see through haze.' };
  }
  return { label: 'Visible in clear skies', tone: '', note: 'The Moon clears your horizon. Use the altitude and direction to line up the shot.' };
}

export const LENSES = {
  ultra: { name: '10–22mm', min: 10, max: 22 },
  kit: { name: '18–55mm', min: 18, max: 55 },
  tele: { name: '75–300mm', min: 75, max: 300 },
};

export const SHOTS = {
  detail: { lens: "tele", focal: 300, label: "Lunar surface detail", note: "Favor high lunar elevation, darker skies and a visible terminator.", tip: "Capture full-resolution RAW to leave room for cropping." },
  skyline: { lens: "kit", focal: 55, label: "Moon + skyline", note: "Favor a bright Moon low in the sky around twilight.", tip: "Meter the foreground separately; bracket when the sky and skyline differ in brightness." },
  wide: { lens: "ultra", focal: 16, label: "Wide landscape", note: "Favor twilight and a low-to-moderate Moon elevation for context.", tip: "Meter the landscape separately and bracket to preserve lunar highlights." },
  earthshine: { lens: "tele", focal: 200, label: "Crescent + earthshine", note: "Favor a thin crescent in twilight or darkness, clear of the horizon.", tip: "Bracket separate exposures for the bright crescent and faint earthshine; the settings above expose the sunlit surface." },
  silhouette: { lens: "tele", focal: 300, label: "Foreground silhouette", note: "Favor a near-full Moon close to the horizon around twilight.", tip: "Expose for the Moon and let the subject fall into silhouette. Check alignment independently." },
  daytime: { lens: "tele", focal: 200, label: "Daytime Moon", note: "Favor a high Moon, daylight and separation from the Sun.", tip: "Keep the camera away from the Sun; expose for the lunar surface and check the histogram." },
};

export function framing(focal, diameter, sensor = DEFAULT_CAMERA) {
  const disk = 2 * focal * Math.tan(diameter / 2);
  const shareX = disk / sensor.width, shareY = disk / sensor.height;
  return { pixels: sensor.pixelsX ? Math.round(shareX * sensor.pixelsX) : null,
    percent: shareX * 100, percentHeight: shareY * 100,
    fov: 2 * Math.atan(sensor.width / (2 * focal)) / TO_RAD,
    verticalFov: 2 * Math.atan(sensor.height / (2 * focal)) / TO_RAD,
    cropped: shareX > 1 || shareY > 1 };
}

export function exposure(sky, focal, handheld, widestAperture = 0, crop = 1.6) {
  const lit = Math.max(.025, sky.fraction);
  const lowAltitude = sky.altitude >= 0 && sky.altitude < 15 ? (15 - sky.altitude) / 15 : 0;
  // Near-full baseline f/8, ISO 100, 1/200 s. Increase exposure modestly for dim, thick air.
  const target = 200 * Math.pow(lit, .85) / Math.pow(2, lowAltitude * .8);
  const shutterSteps = [15, 20, 25, 30, 40, 50, 60, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000];
  const fastestNeeded = handheld ? Math.max(125, focal * crop) : focal >= 75 ? 125 : 60;
  const minimum = shutterSteps.find(step => step >= fastestNeeded) ?? shutterSteps.at(-1);
  const isoOptions = [100, 200, 400, 800, 1600, 3200, 6400];
  const aperture = Math.max(widestAperture, handheld && target < minimum / 2 ? 5.6 : 8);
  const at100 = target * (8 / aperture) ** 2;
  const iso = isoOptions.find(value => at100 * value / 100 >= minimum * .9) ?? 6400;
  const exact = at100 * iso / 100;
  const shutter = shutterSteps.reduce((best, value) => Math.abs(Math.log(value / exact)) < Math.abs(Math.log(best / exact)) ? value : best);
  return { aperture, iso, shutter };
}
