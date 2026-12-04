const HOUR = 3_600_000;

export function forecastUrl({ lat, lon }) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: lat.toFixed(2),
    longitude: lon.toFixed(2),
    hourly: 'cloud_cover,precipitation_probability,precipitation,weather_code',
    // Pad the UTC window so seven local days fit for every time zone.
    timezone: 'GMT',
    timeformat: 'unixtime',
    past_days: '1',
    forecast_days: '8',
  });
  return url;
}

export function parseForecast(payload) {
  const hour = payload?.hourly;
  if (!Array.isArray(hour?.time) || !hour.time.length) throw new Error('No hourly forecast');
  return new Map(hour.time.map((timestamp, index) => [timestamp * 1000, {
    clouds: hour.cloud_cover?.[index],
    chance: hour.precipitation_probability?.[index],
    amount: hour.precipitation?.[index],
    code: hour.weather_code?.[index],
  }]));
}

export function forecastAt(series, instant) {
  const start = Math.floor(+instant / HOUR) * HOUR;
  const startHour = series.get(start);
  const endHour = series.get(start + HOUR);
  if (!startHour || !endHour) return null;

  const { clouds } = startHour;
  // Rain totals and probabilities are for the hour ending at their timestamp.
  const { chance, amount } = endHour;
  const code = startHour.code;
  if (![clouds, chance, amount, code, endHour.code].every(Number.isFinite)) return null;
  const metrics = { start, end: start + HOUR, clouds, chance };
  if (code >= 95 || endHour.code >= 95) {
    return { ...metrics, label: 'Thunderstorms possible', short: 'Storm risk', tone: 'hazard',
      advice: 'Postpone the outdoor shoot if thunderstorms are forecast.' };
  }
  if ((code >= 51 && code <= 86) || amount >= .1 || chance >= 60) {
    return { ...metrics, label: 'Wet weather expected', short: 'Wet weather', tone: 'caution',
      advice: 'Use a sheltered shooting spot and protect your camera, or choose a drier hour.' };
  }
  if (chance >= 30) {
    return { ...metrics, label: 'Precipitation possible', short: 'Wet risk', tone: 'caution',
      advice: 'Pack a camera rain cover and choose a spot with shelter nearby.' };
  }
  if (code === 45 || code === 48) {
    return { ...metrics, label: 'Fog forecast', short: 'Fog', tone: 'caution',
      advice: 'Fog may block the Moon. Try a later hour or a location with better visibility.' };
  }
  if (clouds <= 20) {
    return { ...metrics, label: 'Mostly clear skies', short: 'Mostly clear', tone: 'clear',
      advice: 'Little cloud cover is expected. Check Moon visibility above to see if it clears your horizon.' };
  }
  if (clouds >= 70) {
    return { ...metrics, label: 'Clouds may block the Moon', short: 'Cloudy', tone: 'neutral',
      advice: 'Look for a less cloudy hour or wait for a break in the cloud cover.' };
  }
  return { ...metrics, label: 'Partly cloudy', short: 'Partly cloudy', tone: 'neutral',
    advice: 'Plan extra time for gaps in the clouds.' };
}
