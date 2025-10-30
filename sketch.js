let table, rows = [], idx = 0, playing = true, mode = 'sound';
let lastTick = 0, tickMs = 120; // playback speed
let canvas;
const UI = {};
let analysisEl = null;
let lastNarrativeIndex = -1;

const metrics = {
  sound: { min: Infinity, max: -Infinity },
  freq: { min: Infinity, max: -Infinity },
  temp: { min: Infinity, max: -Infinity },
  hum: { min: Infinity, max: -Infinity },
};

const DEFAULT_RANGES = {
  sound: [55, 75],
  freq: [150, 3200],
  temp: [16, 27],
  hum: [45, 80],
};

// Preload dataset (if given as query param, else default)
function preload() {
  const params = new URLSearchParams(window.location.search);
  const csvParam = params.get('csv');
  const initial = csvParam || 'sensory_map_full_3days.csv';
  table = loadTable(initial, 'csv', 'header',
    () => console.log('Loaded:', initial),
    (err) => console.warn('CSV load error:', err)
  );
}

function setup() {
  canvas = createCanvas(1100, 680);
  canvas.parent('canvasHolder');
  colorMode(HSB, 360, 100, 100, 255);
  textFont('ui-sans-serif, system-ui, Segoe UI, Roboto, Helvetica, Arial');
  parseRows();
  buildUI();
  analysisEl = document.getElementById('analysisText');
  lastNarrativeIndex = -1;
}

function windowResized() {
  resizeCanvas(1100, 680);
}

function resetMetrics() {
  Object.keys(metrics).forEach(k => {
    metrics[k].min = Infinity;
    metrics[k].max = -Infinity;
  });
}

function registerMetric(name, value) {
  if (!Number.isFinite(value) || !metrics[name]) return;
  metrics[name].min = Math.min(metrics[name].min, value);
  metrics[name].max = Math.max(metrics[name].max, value);
}

function getRange(name) {
  const m = metrics[name];
  if (!m || !Number.isFinite(m.min) || !Number.isFinite(m.max) || m.min === m.max) {
    return DEFAULT_RANGES[name];
  }
  return [m.min, m.max];
}

function mapMetric(value, name, outMin, outMax, clamp = false) {
  const [inMin, inMax] = getRange(name);
  return map(value, inMin, inMax, outMin, outMax, clamp);
}

function mean(arr, key) {
  let total = 0;
  let count = 0;
  for (const item of arr) {
    const val = key ? item[key] : item;
    if (Number.isFinite(val)) {
      total += val;
      count++;
    }
  }
  return count > 0 ? total / count : NaN;
}

function formatTimeLabel(row) {
  if (!row) return '—';
  if (row.timestamp && String(row.timestamp).trim()) {
    const parts = String(row.timestamp).trim().split(/\s+/);
    return parts[parts.length - 1];
  }
  if (row.time_of_day) return row.time_of_day;
  return row.day || '—';
}

function getTimeTickIndices(total, desired = 4) {
  if (!Number.isFinite(total) || total <= 0) return [];
  const count = Math.min(desired, total);
  if (count <= 1) return [0];
  const indices = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const idx = Math.round((total - 1) * t);
    if (!indices.includes(idx)) indices.push(idx);
  }
  return indices.sort((a, b) => a - b);
}

function metricColor(row, metric) {
  switch (metric) {
    case 'sound':
      return Number.isFinite(row.sound) ? [mapMetric(row.sound, 'sound', 14, 320, true), 80, 95] : null;
    case 'temp':
      return Number.isFinite(row.temp) ? [mapMetric(row.temp, 'temp', 190, 20, true), 70, 95] : null;
    case 'hum':
      return Number.isFinite(row.hum) ? [mapMetric(row.hum, 'hum', 210, 260, true), 50, 95] : null;
    case 'freq':
      return Number.isFinite(row.freq) ? [mapMetric(row.freq, 'freq', 220, 20, true), 80, 95] : null;
    default:
      return null;
  }
}

function drawOrganicRing(cx, cy, radius, hueVal, alpha, wobble, thickness = 0.18) {
  const steps = 72;
  const outer = [];
  const inner = [];
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * TWO_PI;
    const noiseVal = noise(
      cx * 0.002 + cos(angle) * 0.7,
      cy * 0.002 + sin(angle) * 0.7,
      frameCount * 0.01 + radius * 0.002
    );
    const offset = 1 + (noiseVal - 0.5) * wobble;
    const ro = radius * offset;
    const ri = ro * max(0.05, 1 - thickness);
    outer.push([cx + cos(angle) * ro, cy + sin(angle) * ro]);
    inner.unshift([cx + cos(angle) * ri, cy + sin(angle) * ri]);
  }
  noStroke();
  fill(hueVal, 70, 95, alpha);
  beginShape();
  outer.forEach(([x, y]) => vertex(x, y));
  inner.forEach(([x, y]) => vertex(x, y));
  endShape(CLOSE);
}

function phaseColor(name) {
  const key = String(name || '').toLowerCase();
  const palette = {
    morning: [45, 70, 90],
    afternoon: [25, 85, 95],
    evening: [320, 50, 80],
    night: [210, 35, 65],
    dawn: [35, 40, 92],
  };
  return palette[key] || [210, 25, 80];
}

