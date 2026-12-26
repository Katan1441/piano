// core.js — เสียง, ตัวจัดเวลาล่วงหน้า, MIDI, เพดัล 3 อัน และที่เก็บความคืบหน้า

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ---------- เหตุการณ์กลาง: noteon noteoff pedal midi panic settings wakelock ---------- */
const listeners = new Map();
export const bus = {
  on(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); return () => listeners.get(type)?.delete(fn); },
  emit(type, detail) { for (const fn of [...(listeners.get(type) || [])]) { try { fn(detail); } catch (e) { console.error(`[${type}]`, e); } } }
};

/* ================= ที่เก็บความคืบหน้า schemaVersion 2 ================= */
export const SCHEMA_VERSION = 2;
const STORE_KEY = 'piano-mastery-studio', LEGACY_KEYS = ['piano-studio-2', 'piano-reader-1'];
export const createDefaults = () => ({
  schemaVersion: SCHEMA_VERSION,
  settings: {
    theme: 'dark', lastTab: 'sight-reading', masterVolume: 0.7, midiSound: false, velocityCurve: 'linear', latencyOffsetMs: 0, midiDeviceId: 'all', midiDeviceName: '',
    invertPedals: { sustain: false, sostenuto: false, soft: false }, wakeLock: true, bpm: 80,
    hardware: { profile: 'home', minMidi: 21, maxMidi: 108, keyPreset: '88', synthVoice: 'warm', noPedalMode: false, autoSoftRelease: false, modSustain: false, octaveShift: 0, ccMap: {} }, // ค่าของโปรไฟล์ที่ใช้อยู่ ดู hardware-profiles.js
    keyboard: { visible: true, size: 88, span: 0, focus: 60, peekLabels: false }
  },
  sightReading: { source: 'studio', mode: 0, key: 'C', hand: 'both', unlocked: { treble: 3, bass: 2 }, notes: {}, drills: {}, bestBpm: {} },
  rhythmPedal: { patterns: {}, pedal: {}, timing: { count: 0, meanMs: 0 }, bestBpm: {} },
  technique: { scales: {}, arpeggios: {}, evenness: {}, bestBpm: {}, hanon: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, { bestBpm: 0, bestCvPct: 0, weakestFinger: '', masteryPct: 0 }])) },
  theory: { topics: {}, chords: {}, figuredBass: {}, spelling: {} },
  earJam: { intervals: {}, chords: {}, progressions: {}, jams: {} },
  transitions: {},      // 'C4>E4': { n, ok, ms }
  confusionMatrix: {},  // { โน้ตที่ถูก: { โน้ตที่กด: จำนวน } }
  profiles: {},         // { home, dorm, custom } = ค่าที่จำแยกของแต่ละเครื่อง
  practiceLogs: []      // { date, seconds, notes, correct, tabs: { [tab]: { seconds, notes, correct } } }
});
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v), UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
/** เติมค่าที่ขาดจาก defaults, คงข้อมูลที่บันทึกไว้, ทิ้งค่าที่ชนิดไม่ตรง */
export function mergeDefaults(defaults, saved) {
  if (Array.isArray(defaults)) return Array.isArray(saved) ? structuredClone(saved) : structuredClone(defaults);
  if (!isObject(defaults)) return typeof saved === typeof defaults && (typeof saved !== 'number' || Number.isFinite(saved)) ? saved : defaults;
  const out = {}; for (const k of Object.keys(defaults)) out[k] = mergeDefaults(defaults[k], isObject(saved) ? saved[k] : undefined);
  if (isObject(saved)) for (const k of Object.keys(saved)) if (!(k in out) && !UNSAFE.has(k)) out[k] = structuredClone(saved[k]);
  return out;
}
const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function sanitize(d) {
  const s = d.settings, oneOf = (v, list, def) => (list.includes(v) ? v : def); s.theme = oneOf(s.theme, ['dark', 'light'], 'dark'); s.velocityCurve = oneOf(s.velocityCurve, ['soft', 'linear', 'hard', 'tame'], 'linear'); const h = s.hardware; h.profile = oneOf(h.profile, ['home', 'dorm', 'custom'], 'home'); h.synthVoice = oneOf(h.synthVoice, ['warm', 'felt', 'epiano', 'silent'], 'warm'); h.minMidi = clamp(Math.round(h.minMidi), 21, 48); h.maxMidi = clamp(Math.round(h.maxMidi), Math.max(72, h.minMidi + 36), 108); h.octaveShift = clamp(Math.round(h.octaveShift), -5, 5);
  s.masterVolume = clamp(s.masterVolume, 0, 1); s.latencyOffsetMs = clamp(Math.round(s.latencyOffsetMs), -50, 400); s.bpm = clamp(Math.round(s.bpm), 30, 240); s.keyboard.size = oneOf(s.keyboard.size, [25, 49, 61, 88], 88); s.keyboard.span = oneOf(s.keyboard.span, [0, 1, 2, 3, 4, 5], 0); s.keyboard.focus = clamp(Math.round(s.keyboard.focus), 21, 108);
  d.practiceLogs = d.practiceLogs.filter(x => isObject(x) && /^\d{4}-\d\d-\d\d$/.test(x.date)).slice(-1000); d.schemaVersion = SCHEMA_VERSION; return d;
}
function legacySight(raw) { // แปลงสถิติจากห้องฝึกอ่านโน้ตรุ่นก่อน (รหัส T28 = โน้ตบนบรรทัดบน ตำแหน่ง C4)
  const studio = raw.v === 2, m = studio ? raw.modules?.reading || {} : raw, items = (studio ? raw.srs?.reading?.d : raw.d) || {}, out = { source: 'legacy', mode: m.mode || 0, key: m.key || 'C', hand: { R: 'right', L: 'left' }[m.hand] || 'both', unlocked: { treble: m.un?.T || 3, bass: m.un?.B || 2 }, notes: {}, drills: {}, bestBpm: m.best || {} };
  for (const [id, x] of Object.entries(items)) {
    const n = /^([TB])(\d+)([sf]?)$/.exec(id), v = { n: x.n || 0, recent: (x.h || []).map(e => (Array.isArray(e) ? e[0] : e)), ms: x.r || [], due: x.due || 0, interval: x.iv || 0 };
    if (n) out.notes[`${n[1] === 'T' ? 'treble' : 'bass'}:${'CDEFGAB'[n[2] % 7]}${{ s: '#', f: 'b' }[n[3]] || ''}${Math.floor(n[2] / 7)}`] = v; else out.drills[id] = v;
  } return out;
}
function upgrade(raw) { // รับข้อมูลทุกรุ่น คืนข้อมูลรุ่น 2 ที่ครบทุกช่อง
  if (!isObject(raw)) throw new Error('ข้อมูลไม่ใช่รูปแบบที่ถูกต้อง'); const defaults = createDefaults(); if (raw.schemaVersion === SCHEMA_VERSION) return sanitize(mergeDefaults(defaults, raw));
  if (raw.schemaVersion > SCHEMA_VERSION) throw new Error('ข้อมูลมาจากแอปรุ่นใหม่กว่า'); const studio = raw.v === 2 && isObject(raw.prefs), reader = isObject(raw.d) && isObject(raw.un); if (!studio && !reader) throw new Error('ไม่ใช่ไฟล์สำรองของแอปนี้');
  const p = studio ? raw.prefs : raw, logs = studio ? Object.entries(raw.days || {}).map(([date, x]) => ({ date, seconds: x.sec || 0, notes: x.n || 0, correct: x.ok || 0, tabs: { 'sight-reading': { seconds: x.sec || 0, notes: x.n || 0, correct: x.ok || 0 } } })).sort((a, b) => (a.date < b.date ? -1 : 1)) : [];
  return sanitize(mergeDefaults(defaults, { settings: { theme: p.theme, masterVolume: p.vol, midiSound: p.midiSnd, bpm: p.bpm }, sightReading: legacySight(raw), practiceLogs: logs }));
}
const readRaw = key => { const text = localStorage.getItem(key); return text ? JSON.parse(text) : null; };
const legacyData = () => { for (const key of LEGACY_KEYS) { try { const raw = readRaw(key); if (raw) return upgrade(raw); } catch { /* ลองรุ่นถัดไป */ } } return null; };
let frozen = false; // true = ห้ามเขียนทับ (แท็บเก่า หรือข้อมูลรุ่นใหม่กว่า)
function loadData() {
  let text = null; try { text = localStorage.getItem(STORE_KEY); } catch { return createDefaults(); }
  if (text) {
    try {
      const d = upgrade(JSON.parse(text)); if (d.sightReading.source === 'legacy') { const old = legacyData(); if (old) { d.sightReading = old.sightReading; const native = d.practiceLogs.filter(x => Object.keys(x.tabs || {}).some(t => t !== 'sight-reading')); d.practiceLogs = [...old.practiceLogs.filter(x => !native.some(n => n.date === x.date)), ...native].sort((a, b) => (a.date < b.date ? -1 : 1)); } } return d;
    } catch (e) { if (/รุ่นใหม่กว่า/.test(e.message)) frozen = true; else { try { localStorage.setItem(`${STORE_KEY}-corrupt`, text); } catch { /* ที่เก็บเต็ม */ } } return createDefaults(); }
  }
  return legacyData() || createDefaults();
}
let data = loadData(), saveTimer = 0;
function writeNow() { clearTimeout(saveTimer); saveTimer = 0; if (frozen) return false; try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); return true; } catch { return false; } }
export const store = {
  get data() { return data; }, get settings() { return data.settings; }, bucket: name => data[name],
  save() { if (!saveTimer) saveTimer = setTimeout(writeNow, 300); }, flush: writeNow,
  set(path, value) { // store.set('settings.keyboard.span', 3)
    const keys = path.split('.'), last = keys.pop(); let o = data; for (const k of [...keys, last]) if (UNSAFE.has(k)) throw new Error('ชื่อช่องข้อมูลไม่ถูกต้อง'); for (const k of keys) o = o[k] ??= {}; o[last] = value; this.save(); if (keys[0] === 'settings') bus.emit('settings', { path, value });
  },
  logPractice(tab, { notes = 0, correct = 0, seconds = 0 } = {}) {
    const date = today(); let x = data.practiceLogs.at(-1); if (x?.date !== date) { x = { date, seconds: 0, notes: 0, correct: 0, tabs: {} }; data.practiceLogs.push(x); } x.tabs ??= {}; const t = x.tabs[tab] ??= { seconds: 0, notes: 0, correct: 0 }; for (const o of [x, t]) { o.seconds += seconds; o.notes += notes; o.correct += correct; } this.save();
  },
  recordTransition(from, to, ok, ms) { const x = data.transitions[`${from}>${to}`] ??= { n: 0, ok: 0, ms: 0 }; x.n++; if (ok) x.ok++; if (Number.isFinite(ms)) x.ms += (ms - x.ms) / x.n; this.save(); },
  recordConfusion(expected, played) { const row = data.confusionMatrix[expected] ??= {}; row[played] = (row[played] || 0) + 1; this.save(); },
  exportJSON: () => JSON.stringify(data, null, 2),
  importJSON(text) { let raw; try { raw = JSON.parse(text); } catch { throw new Error('ไฟล์นี้ไม่ใช่ JSON'); } data = upgrade(raw); frozen = false; if (!writeNow()) throw new Error('บันทึกในเครื่องไม่ได้'); bus.emit('settings', { path: '*' }); },
  reset(bucket) { const d = createDefaults(); if (!bucket) data = { ...d, settings: data.settings, profiles: data.profiles }; else if (bucket in d) data[bucket] = d[bucket]; else throw new Error(`ไม่มีหมวด ${bucket}`); if (!bucket || bucket === 'sightReading') data.sightReading.source = 'studio'; writeNow(); if (!bucket || bucket === 'settings') bus.emit('settings', { path: '*' }); }
};
addEventListener('pagehide', writeNow);
addEventListener('storage', e => { if (e.key === STORE_KEY && document.hidden) frozen = true; });
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (saveTimer) writeNow(); } else if (frozen && localStorage.getItem(STORE_KEY)) { try { data = upgrade(readRaw(STORE_KEY)); frozen = false; bus.emit('settings', { path: '*' }); } catch { /* คงสถานะห้ามเขียน */ } } });

