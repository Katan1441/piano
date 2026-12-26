// hardware-profiles.js — โปรไฟล์เครื่องเล่น HOME 88 / DORM 61 / CUSTOM
// ช่วงคีย์ เสียง น้ำหนักนิ้ว ความหน่วง และเพดัล จำแยกกันต่อเครื่อง + บีบโน้ตให้อยู่ในช่วงคีย์จริง + ตรวจ MIDI + จับคู่ปุ่ม
import { bus, store, audio, input, midi, panic, mergeDefaults } from './core.js';
import { midiNumber, spellMidi, prettyName } from './theory-core.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), nameOf = m => { const p = spellMidi(m, 'C'); return prettyName(p) + p.octave; }, isWhite = m => ![1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);

/* ================= ค่าเริ่มต้นของแต่ละเครื่อง ================= */
const NO_INVERT = { sustain: false, sostenuto: false, soft: false };
const BASE = { velocityCurve: 'linear', latencyOffsetMs: 0, masterVolume: 0.7, midiSound: false, midiDeviceId: 'all', midiDeviceName: '', span: 0, invertPedals: NO_INVERT, synthVoice: 'warm', noPedalMode: false, autoSoftRelease: false, modSustain: false, octaveShift: 0, ccMap: {} };
export const PROFILE_DEFAULTS = {
  home: { ...BASE, keyPreset: '88', minMidi: 21, maxMidi: 108 },
  dorm: { ...BASE, keyPreset: '61', minMidi: 36, maxMidi: 96, velocityCurve: 'tame', masterVolume: 0.55, midiSound: true, synthVoice: 'felt', noPedalMode: true, autoSoftRelease: true }, // คีย์บอร์ดใบ้ไม่มีลำโพง จึงให้แอปออกเสียงแทน
  custom: { ...BASE, keyPreset: '49', minMidi: 36, maxMidi: 84, velocityCurve: 'tame', masterVolume: 0.55, midiSound: true, synthVoice: 'felt' }
};
export const PROFILES = { home: 'HOME 88', dorm: 'DORM 61', custom: 'CUSTOM' };
export const KEY_PRESETS = { 49: ['49 คีย์ C2–C6', 36, 84], 76: ['76 คีย์ E1–G7', 28, 103], manual: ['กำหนดเอง', null, null] };
export const VOICES = { warm: ['Warm Piano', 'เสียงเปียโนปกติ'], felt: ['Soft Felt Dorm', 'นุ่ม ทุ้ม สำหรับหูฟังตอนดึก'], epiano: ['Electric Piano', 'ใสแบบเปียโนไฟฟ้า เข้ากับคีย์เบา'], silent: ['Silent', 'ปิดเสียงทั้งหมด เหลือไฟกับภาพ'] };
const LIVE = ['velocityCurve', 'latencyOffsetMs', 'masterVolume', 'midiSound', 'midiDeviceId', 'midiDeviceName', 'invertPedals'], GEAR = ['keyPreset', 'minMidi', 'maxMidi', 'synthVoice', 'noPedalMode', 'autoSoftRelease', 'modSustain', 'octaveShift', 'ccMap'];

/* ================= ค่าที่โมดูลอื่นอ่าน ================= */
const gear = () => store.settings.hardware;
export const hw = {
  get id() { return gear().profile; }, get min() { return gear().minMidi; }, get max() { return gear().maxMidi; }, get limited() { return gear().minMidi > 21 || gear().maxMidi < 108; },
  get noPedal() { return gear().noPedalMode; }, get silent() { return gear().synthVoice === 'silent'; }, get label() { return PROFILES[gear().profile]; }, get keys() { return gear().maxMidi - gear().minMidi + 1; }
};
export const inRange = (m, min = hw.min, max = hw.max) => m >= min && m <= max;

/* ================= บีบโน้ตให้อยู่ในช่วงคีย์ =================
   รับได้ทั้งเลข MIDI, ระดับเสียง { letter, alter, octave } และโน้ตที่มี pitch / midi / idx เลื่อนทีละอ็อกเทฟเท่านั้น
   octave กับ midi (และ idx) ขยับพร้อมกันเสมอ ตำแหน่งบนบรรทัดจึงตรงกับคีย์ที่ต้องกด */