function phaseLabel(name) {
  if (!name) return 'Phase';
  const str = String(name);
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function drawTimeAxis(data, x, y, w, metric, currentIndex, label, options = {}) {
  if (!data || data.length === 0) return;
  const total = data.length;
  const h = 6;
  const showPhases = !!options.showPhases;
  const clamped = constrain(currentIndex ?? total - 1, 0, total - 1);
  push();
  rectMode(CORNER);
  noStroke();
  fill(210, 24, 32, 140);
  rect(x, y, w, h, 4);

  if (showPhases && total > 1) {
    const segments = [];
    let currentPhase = data[0].time_of_day || data[0].phase || '';
    let startIdx = 0;
    for (let i = 1; i < total; i++) {
      const rowPhase = data[i].time_of_day || data[i].phase || '';
      if (rowPhase !== currentPhase) {
        segments.push({ phase: currentPhase, start: startIdx, end: i - 1 });
        currentPhase = rowPhase;
        startIdx = i;
      }
    }
    segments.push({ phase: currentPhase, start: startIdx, end: total - 1 });

    segments.forEach(seg => {
      const color = phaseColor(seg.phase);
      const startRatio = seg.start / (total - 1);
      const endRatio = seg.end / (total - 1);
      const segX = x + startRatio * w;
      const segW = max(1, (endRatio - startRatio) * w);
      fill(color[0], color[1], color[2], 18);
      rect(segX, y + h + 10, segW, 18, 10);
      fill(0, 0, 0, 230);
      textSize(13);
      textAlign(CENTER, BOTTOM);
      text(phaseLabel(seg.phase || ''), segX + segW * 0.5, y + h + 26);
    });
  }

  const stride = max(1, int(total / 160));
  for (let i = 0; i < total; i += stride) {
    const row = data[i];
    const color = metricColor(row, metric);
    if (!color) continue;
    const nextIdx = min(total - 1, i + stride);
    const start = total > 1 ? i / (total - 1) : 0;
    const end = total > 1 ? nextIdx / (total - 1) : 1;
    const segX = x + start * w;
    const segW = max(1, (end - start) * w);
    fill(color[0], color[1], color[2], 200);
    rect(segX, y, segW, h, 3);
  }

  const pointerX = x + (total > 1 ? clamped / (total - 1) : 0) * w;
  fill(0, 0, 100, 230);
  rect(pointerX - 3, y - 5, 6, h + 10, 3);

  const ticks = getTimeTickIndices(total, 4);
  stroke(210, 40, 85, 160);
  strokeWeight(1);
  ticks.forEach(idx => {
    const tx = x + (total > 1 ? idx / (total - 1) : 0) * w;
    line(tx, y + h, tx, y + h + 6);
  });

  noStroke();
  textSize(11);
  fill(0, 0, 0, 230);
  textAlign(LEFT, BOTTOM);
  text(formatTimeLabel(data[0]), x, y - 4);
  textAlign(RIGHT, BOTTOM);
  text(formatTimeLabel(data[total - 1]), x + w, y - 4);
  textAlign(CENTER, TOP);
  text(formatTimeLabel(data[clamped]), pointerX, y + h + 8);

  if (label) {
    textAlign(LEFT, BOTTOM);
    textSize(12);
    fill(0, 0, 0, 230);
    text(label, x, y - 26);
  }
  pop();
}

function updateAnalysisPanel(cur, prev, dataset) {
  if (!analysisEl || !cur) return;
  const describe = (label, current, previous, unit, precision = 1) => {
    if (!Number.isFinite(current)) return `${label} data unavailable`;
    if (!Number.isFinite(previous)) {
      return `${label} steady at ${nf(current, 2, precision)}${unit}`;
    }
    const delta = current - previous;
    const direction = Math.abs(delta) < 0.4 ? 'steady' : delta > 0 ? 'rising' : 'easing';
    const formatted = `${nf(current, 2, precision)}${unit}`;
    if (direction === 'steady') return `${label} steady at ${formatted}`;
    const diff = `${delta > 0 ? '+' : ''}${nf(delta, 2, precision)}${unit}`;
    return `${label} ${direction} at ${formatted} (${diff})`;
  };

  const soundLine = describe('Sound pressure', cur.sound, prev?.sound, ' dB');
  const tempLine = describe('Temperature', cur.temp, prev?.temp, ' °C');
  const humLine = describe('Humidity', cur.hum, prev?.hum, ' %RH');
  const freqLine = describe('Dominant frequency', cur.freq, prev?.freq, ' Hz', 0);

  const phase = phaseLabel(cur.time_of_day || '').toLowerCase();
  const day = cur.day && cur.day !== 'All' ? cur.day : 'multi-day';
  const span = dataset.length > 1 ? `Tracking ${dataset.length} readings for ${day}` : `Single reading for ${day}`;

  const vizSummary = 'The bloom uses sound to drive size, temperature to shift hue, humidity to soften the edges, and frequency to spin the radiant spokes.';
  analysisEl.textContent = `${span}. Currently in the ${phase || 'day'}, ${soundLine}; ${tempLine}; ${humLine}. ${freqLine}. ${vizSummary}`;
}

function parseRows() {
  rows = [];
  resetMetrics();
  if (!table) return;
  /*
   * Extract values from the table safely. Some versions of p5.Table do not
   * implement a hasColumn() method, so calling it directly causes an error.
   * Instead, attempt to get the string value and catch any exceptions. If
   * the column does not exist or the value is null/undefined, fall back
   * to an empty string. Numeric values are parsed with Number.isFinite.
   */
  for (let r = 0; r < table.getRowCount(); r++) {
    const getVal = (k) => {
      let v;
      try {
        v = table.getString(r, k);
      } catch (e) {
        v = '';
      }
      if (v === null || v === undefined) return '';
      return v;
    };
    const getNum = (k) => {
      const v = parseFloat(getVal(k));
      return Number.isFinite(v) ? v : NaN;
    };
    rows.push({
      timestamp: getVal('timestamp') || '',
      day: getVal('day') || 'All',
      time_of_day: getVal('time_of_day') || '',
      sound: getNum('sound_dB'),
      freq: getNum('frequency_Hz'),
      temp: getNum('temperature_C'),
      hum: getNum('humidity_pct'),
    });
    registerMetric('sound', rows[rows.length - 1].sound);
    registerMetric('freq', rows[rows.length - 1].freq);
    registerMetric('temp', rows[rows.length - 1].temp);
    registerMetric('hum', rows[rows.length - 1].hum);
  }
  const slider = document.getElementById('timeSlider');
  slider.max = rows.length > 0 ? rows.length - 1 : 0;
  slider.value = 0;
  idx = 0;
  lastNarrativeIndex = -1;
}

function draw() {
  background(210, 16, 96);

  const dayFilter = UI.daySelect.value;
  const filtered = rows.filter(r => dayFilter === 'all' || r.day === dayFilter);
  if (filtered.length === 0) {
    drawMessage('No data loaded (check CSV path)');
    return;
  }

  // update playback index
  if (playing && (millis() - lastTick > tickMs)) {
    idx = (idx + 1) % filtered.length;
    UI.timeSlider.value = idx;
    lastTick = millis();
  } else {
    idx = int(UI.timeSlider.value);
  }
  const cur = filtered[idx];
  const prev = filtered.length > 1 ? filtered[(idx - 1 + filtered.length) % filtered.length] : null;

  // HUD
  document.getElementById('nowText').textContent = `${cur.timestamp} • ${cur.day} • ${cur.time_of_day}`;
  document.getElementById('fpsText').textContent = nf(frameRate(), 2, 0);
  if (analysisEl && idx !== lastNarrativeIndex) {
    updateAnalysisPanel(cur, prev, filtered);
    lastNarrativeIndex = idx;
  }

  // Draw view
  if (mode === 'sound') drawSoundPortrait(cur, filtered);
  else if (mode === 'temperature') drawTemperaturePortrait(cur, filtered);
  else if (mode === 'humidity') drawHumidityPortrait(cur, filtered);
  else if (mode === 'frequency') drawFrequencyPortrait(cur, filtered);
  else drawCombined(cur, filtered);

  // timeline rendered per-view below
}

/* ---------- Portrait draw functions ---------- */

function drawSoundPortrait(cur, data) {
  const history = data.slice(Math.max(0, idx - 120), idx + 1);
  if (history.length === 0) return;

  const [soundMin, soundMax] = getRange('sound');
  const cx = width * 0.5;
  const cy = height * 0.52;
  push();
  translate(cx, cy);

  // ambient glow driven by current humidity + temperature
  const tempHue = mapMetric(cur.temp, 'temp', 180, 10, true);
  const humidityAlpha = mapMetric(cur.hum, 'hum', 80, 220, true);
  noStroke();
  for (let layer = 4; layer >= 0; layer--) {
    const r = map(layer, 0, 4, 70, 280);
    fill(tempHue, 40 + layer * 4, 35 + layer * 8, 30 + layer * 8);
    circle(0, 0, r * 2);
  }

  // radial petals encode correlation:
  // - radius -> sound pressure
  // - hue -> dominant frequency
  // - opacity -> humidity
  // - slight bend -> temperature anomaly
  for (let i = 0; i < history.length; i++) {
    const d = history[i];
    const rel = i / max(1, history.length - 1);
    const angle = -HALF_PI + rel * TWO_PI;
    const nextRel = (i + 1) / max(1, history.length - 1);
    const nextAngle = -HALF_PI + nextRel * TWO_PI;
    const baseRadius = mapMetric(d.sound, 'sound', 90, 320, true);
    const tempOffset = mapMetric(d.temp, 'temp', -40, 60, true);
    const radius = baseRadius + tempOffset * 0.35;
    const inner = radius * 0.55;
    const next = history[(i + 1) % history.length];
    const nextRadius = mapMetric(next.sound, 'sound', 90, 320, true) + mapMetric(next.temp, 'temp', -40, 60, true) * 0.35;
    const nextInner = nextRadius * 0.55;
    const hueVal = mapMetric(d.freq, 'freq', 220, 18, true);
    const alpha = mapMetric(d.hum, 'hum', 45, 185, true);

    fill(hueVal, 85, 95, alpha);
    beginShape();
    vertex(0, 0);
    vertex(cos(angle) * inner, sin(angle) * inner);
    vertex(cos(angle) * radius, sin(angle) * radius);
    vertex(cos(nextAngle) * nextRadius, sin(nextAngle) * nextRadius);
    vertex(cos(nextAngle) * nextInner, sin(nextAngle) * nextInner);
    endShape(CLOSE);
  }

  // overlay filaments to emphasise recent modulation
  strokeWeight(1.4);
  noFill();
  for (let i = history.length - 1; i >= max(0, history.length - 36); i--) {
    const d = history[i];
    const rel = i / max(1, history.length - 1);
    const angle = -HALF_PI + rel * TWO_PI;
    const radius = mapMetric(d.sound, 'sound', 110, 340, true);
    const hueVal = mapMetric(d.freq, 'freq', 200, 30, true);
    const alpha = mapMetric(d.hum, 'hum', 90, 220, true);
    stroke(hueVal, 70, 95, alpha);
    curve(
      cos(angle) * radius * 0.35,
      sin(angle) * radius * 0.35,
      cos(angle) * radius * 0.65,
      sin(angle) * radius * 0.65,
      cos(angle) * radius,
      sin(angle) * radius,
      cos(angle) * radius * 1.1,
      sin(angle) * radius * 1.1
    );
  }

  // inner pulse summarising current reading
  const avgSound = mean(history, 'sound');
  const avgRadius = map(avgSound, soundMin, soundMax, 60, 180);
  fill(tempHue, 60, 95, humidityAlpha);
  circle(0, 0, avgRadius);
  stroke(mapMetric(cur.freq, 'freq', 220, 16, true), 90, 95, 240);
  strokeWeight(3);
  noFill();
  circle(0, 0, mapMetric(cur.sound, 'sound', 120, 360, true));

  pop();
  if (history.length > 0) {
    drawTimeAxis(history, width * 0.18, height * 0.86, width * 0.64, 'freq', history.length - 1, 'Sound timeline', { showPhases: true });
  }
  title('Sound Bloom', `${cur.sound.toFixed(1)} dB • ${int(cur.freq)} Hz`);
}

function drawTemperaturePortrait(cur, data) {
  if (data.length === 0) return;
  const plotX = width * 0.12;
  const plotY = height * 0.16;
  const plotW = width * 0.76;
  const plotH = height * 0.6;
  const baseY = plotY + plotH;

  push();
  // atmospheric backing tinted by current humidity
  const humidityTint = mapMetric(cur.hum, 'hum', 25, 85, true);
  for (let layer = 0; layer < 6; layer++) {
    const alpha = map(layer, 0, 5, 24, 6);
    fill(mapMetric(cur.temp, 'temp', 200, 30, true), humidityTint, 28 + layer * 8, alpha);
    noStroke();
    const inset = layer * 12;
    rect(plotX - inset, plotY - inset * 0.5, plotW + inset * 2, plotH + inset, 24);
  }

  // highlight phases of day using subtle bands
  const stride = max(1, int(data.length / 220));
  const phasePalette = {
    morning: [45, 70, 90],
    afternoon: [25, 85, 95],
    evening: [320, 50, 80],
    night: [210, 35, 65],
    dawn: [35, 40, 92],
  };
  let phaseStart = 0;
  let currentPhase = data[0].time_of_day || 'phase';
  for (let i = 1; i <= data.length; i++) {
    const phase = i < data.length ? data[i].time_of_day : null;
    if (phase !== currentPhase) {
      const x0 = map(phaseStart, 0, data.length - 1, plotX, plotX + plotW);
      const x1 = map(i - 1, 0, data.length - 1, plotX, plotX + plotW);
      const palette = phasePalette[currentPhase] || [210, 20, 40];
      fill(palette[0], palette[1], palette[2], 22);
      noStroke();
      rect(x0, plotY, x1 - x0, plotH);
      phaseStart = i;
      currentPhase = phase;
    }
  }

  // sound-influenced thermal tide (area fill)
  noStroke();
  fill(mapMetric(cur.sound, 'sound', 14, 320, true), 60, 95, 90);
  beginShape();
  vertex(plotX, baseY);
  for (let i = 0; i < data.length; i += stride) {
    const d = data[i];
    const x = map(i, 0, data.length - 1, plotX, plotX + plotW);
    const tempY = mapMetric(d.temp, 'temp', baseY, plotY, true);
    const elevation = mapMetric(d.sound, 'sound', 6, 64, true);
    curveVertex(x, tempY - elevation);
  }
  const lastX = map(data.length - 1, 0, data.length - 1, plotX, plotX + plotW);
  vertex(lastX, baseY);
  endShape(CLOSE);

  // humidity bars describing how moisture pushes temp perception
  strokeWeight(1.4);
  for (let i = 0; i < data.length; i += stride) {
    const d = data[i];
    const x = map(i, 0, data.length - 1, plotX, plotX + plotW);
    const y = mapMetric(d.temp, 'temp', baseY, plotY, true);
    const humAlpha = mapMetric(d.hum, 'hum', 35, 140, true);
    stroke(mapMetric(d.hum, 'hum', 190, 260, true), 52, 95, humAlpha);
    line(x, baseY, x, y);
  }

  // temperature trace
  noFill();
  stroke(mapMetric(cur.temp, 'temp', 190, 12, true), 90, 95, 230);
  strokeWeight(3);
  beginShape();
  for (let i = 0; i < data.length; i += stride) {
    const x = map(i, 0, data.length - 1, plotX, plotX + plotW);
    const y = mapMetric(data[i].temp, 'temp', baseY, plotY, true);
    curveVertex(x, y);
  }
  endShape();

  // current reading marker
  const curX = map(idx, 0, data.length - 1, plotX, plotX + plotW);
  const curY = mapMetric(cur.temp, 'temp', baseY, plotY, true);
  stroke(0, 0, 100, 220);
  strokeWeight(2);
  fill(mapMetric(cur.hum, 'hum', 180, 90, true), 30, 100, 220);
  circle(curX, curY, 12);
  strokeWeight(1);
  stroke(210, 15, 90, 180);
  line(curX, baseY, curX, plotY);

  pop();
  drawTimeAxis(data, plotX, baseY + 18, plotW, 'freq', idx, 'Temperature timeline', { showPhases: true });
  title('Thermal Tide', `${nf(cur.temp, 2, 1)} °C • ${nf(cur.hum, 2, 1)} %RH`);
}

function drawHumidityPortrait(cur, data) {
  const history = data.slice(Math.max(0, idx - 160), idx + 1);
  push();

  // moisture chamber backdrop
  for (let layer = 0; layer < 4; layer++) {
    const alpha = map(layer, 0, 3, 30, 8);
    fill(mapMetric(cur.hum, 'hum', 190, 220, true), 35 + layer * 6, 35 + layer * 12, alpha);
    noStroke();
    const inset = layer * 18;
    rect(width * 0.1 - inset, height * 0.2 - inset * 0.3, width * 0.8 + inset * 2, height * 0.6 + inset, 28);
  }

  // fluid ribbons describing humidity drift influenced by sound/frequency
  const step = max(1, int(history.length / 90));
  for (let i = 0; i < history.length; i += step) {
    const d = history[i];
    const rel = i / max(1, history.length - 1);
    const baseX = lerp(width * 0.16, width * 0.84, rel);
    const humidityLift = mapMetric(d.hum, 'hum', -80, 120, true);
    const amplitude = mapMetric(d.sound, 'sound', 18, 140, true);
    const baseY = lerp(height * 0.7, height * 0.3, mapMetric(d.hum, 'hum', 0, 1, true));
    const hueVal = mapMetric(d.freq, 'freq', 210, 45, true);
    const alpha = mapMetric(d.hum, 'hum', 36, 160, true);

    stroke(hueVal, 45, 95, alpha);
    strokeWeight(1.9);
    noFill();
    beginShape();
    for (let k = 0; k <= 18; k++) {
      const t = k / 18;
      const wave = sin(rel * TWO_PI * 0.8 + t * PI * 1.6) * amplitude * 0.45;
      const offset = (noise(rel * 3.2, t * 1.8, idx * 0.01) - 0.5) * 90;
      const px = baseX + wave * 0.6 + offset;
      const py = baseY + (t - 0.5) * amplitude * 0.32 + humidityLift * 0.2;
      curveVertex(px, py);
    }
    endShape();
  }

  const centerX = width * 0.5;
  const centerY = height * 0.52;
  const recent = history.slice(-80);
  const ringTotal = min(8, recent.length);
  const wobbleBase = mapMetric(cur.hum, 'hum', 0.08, 0.22, true);
  for (let i = 0; i < ringTotal; i++) {
    const sample = recent[recent.length - 1 - i];
    const radius = mapMetric(sample.hum ?? cur.hum, 'hum', 120, 300, true) * map(i, 0, ringTotal - 1, 0.45, 1.05);
    const hueVal = mapMetric(sample.temp ?? cur.temp, 'temp', 210, 28, true);
    const alpha = map(i, 0, ringTotal - 1, 220, 60);
    const wobble = wobbleBase * map(i, 0, ringTotal - 1, 1.4, 0.6);
    const thickness = mapMetric(sample.sound ?? cur.sound, 'sound', 0.08, 0.22, true);
    drawOrganicRing(centerX, centerY, radius, hueVal, alpha, wobble, thickness);
  }

  // frequency shimmer spokes
  const rayCount = 32;
  stroke(mapMetric(cur.freq, 'freq', 220, 20, true), 75, 95, 160);
  strokeWeight(1.4);
  const rayLength = mapMetric(cur.freq, 'freq', 80, 200, true);
  for (let r = 0; r < rayCount; r++) {
    const angle = (r / rayCount) * TWO_PI + frameCount * 0.01;
    const inner = mapMetric(cur.hum, 'hum', 40, 120, true);
    const outer = inner + rayLength * map(r % 3, 0, 2, 0.65, 1);
    const x1 = centerX + cos(angle) * inner;
    const y1 = centerY + sin(angle) * inner;
    const x2 = centerX + cos(angle) * outer;
    const y2 = centerY + sin(angle) * outer;
    line(x1, y1, x2, y2);
  }

  // airborne condensation particles
  randomSeed(720 + idx);
  const dropletCount = mapMetric(cur.hum, 'hum', 90, 180, true);
  noStroke();
  for (let i = 0; i < dropletCount; i++) {
    const radius = mapMetric(cur.hum, 'hum', 80, 280, true);
    const angle = random(TWO_PI);
    const dist = radius * sqrt(random());
    const px = centerX + cos(angle) * dist;
    const py = centerY + sin(angle) * dist + sin(idx * 0.02 + i) * 6;
    const size = random(3, 9);
    const hueVal = mapMetric(cur.temp, 'temp', 210, 40, true);
    fill(hueVal, random(20, 40), 100, random(40, 120));
    circle(px, py, size);
  }

  pop();
  if (history.length > 0) {
    drawTimeAxis(history, width * 0.18, height * 0.86, width * 0.64, 'freq', history.length - 1, 'Humidity timeline', { showPhases: true });
  }
  title('Humidity Drift', `${nf(cur.hum, 2, 1)} %RH • ${nf(cur.temp, 2, 1)} °C`);
}

function drawFrequencyPortrait(cur, data) {
  const history = data.slice(Math.max(0, idx - 200), idx + 1);
  if (history.length === 0) return;

  const plotX = width * 0.12;
  const plotY = height * 0.14;
  const plotW = width * 0.76;
  const plotH = height * 0.58;
  const baseY = plotY + plotH;
  const [freqMin, freqMax] = getRange('freq');
  const [soundMinRange, soundMaxRange] = getRange('sound');
  const logMin = Math.log(freqMin);
  const logMax = Math.log(freqMax);

  push();

  // background cascade influenced by humidity
  const humidityHue = mapMetric(cur.hum, 'hum', 200, 250, true);
  for (let layer = 0; layer < 5; layer++) {
    const alpha = map(layer, 0, 4, 18, 6);
    fill(humidityHue, 30 + layer * 5, 30 + layer * 12, alpha);
    noStroke();
    const inset = layer * 14;
    rect(plotX - inset, plotY - inset * 0.3, plotW + inset * 2, plotH + inset * 0.6, 18);
  }

  // frequency reference lines
  const refBands = [200, 400, 800, 1600, 3200].filter(v => v >= freqMin && v <= freqMax);
  stroke(210, 20, 65, 70);
  strokeWeight(1);
  refBands.forEach(band => {
    const y = map(Math.log(band), logMin, logMax, baseY, plotY);
    line(plotX, y, plotX + plotW, y);
    noStroke();
    fill(210, 30, 16, 210);
    textAlign(RIGHT, CENTER);
    text(`${band} Hz`, plotX - 8, y);
  });

  const stride = max(1, int(history.length / 180));

  // spectral waterfall
  for (let i = 0; i < history.length; i += stride) {
    const d = history[i];
    const rel = i / max(1, history.length - 1);
    const x = map(rel, 0, 1, plotX, plotX + plotW);
    const freqY = map(Math.log(d.freq), logMin, logMax, baseY, plotY);
    const widthPulse = mapMetric(d.sound, 'sound', plotW * 0.01, plotW * 0.05, true);
    const heightPulse = mapMetric(d.hum, 'hum', 26, 160, true);
    const hueVal = mapMetric(d.temp, 'temp', 210, 20, true);
    const alpha = mapMetric(d.hum, 'hum', 45, 190, true);

    noStroke();
    fill(hueVal, 85, 95, alpha);
    rect(x - widthPulse * 0.5, freqY - heightPulse * 0.5, widthPulse, heightPulse, widthPulse * 0.3);
  }

  // trend spine
  noFill();
  stroke(mapMetric(cur.freq, 'freq', 220, 18, true), 80, 95, 230);
  strokeWeight(3);
  beginShape();
  for (let i = 0; i < history.length; i += stride) {
    const d = history[i];
    const rel = i / max(1, history.length - 1);
    const x = map(rel, 0, 1, plotX, plotX + plotW);
    const y = map(Math.log(d.freq), logMin, logMax, baseY, plotY);
    curveVertex(x, y);
  }
  endShape();

  // time-of-day strata summary
  const phaseStats = {};
  history.forEach(d => {
    const key = d.time_of_day || 'phase';
    if (!phaseStats[key]) phaseStats[key] = { count: 0, freq: 0, sound: 0 };
    phaseStats[key].count++;
    if (Number.isFinite(d.freq)) phaseStats[key].freq += d.freq;
    if (Number.isFinite(d.sound)) phaseStats[key].sound += d.sound;
  });
  let offset = 0;
  const totalCount = history.length;
  Object.keys(phaseStats).forEach(key => {
    const stat = phaseStats[key];
    const portion = stat.count / totalCount;
    const bandW = portion * plotW;
    const meanFreq = stat.freq / stat.count;
    const meanSound = stat.sound / stat.count;
    const hueVal = map(meanFreq, freqMin, freqMax, 220, 20);
    const brightness = map(meanSound, soundMinRange, soundMaxRange, 60, 100);
    fill(hueVal, 70, brightness, 180);
    noStroke();
    rect(plotX + offset, baseY + 24, bandW, 14, 6);
    fill(210, 28, 18, 220);
    textAlign(LEFT, CENTER);
    text(key, plotX + offset + 4, baseY + 31);
    offset += bandW;
  });

  // current reading marker
  const curX = map(history.length - 1, 0, history.length - 1, plotX, plotX + plotW);
  const curY = map(Math.log(cur.freq), logMin, logMax, baseY, plotY);
  stroke(0, 0, 100, 220);
  strokeWeight(2);
  line(curX, plotY, curX, baseY);
  line(plotX, curY, plotX + plotW, curY);
  fill(mapMetric(cur.temp, 'temp', 210, 25, true), 50, 100, 220);
  circle(curX, curY, 12);

  pop();
  if (history.length > 0) {
    drawTimeAxis(history, width * 0.18, height * 0.86, width * 0.64, 'freq', history.length - 1, 'Frequency timeline', { showPhases: true });
  }
  title('Frequency Cascade', `${nf(cur.freq, 3, 0)} Hz • ${nf(cur.sound, 2, 1)} dB`);
}

function drawCombined(cur, data) {
  const total = data.length;
  if (total === 0) return;
  const centerX = width * 0.5;
  const centerY = height * 0.5;
  const [soundMin, soundMax] = getRange('sound');
  const [humMin, humMax] = getRange('hum');
  const [tempMin, tempMax] = getRange('temp');
  const [freqMin, freqMax] = getRange('freq');
  const history = data.slice(Math.max(0, idx - 160), idx + 1);

  push();
  translate(centerX, centerY);

  // Base aura influenced by humidity (opacity) and temperature (hue)
  const humBlend = Number.isFinite(cur.hum) ? cur.hum : mean(data, 'hum');
  const tempBlend = Number.isFinite(cur.temp) ? cur.temp : mean(data, 'temp');
  const auraHue = map(tempBlend || DEFAULT_RANGES.temp[0], tempMin, tempMax, 210, 20);
  const auraAlpha = map(humBlend || DEFAULT_RANGES.hum[0], humMin, humMax, 30, 110, true);
  noStroke();
  for (let ring = 0; ring < 4; ring++) {
    const radius = lerp(260, 420, ring / 3);
    fill(auraHue, 60, 45 + ring * 10, auraAlpha - ring * 12);
    circle(0, 0, radius * 2);
  }

  // Organic hull built from recent data points
  const points = 120;
  const hullRadius = mapMetric(cur.sound, 'sound', 160, 340, true);
  const tempFactor = mapMetric(cur.temp, 'temp', -40, 60, true);
  const wobble = mapMetric(cur.hum, 'hum', 0.08, 0.22, true);
  noStroke();
  beginShape();
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * TWO_PI;
    const base = hullRadius + sin(angle * 3 + tempFactor * 0.03) * 24;
    const noiseWobble = noise(
      cos(angle) * 0.8 + frameCount * 0.005,
      sin(angle) * 0.8 + frameCount * 0.005,
      (cur.freq || freqMin) * 0.0002
    );
    const radius = base * (1 + (noiseWobble - 0.5) * wobble * 2.2);
    const x = cos(angle) * radius;
    const y = sin(angle) * radius * mapMetric(cur.temp, 'temp', 0.85, 1.15, true);
    const hue = mapMetric(cur.freq, 'freq', 220, 20, true);
    const sat = mapMetric(cur.temp, 'temp', 50, 85, true);
    const alpha = mapMetric(cur.hum, 'hum', 140, 220, true);
    fill(hue, sat, 95, alpha);
    vertex(x, y);
  }
  endShape(CLOSE);

  // Interior ripples showing recent sound swings
  const rippleCount = 5;
  const recentSound = history.slice(-60);
  noFill();
  for (let r = 0; r < rippleCount; r++) {
    const sample = recentSound[recentSound.length - 1 - r] || cur;
    const rippleRadius = mapMetric(sample.sound ?? cur.sound, 'sound', 40, hullRadius * 0.75, true);
    const rippleAlpha = mapMetric(sample.hum ?? cur.hum, 'hum', 80, 180, true);
    stroke(mapMetric(sample.freq ?? cur.freq, 'freq', 220, 20, true), 60, 100, rippleAlpha);
    strokeWeight(map(r, 0, rippleCount - 1, 6, 2));
    drawOrganicRing(0, 0, rippleRadius, mapMetric(sample.freq ?? cur.freq, 'freq', 220, 20, true), rippleAlpha, wobble * 1.2, 0.12);
  }

  // Axis rays indicating correlation direction
  const rayCount = 12;
  for (let i = 0; i < rayCount; i++) {
    const angle = (i / rayCount) * TWO_PI + frameCount * 0.003;
    const soundRadius = mapMetric(cur.sound, 'sound', 100, hullRadius * 1.1, true);
    const humFade = mapMetric(cur.hum, 'hum', 90, 180, true);
    stroke(mapMetric(cur.freq, 'freq', 220, 24, true), 80, 95, humFade);
    strokeWeight(1.8);
    const inner = soundRadius * 0.25;
    const outer = soundRadius * 1.05;
    line(cos(angle) * inner, sin(angle) * inner, cos(angle) * outer, sin(angle) * outer);
  }

  // Core nucleus that shifts with humidity and frequency
  const nucleusRadius = mapMetric(cur.hum, 'hum', 40, 120, true);
  fill(mapMetric(cur.freq, 'freq', 220, 24, true), 70, 95, mapMetric(cur.hum, 'hum', 180, 240, true));
  drawOrganicRing(0, 0, nucleusRadius, mapMetric(cur.freq, 'freq', 220, 24, true), mapMetric(cur.hum, 'hum', 190, 240, true), wobble * 1.6, 0.35);

  pop();

  drawTimeAxis(data, width * 0.12, height * 0.84, width * 0.76, 'freq', idx, 'Correlation timeline', { showPhases: true });
  title('Correlation Bloom', `${cur.timestamp}`);
}