/* ================= เสียง ================= */
const MAX_VOICES = 48; let ctx = null, master = null, limiter = null, ceiling = null, gate = null, hammer = null; const waves = [], voices = new Set(), clicks = new Set();
function ensureContext() {
  if (ctx) return ctx; const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; ctx = new AC({ latencyHint: 'interactive' }); limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -14; limiter.ratio.value = 4; master = ctx.createGain(); master.gain.value = store.settings.masterVolume; ceiling = ctx.createWaveShaper(); gate = ctx.createGain(); master.connect(limiter).connect(gate).connect(ceiling).connect(ctx.destination); tuneOutput();
  hammer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.05), ctx.sampleRate); const d = hammer.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3; return ctx;
}
/* ---------- เสียงของแต่ละโปรไฟล์และด่านกันเสียงดังก่อนออกหูฟัง ----------
   ทุกเสียงผ่าน limiter (คุมเสียงที่ดังต่อเนื่อง) → gate (ปิดสนิทเมื่อเลือกโหมดเงียบ) → ceiling (ตัดยอดทันที ไม่เพิ่มความหน่วง) */
const hardware = () => store.settings.hardware, silent = () => hardware().synthVoice === 'silent';
const KITS = { warm: { attack: 0.005, bright: 1, decay: 1, gain: 1, knock: 1, body: 0.45 }, felt: { attack: 0.013, bright: 0.4, decay: 0.7, gain: 1.05, knock: 0.4, body: 0.55 } };
function tuneOutput() {
  if (!ctx) return; const headphones = hardware().profile !== 'home', cap = headphones ? 0.5 : 0.98, knee = headphones ? 0.36 : 0.86, curve = new Float32Array(2049); for (let i = 0; i < curve.length; i++) { const x = i / 1024 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a <= knee ? a : knee + (cap - knee) * Math.tanh((a - knee) / (cap - knee))); } ceiling.curve = curve;
  limiter.threshold.value = headphones ? -12 : -14; limiter.knee.value = headphones ? 6 : 30; limiter.ratio.value = headphones ? 20 : 4; limiter.attack.value = 0.003; limiter.release.value = headphones ? 0.12 : 0.25; gate.gain.setTargetAtTime(silent() ? 0 : headphones ? 0.47 : 1, ctx.currentTime, 0.01); // 0.47 หักล้างเกนที่คอมเพรสเซอร์ชดเชยให้เอง
}
function periodicWave(midi) { // เสียงหลัก + โอเวอร์โทน ยิ่งสูงยิ่งน้อย
  const band = clamp(Math.floor((midi - 21) / 22), 0, 3); if (waves[band]) return waves[band]; const count = [14, 11, 8, 5][band], re = new Float32Array(count + 1), im = new Float32Array(count + 1); for (let h = 1; h <= count; h++) im[h] = (h % 7 === 0 ? 0.4 : 1) / h ** (1.15 + band * 0.28); return (waves[band] = ctx.createPeriodicWave(re, im));
}
function holdParam(p, t) { if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t); else { const v = p.value; p.cancelScheduledValues(t); p.setValueAtTime(v, t); } }
function createVoice(midi, velocity, when, { soft = false } = {}) { const kit = KITS[hardware().synthVoice];
  if (voices.size >= MAX_VOICES) { const list = [...voices], victim = list.find(v => v.damping) || list[0]; killVoice(victim, 0.008); voices.delete(victim); setTimeout(() => disposeVoice(victim), 60); } // เต็มแล้ว: ตัดเสียงที่กำลังจางหรือเก่าสุด
  const t = Math.max(when, ctx.currentTime), f = 440 * 2 ** ((midi - 69) / 12), power = (velocity / 127) ** 1.5, decay = Math.max(0.5, 5.5 * 2 ** (-(midi - 40) / 22)) * (kit?.decay ?? 1), peak = (0.05 + 0.4 * power) * (soft ? 10 ** (-5 / 20) : 1) * (kit?.gain ?? 1), bright = (soft ? 0.55 : 1) * (kit?.bright ?? 1); if (!kit) return electricVoice(midi, t, f, power, peak, soft);
  const filter = ctx.createBiquadFilter(), env = ctx.createGain(), damper = ctx.createGain(), pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null, nodes = [filter, env, damper];
  filter.type = 'lowpass'; const cutoff = Math.min(15000, (f * 3 + 900 + 7000 * power) * bright); filter.frequency.setValueAtTime(cutoff, t); filter.frequency.exponentialRampToValueAtTime(Math.max(400, Math.min(cutoff, f * 2)), t + decay * 0.8);
  env.gain.setValueAtTime(0.0001, t); env.gain.linearRampToValueAtTime(peak, t + kit.attack); env.gain.exponentialRampToValueAtTime(peak * kit.body, t + 0.14); env.gain.exponentialRampToValueAtTime(0.0003, t + decay + 0.2);
  const oscillators = [-2.2, 2.2].map(cents => { const o = ctx.createOscillator(); o.setPeriodicWave(periodicWave(midi)); o.frequency.value = f; o.detune.value = cents; o.connect(filter); o.start(t); o.stop(t + decay + 0.3); return o; });
  const noise = ctx.createBufferSource(), noiseFilter = ctx.createBiquadFilter(), noiseGain = ctx.createGain(); noise.buffer = hammer; noiseFilter.type = 'bandpass'; noiseFilter.frequency.value = Math.min(5000, f * 4) * bright; noiseGain.gain.value = 0.1 * power * kit.knock; noise.connect(noiseFilter).connect(noiseGain).connect(damper); noise.start(t); nodes.push(noise, noiseFilter, noiseGain);
  filter.connect(env).connect(damper); if (pan) { pan.pan.value = panOf(midi); damper.connect(pan).connect(master); nodes.push(pan); } else damper.connect(master);
  const voice = { midi, oscillators, damper, nodes, damping: false, timer: 0, peak }; voices.add(voice);
  oscillators[0].onended = () => disposeVoice(voice); return voice;
}
const panOf = midi => { const wide = hardware().profile === 'home' ? 0.6 : 0.3; return clamp((midi - 64.5) / 72, -wide, wide); }; // หูฟัง: แคบลง ฟังข้างเดียวก็ครบ
function electricVoice(midi, t, f, power, peak, soft) { // เปียโนไฟฟ้า FM: ตัวเสียง 1:1 ที่ใสขึ้นตามแรงกด + เสียงกริ๊งสั้นๆ
  const make = (type, freq) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.start(t); return o; }, gain = v => { const g = ctx.createGain(); g.gain.setValueAtTime(v, t); return g; }, decay = clamp(5 * 2 ** (-(midi - 40) / 26), 0.7, 7), index = f * (0.35 + 1.9 * power) * (soft ? 0.5 : 1) * clamp(2 ** (-(midi - 60) / 24), 0.25, 1.6);
  const body = make('sine', f), mod = make('sine', f), tine = make('sine', Math.min(9000, f * (f < 640 ? 14 : 7))), depth = gain(index), bell = gain(0.0001), env = gain(0.0001), damper = gain(1), tone = ctx.createBiquadFilter(), pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null; tone.type = 'lowpass'; tone.frequency.value = 5200;
  depth.gain.exponentialRampToValueAtTime(Math.max(1, index * 0.12), t + decay * 0.45); bell.gain.linearRampToValueAtTime(0.5 * power + 0.05, t + 0.002); bell.gain.exponentialRampToValueAtTime(0.0002, t + 0.28); env.gain.linearRampToValueAtTime(peak * 0.95, t + 0.004); env.gain.exponentialRampToValueAtTime(peak * 0.5, t + 0.35); env.gain.exponentialRampToValueAtTime(0.0003, t + decay + 0.2);
  mod.connect(depth).connect(body.frequency); body.connect(env); tine.connect(bell).connect(env); env.connect(tone).connect(damper); const nodes = [depth, bell, env, tone, damper]; if (pan) { pan.pan.value = panOf(midi); damper.connect(pan).connect(master); nodes.push(pan); } else damper.connect(master);
  const oscillators = [body, mod, tine]; oscillators.forEach(o => o.stop(t + decay + 0.3)); const voice = { midi, oscillators, damper, nodes, damping: false, timer: 0, peak }; voices.add(voice); body.onended = () => disposeVoice(voice); return voice;
}
function disposeVoice(v) { if (v.disposed) return; v.disposed = true; voices.delete(v); clearTimeout(v.timer); v.oscillators[0].onended = null; [...v.oscillators, ...v.nodes].forEach(n => { try { n.stop?.(); } catch { /* หยุดแล้ว */ } try { n.disconnect(); } catch { /* ถอดแล้ว */ } }); for (const n of notes.values()) if (n.voice === v) n.voice = null; }
function dampVoice(v, tau, at) { const t = Math.max(at ?? ctx.currentTime, ctx.currentTime); holdParam(v.damper.gain, t); v.damper.gain.setTargetAtTime(0, t, tau); v.damping = true; clearTimeout(v.timer); const end = t + tau * 7; v.oscillators.forEach(o => { try { o.stop(end); } catch { /* หยุดแล้ว */ } }); }
function killVoice(v, tau = 0.004) { dampVoice(v, tau); }
const partialDamp = (v, tau) => { const t = ctx.currentTime; holdParam(v.damper.gain, t); v.damper.gain.setTargetAtTime(0, t, tau); clearTimeout(v.timer); v.timer = setTimeout(() => killVoice(v, 0.02), tau * 7000); };
const liftDamper = v => { if (v.damping) return; clearTimeout(v.timer); holdParam(v.damper.gain, ctx.currentTime); };
const releaseTime = midi => (hardware().autoSoftRelease ? 0.18 : 0.055) * Math.max(0.6, 2 ** (-(midi - 60) / 30)); // โปรไฟล์ไม่มีเพดัล: ปล่อยแล้วจางนุ่มกว่า