const midiOf = n => (typeof n === 'number' ? n : n.midi ?? midiNumber(n.pitch ?? n));
function moved(n, k) {
  if (!k) return n; if (typeof n === 'number') return n + 12 * k; const out = { ...n };
  if (n.pitch) out.pitch = { ...n.pitch, octave: n.pitch.octave + k }; if (Number.isFinite(n.octave)) out.octave = n.octave + k; if (Number.isFinite(n.midi)) out.midi = n.midi + 12 * k; if (Number.isFinite(n.idx)) out.idx = n.idx + 7 * k; return out;
}
/** เลื่อนโน้ตเดียวทีละ ±12 จน minMidi <= midi <= maxMidi */
export function fitNoteToRange(note, minMidi = hw.min, maxMidi = hw.max) {
  const m = midiOf(note), up = Math.ceil((minMidi - m) / 12), down = Math.floor((maxMidi - m) / 12); if (up > down) return moved(note, Math.abs(m + 12 * up - maxMidi) <= Math.abs(m + 12 * down - minMidi) ? up : down); return moved(note, clamp(0, up, down)); // ช่วงแคบกว่าอ็อกเทฟ: เอาตัวที่ใกล้สุด
}
/** จำนวนอ็อกเทฟที่น้อยที่สุดที่เลื่อนทั้งชุดแล้วอยู่ในช่วง คืน null ถ้าชุดกว้างเกินช่วง */
export function octavesToFit(notes, minMidi = hw.min, maxMidi = hw.max) { if (!notes.length) return 0; const m = notes.map(midiOf), up = Math.ceil((minMidi - Math.min(...m)) / 12), down = Math.floor((maxMidi - Math.max(...m)) / 12); return up > down ? null : clamp(0, up, down); }
/** เลื่อนทั้งคอร์ด อาร์เปจโจ สเกล หรือขั้นคู่ไปพร้อมกันก่อน รูปคอร์ดและการพลิกกลับจึงคงเดิม พับทีละตัวเฉพาะเมื่อชุดกว้างเกินคีย์จริง */
export function fitSequenceToRange(notes, minMidi = hw.min, maxMidi = hw.max) {
  const k = octavesToFit(notes, minMidi, maxMidi); if (k === 0) return notes; if (k !== null) return notes.map(n => moved(n, k));
  const m = notes.map(midiOf), centre = Math.round(((minMidi + maxMidi) / 2 - (Math.min(...m) + Math.max(...m)) / 2) / 12); return notes.map(n => fitNoteToRange(moved(n, centre), minMidi, maxMidi));
}
/** เหมือนกัน แต่รับหลายกลุ่ม (เช่น มือซ้ายกับมือขวา หรือหลายขั้นของแบบฝึก) แล้วคืนโครงเดิม */
export function fitGroups(groups, minMidi = hw.min, maxMidi = hw.max) { const flat = groups.flat(), out = fitSequenceToRange(flat, minMidi, maxMidi); if (out === flat) return groups; let i = 0; return groups.map(g => g.map(() => out[i++])); }
export const fitVoicing = v => { const [lh, rh] = fitGroups([v.lh, v.rh]); return lh === v.lh && rh === v.rh ? v : { ...v, lh, rh }; };

/** ทั้งชุดคอร์ดเลื่อนเท่ากัน เส้นการนำเสียงจึงไม่กระโดด */
export const fitVoicings = list => { const flat = list.flatMap(v => [v.lh, v.rh]), out = fitGroups(flat); return out === flat ? list : list.map((v, i) => ({ ...v, lh: out[2 * i], rh: out[2 * i + 1] })); };

/* ================= สถิติที่ขึ้นกับน้ำหนักคีย์: แยกตามเครื่อง ================= */
/** HOME ใช้ช่องเดิมของ progressStore.technique ส่วนเครื่องอื่นมีชุดของตัวเอง คีย์เบาจึงไม่ปนกับคีย์ถ่วงน้ำหนัก */
export function velocityStats(technique, id = hw.id) { if (id === 'home') return technique; const all = (technique.byProfile ??= {}), x = (all[id] ??= {}); for (const k of ['evenness', 'hanon', 'bestBpm', 'ladder']) x[k] ??= {}; return x; }