/* ---------- Layer helpers ---------- */

function drawTempRibbon(data) {
  if (data.length === 0) return;
  push();
  const x0 = width * 0.08;
  const y0 = height * 0.1;
  const w = width * 0.84;
  const h = height * 0.26;
  const stride = max(1, int(data.length / 220));

  stroke(210, 25, 40, 90);
  strokeWeight(1);
  noFill();
  rect(x0, y0, w, h, 14);

  // humming columns, width modulated by sound
  for (let i = 0; i < data.length; i += stride) {
    const d = data[i];
    const x = map(i, 0, data.length - 1, x0, x0 + w);
    const tempY = mapMetric(d.temp, 'temp', y0 + h, y0, true);
    const colWidth = max(2, mapMetric(d.sound, 'sound', 4, 12, true));
    const colHeight = mapMetric(d.hum, 'hum', 12, h * 0.9, true);
    noStroke();
    fill(mapMetric(d.temp, 'temp', 200, 18, true), 80, 95, 110);
    rect(x - colWidth * 0.5, tempY - colHeight * 0.5, colWidth, colHeight, colWidth);
  }

  // thermal trace
  noFill();
  const avgTemp = mean(data, 'temp');
  const traceHue = Number.isFinite(avgTemp) ? mapMetric(avgTemp, 'temp', 200, 18, true) : 200;
  stroke(traceHue, 90, 95, 220);
  strokeWeight(2.6);
  beginShape();
  for (let i = 0; i < data.length; i += stride) {
    const x = map(i, 0, data.length - 1, x0, x0 + w);
    const y = mapMetric(data[i].temp, 'temp', y0 + h, y0, true);
    curveVertex(x, y);
  }
  endShape();
  pop();
}