/* ---------- สถานะโน้ต: แยกจากตัวเสียง จึงถูกต้องแม้ปิดเสียงแอป ---------- */
const notes = new Map(); // midi -> { midi, velocity, sources:Set, down, latchedBySustain, latchedBySostenuto, voice, time }
const pedals = { sustain: { raw: null, value: 0, down: false }, sostenuto: { raw: null, value: 0, down: false }, soft: { raw: null, value: 0, down: false } };
const HALF_FROM = 24, FULL_FROM = 96;
export const sustainState = () => (pedals.sustain.value >= FULL_FROM ? 'down' : pedals.sustain.value >= HALF_FROM ? 'half' : 'up');
function settle(n) { // เรียกเมื่อปล่อยนิ้วหรือเพดัลเปลี่ยน: ตัดเสียงเฉพาะเมื่อไม่มีอะไรค้างอยู่
  if (n.down) return; if (!n.latchedBySustain && !n.latchedBySostenuto) { if (n.voice) dampVoice(n.voice, releaseTime(n.midi)); notes.delete(n.midi); return; }
  if (!n.voice) return; if (n.latchedBySostenuto || sustainState() === 'down') liftDamper(n.voice); else { const depth = (pedals.sustain.value - HALF_FROM) / (FULL_FROM - HALF_FROM); partialDamp(n.voice, (0.25 + 0.9 * depth) * Math.max(0.6, 2 ** (-(n.midi - 60) / 30))); }
}
const soundsFor = source => !silent() && (!source.startsWith('midi') || store.settings.midiSound);
export const input = {
  press(midi, velocity = 90, source = 'touch', time = performance.now()) {
    if (!Number.isInteger(midi) || midi < 21 || midi > 108) return; const v = clamp(Math.round(velocity), 1, 127); let n = notes.get(midi); if (!n) { n = { midi, sources: new Set(), latchedBySustain: false, latchedBySostenuto: false, voice: null }; notes.set(midi, n); }
    n.sources.add(source); n.down = true; n.velocity = v; n.time = time; n.latchedBySustain = false; // กดซ้ำ: ซอสเตนูโตที่จับไว้ยังจับอยู่
    if (soundsFor(source) && ensureContext()) { audio.unlock(); if (n.voice) killVoice(n.voice, 0.012); n.voice = createVoice(midi, v, ctx.currentTime, { soft: pedals.soft.down }); } bus.emit('noteon', { midi, velocity: v, source, time });
  },
  release(midi, source = 'touch', time = performance.now()) {
    const n = notes.get(midi); if (!n || !n.sources.delete(source) || n.sources.size) return; n.down = false; n.latchedBySustain = sustainState() !== 'up'; settle(n); bus.emit('noteoff', { midi, source, time });
  },
  releaseSource(prefix) { for (const n of [...notes.values()]) for (const s of [...n.sources]) if (s.startsWith(prefix)) this.release(n.midi, s); },
  setPedal(name, raw, source = 'midi') {
    const p = pedals[name]; if (!p) return; const invert = source === 'midi' && store.settings.invertPedals[name], value = invert ? 127 - clamp(raw, 0, 127) : clamp(raw, 0, 127); if (source === 'midi') p.raw = raw; if (value === p.value) return; const was = name === 'sustain' ? sustainState() : p.down; p.value = value; p.down = value >= 64;
    if (name === 'sustain') { const now = sustainState(); p.down = now === 'down'; for (const n of [...notes.values()]) { if (now === 'up') n.latchedBySustain = false; else if (n.down === false && was === 'up') n.latchedBySustain = n.latchedBySostenuto; settle(n); } }
    if (name === 'sostenuto' && p.down !== was) for (const n of [...notes.values()]) { n.latchedBySostenuto = p.down ? n.down || n.latchedBySostenuto : false; settle(n); } // จับเฉพาะโน้ตที่นิ้วกดอยู่ตอนเหยียบ
    bus.emit('pedal', { name, value, down: p.down, state: name === 'sustain' ? sustainState() : p.down ? 'down' : 'up' });
  },
  refreshPolarity(name) { const p = pedals[name]; if (p.raw !== null) this.setPedal(name, p.raw); },
  resetPedals() { for (const name of Object.keys(pedals)) { pedals[name].raw = null; this.setPedal(name, 0, 'reset'); } }
};
export const activeNotes = () => [...notes.values()].map(({ midi, down, latchedBySustain, latchedBySostenuto, velocity, time, voice }) => ({ midi, down, latchedBySustain, latchedBySostenuto, velocity, time, gain: voice ? voice.damper.gain.value : 0 }));
export const heldMidis = () => [...notes.values()].filter(n => n.down).map(n => n.midi).sort((a, b) => a - b);
export const pedalState = () => structuredClone(pedals);