/* ================= จำและสลับโปรไฟล์ ================= */
const snapshot = () => { const s = store.settings, out = { span: s.keyboard.span }; for (const k of LIVE) out[k] = structuredClone(s[k]); for (const k of GEAR) out[k] = structuredClone(s.hardware[k]); return out; };
const remember = () => { store.data.profiles[hw.id] = { ...store.data.profiles[hw.id], ...snapshot() }; store.save(); };
const fixed = id => { const { keyPreset, minMidi, maxMidi } = PROFILE_DEFAULTS[id]; return { keyPreset, minMidi, maxMidi }; }; // ช่วงคีย์ของสองเครื่องนี้เปลี่ยนไม่ได้
function migrate() { // ข้อมูลเดิมที่ยังไม่มีโปรไฟล์: ค่าที่ตั้งไว้ทั้งหมดกลายเป็นของ HOME 88
  const all = (store.data.profiles ??= {}); for (const id of Object.keys(PROFILE_DEFAULTS)) { const saved = all[id] || {}; all[id] = mergeDefaults(PROFILE_DEFAULTS[id], saved); all[id].ccMap = structuredClone(saved.ccMap || {}); if (id !== 'custom') Object.assign(all[id], fixed(id)); }
  if (hw.id !== 'custom') Object.assign(gear(), fixed(hw.id)); all[hw.id] = { ...all[hw.id], ...snapshot() };
}
migrate(); bus.on('settings', ({ path }) => { if (path === '*') migrate(); else if (/^settings\.(hardware|velocityCurve|latencyOffsetMs|masterVolume|midiSound|midiDevice|invertPedals|keyboard\.span)/.test(path)) remember(); });
export function switchProfile(id) {
  if (!(id in PROFILES) || id === hw.id) return false; remember(); panic(); input.resetPedals(); const p = structuredClone(store.data.profiles[id]), s = store.settings; for (const k of LIVE) s[k] = p[k]; s.keyboard.span = p.span; for (const k of GEAR) s.hardware[k] = p[k]; s.hardware.profile = id; learning = null;
  store.flush(); bus.emit('settings', { path: '*' }); if (midi.status === 'connected' || midi.status === 'waiting') midi.connect(); return true;
}
const setGear = (k, v) => store.set(`settings.hardware.${k}`, v);
function setShift(octaves) { input.releaseSource('midi'); setGear('octaveShift', clamp(octaves, -5, 5)); } // ปล่อยคีย์ที่ค้างก่อน เลขโน้ตตอนปล่อยจะได้ตรงกับตอนกด
function setRange(preset, lo = hw.min, hi = hw.max) { const [, a, b] = KEY_PRESETS[preset], min = clamp(a ?? lo, 21, 48), max = clamp(Math.max(b ?? hi, min + 36), 72, 108); panic(); Object.assign(gear(), { keyPreset: preset, minMidi: min, maxMidi: isWhite(max) ? max : max + 1 }); remember(); bus.emit('settings', { path: '*' }); }