function drawHumidityFog(cur) {
  push();
  const density = mapMetric(cur.hum, 'hum', 140, 320, true);
  randomSeed(180 + idx);
  for (let i = 0; i < density; i++) {
    const angle = random(TWO_PI);
    const radius = random(40, width * 0.45);
    const x = width * 0.5 + cos(angle) * radius;
    const y = height * 0.5 + sin(angle) * radius;
    const size = random(3, 14);
    const hueVal = mapMetric(cur.temp, 'temp', 210, 40, true);
    noStroke();
    fill(hueVal, random(10, 30), 100, mapMetric(cur.hum, 'hum', 40, 120, true));
    circle(x, y, size);
  }
  pop();
}

function drawFreqBars(data) {
  const last = data.slice(Math.max(0, idx - 80), idx + 1);
  if (last.length === 0) return;
  push();
  const baseY = height * 0.82;
  const x0 = width * 0.08;
  const x1 = width * 0.92;
  const stride = max(1, int(last.length / 120));
  const [freqMin, freqMax] = getRange('freq');
  const [soundMin, soundMax] = getRange('sound');

  stroke(210, 20, 50, 80);
  strokeWeight(1);
  line(x0, baseY, x1, baseY);

  for (let i = 0; i < last.length; i += stride) {
    const d = last[i];
    const x = map(i, 0, last.length - 1, x0, x1);
    const heightVal = map(d.freq, freqMin, freqMax, 30, height * 0.42, true);
    const hueVal = map(d.freq, freqMin, freqMax, 220, 16);
    const weight = map(d.sound, soundMin, soundMax, 2, 6, true);
    stroke(hueVal, 80, 95, 200);
    strokeWeight(weight);
    line(x, baseY, x, baseY - heightVal);
  }
  pop();
}

