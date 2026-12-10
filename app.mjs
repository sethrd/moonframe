import {
  DEFAULT_LOCATION, useLocation, MINUTE, LENSES, SHOTS, localParts, formatDate, formatTime, stepDate,
  wallTimeOptions, skyAt, dayPlan, phaseName, compass, skyLight, viewingStatus, framing, exposure,
  LUNAR_PHASES, nextLunarPhase, lunarCalendarDay,
} from './planner.mjs';
import { forecastUrl, parseForecast, forecastAt } from './weather.mjs';
import { findWindows, astronomyScore, scoreSlot } from './shooting.mjs';
import { matchLenses } from './lens-search.mjs';
import { CAMERAS, DEFAULT_CAMERA, matchCameras, validCamera, orientedSensor, cropFactor } from './cameras.mjs';

const $ = id => document.getElementById(id);
const form = $('planner');
const dateField = $('shoot-date');
const timeField = $('shoot-time');
const shotField = $('shot-type');
const clearanceField = $('clearance');
const laterTime = $('later-time');
const slider = $('time-slider');
const chart = $('chart');
const focalLength = $('focal-length');
const moonCanvas = $('moon-canvas');
let location = DEFAULT_LOCATION;
try {
  const saved = JSON.parse(localStorage.getItem('moonframe-location'));
  if (saved?.name && saved.zone) {
    useLocation(saved);
    location = saved;
  }
} catch {
  // The default remains available if browser storage is unavailable.
}
const localNow = localParts(new Date());
const FORECAST_DAYS = 7;

let activeCamera = DEFAULT_CAMERA;
let frameOrientation = 'landscape';
try {
  const saved = JSON.parse(localStorage.getItem('moonframe-camera'));
  if (saved?.camera) {
    const known = CAMERAS.find(c => c.name === saved.camera.name);
    if (known) activeCamera = known;
    else if (validCamera(saved.camera)) activeCamera = {...saved.camera, format:'Custom', source:null};
  }
  if (saved?.orientation === 'portrait') frameOrientation = 'portrait';
} catch {}
let activeLens = LENSES[SHOTS.detail.lens];
let selectedFocalLength = SHOTS.detail.focal;
let lensSelectedManually = false;
let planDate = '';
let plan = null;
let selectedTime = null;
let conditions = null;
let texture = null;
let plot = null;

dateField.value = localNow.date;
timeField.value = localNow.time;

const moonImage = new Image();
moonImage.addEventListener('load', () => {
  const source = document.createElement('canvas');
  source.width = source.height = moonCanvas.width;
  const context = source.getContext('2d');
  context.drawImage(moonImage, 2, 2, source.width - 4, source.height - 4);
  texture = context.getImageData(0, 0, source.width, source.height).data;
  if (conditions) { drawMoon(conditions); renderGear(); }
});
moonImage.src = './moon-texture.webp';

const events = [
  { key: 'rise', button: $('moonrise'), name: 'moonrise' },
  { key: 'peak', button: $('moonpeak'), name: 'highest altitude' },
  { key: 'set', button: $('moonset'), name: 'moonset' },
];
for (const event of events) {
  event.button.addEventListener('click', () => {
    if (plan?.[event.key]) selectInstant(eventMinute(plan[event.key]));
  });
}

function eventMinute(instant) {
  return new Date(Math.min(plan.end - MINUTE, Math.round(+instant / MINUTE) * MINUTE));
}

function selectInstant(instant) {
  const rounded = new Date(Math.floor(+instant / MINUTE) * MINUTE);
  const parts = localParts(rounded);
  dateField.value = parts.date;
  timeField.value = parts.time;
  laterTime.checked = wallTimeOptions(parts.date, parts.time).findIndex(option => +option === +rounded) > 0;
  update();
}

const phaseSelect = $('phase-select');
const phaseJumpNote = $('phase-jump-note');
let lastPhaseJump = null;
for (const phase of LUNAR_PHASES) {
  const option = document.createElement('option');
  option.value = String(phase.angle);
  option.textContent = phase.name;
  phaseSelect.append(option);
}
phaseSelect.addEventListener('change', () => {
  if (!phaseSelect.value) return;
  const angle = Number(phaseSelect.value);
  const phase = LUNAR_PHASES.find(entry => entry.angle === angle);
  phaseSelect.value = '';
  // Always find the next occurrence from the current time, not the planned shoot.
  const instant = nextLunarPhase(angle, new Date());
  if (!phase || !instant) {
    phaseJumpNote.textContent = 'No upcoming occurrence found.';
    return;
  }
  lastPhaseJump = { minute: Math.floor(+instant / MINUTE) * MINUTE, name: phase.name };
  selectInstant(instant);
});