/* ================= ด่านรับ MIDI: จอตรวจ ปุ่มที่จับคู่ และสัญญาณที่ไม่ต้องการ ================= */
export const ACTIONS = { volume: 'ระดับเสียง', bpm: 'ความเร็ว', play: 'เล่น / หยุด', sustain: 'ซัสเทน', panic: 'หยุดทุกเสียง' }, KNOBS = new Set(['volume', 'bpm']);
let learning = null, hooks = {}, last = { note: null, velocity: 0, cc64: 0, cc1: 0, text: '' }, watcher = null; const levels = new Map(); let modDown = false;
const controlName = c => (c.type === 'cc' ? `ปุ่ม CC${c.num}` : `แพด ${c.num}`) + (c.ch ? ` ช่อง ${c.ch + 1}` : '');
function trigger(action, value, rising) {
  if (action === 'volume') { const v = Math.round((value / 127) * 20) / 20; if (v !== store.settings.masterVolume) store.set('settings.masterVolume', v); } else if (action === 'bpm') hooks.bpm?.(40 + (value / 127) * 140); else if (action === 'sustain') input.setPedal('sustain', value >= 64 || (rising && value > 0) ? 127 : 0, 'control'); else if (rising) { if (action === 'panic') panic(); else hooks.play?.(); }
}
function learn(type, ch, num, value) { // รับ CC เมื่อขยับจริง และรับแพดที่ไม่ใช่คีย์เปียโน
  if (type === 'note') { if (ch !== 9 && inRange(num + 12 * gear().octaveShift)) { learning.hint = 'นั่นคือคีย์เปียโน ใช้ปุ่มหมุนหรือแพดแทน'; watcher?.(); return true; } } else { if (num >= 120) return true; const first = (learning.seen ??= new Map()); if (!first.has(num)) first.set(num, value); if (Math.abs(value - first.get(num)) < 8 && value < 64) return true; }
  const map = structuredClone(gear().ccMap); for (const [k, c] of Object.entries(map)) if (c.type === type && c.num === num && c.ch === ch) delete map[k]; map[learning.action] = { type, ch, num }; levels.set(`${type}${ch}.${num}`, value); learning = null; setGear('ccMap', map); watcher?.(); return true;
}
midi.intercept = ([status, a, b = 0]) => {
  if (status >= 0xf0) return false; const kind = status & 0xf0, ch = status & 15, on = kind === 0x90 && b > 0, isNote = kind === 0x90 || kind === 0x80;
  if (isNote) { if (on) Object.assign(last, { note: a, velocity: b, text: `Note On ${a} แรง ${b}` }); else last.text = `Note Off ${a}`; } else if (kind === 0xb0) { if (a === 64) last.cc64 = b; if (a === 1) last.cc1 = b; last.text = `CC${a} = ${b}`; } else last.text = kind === 0xe0 ? 'Pitch Bend (ไม่ใช้)' : `ข้อความ ${kind.toString(16).toUpperCase()}`;
  if (wizard && on) { wizardPress(a); watcher?.(); return true; } if (learning && (on || kind === 0xb0)) return learn(on ? 'note' : 'cc', ch, a, b); watcher?.(isNote ? 'note' : 'cc');
  if (isNote || kind === 0xb0) { const type = isNote ? 'note' : 'cc', hit = Object.entries(gear().ccMap).find(([, c]) => c.type === type && c.num === a && c.ch === ch); if (hit) { const key = `${type}${ch}.${a}`, value = isNote ? (on ? b : 0) : b, was = levels.get(key) ?? 0; levels.set(key, value); const edge = isNote ? on : value >= 64 && was < 64; if (KNOBS.has(hit[0]) || hit[0] === 'sustain' || edge) trigger(hit[0], value, edge); return true; } }
  if (isNote) return ch === 9 && hw.id !== 'home'; // แพดกลองที่ยังไม่ได้จับคู่ ไม่นับเป็นคีย์เปียโน
  if (kind === 0xb0 && a === 1) { if (gear().modSustain) { const down = modDown ? b >= 58 : b >= 64; if (down !== modDown) { modDown = down; input.setPedal('sustain', down ? 127 : 0, 'control'); } } return true; }
  return kind === 0xe0 || (kind === 0xb0 && [64, 66, 67].includes(a) && hw.noPedal); // แจ็กเพดัลที่ไม่ได้เสียบมักส่งค่าลอยมาเอง
};

/* ================= ตัวช่วยเทียบอ็อกเทฟ: แตะคีย์ขาวซ้ายสุด ================= */
let wizard = null;
/** เทียบโน้ตที่ได้จากคีย์ซ้ายสุดกับที่ควรเป็น: octaves = คีย์บอร์ดเลื่อนไปกี่อ็อกเทฟ */
export function readLeftmost(note, expected) { const d = note - expected; return { note, expected, octaves: d / 12, exact: d === 0, shifted: d !== 0 && d % 12 === 0 }; }
function wizardPress(note) { wizard = null; result = readLeftmost(note, hw.min); if (result.exact && gear().octaveShift) setShift(0); }
let result = null;