function drawSoundPulse(cur) {
  push();
  translate(width * 0.5, height * 0.68);
  const radius = mapMetric(cur.sound, 'sound', 50, 240, true);
  const layers = 5;
  for (let i = 0; i < layers; i++) {
    const r = radius * map(i, 0, layers - 1, 0.4, 1.1);
    const alpha = map(i, 0, layers - 1, 220, 60);
    noFill();
    stroke(mapMetric(cur.freq, 'freq', 220, 12, true), 80, 95, alpha);
    strokeWeight(map(i, 0, layers - 1, 4, 1));
    circle(0, 0, r * 2);
  }
  pop();
}

function drawScatter(data) {
  if (data.length === 0) return;
  const x0 = width * 0.58;
  const y0 = height * 0.12;
  const w = width * 0.34;
  const h = height * 0.38;
  const [tempMin, tempMax] = getRange('temp');
  const [soundMin, soundMax] = getRange('sound');

  push();
  // backdrop
  for (let layer = 0; layer < 4; layer++) {
    const alpha = map(layer, 0, 3, 30, 10);
    fill(map(layer, 0, 3, 210, 230), 20 + layer * 12, 35 + layer * 12, alpha);
    noStroke();
    const inset = layer * 12;
    rect(x0 - inset, y0 - inset * 0.4, w + inset * 2, h + inset * 0.6, 12);
  }

  stroke(210, 20, 80, 140);
  strokeWeight(1.2);
  noFill();
  rect(x0, y0, w, h, 12);

  // axis labels
  fill(210, 25, 20, 230);
  textAlign(LEFT, CENTER);
  text('Temperature (°C)', x0 + 6, y0 - 10);
  push();
  translate(x0 - 28, y0 + h / 2);
  rotate(-HALF_PI);
  text('Sound (dB)', 0, 0);
  pop();

  // scatter points sized by frequency, brightness by humidity
  noStroke();
  data.forEach(d => {
    const x = map(d.temp, tempMin, tempMax, x0 + 12, x0 + w - 12, true);
    const y = map(d.sound, soundMin, soundMax, y0 + h - 12, y0 + 12, true);
    const size = map(d.freq, ...getRange('freq'), 3, 10, true);
    const alpha = map(d.hum, ...getRange('hum'), 60, 200, true);
    fill(map(d.freq, ...getRange('freq'), 220, 18), 70, 95, alpha);
    circle(x, y, size);
  });

  // centroid marker
  const meanTemp = mean(data, 'temp');
  const meanSound = mean(data, 'sound');
  const centroidX = map(meanTemp, tempMin, tempMax, x0 + 12, x0 + w - 12, true);
  const centroidY = map(meanSound, soundMin, soundMax, y0 + h - 12, y0 + 12, true);
  stroke(0, 0, 100, 220);
  strokeWeight(2);
  noFill();
  circle(centroidX, centroidY, 18);
  pop();
}