export const audio = {
  get context() { return ctx; }, get voiceCount() { return voices.size; },
  unlock() { const c = ensureContext(); if (c && c.state !== 'running') c.resume().catch(() => { }); return c; },
  setVolume(v) { if (master) master.gain.setTargetAtTime(clamp(v, 0, 1), ctx.currentTime, 0.02); },
  /** จุดรวมก่อนออกลำโพง: โมดูลที่สร้างเสียงเองต้องต่อเข้าที่นี่ ไม่ต่อตรงไป destination */
  get output() { return limiter; }, tune: tuneOutput,
  now: () => ctx?.currentTime ?? 0,
  /** เล่นโน้ตตามเวลาของ AudioContext (วินาที) สำหรับโจทย์ฟังและแบ็กกิงแทร็ก */
  playNote(midi, { when = 0, duration = 0.5, velocity = 80 } = {}) { if (!this.unlock() || silent()) return null; const t = Math.max(when, ctx.currentTime), v = createVoice(midi, velocity, t); v.damper.gain.setTargetAtTime(0, t + duration, releaseTime(midi)); v.oscillators.forEach(o => o.stop(t + duration + releaseTime(midi) * 7)); return v; },
  click(when, accent = 0) { // accent: 2 = ต้นห้อง, 1 = จังหวะ, 0 = จังหวะย่อย
    if (!ctx) return; const t = Math.max(when, ctx.currentTime), o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = [880, 1175, 1760][accent]; g.gain.setValueAtTime([0.16, 0.32, 0.5][accent], t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); o.connect(g).connect(master); o.start(t); o.stop(t + 0.06); clicks.add(o); o.onended = () => { clicks.delete(o); o.disconnect(); g.disconnect(); };
  },
  outputLatency: () => (ctx ? ctx.outputLatency || ctx.baseLatency || 0 : 0),
  /** เวลาที่หูได้ยินจริง (หน่วยเดียวกับ performance.now()) รวมค่าชดเชยของผู้ใช้ */
  audibleTime(when) { return performance.now() + (when - this.now() + this.outputLatency()) * 1000 + store.settings.latencyOffsetMs; }
};
['pointerdown', 'click', 'keydown'].forEach(t => addEventListener(t, () => audio.unlock(), { capture: true }));