const calendar = $('lunar-calendar');
const calendarDays = $('calendar-days');
const calendarMonthLabel = $('calendar-month');
const monthFormatter = new Intl.DateTimeFormat('en-US', {month: 'long', year: 'numeric', timeZone: 'UTC'});
let calendarMonth = localNow.date.slice(0, 7);
let calendarSelection = '';
let calendarCache = null;
function shiftMonth(month, offset) {
  const date = new Date(`${month}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}
function renderCalendar() {
  if (!calendar.open) return;
  const today = dateField.min || localParts(new Date()).date;
  const key = `${calendarMonth}|${location.lat}|${location.lon}|${location.zone}|${today}|${shotField.value}|${clearanceField.value}|${Math.floor(Date.now()/(15*MINUTE))}`;
  if (calendarCache !== key) {
    const start = `${calendarMonth}-01`;
    const first = new Date(`${start}T12:00:00Z`);
    const end = `${shiftMonth(calendarMonth, 1)}-01`;
    calendarMonthLabel.textContent = monthFormatter.format(first);
    $('calendar-prev').disabled = calendarMonth <= today.slice(0, 7);
    calendarDays.replaceChildren();
    for (let pad = 0; pad < first.getUTCDay(); pad++) {
      const blank = document.createElement('span');
      blank.setAttribute('aria-hidden', 'true');
      calendarDays.append(blank);
    }
    for (let date = start; date < end; date = stepDate(date, 1)) {
      const info = lunarCalendarDay(date);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'calendar-day';
      button.dataset.date = date;
      button.disabled = date < today || !info;
      const number = document.createElement('span');
      number.className = 'calendar-number';
      number.textContent = String(Number(date.slice(-2)));
      button.append(number);
      if (info) {
        const moon = document.createElement('span');
        moon.className = 'calendar-moon';
        moon.setAttribute('aria-hidden', 'true');
        moon.textContent = LUNAR_PHASES.find(phase => phase.name === info.phase)?.symbol ?? '';
        const illumination = document.createElement('span');
        illumination.className = 'calendar-illumination';
        illumination.textContent = `${Math.round(info.fraction * 100)}%`;
        const name = document.createElement('span');
        name.className = 'calendar-phase-name';
        name.textContent = info.phase;
        const events = document.createElement('span');
        events.className = 'calendar-events';
        const rise = info.rise ? formatTime(info.rise) : 'None';
        const set = info.set ? formatTime(info.set) : 'None';
        events.textContent = `↑ ${rise} · ↓ ${set}`;
        button.append(moon, illumination, name, events);
        button.setAttribute('aria-label', `${date}: ${info.phase}, ${illumination.textContent} illuminated, moonrise ${rise}, moonset ${set}`);
        button.title = button.getAttribute('aria-label');
      } else button.setAttribute('aria-label', `${date}: date unavailable in this time zone`);
      const best = button.disabled ? null : bestGoalDay(date);
      const fit = document.createElement('span');
      fit.className = 'day-fit';
      fit.textContent = button.disabled ? 'Past' : best && best.score >= 48 ? Math.round(best.score)+'/100' : 'No fit';
      if (best && best.score >= 75) button.dataset.fit = 'strong';
      button.append(fit);
      button.setAttribute('aria-label', button.getAttribute('aria-label') + ', goal fit ' + fit.textContent + (best && best.score >= 48 ? ', best time ' + formatTime(new Date(best.instant)) : ''));
      button.title = button.getAttribute('aria-label');
      button.addEventListener('click', () => {
        if (best && best.score >= 48 && best.instant >= Date.now()) { selectInstant(new Date(best.instant)); return; }
        dateField.value = date;
        laterTime.checked = false;
        update();
        // A local clock change can make the existing time unavailable.
        if (!selectedTime && plan) selectInstant(new Date(plan.start));
      });
      calendarDays.append(button);
    }
    calendarCache = key;
  }
  for (const button of calendarDays.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.date === dateField.value));
  }
}
function syncCalendar() {
  if (dateField.value && dateField.value !== calendarSelection) {
    calendarSelection = dateField.value;
    calendarMonth = calendarSelection.slice(0, 7);
  }
  renderCalendar();
}
calendar.addEventListener('toggle', renderCalendar);
$('calendar-prev').addEventListener('click', () => {
  const previous = shiftMonth(calendarMonth, -1);
  if (previous < dateField.min.slice(0, 7)) return;
  calendarMonth = previous;
  renderCalendar();
});
$('calendar-next').addEventListener('click', () => {
  calendarMonth = shiftMonth(calendarMonth, 1);
  renderCalendar();
});

function changeDay(offset) {
  const date = dateField.value || localParts(new Date()).date;
  const target = stepDate(date, offset);
  setDateBounds();
  if (target < dateField.min) return;
  dateField.value = target;
  laterTime.checked = false;
  update();
}

$('date-prev').addEventListener('click', () => changeDay(-1));
$('date-next').addEventListener('click', () => changeDay(1));
$('preset-now').addEventListener('click', () => selectInstant(new Date()));
for (const button of form.querySelectorAll('[data-time]')) {
  button.addEventListener('click', () => {
    timeField.value = button.dataset.time;
    laterTime.checked = false;
    update();
  });
}

form.addEventListener('submit', event => event.preventDefault());
form.addEventListener('input', event => {
  if (event.target === dateField || event.target === timeField) {
    laterTime.checked = false;
    update();
  }
});
laterTime.addEventListener('change', update);
clearanceField.addEventListener('change', update);
shotField.addEventListener('change', () => {
  const shot = SHOTS[shotField.value];
  $('goal-note').textContent = shot.note;
  if (!lensSelectedManually) {
    activeLens = LENSES[shot.lens];
    selectedFocalLength = shot.focal;
  }
  renderGear();
  renderGoal();
  renderCalendar();
  renderWindows();
});
for (const radio of document.querySelectorAll('[name="support"]')) {
  radio.addEventListener('change', renderExposure);
}

slider.addEventListener('input', () => {
  if (plan) selectInstant(new Date(plan.start + Number(slider.value) * MINUTE));
});
chart.addEventListener('click', event => {
  if (!plan || !plot) return;
  const bounds = chart.getBoundingClientRect();
  const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left - plot.left) / plot.width));
  const minute = Math.min(Number(slider.max), Math.round(fraction * (plan.end - plan.start) / MINUTE));
  selectInstant(new Date(plan.start + minute * MINUTE));
});
new ResizeObserver(drawChart).observe(chart);

const cameraQuery = $('camera-query'), cameraResults = $('camera-results'), cameraStatus = $('camera-search-status');
const orientationField = $('frame-orientation');
orientationField.value = frameOrientation;
function saveCamera(){try{localStorage.setItem('moonframe-camera', JSON.stringify({camera:activeCamera,orientation:frameOrientation}));}catch{}}
function chooseCamera(camera) {
  activeCamera = camera;
  cameraQuery.value = '';
  renderCameraMatches();
  $('manual-camera').open = false;
  cameraStatus.textContent = 'Selected ' + camera.name + '.';
  saveCamera(); renderGear(); cameraQuery.focus();
}
function renderCameraMatches(){
  const query=cameraQuery.value.trim(), matches=matchCameras(query);
  cameraResults.replaceChildren(); cameraResults.hidden=matches.length===0;
  cameraStatus.textContent=query.length<2?'Search by camera brand or model.':matches.length?'Choose your camera.':'No match. Enter your camera sensor manually.';
  for(const camera of matches){
    const item=document.createElement('li'), b=document.createElement('button'), name=document.createElement('span'), format=document.createElement('small');
    b.type='button'; b.className='lens-result'; name.textContent=camera.name; format.textContent=camera.format; b.append(name,format);
    b.addEventListener('click',()=>chooseCamera(camera));item.append(b);cameraResults.append(item);
  }
}
cameraQuery.addEventListener('input',renderCameraMatches);
cameraQuery.addEventListener('keydown',e=>{const first=cameraResults.querySelector('button');if(first&&(e.key==='ArrowDown'||(e.key==='Enter'&&cameraResults.children.length===1))){e.preventDefault();if(e.key==='Enter')first.click();else first.focus();}else if(e.key==='Escape'){cameraQuery.value='';renderCameraMatches();}});
cameraResults.addEventListener('keydown',e=>{if(!['ArrowDown','ArrowUp','Escape'].includes(e.key))return;e.preventDefault();const item=e.target.closest('li');const target=e.key==='ArrowDown'?item?.nextElementSibling:item?.previousElementSibling;if(e.key==='Escape'||(!target&&e.key==='ArrowUp'))cameraQuery.focus();else target?.querySelector('button')?.focus();});
for(const id of ['sensor-px-width','sensor-px-height']) $(id).addEventListener('input',()=>$('sensor-px-height').setCustomValidity(''));
$('manual-camera-form').addEventListener('submit',e=>{
 e.preventDefault(); const pxX=$('sensor-px-width'), pxY=$('sensor-px-height');
 if(Boolean(pxX.value)!==Boolean(pxY.value)){pxY.setCustomValidity('Enter both pixel dimensions or leave both blank.');pxY.reportValidity();return;}
 const camera={name:$('camera-name').value.trim(),format:'Custom',width:$('sensor-width').valueAsNumber,height:$('sensor-height').valueAsNumber,pixelsX:pxX.value?pxX.valueAsNumber:null,pixelsY:pxY.value?pxY.valueAsNumber:null};
 if(!validCamera(camera))return; chooseCamera(camera);
});
orientationField.addEventListener('change',()=>{frameOrientation=orientationField.value;saveCamera();renderGear();});

const lensQuery = $('lens-query');
const lensResults = $('lens-results');
const lensSearchStatus = $('lens-search-status');

function chooseLens(lens) {
  activeLens = lens;
  lensSelectedManually = true;
  const goal = SHOTS[shotField.value].focal;
  selectedFocalLength = shotField.value === 'detail' ? lens.max : Math.max(lens.min, Math.min(goal, lens.max));
  lensQuery.value = '';
  renderLensMatches();
  $('manual-lens').open = false;
  lensSearchStatus.textContent = 'Selected ' + lens.name + '.';
  lensQuery.focus();
  renderGear();
}

function renderLensMatches() {
  const query = lensQuery.value.trim();
  const matches = matchLenses(query);
  lensResults.replaceChildren();
  lensResults.hidden = matches.length === 0;
  if (query.length < 2) {
    lensSearchStatus.textContent = 'Search lenses by brand, model, or focal length. Use actual mm, not 35mm-equivalent mm.';
    return;
  }
  lensSearchStatus.textContent = matches.length ?
    'Choose a matching lens to add it to the comparison.' :
    'No matches. Try a model name or enter the focal length manually.';
  for (const lens of matches) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const name = document.createElement('span');
    const mount = document.createElement('small');
    button.type = 'button';
    button.className = 'lens-result';
    name.textContent = lens.name;
    mount.textContent = lens.mount;
    button.append(name, mount);
    button.addEventListener('click', () => chooseLens(lens));
    item.append(button);
    lensResults.append(item);
  }
}

lensQuery.addEventListener('input', renderLensMatches);
lensQuery.addEventListener('keydown', event => {
  const first = lensResults.querySelector('button');
  if (event.key === 'ArrowDown' && first) {
    event.preventDefault();
    first.focus();
  } else if (event.key === 'Enter' && lensResults.children.length === 1) {
    event.preventDefault();
    first.click();
  } else if (event.key === 'Escape' && lensQuery.value) {
    event.preventDefault();
    lensQuery.value = '';
    renderLensMatches();
  }
});
lensResults.addEventListener('keydown', event => {
  if (!['ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)) return;
  event.preventDefault();
  const item = event.target.closest('li');
  if (event.key === 'Escape') {
    lensQuery.focus();
    return;
  }
  const target = event.key === 'ArrowDown' ? item.nextElementSibling : item.previousElementSibling;
  if (target) target.querySelector('button').focus();
  else if (event.key === 'ArrowUp') lensQuery.focus();
});

const customMin = $('lens-min');
const customMax = $('lens-max');
customMax.addEventListener('input', () => customMax.setCustomValidity(''));
customMin.addEventListener('input', () => customMax.setCustomValidity(''));
$('manual-lens-form').addEventListener('submit', event => {
  event.preventDefault();
  const min = customMin.valueAsNumber;
  const max = customMax.value ? customMax.valueAsNumber : min;
  if (max < min) {
    customMax.setCustomValidity('Enter a zoom end equal to or greater than the starting focal length.');
    customMax.reportValidity();
    return;
  }
  chooseLens({ name: (min === max ? String(min) : min + '–' + max) + 'mm', min, max });
});

focalLength.addEventListener('input', () => {
  selectedFocalLength = Number(focalLength.value);
  renderGear();
});

function fillRange(input) {
  const span = Number(input.max) - Number(input.min);
  const fraction = span ? (Number(input.value) - Number(input.min)) / span : 0;
  input.style.setProperty('--fill', `${100 * fraction}%`);
}

function setDateBounds() {
  const today = localParts(new Date()).date;
  const changed = dateField.min !== today;
  dateField.min = today;
  return changed;
}

function update() {
  setDateBounds();
  const date = dateField.value;
  const time = timeField.value;
  const validDate = date && date >= dateField.min;
  if (date !== planDate || (!validDate && plan)) {
    planDate = date;
    plan = validDate ? dayPlan(date) : null;
  }
  const options = validDate && plan && time ? wallTimeOptions(date, time) : [];
  const note = $('time-note');
  $('dst-choice').hidden = options.length !== 2;
  if (options.length !== 2) laterTime.checked = false;
  selectedTime = options[laterTime.checked ? 1 : 0] ?? null;
  conditions = selectedTime ? skyAt(selectedTime) : null;
  note.hidden = !!selectedTime;
  timeField.setAttribute('aria-invalid', String(!selectedTime && !!time && validDate));
  if (!selectedTime) {
    note.textContent = !validDate ? 'Choose today or a future date at this location.' : !time ?
      'Enter a local time.' : !plan ? 'This date was skipped in the selected time zone.' : 'The clocks skip this time in the selected zone. Choose another time.';
  }

  $('zone-label').textContent = selectedTime ? localParts(selectedTime).zone : location.zone;
  $('chart-date').textContent = plan ? formatDate(new Date(plan.start)) : 'Choose a date';
  $('date-prev').disabled = date <= dateField.min && !!date;
  slider.disabled = !plan;
  slider.max = plan ? (plan.end - plan.start) / MINUTE - 1 : 1439;
  slider.value = selectedTime && plan ? (+selectedTime - plan.start) / MINUTE : 0;
  const sliderLabel = selectedTime ? `${formatTime(selectedTime)} ${localParts(selectedTime).zone}` : '—';
  $('slider-time').textContent = sliderLabel;
  slider.setAttribute('aria-valuetext', selectedTime ? sliderLabel : 'Time unavailable');
  fillRange(slider);

  for (const event of events) {
    const instant = plan?.[event.key];
    const eventTime = instant ? formatTime(eventMinute(instant)) : 'None today';
    event.button.querySelector('strong').textContent = plan ? eventTime : '—';
    event.button.disabled = !instant;
    event.button.setAttribute('aria-label', instant ? `Jump to ${event.name}, ${eventTime}` : `No ${event.name} on the selected date`);
    event.button.title = event.key === 'peak' ? 'Peak altitude on the selected date' : 'Calculated for an open horizon';
  }
  renderConditions();
  syncCalendar();
  drawChart();
  renderGear();
  renderWeather();
}

function renderConditions() {
  const visibility = $('visibility');
  const status = conditions ? viewingStatus(conditions, Number(clearanceField.value)) : {
    label: 'Choose a time', tone: 'neutral', note: 'Set a valid local date and time to check Moon visibility.',
  };
  visibility.textContent = status.label;
  visibility.className = `visibility ${status.tone}`;
  $('visibility-note').textContent = status.note;
  const displayAzimuth = conditions && Math.round(conditions.azimuth) % 360;
  $('phase-name').textContent = conditions ? phaseName(conditions.phaseAngle) : '—';
  $('illumination').textContent = conditions ? `${(100 * conditions.fraction).toFixed(conditions.fraction < .1 ? 1 : 0)}% illuminated` : '—';
  $('altitude').textContent = conditions ? `${conditions.altitude.toFixed(1)}°` : '—';
  $('direction').textContent = conditions ? `${displayAzimuth}° ${compass(conditions.azimuth)}` : '—';
  $('sky-light').textContent = conditions ? skyLight(conditions.sunAltitude) : '—';
  if (lastPhaseJump && +selectedTime !== lastPhaseJump.minute) lastPhaseJump = null;
  phaseJumpNote.textContent = lastPhaseJump ?
    `${lastPhaseJump.name}: ${formatDate(selectedTime)}, ${formatTime(selectedTime)} ${localParts(selectedTime).zone}.` :
    'Next occurrence from now.';
  moonCanvas.setAttribute('aria-label', conditions ? `Illustration of the ${phaseName(conditions.phaseAngle)}` : 'Moon phase unavailable');
  drawMoon(conditions);
}

function drawMoon(sky) {
  const size = moonCanvas.width;
  const context = moonCanvas.getContext('2d');
  context.clearRect(0, 0, size, size);
  if (!sky) return;
  const disk = context.createImageData(size, size);
  const half = size / 2;
  const radius = half - 2;
  const phaseZ = 2 * sky.fraction - 1;
  const tangent = Math.sqrt(1 - phaseZ ** 2);
  const length = Math.hypot(sky.brightRight, sky.brightUp) || 1;
  const lightX = tangent * sky.brightRight / length;
  const lightY = tangent * sky.brightUp / length;
  for (let y = 0; y < size; y++) {
    const vertical = (half - y - .5) / radius;
    for (let x = 0; x < size; x++) {
      const horizontal = (x + .5 - half) / radius;
      const distanceSquared = horizontal ** 2 + vertical ** 2;
      if (distanceSquared > 1) continue;
      const outward = Math.sqrt(1 - distanceSquared);
      const cosine = lightX * horizontal + lightY * vertical + phaseZ * outward;
      const index = (y * size + x) * 4;
      const luminance = texture ? texture[index] : 170;
      const light = cosine > 0 ? .23 + .86 * cosine ** .32 : .13;
      disk.data[index] = luminance * light;
      disk.data[index + 1] = luminance * light * 1.01;
      disk.data[index + 2] = luminance * light * .94;
      disk.data[index + 3] = Math.min(255, (1 - distanceSquared) * radius * 130);
    }
  }
  context.putImageData(disk, 0, 0);
}

function lightBands(samples, threshold) {
  const bands = [];
  let start = samples[0].sun >= threshold ? samples[0].time : null;
  for (let index = 1; index < samples.length; index++) {
    const before = samples[index - 1];
    const after = samples[index];
    if ((before.sun >= threshold) === (after.sun >= threshold)) continue;
    const crossing = before.time + (after.time - before.time) * (threshold - before.sun) / (after.sun - before.sun);
    if (after.sun >= threshold) start = crossing;
    else {
      bands.push([start, crossing]);
      start = null;
    }
  }
  if (start !== null) bands.push([start, samples.at(-1).time]);
  return bands;
}

function drawChart() {
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  if (!width || !height) return;
  if (!plan) {
    chart.replaceChildren();
    $('solar-events').textContent='';
    $('window-chart-label').hidden=true;
    plot = null;
    return;
  }
  const left = 36;
  const right = width - 14;
  const top = 13;
  const bottom = height - 23;
  const innerWidth = right - left;
  const innerHeight = bottom - top;
  const x = instant => left + innerWidth * (instant - plan.start) / (plan.end - plan.start);
  const y = altitude => top + innerHeight * (90 - altitude) / 180;
  const clearance = Number(clearanceField.value);
  const clearanceY = y(clearance);
  const path = plan.samples.map((sample, index) => `${index === 0 ? 'M' : 'L'}${x(sample.time).toFixed(1)},${y(sample.moon).toFixed(1)}`).join(' ');
  const area = `${path} L${right},${bottom} L${left},${bottom} Z`;
  const daylight = lightBands(plan.samples, -.833);
  const twilight = lightBands(plan.samples, -18);
  const nautical = lightBands(plan.samples, -12);
  const civil = lightBands(plan.samples, -6);
  const band = (ranges, fill) => ranges.map(([start, end]) =>
    `<rect x="${x(start)}" y="${top}" width="${x(end) - x(start)}" height="${innerHeight}" fill="${fill}"/>`).join('');
  const grid = [90, 45, 0, -45, -90].map(value =>
    `<line class="chart-grid" x1="${left}" x2="${right}" y1="${y(value)}" y2="${y(value)}"/><text x="${left - 5}" y="${y(value) + 3}" text-anchor="end">${value}°</text>`).join('');
  const hours = width < 370 ? [0, 6, 12, 18, 24] : [0, 4, 8, 12, 16, 20, 24];
  const ticks = hours.map(hour => {
    const at = hour === 24 ? plan.end : +wallTimeOptions(planDate, `${String(hour).padStart(2, '0')}:00`)[0];
    if (!Number.isFinite(at)) return "";
    const label = `${hour % 12 || 12}${hour >= 12 && hour < 24 ? 'p' : 'a'}`;
    return `<line class="chart-grid" x1="${x(at)}" x2="${x(at)}" y1="${top}" y2="${bottom}"/><text x="${x(at)}" y="${bottom + 16}" text-anchor="middle">${label}</text>`;
  }).join('');
  const labels = daylight.filter(([start, end]) => x(end) - x(start) >= 59).map(([start, end]) =>
    `<text class="chart-day-text" x="${(x(start) + x(end)) / 2}" y="${top + 13}" text-anchor="middle">DAYLIGHT</text>`).join('');
  const point = conditions && selectedTime ?
    `<line class="chart-crosshair" x1="${x(+selectedTime)}" x2="${x(+selectedTime)}" y1="${top}" y2="${bottom}"/>
     <circle cx="${x(+selectedTime)}" cy="${y(conditions.altitude)}" r="5.1" fill="#d3e8ff" stroke="#23354a" stroke-width="2"/>` : '';
  const showTwilight = $('twilight-toggle').checked;
  $('twilight-legend').hidden = !showTwilight;
  const solar = [];
  for (const [start,end] of daylight) {
    if(start > plan.start) solar.push({time:start,name:'Sunrise'});
    if(end < plan.end) solar.push({time:end,name:'Sunset'});
  }
  $('solar-events').hidden = !showTwilight;
  $('solar-events').textContent = solar.length ? solar.map(e=>`${e.name} ${formatTime(new Date(e.time))}`).join('  ·  ') : daylight.length ? 'Sun above horizon all day' : 'No sunrise or sunset on this date';
  const solarLines = solar.map(e=>`<line x1="${x(e.time)}" x2="${x(e.time)}" y1="${top}" y2="${bottom}" stroke="#e0b97c" stroke-dasharray="2 4" opacity=".8"/>`).join('');
  const ribbon=(low,high,color)=>{
    const boundaries=[plan.start,plan.end,...lightBands(plan.samples,low).flat(),...lightBands(plan.samples,high).flat()].sort((a,b)=>a-b);
    const lowRanges=lightBands(plan.samples,low), highRanges=lightBands(plan.samples,high);
    return boundaries.slice(1).map((end,i)=>{const start=boundaries[i],mid=(start+end)/2;
      return end>start&&lowRanges.some(([a,b])=>mid>=a&&mid<b)&&!highRanges.some(([a,b])=>mid>=a&&mid<b)?`<rect x="${x(start)}" y="${top}" width="${x(end)-x(start)}" height="4" fill="${color}"/>`:'';
    }).join('');
  };
  const active=activeWindow && activeWindow.date===planDate ? activeWindow : null;
  $('window-chart-label').hidden=!active;
  $('window-chart-label').textContent=active?'Selected shooting window':'';
  const strongBands=goalBands();
  $('goal-chart-text').textContent=strongBands.length ? strongBands.length+' favorable period'+(strongBands.length===1?'':'s') : 'No strong periods today';
  const highlight=active ? `<rect data-window-highlight="true" x="${x(active.start)}" y="${top}" width="${x(active.end)-x(active.start)}" height="${innerHeight}" fill="#6db9a3" fill-opacity=".19" stroke="#8ed4be" stroke-width="1.5" stroke-dasharray="4 2"/>` : '';
  chart.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" focusable="false">
      <defs>
        <clipPath id="sky-clip"><rect x="${left}" y="${top}" width="${innerWidth}" height="${clearanceY - top}"/></clipPath>
        <linearGradient id="moon-fill" x1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--accent)" stop-opacity=".27"/><stop offset="1" stop-color="var(--accent)" stop-opacity=".055"/>
        </linearGradient>
      </defs>
      ${showTwilight ? band(twilight, '#353a5e')+band(nautical, '#35496e')+band(civil, '#41698c')+band(daylight, '#715e43') : band(twilight, '#1e3044')+band(daylight, '#263950')}
      ${band(strongBands,'#6db9a350')}${grid}${ticks}${showTwilight ? solarLines+labels+ribbon(-4,6,'#bc8d45')+ribbon(-6,-4,'#6ba6e6') : labels}
      ${highlight}
      <path d="${area}" fill="url(#moon-fill)" clip-path="url(#sky-clip)"/>
      <line class="chart-horizon" x1="${left}" x2="${right}" y1="${clearanceY}" y2="${clearanceY}"/>
      <path d="${path}" fill="none" stroke="#92a9c5" stroke-width="1.5"/>
      <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.1" clip-path="url(#sky-clip)"/>
      ${point}
    </svg>`;
  plot = { left, width: innerWidth };
}

function renderGear() {
  const lens = activeLens;
  const focal = selectedFocalLength;
  focalLength.min = lens.min;
  focalLength.max = lens.max;
  focalLength.step = Number.isInteger(lens.min) && Number.isInteger(lens.max) ? 1 : .1;
  focalLength.disabled = lens.min === lens.max;
  focalLength.value = focal;
  $('active-lens').textContent = lens.name;
  focalLength.setAttribute('aria-valuetext', `${focal} millimeters`);
  fillRange(focalLength);
  $('focal-output').textContent = `${focal} mm`;
  const sensor = orientedSensor(activeCamera, frameOrientation === 'portrait');
  $('active-camera').textContent = activeCamera.name;
  $('camera-format').textContent = activeCamera.format;
  $('camera-sensor').textContent = `${activeCamera.width} × ${activeCamera.height} mm · ${activeCamera.pixelsX ? `${activeCamera.pixelsX} × ${activeCamera.pixelsY} px · ` : ''}${cropFactor(activeCamera).toFixed(2)}× crop`;
  const specs=$('camera-specs'); specs.hidden=!activeCamera.source;
  if(activeCamera.source) specs.href=activeCamera.source; else specs.removeAttribute('href');
  const frame = conditions && framing(focal, conditions.angularDiameter, sensor);
  $('moon-pixels').textContent = frame?.pixels != null ? `~${frame.pixels} px` : '—';
  $('lens-fov').textContent = frame ? `${frame.fov.toFixed(1)}°` : '—';
  $('lens-vfov').textContent = frame ? `${frame.verticalFov.toFixed(1)}°` : '—';
  // Use the native pixel aspect ratio when known; physical dimensions are rounded.
  const ratio = sensor.pixelsX ? sensor.pixelsX/sensor.pixelsY : sensor.width/sensor.height;
  const w = ratio >= 1 ? 180 : 180*ratio, h = ratio >= 1 ? 180/ratio : 180;
  const svg=$('camera-frame'); svg.setAttribute('viewBox',`0 0 ${w} ${h}`); svg.style.aspectRatio=`${w} / ${h}`;
  const inset=Math.min(w,h)*.055, arm=Math.min(w,h)*.1;
  $('frame-reticle').setAttribute('d',`M${inset} ${inset+arm}V${inset}h${arm} M${w-inset-arm} ${inset}h${arm}v${arm} M${inset} ${h-inset-arm}v${arm}h${arm} M${w-inset-arm} ${h-inset}h${arm}v-${arm}`);
  const moon=$('selected-frame-moon'), margin=moonCanvas.width/(moonCanvas.width-4);
  const dw=frame ? w*frame.percent/100*margin : 0, dh=frame ? h*frame.percentHeight/100*margin : 0;
  moon.setAttribute('x',(w-dw)/2); moon.setAttribute('y',(h-dh)/2); moon.setAttribute('width',dw); moon.setAttribute('height',dh);
  if(frame) moon.setAttribute('href',moonCanvas.toDataURL()); else moon.removeAttribute('href');
  $('selected-frame-caption').textContent = frame ? `${frame.percent.toFixed(1)}% of width · ${frame.percentHeight.toFixed(1)}% of height${frame.cropped?' · Moon clipped':''}` : 'Choose a valid shoot date and time';
  $('selected-frame-title').textContent = `${activeCamera.name}, ${frameOrientation}, ${focal} mm${frame ? `: Moon covers ${frame.percent.toFixed(1)} percent of width` : ''}`;
  renderExposure();
}

function renderExposure() {
  const shot = shotField.value;
  const handheld = document.querySelector('[name="support"]:checked').value === 'handheld';
  const focal = selectedFocalLength;
  const visibleSurface = conditions && conditions.altitude >= 0 && conditions.elongation >= 11;
  const settings = visibleSurface ? exposure(conditions, focal, handheld, activeLens.widestAperture ?? 0, cropFactor(activeCamera)) : null;
  $('exposure-subtitle').textContent = conditions && !visibleSurface ?
    'Choose a time with the Moon above the horizon and away from the Sun.' : 'For the sunlit lunar surface at your selected focal length.';
  $('shutter').textContent = settings ? `1/${settings.shutter} s` : '—';
  $('aperture').textContent = settings ? `f/${settings.aperture}` : '—';
  $('iso').textContent = settings ? settings.iso : '—';
  $('exposure-tip').textContent = handheld ?
    'Brace the camera and take a short burst. Check the histogram and use a faster shutter if lunar highlights clip.' :
    'Use magnified live view or focus assist to focus on the lunar edge, then use a short self-timer. Use a faster shutter if lunar highlights clip.';
  $('foreground-tip').textContent = SHOTS[shot].tip;
  const profile=goalProfiles[shot];
  $('capture-title').textContent=profile.title;
  $('capture-plan').textContent=profile.plan;
  const [lo,hi]=profile.gear, eq=Math.round(focal*cropFactor(activeCamera));
  $('capture-gear').textContent=`Typical framing: ${lo}–${hi} mm full-frame equivalent · Your setup: ~${eq} mm equivalent${eq<lo?' (wider than typical)':eq>hi?' (tighter than typical)':' (within typical range)'}.`;
  if(visibleSurface && shot==='earthshine')$('exposure-subtitle').textContent='Bright crescent exposure only — bracket earthshine separately.';
  if(visibleSurface && ['wide','skyline'].includes(shot))$('exposure-subtitle').textContent='Lunar highlight reference — meter the foreground separately.';
  if(visibleSurface && shot==='silhouette')$('exposure-subtitle').textContent='Expose for the lunar surface; let the foreground fall dark.';
}


const dialog = $('location-dialog');
const query = $('city-query');
const results = $('city-results');
const cityStatus = $('city-status');
let cityData;
const normalize = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const cityName = ([city, region, country]) => [...new Set([city, region, country].filter(Boolean))].join(', ');

function showLocation() {
  $('location-name').textContent = location.name;
  $('location-button').setAttribute('aria-label', `Change location, currently ${location.name}`);
  const coordinate = (value, positive, negative) => `${Math.abs(value).toFixed(2)}° ${value < 0 ? negative : positive}`;
  $('location-coordinates').textContent = `${coordinate(location.lat, 'N', 'S')}  ${coordinate(location.lon, 'E', 'W')}`;
  $('location-zone').textContent = location.zone;
}

function applyLocation(next) {
  useLocation(next);
  location = next;
  try {
    localStorage.setItem('moonframe-location', JSON.stringify(next));
  } catch {
    // Location selection also works without persistent storage.
  }
  showLocation();
  setDateBounds();
  if (!dateField.value || dateField.value < dateField.min) dateField.value = dateField.min;
  planDate = '';
  windowCache = null;
  activeWindow = null;
  windowAnchor = null;
  calendarCache = null;
  calendarSelection = '';
  lastPhaseJump = null;
  laterTime.checked = false;
  refreshWeather();
  update();
  dialog.close();
}

function findCities() {
  results.replaceChildren();
  const search = normalize(query.value);
  if (search.length < 2 || !cityData) {
    cityStatus.textContent = cityData ? 'Enter at least two characters.' : 'Loading city list…';
    return;
  }
  const terms = search.split(' ');
  const matches = cityData.filter(record => terms.every(term => record.needle.includes(term)));
  const ordered = [...matches.filter(record => record.city === search),
    ...matches.filter(record => record.city !== search && record.city.startsWith(search)),
    ...matches.filter(record => !record.city.startsWith(search))];
  cityStatus.textContent = ordered.length ? 'Choose a result to set your location.' : 'No cities found. Try another name or enter coordinates.';
  for (const { row } of ordered.slice(0, 7)) {
    const button = document.createElement('button');
    button.className = 'city-result';
    button.type = 'button';
    button.textContent = cityName(row);
    button.addEventListener('click', () => {
      const [, , , lat, lon, zone] = row;
      try {
        applyLocation({ name: cityName(row), lat, lon, zone });
      } catch {
        cityStatus.textContent = 'This time zone is unavailable in your browser. Enter coordinates and a supported time zone.';
      }
    });
    results.append(button);
  }
}

$('location-button').addEventListener('click', async () => {
  $('custom-name').value = location.name;
  $('custom-lat').value = location.lat;
  $('custom-lon').value = location.lon;
  $('custom-zone').value = location.zone;
  $('location-error').textContent = '';
  dialog.showModal();
  findCities();
  if (cityData) return;
  try {
    const response = await fetch('./vendor/cities.json');
    if (!response.ok) throw Error('City list unavailable');
    const rows = await response.json();
    cityData = rows.map(row => ({ row, city: normalize(row[0]), needle: normalize(cityName(row)) }));
    findCities();
  } catch {
    cityStatus.textContent = 'City search is unavailable. You can enter coordinates below.';
  }
});
query.addEventListener('input', findCities);
query.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (results.children.length === 1) results.firstElementChild.click();
  }
});
$('location-close').addEventListener('click', () => dialog.close());
$('location-reset').addEventListener('click', () => applyLocation(DEFAULT_LOCATION));
$('location-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = $('custom-name').value.trim() || 'Custom location';
  const lat = $('custom-lat').valueAsNumber;
  const lon = $('custom-lon').valueAsNumber;
  const zone = $('custom-zone').value.trim();
  try {
    if (!zone) throw new RangeError('Time zone required.');
    applyLocation({ name, lat, lon, zone });
  } catch {
    $('location-error').textContent = 'Enter valid coordinates and a time zone such as America/Chicago or Europe/London.';
  }
});
for (const zone of Intl.supportedValuesOf?.('timeZone') ?? []) {
  const option = document.createElement('option');
  option.value = zone;
  $('zones').append(option);
}