/* ---------- UI + HUD ---------- */

function title(label, value) {
  fill(0, 0, 20, 240);
  textSize(18);
  textAlign(LEFT, TOP);
  text(label, 16, 12);
  textSize(14);
  fill(0, 0, 30, 220);
  text(value, 16, 34);
}

function drawMessage(msg) {
  push();
  textAlign(CENTER, CENTER);
  textSize(16);
  fill(0, 0, 20, 240);
  translate(width / 2, height / 2);
  text(msg, 0, 0);
  pop();
}

function keyPressed() {
  if (keyCode === 32) { // spacebar
    playing = !playing;
    if (playing) {
      lastTick = millis();
    }
    return false;
  }
  return true;
}

function buildUI() {
  UI.daySelect = document.getElementById('daySelect');
  UI.playBtn = document.getElementById('playBtn');
  UI.pauseBtn = document.getElementById('pauseBtn');
  UI.timeSlider = document.getElementById('timeSlider');

  document.getElementById('viewButtons').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    mode = e.target.dataset.mode;
    document.querySelectorAll('#viewButtons button').forEach(b => b.classList.remove('active'));
    e.target.classList.add('active');
    lastNarrativeIndex = -1;
  });
  UI.playBtn.onclick = () => playing = true;
  UI.pauseBtn.onclick = () => playing = false;
  UI.daySelect.onchange = () => {
    idx = 0;
    UI.timeSlider.value = 0;
    lastNarrativeIndex = -1;
  };
}