/* ================= ตัวจัดเวลาล่วงหน้า: ตื่นทุก 25 ms จองเสียงล่วงหน้า 100 ms ================= */
class LookaheadScheduler {
  constructor() { this.tickMs = 25; this.horizon = 0.1; this.tracks = new Map(); this.visuals = []; this.timer = 0; this.frame = 0; }
  get running() { return this.tracks.size > 0; }
  /** interval = วินาที หรือ (index) => วินาที · play(when, index) เรียกล่วงหน้าไม่เกิน 100 ms · count = จำนวนครั้ง */
  add(id, { start, interval, play, count = Infinity, onEnd }) {
    if (!audio.unlock()) return false; const origin = start ?? audio.now() + 0.12; this.tracks.set(id, { id, interval, play, count, onEnd, origin, next: origin, index: 0 }); this.wake(); return true;
  }
  remove(id) { this.tracks.delete(id); if (!this.tracks.size) this.sleep(); }
  /** เรียก fn ในเฟรมที่เสียงเวลา when ดังถึงหู ใช้กับไฟกะพริบและแถบเล่น */
  at(when, fn) { this.visuals.push({ when, fn }); if (!this.frame) this.frame = requestAnimationFrame(() => this.paint()); }
  paint() { this.frame = 0; const heard = audio.now() - audio.outputLatency() - store.settings.latencyOffsetMs / 1000, due = this.visuals.filter(v => v.when <= heard); this.visuals = this.visuals.filter(v => v.when > heard); due.forEach(v => v.fn(v.when)); if (this.visuals.length) this.frame = requestAnimationFrame(() => this.paint()); }
  wake() { if (!this.timer && !this.ticking) this.tick(); } // เพิ่มแทร็กจากใน play ได้ โดยไม่เรียกตัวเองซ้อน
  sleep() { clearTimeout(this.timer); this.timer = 0; }
  tick() {
    this.timer = 0; this.ticking = true; const now = audio.now(), limit = now + this.horizon;
    for (const t of [...this.tracks.values()]) {
      while (this.tracks.get(t.id) === t && t.index < t.count && t.next < limit) {
        if (t.next >= now - 0.03) t.play(t.next, t.index); const step = typeof t.interval === 'function' ? t.interval(t.index) : t.interval; if (!(step > 0)) { this.ticking = false; throw new Error('ระยะเวลาต้องมากกว่า 0'); } t.index++; t.next = typeof t.interval === 'function' ? t.next + step : t.origin + t.index * step; // คำนวณจากจุดเริ่มเสมอ จึงไม่สะสมความคลาดเคลื่อน
      }
      if (t.index >= t.count && this.tracks.get(t.id) === t) { this.tracks.delete(t.id); t.onEnd?.(); }
    }
    this.ticking = false; if (this.tracks.size) this.timer = setTimeout(() => this.tick(), this.tickMs);
  }
  clear() { this.tracks.clear(); this.visuals = []; this.sleep(); cancelAnimationFrame(this.frame); this.frame = 0; for (const o of [...clicks]) { try { o.stop(); } catch { /* จบแล้ว */ } } clicks.clear(); }
}
export const scheduler = new LookaheadScheduler();
export const metronome = {
  running: false,
  /** swing 0.5 = ตรง, 0.67 = ชัฟเฟิล (มีผลเมื่อ subdivision = 2) */
  start({ bpm = store.settings.bpm, beatsPerBar = 4, subdivision = 1, swing = 0.5, start, onBeat } = {}) {
    this.stop(); const beat = 60 / bpm, swung = subdivision === 2 && swing !== 0.5, interval = swung ? i => beat * (i % 2 ? 1 - swing : swing) : beat / subdivision;
    this.running = scheduler.add('metronome', { start, interval, play: (when, i) => { const sub = i % subdivision, b = Math.floor(i / subdivision) % beatsPerBar; audio.click(when, sub ? 0 : b ? 1 : 2); if (onBeat && !sub) scheduler.at(when, () => onBeat({ beat: b, bar: Math.floor(i / subdivision / beatsPerBar), when })); } }); return this.running;
  },
  stop() { scheduler.remove('metronome'); this.running = false; }
};