const weatherRetry = $('weather-retry');
const dateLabel = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric',
});
const dayButtons = Array.from({ length: FORECAST_DAYS }, () => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'forecast-day';
  const day = document.createElement('strong');
  const weather = document.createElement('small');
  button.append(day, weather);
  button.addEventListener('click', () => {
    dateField.value = button.dataset.date;
    laterTime.checked = false;
    update();
  });
  $('forecast-days').append(button);
  return { button, day, weather };
});
let forecastState = { url: '', status: 'loading', series: null };

async function refreshWeather(force = false) {
  const url = forecastUrl(location).href;
  if (!force && forecastState.url === url &&
      (forecastState.status !== 'ready' || Date.now() - forecastState.loadedAt < 20 * 60_000)) return;

  forecastState.controller?.abort();
  const controller = new AbortController();
  const request = { url, controller, status: 'loading', series: null };
  forecastState = request;
  renderWeather();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: 'omit' });
    if (!response.ok) throw new Error('Weather forecast unavailable');
    request.series = parseForecast(await response.json());
    request.loadedAt = Date.now();
    request.status = 'ready';
  } catch {
    request.status = 'error';
  } finally {
    clearTimeout(timeout);
    if (request === forecastState) renderWeather();
  }
}

function reportWeather(instant) {
  if (!instant) return { label: 'Choose a valid local time', short: 'Choose a time', advice: '' };
  if (+instant < Math.floor(Date.now() / MINUTE) * MINUTE) {
    return { label: 'This time has passed', short: 'Passed', advice: 'Choose a later time to see the forecast.' };
  }
  const forecastEnd = stepDate(localParts(new Date()).date, FORECAST_DAYS - 1);
  if (localParts(instant).date > forecastEnd) {
    return { label: 'Unable to predict that far ahead', short: 'Out of range',
      advice: 'Weather forecasts are available for today and the next six days. Moon visibility and phase are still calculated for your selected date.',
      outsideForecast: true };
  }
  if (forecastState.status === 'loading') {
    return { label: 'Loading forecast…', short: 'Loading…', advice: '' };
  }
  const forecast = forecastState.series && forecastAt(forecastState.series, instant);
  return forecast ?? {
    label: 'Forecast unavailable', short: 'Unavailable',
    advice: forecastState.status === 'error' ?
      'Retry the forecast. Moon positions and camera settings are still available.' :
      'There is no hourly forecast for this time.',
  };
}