/* ================= แถบบน: ปุ่มโปรไฟล์ ================= */
const STYLE = `
.hw-pill{display:flex;flex:none;border-radius:8px;overflow:hidden;background:var(--raised)}.hw-pill button{border-radius:0;font-weight:700;letter-spacing:.02em}.hw-pill .hw-more{min-width:44px;padding:0;display:grid;place-items:center;border-left:1px solid var(--bg)}.hw-pill[data-id=dorm] .hw-switch{background:var(--left);color:var(--on-color)}.hw-pill[data-id=custom] .hw-switch{background:var(--warn);color:var(--on-color)}
.hud-tools{gap:4px!important;flex:0 1 auto!important;min-width:0}.hud-tools>button{padding-inline:9px}#tabs button{padding-inline:10px}#midi{flex:0 1 auto;min-width:84px}
.pb-hold{min-width:170px;border-radius:22px;font-weight:700;letter-spacing:.03em;background:var(--raised);touch-action:none}.pb-hold[aria-pressed=true]{background:var(--ok);color:var(--on-color)}
.hw-toast{position:fixed;left:50%;top:62px;transform:translateX(-50%);z-index:20;padding:9px 18px;border-radius:22px;background:var(--ink);color:var(--bg);font-weight:600;pointer-events:none;white-space:nowrap}
#hw-drawer{margin:0 0 0 auto;width:min(500px,100vw);height:100dvh;max-height:none;border:0;padding:0 18px 24px;background:var(--panel);color:var(--ink);overflow-y:auto;overscroll-behavior:contain}#hw-drawer::backdrop{background:#0009}#hw-drawer header{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;padding:12px 0 8px;background:var(--panel)}#hw-drawer h2{font-size:22px}#hw-drawer h3{font-size:17px;margin:20px 0 6px}#hw-drawer p{color:var(--muted);font-size:15px}
.hw-seg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.hw-seg button{min-height:54px;font-weight:700}.hw-seg small{display:block;font-weight:400;font-size:12px;opacity:.8}.hw-voices{display:grid;grid-template-columns:1fr 1fr;gap:6px}.hw-voices button{text-align:left;padding:8px 12px;line-height:1.3}.hw-voices small{display:block;font-size:13px;font-weight:400;opacity:.8}
.hw-live{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;align-items:center;padding:10px 14px;border-radius:10px;background:var(--raised);font-variant-numeric:tabular-nums}.hw-live .big{font-size:34px;font-weight:700;line-height:1.1;min-width:2.6ch;grid-row:span 2}.hw-live .bar{padding:0;display:block;height:12px;border-radius:6px;background:var(--panel);overflow:hidden}.hw-live .bar i{display:block;height:100%;background:var(--ok);transform:scaleX(0);transform-origin:left}.hw-live span{font-size:14px;color:var(--muted)}.hw-live span b{color:var(--ink)}.hw-live .wide{grid-column:1/-1}
.hw-alert{margin-top:8px;padding:10px 14px;border-radius:10px;background:var(--raised);border-left:5px solid var(--muted)}.hw-alert.warn{border-color:var(--warn)}.hw-alert.ok{border-color:var(--ok)}.hw-alert p{color:var(--ink)!important}.hw-alert button{margin-top:8px;background:var(--panel)}
#hw-drawer .hw-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:52px;border-top:1px solid var(--raised)}.hw-row small{display:block;color:var(--muted);font-size:13px}.hw-row input[type=range]{width:44%}.hw-row select{max-width:58%}.hw-row .bind{display:flex;gap:6px;align-items:center}.hw-row .bind em{font-style:normal;color:var(--muted);font-size:14px;text-align:right}.hw-row .wait{background:var(--warn);color:var(--on-color)}
@media (min-width:1101px){#hud{display:grid;grid-template-columns:auto minmax(0,1fr)}#hud .hud-tools{justify-self:end;max-width:100%}#metro-strip{grid-column:1/-1}}
@media (max-width:1100px){.hud-tools{gap:6px!important}}`;
let pill = null, drawer = null, toastTimer = 0;
function toast(text) { document.querySelector('.hw-toast')?.remove(); const t = document.createElement('div'); t.className = 'hw-toast'; t.setAttribute('role', 'status'); t.textContent = text; document.body.append(t); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 2600); }
const summary = () => `${hw.label} · ${nameOf(hw.min)}–${nameOf(hw.max)} · ${VOICES[gear().synthVoice][0]}${hw.noPedal ? ' · ไม่มีเพดัล' : ''}`;
function paintPill() { if (!pill) return; pill.dataset.id = hw.id; const b = pill.querySelector('.hw-switch'), other = hw.id === 'home' ? 'dorm' : 'home'; b.textContent = hw.label; b.title = b.ariaLabel = `ใช้ ${hw.label} อยู่ แตะเพื่อสลับเป็น ${PROFILES[other]}`; }
/** เรียกครั้งเดียวจาก app.js · actions = { bpm(v), play() } สำหรับปุ่มที่จับคู่ */
export function mountProfiles(hud, actions = {}) {
  hooks = actions; const style = document.createElement('style'); style.id = 'hw-style'; style.textContent = STYLE; document.head.append(style); pill = document.createElement('div'); pill.className = 'hw-pill'; pill.setAttribute('role', 'group'); pill.setAttribute('aria-label', 'โปรไฟล์เครื่องเล่น');
  pill.innerHTML = '<button type="button" class="hw-switch"></button><button type="button" class="hw-more" aria-label="ตั้งค่าโปรไฟล์และตรวจ MIDI"><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 5h7M14 5h3M3 10h2M9 10h8M3 15h9M16 15h1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/><circle cx="12" cy="5" r="2" fill="currentColor"/><circle cx="7" cy="10" r="2" fill="currentColor"/><circle cx="14" cy="15" r="2" fill="currentColor"/></svg></button>'; hud.querySelector('#midi').after(pill);
  drawer = document.createElement('dialog'); drawer.id = 'hw-drawer'; drawer.setAttribute('aria-label', 'โปรไฟล์เครื่องเล่น'); document.body.append(drawer);
  pill.querySelector('.hw-switch').onclick = e => { switchProfile(hw.id === 'home' ? 'dorm' : 'home'); toast(summary()); if (e.detail) e.currentTarget.blur(); }; pill.querySelector('.hw-more').onclick = e => { if (e.detail) e.currentTarget.blur(); openDrawer(); };
  drawer.onclick = e => { if (e.target === drawer) return drawer.close(); const b = e.target.closest('button'); if (b) press(b.dataset); }; drawer.oninput = e => slide(e.target); drawer.onchange = e => change(e.target); drawer.addEventListener('close', () => { watcher = wizard = learning = result = null; off.forEach(f => f()); off = []; });
  bus.on('settings', ({ path }) => { if (path === '*' || path.startsWith('settings.hardware')) paintPill(); }); paintPill();
}