/** ปิดทุกเสียง: ตัวเสียง, คลิก, เหตุการณ์ที่จองไว้, โน้ตค้าง และเพดัล */
export function panic() {
  scheduler.clear(); metronome.running = false; if (ctx) for (const v of [...voices]) { clearTimeout(v.timer); killVoice(v, 0.003); setTimeout(() => disposeVoice(v), 40); } notes.clear(); for (const p of Object.values(pedals)) { p.raw = null; p.value = 0; p.down = false; } bus.emit('panic'); for (const name of Object.keys(pedals)) bus.emit('pedal', { name, value: 0, down: false, state: 'up' });
}

/* ================= Web MIDI ================= */
const CURVES = { soft: 0.6, linear: 1, hard: 1.6 }; export const applyVelocityCurve = (v, curve = store.settings.velocityCurve) => clamp(Math.round(curve === 'tame' ? 8 + 100 * (v / 127) ** 1.25 : 127 * (v / 127) ** (CURVES[curve] ?? 1)), 1, 127); // tame = คีย์สปริงเบา: ยอดไม่เกิน 108
const PEDAL_CC = { 64: 'sustain', 66: 'sostenuto', 67: 'soft' }, lastPress = new Map(); let access = null;
export const midi = {
  status: 'idle', devices: [], active: [], // idle | unsupported | denied | waiting | connected
  async connect() {
    if (!navigator.requestMIDIAccess) { this.update('unsupported'); return false; } try { access ??= await navigator.requestMIDIAccess({ sysex: false }); access.onstatechange = () => this.scan(); this.scan(); return true; } catch { this.update('denied'); return false; }
  },
  async autoConnect() { try { const p = await navigator.permissions.query({ name: 'midi' }); if (p.state === 'granted') return this.connect(); } catch { /* เบราว์เซอร์ถามสถานะไม่ได้ */ } return false; },
  scan() {
    const all = [...access.inputs.values()].filter(i => i.state !== 'disconnected' && !/midi through/i.test(i.name || '')), want = store.settings.midiDeviceId, match = want === 'all' ? all : all.filter(i => i.id === want), byName = match.length || want === 'all' ? match : all.filter(i => i.name === store.settings.midiDeviceName), active = byName.length ? byName : all;
    for (const old of this.active) if (!active.some(i => i.id === old.id)) { input.releaseSource(`midi:${old.id}`); input.resetPedals(); } for (const i of access.inputs.values()) i.onmidimessage = active.includes(i) ? e => this.message(e, i.id) : null;
    this.devices = all.map(i => ({ id: i.id, name: i.name || 'MIDI', maker: i.manufacturer || '' })); this.active = active.map(i => ({ id: i.id, name: i.name || 'MIDI' })); this.update(active.length ? 'connected' : 'waiting');
  },
  select(id) { store.set('settings.midiDeviceName', this.devices.find(d => d.id === id)?.name || ''); store.set('settings.midiDeviceId', id); if (access) this.scan(); },
  update(status) { this.status = status; bus.emit('midi', { status, devices: this.devices, active: this.active }); },
  intercept: null, // hardware-profiles.js: คืน true เมื่อรับข้อความนั้นไปแล้ว
  message(event, id = 'input') {
    if (this.intercept?.(event.data, id)) return; const [status, raw, b = 0] = event.data; if (status >= 0xf0) return; const type = status & 0xf0, a = type < 0xa0 ? raw + 12 * hardware().octaveShift : raw, now = performance.now(), time = Math.abs((event.timeStamp || 0) - now) < 2000 ? event.timeStamp : now, source = `midi:${id}`;
    if (type === 0x90 && b > 0) { const last = lastPress.get(a); if (last && last.id !== id && time - last.time < 30) return; lastPress.set(a, { id, time }); input.press(a, applyVelocityCurve(b), source, time); } // บางเครื่องส่งโน้ตเดียวกันสองพอร์ต
    else if (type === 0x80 || type === 0x90) input.release(a, source, time); // Note On ที่ความแรง 0 = ปล่อย
    else if (type === 0xb0) { if (PEDAL_CC[a]) input.setPedal(PEDAL_CC[a], b); else if (a === 120 || a === 123) input.releaseSource(source); }
  }
};