function renderWeather() {
  const status = reportWeather(selectedTime);
  const headline = $('weather-status');
  if (headline.textContent !== status.label) headline.textContent = status.label;
  headline.dataset.tone = status.tone ?? '';
  $('weather-hour').textContent = status.start !== undefined ?
    formatTime(new Date(status.start)) + '–' + formatTime(new Date(status.end)) + ' local' : '';
  $('weather-advice').textContent = status.advice;
  $('cloud-cover').textContent = Number.isFinite(status.clouds) ? status.clouds + '%' : '—';
  $('precip-chance').textContent = Number.isFinite(status.chance) ? status.chance + '%' : '—';
  weatherRetry.hidden = status.outsideForecast || forecastState.status !== 'error';

  const time = timeField.value;
  dayButtons.forEach(({ button, day, weather }, index) => {
    const date = stepDate(dateField.min || localParts(new Date()).date, index);
    const active = date === dateField.value;
    const instant = active ? selectedTime : time && wallTimeOptions(date, time)[0];
    const report = active ? status : reportWeather(instant);
    button.dataset.date = date;
    button.dataset.tone = report.tone ?? '';
    button.setAttribute('aria-pressed', String(active));
    day.textContent = dateLabel.format(new Date(date + 'T12:00:00Z'));
    weather.textContent = report.short;
  });
  renderGoal();
  renderWindows();
}