/* ================= ลิ้นชักโปรไฟล์ ================= */
let off = []; const row = (label, control, hint = '') => `<label class="hw-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>${control}</label>`, toggle = (k, label, hint) => row(label, `<input type="checkbox" data-gear="${k}"${gear()[k] ? ' checked' : ''}>`, hint), choices = (list, value) => list.map(([v, t]) => `<option value="${v}"${String(v) === String(value) ? ' selected' : ''}>${t}</option>`).join(''), whites = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i).filter(isWhite).map(m => [m, `${nameOf(m)} (${m})`]);
function openDrawer() { if (drawer.open) return; paintDrawer(); drawer.showModal(); drawer.scrollTop = 0; watcher = () => live(); off = [bus.on('midi', () => live()), bus.on('settings', ({ path }) => { if (path === '*') { const at = drawer.scrollTop; paintDrawer(); drawer.scrollTop = at; } })]; live(); }
function paintDrawer() {
  const s = store.settings, g = gear(); drawer.innerHTML = `<header><h2>โปรไฟล์เครื่องเล่น</h2><button type="button" data-do="close">ปิด</button></header>
  <div class="hw-seg" role="group" aria-label="โปรไฟล์">${Object.entries(PROFILES).map(([id, n]) => { const p = store.data.profiles[id]; return `<button type="button" data-profile="${id}" aria-pressed="${id === hw.id}">${n}<small>${nameOf(p.minMidi)}–${nameOf(p.maxMidi)}</small></button>`; }).join('')}</div>
  ${hw.id === 'custom' ? `<h3>จำนวนคีย์</h3>${row('ขนาด', `<select data-range="preset">${choices(Object.entries(KEY_PRESETS).map(([k, [n]]) => [k, n]), g.keyPreset)}</select>`)}${g.keyPreset === 'manual' ? row('คีย์ซ้ายสุด', `<select data-range="min">${choices(whites(21, 48), g.minMidi)}</select>`) + row('คีย์ขวาสุด', `<select data-range="max">${choices(whites(Math.max(72, g.minMidi + 36), 108), g.maxMidi)}</select>`, 'ห่างจากซ้ายสุดอย่างน้อย 3 อ็อกเทฟ') : ''}` : ''}
  <h3>ตรวจ MIDI</h3><div class="hw-live"><b class="big" data-l="name">–</b><span><b data-l="port"></b></span><span class="bar"><i data-l="bar"></i></span><span class="wide">โน้ต <b data-l="num">–</b> · แรงกด <b data-l="vel">0</b> · CC64 <b data-l="cc64">0</b> · CC1 <b data-l="cc1">0</b></span><span class="wide">ข้อความล่าสุด <b data-l="text">–</b></span></div><div class="hw-wizard"></div>
  <h3>เสียง</h3><div class="hw-voices" role="group" aria-label="เสียง">${Object.entries(VOICES).map(([k, [n, d]]) => `<button type="button" data-voice="${k}" aria-pressed="${k === g.synthVoice}">${n}<small>${d}</small></button>`).join('')}</div>
  ${row('ระดับเสียง', `<input type="range" data-live="masterVolume" min="0" max="1" step="0.05" value="${s.masterVolume}">`)}${row('น้ำหนักนิ้ว', `<select data-live="velocityCurve">${choices([['tame', 'คีย์สปริงเบา: ลดเสียงพุ่ง'], ['soft', 'เบามือ: กดเบาก็ดัง'], ['linear', 'ตามจริง'], ['hard', 'หนักมือ: ต้องกดแรง']], s.velocityCurve)}</select>`)}${row('ชดเชยความหน่วงเสียง', `<input type="range" data-live="latencyOffsetMs" min="-50" max="400" step="5" value="${s.latencyOffsetMs}">`, `<output data-l="latency">${s.latencyOffsetMs} ms</output> หูฟังบลูทูธหน่วงมาก ใช้หูฟังสายดีกว่า`)}${row('แอปออกเสียงเมื่อกดคีย์', `<input type="checkbox" data-live="midiSound"${s.midiSound ? ' checked' : ''}>`, 'เปิดไว้ถ้าคีย์บอร์ดไม่มีลำโพง')}
  <h3>เพดัล</h3>${toggle('noPedalMode', 'ไม่มีเพดัล', 'ข้ามแบบฝึกเพดัล และแสดงปุ่ม HOLD SUST ที่แถบคีย์')}${toggle('autoSoftRelease', 'ปล่อยแล้วจางนุ่ม', 'เสียงจางช้าลงราว 180 ms ชดเชยการไม่มีเพดัล')}${toggle('modSustain', 'ล้อ Mod เป็นซัสเทน', 'ดันเกินครึ่ง = เหยียบ')}
  <h3>จับคู่ปุ่มบนคีย์บอร์ด</h3><p>แตะ "จับคู่" แล้วหมุนปุ่มหรือกดแพดที่ต้องการ</p><div class="hw-binds"></div>`; paintBinds(); paintWizard(); paintLive();
}
const L = k => drawer.querySelector(`[data-l=${k}]`);
function live() { if (!drawer.open) return; paintLive(); paintWizard(); paintBinds(); }
function paintLive() { if (!L('port')) return; const names = midi.active.map(x => x.name); L('port').textContent = midi.status === 'connected' ? `ต่อแล้ว (USB/BLE MIDI) · ${names.join(', ')}` : { unsupported: 'เบราว์เซอร์นี้ไม่รองรับ MIDI', denied: 'ยังไม่ได้อนุญาต MIDI' }[midi.status] || 'ไม่พบเครื่อง'; const n = last.note; L('name').textContent = n === null ? '–' : nameOf(n); L('num').textContent = n === null ? '–' : gear().octaveShift ? `${n} → ${n + 12 * gear().octaveShift} (${nameOf(n + 12 * gear().octaveShift)})` : n; L('vel').textContent = last.velocity; L('bar').style.transform = `scaleX(${last.velocity / 127})`; L('cc64').textContent = last.cc64; L('cc1').textContent = last.cc1; L('text').textContent = last.text || '–'; }
function paintWizard() {
  const box = drawer.querySelector('.hw-wizard'); if (!box) return; const shift = gear().octaveShift, want = nameOf(hw.min), octaves = n => `${Math.abs(n)} อ็อกเทฟ`; let html;
  if (wizard) html = `<div class="hw-alert"><p>กดคีย์ขาวซ้ายสุดของคีย์บอร์ดหนึ่งครั้ง ควรได้ ${want}</p><button type="button" data-do="cancel">ยกเลิก</button></div>`;
  else if (result?.shifted) { const up = result.octaves > 0, on = shift === -result.octaves; html = `<div class="hw-alert ${on ? 'ok' : 'warn'}"><p>คีย์ซ้ายสุดส่ง ${nameOf(result.note)} (${result.note}) แทน ${want} (${result.expected}): คีย์บอร์ดเลื่อน${up ? 'ขึ้น' : 'ลง'} ${octaves(result.octaves)}</p><button type="button" data-do="compensate" aria-pressed="${on}">${on ? 'ชดเชยในแอปแล้ว แตะเพื่อยกเลิก' : 'ชดเชยในแอปให้'}</button></div>`; }
  else if (result && !result.exact) html = `<div class="hw-alert warn"><p>ได้ ${nameOf(result.note)} (${result.note}) ซึ่งไม่ตรงกับ ${want} ทั้งอ็อกเทฟ อาจไม่ใช่คีย์ซ้ายสุด หรือปุ่ม Transpose เปิดอยู่ หรือเลือกจำนวนคีย์ไม่ตรง</p><button type="button" data-do="wizard">ลองใหม่</button></div>`;
  else if (result) html = `<div class="hw-alert ok"><p>ตรงแล้ว คีย์ซ้ายสุดคือ ${want} (${result.note})</p></div>`;
  else html = `${shift ? `<div class="hw-alert ok"><p>กำลังชดเชย ${shift > 0 ? '+' : '−'}${octaves(shift)}</p><button type="button" data-do="unshift">เลิกชดเชย</button></div>` : ''}<div class="bar"><button type="button" data-do="wizard">เทียบอ็อกเทฟ: แตะคีย์ซ้ายสุด</button></div>`;
  if (box.innerHTML !== html) box.innerHTML = html;
}
function paintBinds() { const box = drawer.querySelector('.hw-binds'); if (!box) return; const map = gear().ccMap, html = Object.entries(ACTIONS).map(([k, n]) => `<div class="hw-row"><span>${n}</span><span class="bind">${learning?.action === k ? `<em>${learning.hint || (KNOBS.has(k) ? 'หมุนปุ่มบนคีย์บอร์ด' : 'กดปุ่มหรือแพด')}</em><button type="button" class="wait" data-do="stop">ยกเลิก</button>` : `<em>${map[k] ? controlName(map[k]) : 'ยังไม่ได้จับคู่'}</em>${map[k] ? `<button type="button" data-clear="${k}">ล้าง</button>` : ''}<button type="button" data-learn="${k}">จับคู่</button>`}</span></div>`).join(''); if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; } }
function press(d) {
  if (d.do === 'close') return drawer.close(); if (d.profile) { wizard = learning = result = null; switchProfile(d.profile); return; }
  if (d.voice) { setGear('synthVoice', d.voice); drawer.querySelectorAll('[data-voice]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.voice === d.voice))); if (d.voice !== 'silent') { audio.unlock(); [60, 64, 67].forEach((m, i) => audio.playNote(m, { when: audio.now() + 0.05 + i * 0.16, duration: 0.9 - i * 0.16, velocity: 78 })); } return; }
  if (d.do === 'wizard') { learning = result = null; wizard = { at: performance.now() }; } if (d.do === 'cancel') wizard = null; if (d.do === 'unshift') { setShift(0); result = null; } if (d.do === 'compensate') setShift(gear().octaveShift === -result.octaves ? 0 : -result.octaves);
  if (d.learn) { wizard = null; learning = { action: d.learn }; } if (d.do === 'stop') learning = null; if (d.clear) { const map = structuredClone(gear().ccMap); delete map[d.clear]; setGear('ccMap', map); } live();
}
function slide(t) { if (t.type !== 'range') return; store.set(`settings.${t.dataset.live}`, Number(t.value)); if (t.dataset.live === 'latencyOffsetMs') L('latency').textContent = `${t.value} ms`; }
function change(t) {
  const { live: k, gear: g, range: r } = t.dataset; if (r === 'preset') return setRange(t.value); if (r === 'min') return setRange('manual', Number(t.value), Math.max(hw.max, Number(t.value) + 36)); if (r === 'max') return setRange('manual', hw.min, Number(t.value));
  if (k && t.type !== 'range') store.set(`settings.${k}`, t.type === 'checkbox' ? t.checked : t.value); if (g) { if (g !== 'autoSoftRelease') input.resetPedals(); modDown = false; setGear(g, t.checked); if (g === 'noPedalMode') bus.emit('settings', { path: '*' }); }
}