/* ================= จอไม่ดับ ================= */
export const wakeLock = {
  sentinel: null, supported: 'wakeLock' in navigator, get active() { return !!this.sentinel; },
  async apply() { const want = store.settings.wakeLock && !document.hidden; if (want && this.supported && !this.sentinel) { try { const s = await navigator.wakeLock.request('screen'); this.sentinel = s; s.addEventListener('release', () => { if (this.sentinel === s) this.sentinel = null; bus.emit('wakelock', { active: false }); }); } catch { /* แบตต่ำหรือยังไม่แตะจอ */ } } else if (!store.settings.wakeLock && this.sentinel) await this.sentinel.release(); bus.emit('wakelock', { active: this.active }); },
  toggle(on = !store.settings.wakeLock) { store.set('settings.wakeLock', on); return this.apply(); }
};
document.addEventListener('visibilitychange', () => { if (document.hidden) { scheduler.clear(); if (metronome.running) { metronome.running = false; bus.emit('metronome', { running: false }); } input.releaseSource('key'); input.releaseSource('touch'); } else { audio.unlock(); wakeLock.apply(); } });
bus.on('settings', ({ path }) => { if (path === '*' || path === 'settings.masterVolume') audio.setVolume(store.settings.masterVolume); if (path === '*' || path.startsWith('settings.hardware')) tuneOutput(); });