// The recommendation horizon starts at the selected date. Clicking a result keeps its list stable.
let windowAnchor = null, activeWindow = null, windowCache = null;
let windowRows = [], windowContext = '', windowKeepAnchor = false, lastWindowDate = null;
$('twilight-toggle').addEventListener('change', drawChart);
function renderWindows(){
  const date=dateField.value, today=localParts(new Date()).date;
  if(!date || date<today || !plan){ $('windows-list').replaceChildren(); $('windows-note').textContent='Choose a valid date to find shooting windows.'; activeWindow=null; windowCache=null; drawChart(); return; }
  if(!windowAnchor || windowAnchor<today || (date!==lastWindowDate&&!windowKeepAnchor)){ windowAnchor=date; activeWindow=null; }
  lastWindowDate=date;
  const context=JSON.stringify([windowAnchor,location.lat,location.lon,location.zone,shotField.value,clearanceField.value]);
  if(context!==windowContext){activeWindow=null;windowContext=context;}
  const key=JSON.stringify([context,forecastState.status,forecastState.loadedAt,Math.floor(Date.now()/(15*MINUTE))]);
  const list=$('windows-list');
  if(key!==windowCache){
    const rows=findWindows({startDate:windowAnchor,now:new Date(),shot:shotField.value,clearance:Number(clearanceField.value),weatherAt:reportWeather,getDay:d=>d===planDate?plan:dayPlan(d)});
    const weather=rows.filter(x=>x.hasWeather).slice(0,3), astro=rows.filter(x=>!x.hasWeather).slice(0,weather.length?2:3);
    windowRows=[...weather,...astro];
    if(activeWindow){activeWindow=windowRows.find(x=>x.start===activeWindow.start&&x.end===activeWindow.end)??null;}
    const last=stepDate(windowAnchor,6);
    $('windows-range').textContent=`${dateLabel.format(new Date(windowAnchor+'T12:00Z'))} – ${dateLabel.format(new Date(last+'T12:00Z'))}`;
    const goal=SHOTS[shotField.value].label;
    $('windows-note').textContent=rows.length?`Ranked for ${goal}. Select a window to jump to its best sampled time.`: `No suitable ${goal.toLowerCase()} windows found over these seven days. Try another date, goal or horizon clearance.`;
    list.replaceChildren();
    for(const [label,group] of [['Weather-aware',weather],['Astronomy only · weather not included',astro]]){
      if(!group.length)continue;
      const heading=document.createElement('h3');heading.className='window-group';heading.textContent=label;list.append(heading);
      group.forEach((w,i)=>{
        const b=document.createElement('button');b.type='button';b.className='window-row';b.dataset.start=String(w.start);b.setAttribute('aria-pressed','false');
        const finish=w.end===dayPlanEnd(w.date)?'Midnight':formatTime(new Date(w.end));
        b.innerHTML=`<span class="window-rank">${i+1}</span><span class="window-time"><strong>${formatDate(new Date(w.start))}</strong><span>${formatTime(new Date(w.start))} – ${finish}</span></span><span class="window-meta"><span>Moon altitude</span><strong>${w.altitude.toFixed(1)}°</strong></span><span class="window-meta"><span>Sky light</span><strong>${skyLight(w.sun)}</strong></span><span class="window-meta"><span>Avg. clouds</span><strong>${w.hasWeather?w.clouds+'%':'—'}</strong></span><span class="window-score"><strong>${Math.round(w.score)}<small>/100</small></strong><span class="score-track"><i style="width:${w.score.toFixed(1)}%"></i></span></span>`;
        b.addEventListener('click',()=>{activeWindow=w;windowKeepAnchor=true;selectInstant(new Date(w.instant));windowKeepAnchor=false;});list.append(b);
      });
    }
    windowCache=key;
  }
  for(const b of list.querySelectorAll('button'))b.setAttribute('aria-pressed',String(activeWindow?.start===Number(b.dataset.start)&&activeWindow.date===date));
  drawChart();
}
function dayPlanEnd(date){return +wallTimeOptions(stepDate(date,1),'00:00')[0];}


const goalProfiles={
 detail:{phase:'25–85% lit',phaseOK:f=>f>=.25&&f<=.85,alt:'45° or higher',altOK:a=>a>=45,light:'Dark sky (Sun ≤ −18°)',lightOK:s=>s<=-18,title:'Preserve surface detail',plan:'Use manual exposure, RAW, magnified focus on the terminator, and a short burst. For stacking, keep exposure and focus locked; select sharp frames before processing.',gear:[200,800]},
 skyline:{phase:'65%+ lit',phaseOK:f=>f>=.65,alt:'5–15°',altOK:a=>a>=5&&a<=15,light:'Twilight (Sun −12° to 0°)',lightOK:s=>s>=-12&&s<=0,title:'Balance Moon and skyline',plan:'Expose for the lunar highlights first. Meter the skyline separately; bracket the foreground if necessary, and choose a composition before moonrise or moonset.',gear:[35,200]},
 wide:{phase:'50%+ lit',phaseOK:f=>f>=.5,alt:'5–30°',altOK:a=>a>=5&&a<=30,light:'Twilight (Sun −12° to 0°)',lightOK:s=>s>=-12&&s<=0,title:'Expose for the landscape',plan:'Use a tripod and meter the foreground, then bracket around that exposure. The displayed settings are a separate reference for preserving the bright lunar disk, not a landscape exposure.',gear:[10,70]},
 earthshine:{phase:'2.5–28% lit',phaseOK:f=>f>=.025&&f<=.28,alt:'10–30°',altOK:a=>a>=10&&a<=30,light:'Twilight / dark (Sun ≤ −6°)',lightOK:s=>s<=-6,title:'Capture the crescent and earthshine separately',plan:'On a tripod, start with the displayed exposure for the bright crescent. Then open the aperture if possible and bracket substantially longer exposures for the faint unlit disk. Check for motion blur and clipped highlights; blend only if desired.',gear:[100,400]},
 silhouette:{phase:'65%+ lit',phaseOK:f=>f>=.65,alt:'2–15°',altOK:a=>a>=2&&a<=15,light:'Twilight (Sun −12° to 0°)',lightOK:s=>s>=-12&&s<=0,title:'Protect the Moon and silhouette the subject',plan:'Meter the bright lunar disk, use manual exposure and focus on the intended subject or Moon. A longer focal length makes alignment more sensitive. Check subject bearing and distance independently.',gear:[200,800]},
 daytime:{phase:'20%+ lit',phaseOK:f=>f>=.2,alt:'45° or higher',altOK:a=>a>=45,light:'Daylight (Sun ≥ 2°)',lightOK:s=>s>=2,title:'Maximize contrast against the sky',plan:'Use RAW, expose for lunar highlights and check contrast in live view. Keep the lens well away from the Sun; avoid sweeping a telephoto lens toward it while composing.',gear:[100,600]}
};
const goalCache=new Map();
function sampledDay(date){
  const key=JSON.stringify([date,location.lat,location.lon,location.zone]);
  if(goalCache.has(key))return goalCache.get(key);
  const start=+wallTimeOptions(date,'00:00')[0],end=+wallTimeOptions(stepDate(date,1),'00:00')[0];
  const rows=[];
  if(Number.isFinite(start)&&Number.isFinite(end))for(let t=start;t+15*MINUTE<=end;t+=15*MINUTE)rows.push({start:t,end:t+15*MINUTE,instant:Math.floor((t+7.5*MINUTE)/MINUTE)*MINUTE,sky:skyAt(new Date(t+7*MINUTE))});
  if(goalCache.size>100)goalCache.clear();goalCache.set(key,rows);return rows;
}
function goalDay(date){const g=shotField.value,c=Number(clearanceField.value);return sampledDay(date).map(r=>({...r,score:astronomyScore(r.sky,g,c)}));}
function bestGoalDay(date){return goalDay(date).filter(r=>r.score!==null&&r.instant>=Date.now()).reduce((best,r)=>!best||r.score>best.score?r:best,null);}
function fitLabel(score){return score>=75?'Strong fit':score>=48?'Fair fit':'Poor fit';}
let bestGoalInstant=null;
function renderGoal(){
  const g=shotField.value,p=goalProfiles[g],c=Number(clearanceField.value),w=reportWeather(selectedTime);
  const astro=conditions?astronomyScore(conditions,g,c):null,score=conditions?scoreSlot(conditions,g,c,w)?.score??null:null,known=Number.isFinite(w.clouds)&&Number.isFinite(w.chance);
  $('goal-title').textContent=SHOTS[g].label;$('calendar-goal-name').textContent='· '+SHOTS[g].label;
  $('goal-basis').textContent=w.tone==='hazard'?'Weather warning':known?'Weather-aware':'Astronomy only';
  $('goal-score').textContent=score===null?'—':Math.round(score);$('goal-meter').style.width=(score??0)+'%';
  $('goal-status').textContent=score===null?(conditions?'Not suitable':'Choose a time'):fitLabel(score);
  const reasons=[];
  if(!conditions)reasons.push('Choose a valid date and time.');else{
    if(conditions.altitude<Math.max(c,2))reasons.push('Moon below required clearance.');
    if(conditions.elongation<11)reasons.push('Moon too close to the Sun.');
    if(!p.phaseOK(conditions.fraction))reasons.push('Phase outside preferred range.');
    if(!p.altOK(conditions.altitude))reasons.push('Elevation outside preferred range.');
    if(!p.lightOK(conditions.sunAltitude))reasons.push('Sky light outside preferred range.');
    if(w.tone==='hazard')reasons.unshift('Hazardous forecast; avoid shooting.');else if(known&&w.clouds>=50)reasons.push('Cloud cover reduces suitability.');
    if(astro===null&&!reasons.length)reasons.push('Outside this goal’s scoring limits.');
  }
  $('goal-reason').textContent=reasons.slice(0,3).join(' ')||'Conditions align with the preferred goal. Check local obstacles before shooting.';
  const checks=conditions?[['Moon phase',Math.round(100*conditions.fraction)+'% lit',p.phase,p.phaseOK(conditions.fraction)],['Altitude',conditions.altitude.toFixed(1)+'°',p.alt,p.altOK(conditions.altitude)&&conditions.altitude>=c],['Sky light',skyLight(conditions.sunAltitude),p.light,p.lightOK(conditions.sunAltitude)],['Cloud cover',known?w.clouds+'%':'Unknown','Clear / low clouds',known?w.clouds<25:null]]:[['Moon phase','—',p.phase,null],['Altitude','—',p.alt,null],['Sky light','—',p.light,null],['Cloud cover','—','Clear / low clouds',null]];
  $('goal-check-list').replaceChildren(...checks.map(([label,actual,target,fit])=>{const row=document.createElement('div');row.className='goal-check';const a=document.createElement('span'),b=document.createElement('strong'),c=document.createElement('span');a.textContent=label;b.textContent=actual;c.textContent=target;if(fit!==null)b.dataset.fit=fit?'good':'poor';row.append(a,b,c);return row;}));
  const best=plan?bestGoalDay(planDate):null;bestGoalInstant=best&&best.score>=48?best.instant:null;
  $('goal-best-time').textContent=bestGoalInstant?formatTime(new Date(bestGoalInstant)):'No suitable time';
  $('goal-best-note').textContent=bestGoalInstant?Math.round(best.score)+'/100 astronomy fit · '+fitLabel(best.score)+' · 15-min sampling':'Try another date, goal or horizon clearance.';
  $('goal-jump').disabled=!bestGoalInstant;
}
$('goal-jump').addEventListener('click',()=>{if(bestGoalInstant)selectInstant(new Date(bestGoalInstant));});
function goalBands(){if(!plan)return [];const out=[];for(const r of goalDay(planDate)){if(r.score===null||r.score<75)continue;const last=out.at(-1);if(last&&last[1]===r.start)last[1]=r.end;else out.push([r.start,r.end]);}return out;}

weatherRetry.addEventListener('click', () => refreshWeather(true));
function refreshIfVisible() {
  if (document.hidden) return;
  if (setDateBounds()) {
    if (dateField.value < dateField.min) selectInstant(new Date());
    else update();
  } else renderWeather();
  refreshWeather();
}
document.addEventListener('visibilitychange', refreshIfVisible);
setInterval(refreshIfVisible, 60_000);

showLocation();
update();
refreshWeather();
