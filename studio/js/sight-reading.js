// sight-reading.js — แท็บ 1: อ่านโน้ต ตัวหยุด เลขนิ้ว และการค้างแล้วปล่อย
// ใช้เครื่องมือเดิมทั้งหมด: core (เสียง เวลา MIDI ข้อมูล) theory-core (สะกดเสียง) svg-engraver (วาดโน้ต) piano-bar (คีย์)
import { bus, store, audio, scheduler, heldMidis, midi as midiPort } from './core.js';
import {
  KEYS, LETTERS, keyAlter, makePitch, parsePitch, midiNumber, diatonicIndex, pitchClass, pitchName, noteName, prettyName,
  spellMidi, intervalBetween, diatonicChords, parseChord, chordPitches, figuredBass, fingering
} from './theory-core.js';
import { engrave, staffY } from './svg-engraver.js';
import { hw, inRange, fitSequenceToRange } from './hardware-profiles.js';

/* ================= ค่าคงที่ ================= */
const TAB = 'sight-reading', BARS = 8, CORE = 12, NEAR = 15, CLEFS = ['treble', 'bass'];
const FLOW = 4, VANISH = 5; // เลขโหมดที่เล่นตามจังหวะ
const MODES = ['จุดหลัก', 'ระยะห่าง', 'คอร์ด', 'สองมือ', 'ตามจังหวะ', 'อ่านล่วงหน้า'];
const KEY_PATH = ['C', 'G', 'F', 'D', 'Bb', 'A', 'Eb', 'E', 'Ab', 'B', 'Db', 'F#', 'Gb', 'C#', 'Cb'];
const steps = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => (a < b ? a + i : a - i));
// ลำดับปลดล็อก (เลข = ตำแหน่งบนบรรทัด C4 = 28): จุดหลักก่อน แล้วขยายไปตัวติดกัน, 15 ตัวแรกไม่เกิน 2 เส้นน้อย
const ORDER = {
  treble: [28, 32, 35, 33, 31, 34, 30, 29, 36, 37, 38, 39, 40, 41, ...steps(42, 56)],
  bass: [24, 21, 23, 25, 22, 26, 20, 27, 19, 18, 28, 17, 16, 15, ...steps(14, 5)]
};
const START = { treble: 3, bass: 2 }, STAFF_RANGE = { treble: [28, 41], bass: [15, 28] };
const DEFAULT_PREFS = {
  range: 'progressive', unlockMs: 1500, chromatic: false, allKeys: false, fingers: true, keyGuide: 'hint', holdGuide: true, waitHold: false,
  windowMs: 100, chordSet: 'all', figured: true, rhythm: '1', flowHands: 'alternate', ahead: 5, lead: 0, blind: false
};
const CHORD_KINDS = { b0: ['triad', 0], b1: ['triad', 1], b2: ['triad', 2], s0: ['seventh', 0], s1: ['seventh', 1], s2: ['seventh', 2], s3: ['seventh', 3] };
const PATTERNS = { alb: ['อัลแบร์ตีเบส', [[0], [2], [1], [2]], [5, 1, 3, 1]], fif: ['คู่ 5 เปิด', [[0, 2]], [5, 1]], arp: ['ไล่ทีละตัว', [[0], [1], [2], [3]], [5, 3, 2, 1]] };
const SONG = [['D', 'D3 F#3 A3 D4'], ['Bm', 'B2 D3 F#3 B3'], ['Em', 'E3 G3 B3 E4'], ['A', 'E3 A3 C#4 E4']];
// w h q e = ตัวกลม ขาว ดำ เขบ็ต · H Q E = ตัวหยุดของค่านั้น · จุด = ประจุด
const RHYTHMS = {
  1: ['q q q q', 'h q q', 'q q h', 'h h', 'q Q q q', 'q q q Q', 'h H', 'q q H', 'Q q q q'],
  2: ['e e q q q', 'q e e q q', 'q e e h', 'e E q q q', 'q E e q q', 'q. e q q', 'q. e h', 'e e e e h', 'q Q e e q', 'E e q h', 'h E e q', 'q q H']
};
const VALUES = { w: [1, 4], h: [2, 2], q: [4, 1], e: [8, 0.5] };
const GRADES = { green: 'ไวและแม่น (ต่ำกว่า 1.2 วิ)', yellow: 'กำลังดีขึ้น (1.2–2.5 วิ)', red: 'ต้องซ้อม (ช้าหรือผิดบ่อย)', new: 'ยังไม่มีข้อมูล', locked: 'ยังไม่ปลดล็อก' };

/* ================= ตัวช่วย ================= */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const pickOne = a => a[Math.floor(Math.random() * a.length)], pretty = p => prettyName(p) + p.octave;
const handOf = clef => (clef === 'treble' ? 'RH' : 'LH'), handName = clef => (clef === 'treble' ? 'มือขวา' : 'มือซ้าย'), handClass = clef => (clef === 'treble' ? 'rh' : 'lh');
const isBlack = m => [1, 3, 6, 8, 10].includes(m % 12), seconds = ms => (ms / 1000).toFixed(1);
function weighted(items, weights) { let t = Math.random() * weights.reduce((a, b) => a + b, 0); for (let i = 0; i < items.length; i++) if ((t -= weights[i]) <= 0) return items[i]; return items[items.length - 1]; }

/* ---------- โน้ต = { clef, idx, pitch, midi, finger } ---------- */
function note(clef, pitch, finger = null) { return { clef, pitch, idx: diatonicIndex(pitch), midi: midiNumber(pitch), finger }; }
const noteAt = (clef, idx, key = D.key) => { const letter = LETTERS[idx % 7]; return note(clef, makePitch(letter, keyAlter(key, letter), Math.floor(idx / 7))); };
const playable = n => inRange(n.midi), noteId = n => `${n.clef}:${pitchName(n.pitch)}`;
const fromId = id => { const [clef, name] = id.split(':'); return note(clef, parsePitch(name)); };
const onLedger = n => (n.clef === 'treble' ? n.idx <= 28 || n.idx >= 40 : n.idx <= 16 || n.idx >= 28);
function transposeNote(n, from, to) { // เลื่อนทั้งวลีตามโน้ตหลักของคีย์ รักษาเสียงนอกคีย์ไว้
  let shift = LETTERS.indexOf(to[0]) - LETTERS.indexOf(from[0]); if (shift > 3) shift -= 7; if (shift < -3) shift += 7; const idx = n.idx + shift, letter = LETTERS[((idx % 7) + 7) % 7], off = n.pitch.alter - keyAlter(from, n.pitch.letter);
  return note(n.clef, makePitch(letter, keyAlter(to, letter) + off, Math.floor(idx / 7)), n.finger);
}

/* ---------- เลขนิ้ว: เลือกทางเดินนิ้วที่ยืดน้อยที่สุดทั้งวลี ---------- */
const SPANS = { 12: [-5, -3, 1, 5, 8, 10], 13: [-4, -2, 3, 7, 10, 12], 14: [-3, -1, 5, 9, 12, 14], 15: [-1, 1, 7, 10, 13, 15], 23: [1, 1, 1, 2, 3, 5], 24: [1, 1, 3, 4, 5, 7], 25: [2, 2, 5, 6, 8, 10], 34: [1, 1, 1, 2, 2, 4], 35: [1, 1, 3, 4, 5, 7], 45: [1, 1, 1, 2, 3, 5] };
function moveCost(a, b, distance) { // ระยะเป็นครึ่งเสียงในมุมของมือขวา
  if (a === b) return distance ? 4 + Math.min(8, Math.abs(distance) * 0.7) : 0; if (!distance) return 3; const [f, g, d] = a < b ? [a, b, distance] : [b, a, -distance], [minP, minC, minR, maxR, maxC, maxP] = SPANS[`${f}${g}`], unit = f === 1 ? 1 : 2;
  return Math.max(0, d - maxR) * unit + Math.max(0, minR - d) * unit + 2 * Math.max(0, d - maxC) + 2 * Math.max(0, minC - d) + (d < 0 ? 2.5 : 0) + (d > maxP || d < minP ? 10 : 0); // d < 0 = ลอดนิ้วโป้ง
}
const fingerCost = (f, m) => (isBlack(m) && f === 1 ? 1.5 : isBlack(m) && f === 5 ? 0.7 : 0) + (f === 4 ? 0.3 : 0);
function assignMelodyFingers(notes, gaps = []) { // gaps[i] = มีตัวหยุดก่อนโน้ต i จึงย้ายมือได้ง่าย
  if (!notes.length) return; const side = notes[0].clef === 'treble' ? 1 : -1, F5 = [1, 2, 3, 4, 5]; let row = F5.map(f => ({ cost: fingerCost(f, notes[0].midi) + Math.abs(f - 3) * 0.05, path: [f] }));
  for (let i = 1; i < notes.length; i++) { const d = side * (notes[i].midi - notes[i - 1].midi); row = F5.map(f => { const best = row.map((r, k) => ({ r, cost: r.cost + moveCost(k + 1, f, d) * (gaps[i] ? 0.4 : 1) })).sort((a, b) => a.cost - b.cost)[0]; return { cost: best.cost + fingerCost(f, notes[i].midi), path: [...best.r.path, f] }; }); }
  row.sort((a, b) => a.cost - b.cost)[0].path.forEach((f, i) => { notes[i].finger = f; });
}
function assignPairFingers(low, high) { // สองเสียงพร้อมกันในมือเดียว
  const options = []; for (let a = 1; a <= 4; a++) for (let b = a + 1; b <= 5; b++) options.push({ a, b, cost: moveCost(a, b, high.midi - low.midi) + (low.clef === 'treble' ? fingerCost(a, low.midi) + fingerCost(b, high.midi) : fingerCost(b, low.midi) + fingerCost(a, high.midi)) }); const { a, b } = options.sort((x, y) => x.cost - y.cost)[0]; [low.finger, high.finger] = low.clef === 'treble' ? [a, b] : [b, a];
}
const blockFinger = n => { n.finger = n.clef === 'treble' ? ((((n.idx - 28) % 5) + 5) % 5) + 1 : ((((28 - n.idx) % 5) + 5) % 5) + 1; return n; }; // ตำแหน่งมือ 5 คีย์ นับจาก C กลาง

/* ================= สถานะ ================= */
let D, P, host, piano, el = {}, off = [], ses, last, Q = null, F = null, drill = null, panel = null, timer = 0, songTurn = 0, homeKey = null, lastLog = 0;
const newSession = () => ({ streak: 0, ok: 0, n: 0, ms: [], dt: [] });
function bind() { // ผูกกับที่เก็บกลาง และเติมช่องที่แท็บนี้ใช้เพิ่ม
  D = store.data.sightReading; P = D.prefs = { ...DEFAULT_PREFS, ...(D.prefs || {}) }; if (!(D.key in KEYS)) D.key = 'C'; D.queue ??= []; D.keyStats ??= {}; D.release ??= { n: 0, ok: 0, early: 0, late: 0 }; D.mode = clamp(Math.trunc(D.mode) || 0, 0, 5);
  D.turn ??= Math.max(0, ...[...Object.values(D.notes), ...Object.values(D.drills)].map(x => (x.due || 0) - (x.interval || 0))); D.keysOpen = clamp(Math.max(D.keysOpen || 1, KEY_PATH.indexOf(D.key) + 1), 1, 15); for (const c of CLEFS) D.unlocked[c] = clamp(D.unlocked[c] || START[c], START[c], ORDER[c].length);
}
const touch = () => { D.source = 'studio'; store.save(); }; // จากนี้ไม่ดึงสถิติจากแอปรุ่นก่อนมาทับอีก

/* ================= ทบทวนแบบเว้นระยะ ================= */
const tableOf = id => (/^(treble|bass):/.test(id) ? D.notes : D.drills);
function stat(id) { const x = tableOf(id)[id]; if (!x?.recent?.length) return null; return { n: x.n, acc: mean(x.recent), ms: x.ms?.length ? mean(x.ms) : null }; }
function learn(id, ok, ms = null) { // ms = null เมื่อเล่นตามจังหวะ (ไม่ใช่เวลาคิด)
  const x = (tableOf(id)[id] ??= { n: 0, recent: [], ms: [], due: 0, interval: 0 }); x.n++; x.recent.push(ok ? 1 : 0); if (x.recent.length > 10) x.recent.shift(); if (ms) { x.ms.push(Math.max(1, Math.round(ms))); if (x.ms.length > 8) x.ms.shift(); }
  if (ok && ms && ms < 1200) x.interval = Math.min(40, (x.interval || 2) * 2); else if (ok && (!ms || ms <= 2200)) x.interval = 3; else { x.interval = 0; if (!D.queue.some(q => q.id === id)) D.queue.push({ id, at: D.turn + 3 }); if (D.queue.length > 30) D.queue.shift(); } x.due = D.turn + x.interval;
}
function weightOf(id) { const s = stat(id); if (!s) return 3; return (tableOf(id)[id].due <= D.turn ? 1.2 : 0.3) * (1 + 2 * (1 - s.acc) + clamp(((s.ms || 1200) - 1200) / 900, 0, 1.5)); }
function choose(ids, avoid) { // คิวแก้ตัวมาก่อน จากนั้นสุ่มถ่วงน้ำหนักตามความอ่อน
  const list = [...new Set(ids)], pool = list.length > 1 ? list.filter(id => id !== avoid) : list, i = D.queue.findIndex(q => q.at <= D.turn && pool.includes(q.id)); if (i >= 0) return D.queue.splice(i, 1)[0].id; return weighted(pool, pool.map(weightOf));
}
function gradeOf(id) { const s = stat(id); if (!s) return 'new'; if (s.acc < 0.75 || s.ms > 2500) return 'red'; return s.acc >= 0.9 && s.ms && s.ms < 1200 ? 'green' : 'yellow'; }

/* ---------- ชุดโน้ตที่เปิด และการปลดล็อก ---------- */
const activeClefs = () => (D.hand === 'right' ? ['treble'] : D.hand === 'left' ? ['bass'] : CLEFS);
const openIndexes = clef => (P.range === 'progressive' ? ORDER[clef].slice(0, D.unlocked[clef]) : P.range === 'staff' ? ORDER[clef].slice(0, NEAR) : ORDER[clef]);
const poolOf = clef => openIndexes(clef).map(i => noteAt(clef, i)).filter(playable);
const coreGrades = () => CLEFS.flatMap(c => ORDER[c].slice(0, CORE).map(i => gradeOf(noteId(noteAt(c, i))))), mastered = () => coreGrades().filter(g => g === 'green').length;
function poolStat(clef) { const items = ORDER[clef].slice(0, D.unlocked[clef]).map(i => noteAt(clef, i)).filter(playable).map(n => D.notes[noteId(n)] || { recent: [], ms: [] }), r = items.flatMap(x => x.recent), t = items.flatMap(x => x.ms || []); return { ready: items.every(x => (x.ms || []).length >= 3), acc: r.length ? mean(r) : 0, ms: t.length ? mean(t) : 0 }; }
function unlockNote(clef) {
  if (P.range !== 'progressive' || D.unlocked[clef] >= ORDER[clef].length) return null; const s = poolStat(clef), other = clef === 'treble' ? 'bass' : 'treble'; if (!s.ready || s.acc < 0.9 || !s.ms || s.ms >= P.unlockMs) return null;
  if (D.unlocked[clef] >= NEAR && D.unlocked[other] < CORE) return null; if (hw.limited && !playable(noteAt(clef, ORDER[clef][D.unlocked[clef]]))) return null; /* คีย์บอร์ดนี้ไม่มีคีย์นั้น */ return noteAt(clef, ORDER[clef][D.unlocked[clef]++]); // เกิน 2 เส้นน้อย: รอให้โน้ตหลักครบทั้งสองบรรทัด
}
const keyIsOpen = k => P.allKeys || KEY_PATH.indexOf(k) < D.keysOpen;
function trackKey(ok) { // คีย์ล่าสุดแม่น 90% ใน 40 ครั้ง = เปิดคีย์ถัดไป
  const s = (D.keyStats[D.key] ??= { recent: [] }); s.recent.push(ok ? 1 : 0); if (s.recent.length > 40) s.recent.shift(); if (D.keysOpen < 15 && D.key === KEY_PATH[D.keysOpen - 1] && s.recent.length >= 40 && mean(s.recent) >= 0.9) return KEY_PATH[D.keysOpen++]; return null;
}

/* ================= คู่ที่พลาด ================= */
function recordPair(a, b, ok, ms) {
  if (!a || !b || noteId(a) === noteId(b)) return; const t = ok && ms ? ms : undefined; store.recordTransition(noteId(a), noteId(b), ok, t);
  if (a.clef !== b.clef) store.recordTransition(`@clef:${a.clef}`, b.clef, ok, t); else { const size = Math.abs(b.idx - a.idx) + 1; if (size >= 4) store.recordTransition(`@leap:${b.idx > a.idx ? 'up' : 'down'}`, String(size), ok, t); } if (!onLedger(a) && onLedger(b)) store.recordTransition('@ledger:staff', 'ledger', ok, t);
}
function rankedMisses(category = false) { // พลาดบ่อยและพลาดหลายครั้งมาก่อน
  return Object.entries(store.data.transitions).filter(([k, x]) => (category ? k.startsWith('@') : /^(treble|bass):/.test(k) && k.split('>').every(id => playable(fromId(id)))) && x.n > x.ok).map(([k, x]) => { const cut = k.lastIndexOf('>'), miss = x.n - x.ok; return { id: k, from: k.slice(0, cut), to: k.slice(cut + 1), n: x.n, miss, score: (miss / (x.n + 2)) * Math.log2(1 + miss) }; }).sort((a, b) => b.score - a.score);
}
const pairLabel = t => { const a = fromId(t.from), b = fromId(t.to); return a.clef === b.clef ? `${pretty(a.pitch)} → ${pretty(b.pitch)} ${a.clef === 'treble' ? 'ขวา' : 'ซ้าย'}` : `${pretty(a.pitch)} ${a.clef === 'treble' ? 'ขวา' : 'ซ้าย'} → ${pretty(b.pitch)} ${b.clef === 'treble' ? 'ขวา' : 'ซ้าย'}`; };
const categoryLabel = t => (t.from.startsWith('@clef') ? (t.to === 'bass' ? 'สลับจากบรรทัดบนลงล่าง' : 'สลับจากบรรทัดล่างขึ้นบน') : t.from.startsWith('@ledger') ? 'กระโดดเข้าเส้นน้อย' : `กระโดด${t.from.endsWith('up') ? 'ขึ้น' : 'ลง'}คู่ ${t.to}`);

/* ================= สร้างโจทย์โหมด 1–4 ================= */
function chromatic(n, chance) { // เสียงนอกคีย์: เฉพาะเสียงที่ไม่ซ้ำกับโน้ตในคีย์
  if (!P.chromatic || Math.random() > chance) return n; const inKey = new Set(LETTERS.map(l => pitchClass(makePitch(l, keyAlter(D.key, l))))), base = keyAlter(D.key, n.pitch.letter);
  const list = [-1, 1].map(x => note(n.clef, makePitch(n.pitch.letter, base + x, n.pitch.octave), n.finger)).filter(x => Math.abs(x.pitch.alter) <= 2 && playable(x) && !inKey.has(pitchClass(x.pitch))); return list.length ? pickOne(list) : n;
}
const step = (...notes) => ({ notes, duration: P.waitHold ? pickOne([4, 2, 2, 1]) : 4 });
function makeNote() { const pool = activeClefs().flatMap(poolOf), id = choose(pool.map(noteId), last.srs), n = blockFinger(chromatic(pool.find(x => noteId(x) === id), 0.3)); last.srs = id; return { steps: [step(n)], srs: noteId(n), tag: s => pretty(s[0].notes[0].pitch), single: true }; }
function openSizes() { const good = z => ['u', 'd', 'h'].every(k => { const s = stat(`I${z}${k}`); return s && s.n >= 2 && s.acc >= 0.8; }); return [2, 3, ...(good(2) && good(3) ? [4, 5] : []), ...(good(2) && good(3) && good(4) && good(5) ? [6, 7, 8] : [])]; }
function makeInterval() {
  const id = (last.srs = choose(openSizes().flatMap(z => ['u', 'd', 'h'].map(k => `I${z}${k}`)), last.srs)), span = Number(id[1]) - 1, kind = id[2], clef = pickOne(activeClefs()), [lo, hi] = STAFF_RANGE[clef], a = kind === 'd' ? pickOne(steps(lo + span, hi)) : pickOne(steps(lo, hi - span)), x = noteAt(clef, a), y = noteAt(clef, kind === 'd' ? a - span : a + span);
  if (kind === 'h') assignPairFingers(x, y); else assignMelodyFingers([x, y]); const tag = s => { const [p, q] = s.flatMap(t => t.notes); return `คู่ ${span + 1}${{ u: ' ขึ้น', d: ' ลง', h: ' พร้อมกัน' }[kind]} (${intervalBetween(p.pitch, q.pitch).name})`; }; return { steps: kind === 'h' ? [step(x, y)] : [step(x), step(y)], srs: id, tag, anchor: x };
}
function placeChord(clef, symbol, inversion) { // เลือกช่วงเสียงที่อ่านง่ายบนบรรทัด
  const [lo, hi] = STAFF_RANGE[clef], fits = [1, 2, 3, 4, 5, 6].map(octave => chordPitches(parseChord(symbol), { octave, inversion })).filter(p => diatonicIndex(p[0]) >= lo - 1 && diatonicIndex(p.at(-1)) <= hi + 1); return fits.length ? pickOne(fits) : chordPitches(parseChord(symbol), { octave: clef === 'treble' ? 4 : 3, inversion });
}
function makeChord() {
  if (P.chordSet === 'song' && last.kind !== 'blind') { const i = songTurn++ % 4, notes = SONG[i][1].split(' ').map((t, k) => note('bass', parsePitch(t), [5, 3, 2, 1][k])); return { steps: notes.map(n => step(n)), srs: `S${i}`, tag: s => `${prettyName(s[i === 3 ? 1 : 0].notes[0].pitch)}${SONG[i][0].endsWith('m') ? 'm' : ''} · ไล่ทีละตัว` }; }
  const triadsReady = ['b0', 'b1', 'b2'].every(k => { const s = stat(`C${k}`); return s && s.n >= 3 && s.acc >= 0.8; }), left = D.hand !== 'right', set = P.chordSet === 'song' ? 'all' : P.chordSet, kinds = [...(set === 'all' || set === 'triads' || (set === 'patterns' && !left) ? ['b0', 'b1', 'b2'] : []), ...(set === 'sevenths' || (set === 'all' && triadsReady) ? ['s0', 's1', 's2', 's3'] : []), ...(left && (set === 'all' || set === 'patterns') ? ['alb', 'fif', 'arp'] : [])];
  const id = (last.srs = choose(kinds.map(k => `C${k}`), last.srs)), kind = id.slice(1);
  if (PATTERNS[kind]) { const [name, shape, fingers] = PATTERNS[kind], chord = pickOne(diatonicChords(D.key).filter(c => c.id !== 'dim')), triad = placeChord('bass', chord.symbol, 0), all = [...triad, { ...triad[0], octave: triad[0].octave + 1 }]; let k = 0; return { steps: shape.map(g => step(...g.map(i => note('bass', all[i], fingers[k++])))), srs: id, tag: s => `${prettyName(s[0].notes[0].pitch)}${chord.id === 'min' ? 'm' : ''} · ${name}` }; }
  const [type, inversion] = CHORD_KINDS[kind], clef = pickOne(activeClefs()), chord = pickOne(diatonicChords(D.key, 'major', { sevenths: type === 'seventh' }).filter(c => c.id !== 'dim')), suffix = chord.symbol.slice(noteName(chord.pitches[0]).length), size = type === 'triad' ? 3 : 4, fingers = fingering(handOf(clef), type, inversion), notes = placeChord(clef, chord.symbol, inversion).map((p, i) => note(clef, p, fingers[i])), fb = figuredBass(type, inversion);
  return { steps: [step(...notes)], srs: id, figures: fb.figures, tag: s => `${prettyName(s[0].notes[(size - inversion) % size].pitch)}${suffix.replace(/#/g, '♯').replace(/b/g, '♭')} · ${fb.label} ${fb.text}` };
}
function makeHands() {
  const tp = poolOf('treble'), bp = poolOf('bass'), t = blockFinger(tp.find(n => noteId(n) === choose(tp.map(noteId), last.treble && noteId(last.treble))) || pickOne(tp)), low = bp.filter(n => n.midi < t.midi), bassPool = low.length ? low : bp, b = blockFinger(bassPool.find(n => noteId(n) === choose(bassPool.map(noteId), last.bass && noteId(last.bass))) || pickOne(bassPool)), notes = [b, t];
  if (ses.streak >= 10) { const f = noteAt('bass', b.idx + 4); if (f.midi - b.midi === 7 && f.midi < t.midi) { b.finger = 5; f.finger = 1; notes.push(f); } } if (ses.streak >= 20) { const u = noteAt('treble', t.idx + 2); if (u.idx <= 42) { assignPairFingers(t, u); notes.push(u); } }
  return { steps: [step(...notes)], hands: true, tag: s => s[0].notes.map(n => pretty(n.pitch)).join(' + ') };
}
const MAKERS = [makeNote, makeInterval, makeChord, makeHands], blindReady = () => mastered() >= 8;
function makeQuestion() { // โจทย์ที่ยังล้นช่วงคีย์จริงจะเลื่อนทีละอ็อกเทฟทั้งมือ รูปและขั้นคู่คงเดิม
  const q = drawQuestion(), all = q.steps.flatMap(s => s.notes); if (all.every(playable)) return q; const map = new Map(); for (const c of CLEFS) { const mine = all.filter(n => n.clef === c), out = fitSequenceToRange(mine); mine.forEach((n, i) => map.set(n, out[i])); } return { ...q, steps: q.steps.map(s => ({ ...s, notes: s.notes.map(n => map.get(n)) })), ...(q.anchor ? { anchor: map.get(q.anchor) || q.anchor } : {}) };
}
function drawQuestion() {
  if (drill) { const t = drill.list[drill.i], a = blockFinger(fromId(t.from)), b = blockFinger(fromId(t.to)); if (a.clef === b.clef) assignMelodyFingers([a, b]); last.any = null; return { steps: [step(a), step(b)], srs: null, tag: () => pairLabel(t), pair: t }; }
  let kind = D.mode; last.kind = 'normal';
  if (P.blind && blindReady()) { const mix = 0.35 + 0.65 * clamp((mastered() - 8) / 12, 0, 1); if (Math.random() < 0.12) jumpKey(); if (Math.random() < mix) { kind = pickOne([0, 1, 2, ...(D.hand === 'both' ? [3] : [])]); last.kind = 'blind'; } } return MAKERS[kind]();
}
function jumpKey() { const open = KEY_PATH.filter(k => keyIsOpen(k) && k !== D.key); if (!open.length) return; homeKey ??= D.key; D.key = pickOne(open); el.key.value = D.key; piano.setKey(D.key); }

/* ================= วาดโจทย์ ================= */
const eventOf = (id, notes, duration, className) => ({ id, duration, className, pitches: notes.map(n => n.pitch), fingers: P.fingers ? notes.map(n => n.finger) : [] });
function questionModel() {
  const cross = new Set(Q.steps.flatMap(s => s.notes.map(n => n.clef))).size > 1 && Q.steps.length > 1, measure = {};
  for (const c of CLEFS) { const used = Q.steps.some(s => s.notes.some(n => n.clef === c)); measure[c] = !used ? [] : Q.steps.map((s, i) => { const list = s.notes.filter(n => n.clef === c).sort((a, b) => a.midi - b.midi), state = Q.done || i < Q.i ? 'ok' : i === Q.i ? handClass(c) : ''; return list.length ? eventOf(`${i}${c}`, list, s.duration, state) : { id: `r${i}${c}`, rest: true, duration: s.duration }; }); } return { key: D.key, measures: [measure], width: 200 + Math.abs(KEYS[D.key].fifths) * 10 + Q.steps.length * (cross ? 45 : 35), label: 'โน้ตที่ต้องเล่น' };
}
function mountPrompt() {
  el.stage.classList.remove('flow'); let svg = el.stage.querySelector('.sr-score'); if (!svg) { el.score.innerHTML = '<svg class="sr-score" role="img" preserveAspectRatio="xMidYMid meet"></svg>'; svg = el.score.firstElementChild; } const r = engrave(questionModel()); svg.innerHTML = r.svg; const top = Math.max(36, r.staffTop.treble), extra = Q.figures && P.figured ? 30 : 0, bottom = Math.max(62, r.height - r.staffTop.bass - 40) + extra; svg.setAttribute('viewBox', `0 ${r.staffTop.treble - top} ${r.width} ${top + r.staffTop.bass - r.staffTop.treble + 40 + bottom}`);
  if (extra) Q.figures.forEach((f, i) => svg.insertAdjacentHTML('beforeend', `<text class="sr-figure" x="${r.columns[0].x}" y="${r.height + 9 + i * 13}">${f}</text>`)); Q.view = { svg, r };
}
function drawHoldBar(svg, id, y, x1, x2) { svg.querySelector('.score').insertAdjacentHTML('afterbegin', `<g class="sr-track" data-track="${id}"><rect x="${x1}" y="${y - 3}" width="${Math.max(6, x2 - x1)}" height="6" rx="3"/><rect class="fill" x="${x1}" y="${y - 3}" width="${Math.max(6, x2 - x1)}" height="6" rx="3"/><path d="M${x2} ${y - 9}v18"/></g>`); }
const headOf = (svg, id) => { const e = svg.querySelector(`.ev[data-id="${id}"] ellipse`); return e ? { x: Number(e.getAttribute('cx')), y: Number(e.getAttribute('cy')) } : null; };

/* ---------- เครื่องหมายกันลืม: ห้องก่อนแปลงเสียงตัวเดียวกัน ห้องนี้กลับเป็นปกติ ---------- */
const accidentalCache = new Map();
function accidentalShape(alter) { // ยืมรูปจากตัววาดโน้ตเดิม ไม่สร้างสัญลักษณ์ซ้ำ
  if (accidentalCache.has(alter)) return accidentalCache.get(alter); const pitch = alter === 0 ? makePitch('F', 0, 5) : makePitch('C', alter, 5), svg = engrave({ key: alter === 0 ? 'G' : 'C', clefs: ['treble'], measures: [{ treble: [{ pitches: [pitch], duration: 4 }] }] }).svg, m = /<g class="ev[^>]*>.*?<path transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(0\.04 -0\.04\)" d="([^"]+)"/s.exec(svg);
  const shape = m ? { d: m[3], dy: Number(m[2]) - staffY(pitch, 'treble') } : null; accidentalCache.set(alter, shape); return shape;
}
function courtesyIds(events) { const out = []; for (const clef of CLEFS) { let before = new Map(); for (let bar = 0; bar < BARS; bar++) { const now = new Map(), seen = new Set(); for (const e of events.filter(x => x.clef === clef && x.bar === bar && !x.rest)) { const { letter, alter } = e.note.pitch, home = keyAlter(D.key, letter); if (!seen.has(e.note.idx) && alter === home && before.has(letter) && before.get(letter) !== home && !now.has(letter)) out.push(e); seen.add(e.note.idx); now.set(letter, alter); } before = now; } } return out; }
function drawCourtesy(svg, events) { for (const e of courtesyIds(events)) { const head = headOf(svg, e.id), s = accidentalShape(e.note.pitch.alter); if (!head || !s) continue; const x = head.x - 20, y = head.y; svg.querySelector(`.ev[data-id="${e.id}"]`).insertAdjacentHTML('beforeend', `<g class="sr-courtesy"><path transform="translate(${x - 3.5} ${y + s.dy * 0.8}) scale(0.032 -0.032)" d="${s.d}"/><path d="M${x - 5} ${y - 8}q-4 8 0 16M${x + 8} ${y - 8}q4 8 0 16" fill="none" stroke="currentColor" stroke-width="1.2"/></g>`); } }

/* ================= ค้างแล้วปล่อย: วงแหวนต่อหนึ่งนิ้ว + แถบบนโน้ต + แถบบนคีย์ ================= */
const holds = new Map(), RING = 100.5;
function startHold(n, ms, trackId) {
  endHold(n.midi); const h = { note: n, ms, at: performance.now(), chip: null, timer: 0, track: null }; holds.set(n.midi, h); if (!P.holdGuide) return; piano.startHold(n.midi, ms); const chip = document.createElement('span'); chip.className = `sr-hold ${handClass(n.clef)}`; chip.innerHTML = `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16"/><circle class="ring" cx="20" cy="20" r="16"/></svg><b>${n.finger || '·'}</b><em>${pretty(n.pitch)}</em>`; el.holds.append(chip); h.chip = chip;
  chip.querySelector('.ring').animate([{ strokeDashoffset: RING }, { strokeDashoffset: 0 }], { duration: Math.max(1, ms), fill: 'forwards' }); h.track = trackId !== undefined ? el.score.querySelector(`[data-track="${trackId}"]`) : null; if (h.track) { h.track.classList.add('active'); h.track.querySelector('.fill').animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: Math.max(1, ms), fill: 'forwards' }); }
  h.timer = setTimeout(() => { chip.classList.add('release'); chip.querySelector('em').textContent = 'ปล่อย'; }, ms); el.bottom.classList.add('holding');
}
function endHold(midi) { const h = holds.get(midi); if (!h) return null; clearTimeout(h.timer); h.chip?.remove(); h.track?.classList.remove('active'); holds.delete(midi); piano.cancelHold(midi); if (!holds.size) el.bottom.classList.remove('holding'); return h; }
const clearHolds = () => { for (const m of [...holds.keys()]) endHold(m); };

/* ================= แสดงผลและบันทึก ================= */
function say(text, tone = '') { el.say.textContent = text; el.say.className = `sr-say ${tone}`; }
function hud() {
  const flow = D.mode >= FLOW && !drill, list = flow ? ses.dt.map(Math.abs) : ses.ms; el.stats.innerHTML = `<span><b>${ses.streak}</b> ติดกัน</span><span><b>${list.length ? (flow ? `${Math.round(mean(list))} ms` : `${seconds(mean(list))} วิ`) : '–'}</b> ${flow ? 'คลาดจังหวะ' : 'เฉลี่ย'}</span><span><b>${ses.n ? Math.round((100 * ses.ok) / ses.n) : 0}%</b> แม่น</span><span><b>${mastered()}/24</b> คล่องแล้ว</span>`;
  const n = Math.min(5, rankedMisses().length); el.drill.disabled = !n && !drill; el.drill.textContent = drill ? 'เลิกฝึกคู่' : n ? `ฝึก ${n} คู่ที่พลาด` : 'ยังไม่มีคู่ที่พลาด';
}
function tally(ok, ms) { ses.n++; if (ok) { ses.ok++; ses.streak++; if (ms) { ses.ms.push(ms); if (ses.ms.length > 20) ses.ms.shift(); } } else ses.streak = 0; const now = performance.now(), gap = lastLog && now - lastLog < 15000 ? (now - lastLog) / 1000 : 0; lastLog = now; store.logPractice(TAB, { notes: 1, correct: ok ? 1 : 0, seconds: Math.round(gap * 10) / 10 }); touch(); }
function context() { // เครื่องมือเฉพาะโหมด มุมขวาล่าง
  if (drill) { el.context.innerHTML = `<span>ข้อ ${Math.min(drill.i + 1, drill.list.length)} จาก ${drill.list.length}</span>`; return; }
  if (D.mode >= FLOW) { const bpm = flowBpm(); el.context.innerHTML = `<label>ความเร็ว <input type="range" min="40" max="140" value="${bpm}"${F?.run ? ' disabled' : ''}><output>${F?.run ? Math.round(F.bpm) : bpm}</output></label><button type="button" class="sr-go">${F?.run ? 'หยุด' : 'เริ่ม'}</button>`; const r = el.context.querySelector('input'); r.oninput = () => { store.set('settings.bpm', Number(r.value)); el.context.querySelector('output').textContent = r.value; }; el.context.querySelector('.sr-go').onclick = e => { e.currentTarget.blur(); toggleFlow(); }; return; }
  if (P.blind && !blindReady()) { el.context.innerHTML = `<span>สลับสุ่มจะเริ่มเมื่อคล่อง 8 โน้ต (ตอนนี้ ${mastered()})</span>`; return; }
  if (D.mode === 0 && P.range === 'progressive') { el.context.innerHTML = activeClefs().map(c => { const s = poolStat(c); return `<span>${handName(c)} ${D.unlocked[c]} โน้ต ${Math.round(s.acc * 100)}%${s.ms ? ` ${seconds(s.ms)} วิ` : ''}</span>`; }).join(''); return; }
  if (D.mode === 2) { const sets = [['all', 'ทุกแบบ'], ['triads', 'คอร์ด 3 เสียง'], ['sevenths', 'คอร์ด 7'], ['patterns', 'รูปมือซ้าย'], ['song', 'D–Bm–Em–A']]; el.context.innerHTML = `<label>ชุดฝึก <select>${sets.map(([v, t]) => `<option value="${v}"${P.chordSet === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`; el.context.querySelector('select').onchange = e => { P.chordSet = e.target.value; e.target.blur(); touch(); setMode(2); }; return; } el.context.innerHTML = D.mode === 3 ? `<span>กดห่างกันได้ไม่เกิน ${P.windowMs} ms</span>` : '';
}
const flowBpm = () => clamp(store.settings.bpm, 40, 140);
function guideKeys(notes, state) { for (const n of notes) piano.mark(n.midi, state || (n.clef === 'treble' ? 'right' : 'left'), P.fingers ? n.finger : null); }
function aim(notes) { // ไม่มีสาย MIDI: เลื่อนคีย์บนจอหรือปุ่มคอมให้กดถึง
  if (midiPort.status === 'connected' || !notes.length) return; const m = notes.map(n => n.midi), lo = Math.min(...m), hi = Math.max(...m); piano.focusOn(m); if (store.settings.keyboard.span || !piano.host.classList.contains('hints')) return; const base = piano.qwertyBase(); if (lo < base || hi > base + 23) store.set('settings.keyboard.focus', clamp(Math.floor(lo / 12) * 12 + 12, 21, 108));
}

/* ================= โหมด 1–4: รอจนกดถูก ================= */
function nextQuestion() {
  clearTimeout(timer); clearHolds(); piano.clear(); D.turn++; const reach = piano.host.classList.contains('hints'); let q; for (let i = 0; i < 20; i++) { q = makeQuestion(); const m = q.steps.flatMap(s => s.notes.map(n => n.midi)); if (!reach || Math.max(...m) <= Math.floor(Math.min(...m) / 12) * 12 + 23) break; }
  Q = { ...q, i: 0, errs: 0, sync: 0, stepErrs: 0, missed: new Set(), got: new Map(), think: 0, phase: 'ask', done: false }; aim(Q.steps.flatMap(s => s.notes)); mountPrompt(); ask(); context(); Q.stepAt = performance.now();
}
function ask() {
  const s = Q.steps[Q.i], clefs = [...new Set(s.notes.map(n => n.clef))]; Q.stepErrs = 0; if (Q.anchor && Q.i === 0) guideKeys([Q.anchor]); if (P.keyGuide === 'always') guideKeys(s.notes);
  say(clefs.length > 1 ? 'สองมือพร้อมกัน' : `${handName(clefs[0])}${s.notes.length > 1 ? ' กดพร้อมกัน' : Q.steps.length > 1 ? ` ตัวที่ ${Q.i + 1} จาก ${Q.steps.length}` : ' กดคีย์ไหน?'}`);
}
function waitOn({ midi, time }) {
  if (!Q || Q.phase !== 'ask') return; const s = Q.steps[Q.i], target = s.notes.find(n => n.midi === midi); if (!target) return wrong(midi, s);
  Q.got.set(midi, time); piano.mark(midi, 'ok', P.fingers ? target.finger : null); const down = new Set(heldMidis()); if (!s.notes.every(n => Q.got.has(n.midi) && down.has(n.midi))) return; const times = s.notes.map(n => Q.got.get(n.midi)), spread = Math.max(...times) - Math.min(...times);
  if (Q.hands && spread > P.windowMs) { Q.sync++; ses.streak = 0; Q.got.clear(); s.notes.forEach(n => piano.unmark(n.midi)); hud(); return say(`โน้ตถูกแล้ว แต่ห่างกัน ${Math.round(spread)} ms ยกมือแล้วกดใหม่ให้พร้อมกัน`, 'warn'); }
  const ms = Math.max(1, time - Q.stepAt); Q.think += ms; for (const clef of CLEFS) { const own = s.notes.filter(n => n.clef === clef); if (own.length !== 1) continue; const from = s.notes.length === 1 ? last.any : last[clef]; recordPair(from, own[0], !Q.missed.has(own[0].midi), ms); last[clef] = own[0]; } last.any = s.notes.length === 1 ? s.notes[0] : null; Q.spread = spread; Q.got.clear();
  if (P.waitHold) { Q.phase = 'hold'; const beat = 60000 / flowBpm(), ms2 = (4 / s.duration) * beat, { svg, r } = Q.view; s.notes.forEach((n, k) => { const id = `h${Q.i}${k}`, x = r.columns.find((_, j) => j === Q.i)?.x ?? r.columns[0].x; drawHoldBar(svg, id, r.staffTop[n.clef] + staffY(n.pitch, n.clef), x + 11, x + 11 + (4 / s.duration) * 12); startHold(n, ms2, id); }); return say(`ค้างไว้ ${4 / s.duration} จังหวะ แล้วปล่อย`); } advance(time);
}
function waitOff({ midi, time }) {
  if (!Q) return; if (Q.phase === 'ask') { if (Q.got.delete(midi)) piano.unmark(midi); return; } if (Q.phase !== 'hold') return; const h = endHold(midi); if (!h) return; const held = performance.now() - h.at, late = Math.max(250, 0.35 * (60000 / flowBpm())), diff = held - h.ms, verdict = diff < -Math.max(150, h.ms * 0.2) ? 'early' : diff > late ? 'late' : 'ok'; D.release.n++; D.release[verdict]++; piano.unmark(midi);
  Q.releaseNote = verdict === 'ok' ? 'ปล่อยตรงเวลา' : `${h.note.finger ? `นิ้ว ${h.note.finger} ` : ''}ปล่อย${verdict === 'early' ? 'เร็ว' : 'ช้า'}ไป ${seconds(Math.abs(diff))} วิ`; if (verdict !== 'ok') say(Q.releaseNote, 'warn'); if (!holds.size) { Q.phase = 'ask'; advance(performance.now()); }
}
function advance(time) {
  Q.steps[Q.i].notes.forEach(n => setTimeout(() => { if (piano?.marks.get(n.midi)?.state === 'ok') piano.unmark(n.midi); }, 220)); Q.i++; if (Q.i < Q.steps.length) { Q.phase = 'ask'; mountPrompt(); ask(); Q.stepAt = time; return; }
  Q.done = true; Q.phase = 'done'; const clean = !Q.errs, ms = Math.min(9000, Q.think / Q.steps.length), ok = clean && !Q.sync; tally(ok, ok ? ms : 0); if (Q.srs) learn(Q.srs, clean, ms); else if (Q.pair) learn(Q.pair.to, clean, null); else Q.steps[0].notes.forEach(n => learn(noteId(n), !Q.missed.has(n.midi), null));
  const newKey = drill ? null : trackKey(ok), opened = Q.single && !drill ? unlockNote(Q.steps[0].notes[0].clef) : null; if (newKey) fillKeys(); mountPrompt(); hud(); store.save(); let wait = D.mode === 0 && !P.waitHold ? 350 : 700;
  if (opened || newKey) { wait = 1500; say(opened ? `ปลดล็อก ${pretty(opened.pitch)} ${handName(opened.clef)}แล้ว` : `เปิดคีย์ ${prettyKey(newKey)} แล้ว`, 'ok'); } else say(`ถูก ${Q.tag(Q.steps)} ใน ${seconds(ms)} วิ${Q.hands ? ` ห่างกัน ${Math.round(Q.spread)} ms` : ''}${P.waitHold && Q.releaseNote ? ` · ${Q.releaseNote}` : ''}`, 'ok');
  if (drill) { const t = drill.list[drill.i]; t.done++; if (clean) t.good++; drill.i++; if (drill.i >= drill.list.length) { timer = setTimeout(finishDrill, 700); return; } } timer = setTimeout(() => { if (!panel) nextQuestion(); }, wait);
}
function wrong(midi, s) {
  Q.errs++; Q.stepErrs++; const left = s.notes.filter(n => !Q.got.has(n.midi)), near = (left.length ? left : s.notes).slice().sort((a, b) => Math.abs(a.midi - midi) - Math.abs(b.midi - midi))[0], played = spellMidi(midi, D.key); Q.missed.add(near.midi); if (ses.streak) { ses.streak = 0; hud(); } store.recordConfusion(pitchName(near.pitch), pitchName(played)); piano.flash(midi, 'bad');
  if (Q.stepErrs >= 2 && P.keyGuide !== 'off') guideKeys(s.notes.filter(n => !Q.got.has(n.midi))); const d = midi - near.midi; say(d % 12 === 0 ? `${pretty(played)} ชื่อถูกแล้ว แต่ต้อง${d < 0 ? 'สูงขึ้น' : 'ต่ำลง'} ${Math.abs(d) / 12} ช่วงเสียง` : `${pretty(played)} ยังไม่ใช่ ขยับไปทาง${d < 0 ? 'ขวา' : 'ซ้าย'}`, 'bad');
}

/* ---------- ฝึกคู่ที่พลาดบ่อยสุด 5 คู่ ---------- */
function startDrill() { const top = rankedMisses().slice(0, 5).map(t => ({ ...t, good: 0, done: 0 })); if (!top.length) return; closePanel(); stopFlow(); F = null; const list = []; for (let r = 0; r < 4; r++) { const order = [...top].sort(() => Math.random() - 0.5); if (list.length && order[0] === list.at(-1) && order.length > 1) order.push(order.shift()); list.push(...order); } drill = { top, list, i: 0 }; ses = newSession(); last = {}; hud(); nextQuestion(); }
function finishDrill() { const { top } = drill; drill = null; Q = null; showPanel(`<h2>ฝึกคู่ที่พลาดเสร็จแล้ว</h2><ul>${top.map(t => `<li>${pairLabel(t)}: ถูก ${t.good} จาก ${t.done}${t.good === t.done ? ' ผ่าน' : ''}</li>`).join('')}</ul><div class="sr-actions"><button type="button" data-do="drill">ฝึกอีกรอบ</button><button type="button" class="sr-go" data-do="back">กลับไปโหมดเดิม</button></div>`, 'done'); hud(); context(); say(''); }

/* ================= โหมด 5–6: เล่นตามจังหวะ ================= */
function compose() { // แต่งวลีจากโน้ตที่ปลดล็อก เดินทีละขั้นเป็นหลัก ให้น้ำหนักตัวที่อ่อน
  const events = [], hands = activeClefs(), together = P.flowHands === 'together' && hands.length > 1 && D.mode === FLOW, prev = {}, altered = {};
  const add = (clef, bar, at, token, pool) => { const rest = /[HQE]/.test(token[0]), [duration, base] = VALUES[token[0].toLowerCase()], dots = token[1] === '.' ? 1 : 0, beats = base * (dots ? 1.5 : 1), e = { id: `e${events.length}`, clef, bar, at: bar * 4 + at, beats, duration, dots, rest }; if (!rest) { const c = pool.filter(n => n.idx !== prev[clef] || Math.random() < 0.15), list = c.length ? c : pool, n = weighted(list, list.map(x => weightOf(noteId(x)) / (1 + (prev[clef] === undefined ? 0 : Math.max(0, Math.abs(x.idx - prev[clef]) - 1))))), slot = `${clef}${bar}${n.idx}`; e.note = altered[slot] ? note(clef, altered[slot]) : chromatic(n, 0.18); if (e.note.pitch.alter !== n.pitch.alter) altered[slot] = e.note.pitch; prev[clef] = n.idx; } events.push(e); return beats; };
  for (let bar = 0; bar < BARS; bar++) for (const clef of together ? CLEFS : [hands[bar % hands.length]]) { const pattern = D.mode === VANISH ? 'q q q q' : together && clef === 'bass' ? pickOne(['w', 'h h', 'h H']) : pickOne(RHYTHMS[P.rhythm] || RHYTHMS[1]); let at = 0; for (const token of pattern.split(' ')) at += add(clef, bar, at, token, poolOf(clef)); }
  for (const clef of CLEFS) { const line = events.filter(e => e.clef === clef), notes = [], gaps = []; let rested = false; for (const e of line) { if (e.rest) { rested = true; continue; } notes.push(e.note); gaps.push(rested || (!together && notes.length > 1 && line[line.indexOf(e) - 1]?.bar !== e.bar)); rested = false; } assignMelodyFingers(notes, gaps); }
  const played = events.filter(e => !e.rest).sort((a, b) => a.at - b.at); played.forEach((e, i) => { e.prev = (together ? played.slice(0, i).reverse().find(x => x.clef === e.clef) : played[i - 1])?.note || null; }); return events;
}
function mountFlow() {
  const measures = Array.from({ length: BARS }, (_, bar) => Object.fromEntries(CLEFS.map(c => [c, F.events.filter(e => e.clef === c && e.bar === bar).map(e => (e.rest ? { id: e.id, rest: true, duration: e.duration, dots: e.dots, className: e.res === 'bad' ? 'bad' : '' } : { ...eventOf(e.id, [e.note], e.duration, `${handClass(c)} ${e.res || ''}`), dots: e.dots }))]))), r = engrave({ key: D.key, time: [4, 4], finalBar: true, measures, label: 'วลี 8 ห้อง' });
  el.stage.classList.add('flow'); el.score.innerHTML = `<div class="sr-strip"><svg viewBox="${r.viewBox}">${r.svg}</svg></div><svg class="sr-head">${r.svg}</svg><p class="sr-count" hidden></p>`; const strip = el.score.querySelector('.sr-strip svg'), head = el.score.querySelector('.sr-head'); head.querySelectorAll('.ev, .beam, .tie, .slur').forEach(e => e.remove());
  const symbols = strip.querySelector('.staff-symbols').getBBox(), points = r.columns.map(c => ({ beat: c.measure * 4 + c.onset / 48, x: c.x })).sort((a, b) => a.beat - b.beat); points.push({ beat: BARS * 4, x: r.width - 22 }); Object.assign(F, { r, strip, head, points, headWidth: symbols.x + symbols.width + 8, barX: Array.from({ length: BARS + 1 }, (_, b) => (b === BARS ? r.width : r.columns.find(c => c.measure === b).x - 26)), offset: null });
  strip.querySelector('.score').insertAdjacentHTML('afterbegin', `<rect class="sr-playhead" x="-9" y="0" width="18" height="${r.height}" rx="5"/>`); F.playhead = strip.querySelector('.sr-playhead'); F.nodes = new Map(F.events.map(e => [e.id, strip.querySelector(`.ev[data-id="${e.id}"]`)]));
  for (const e of F.events) if (!e.rest) { const h = headOf(strip, e.id), y = h ? h.y : staffY(e.note.pitch, e.clef); drawHoldBar(strip, e.id, r.staffTop[e.clef] + y, xAt(e.at) + 9, Math.max(xAt(e.at) + 18, xAt(e.at + e.beats) - 9)); } drawCourtesy(strip, F.events); layoutFlow();
}
function xAt(beat) { const p = F.points; if (beat <= p[0].beat) return p[0].x + (beat - p[0].beat) * 26; for (let i = 1; i < p.length; i++) if (beat <= p[i].beat) { const a = p[i - 1], b = p[i]; return a.x + ((b.x - a.x) * (beat - a.beat)) / (b.beat - a.beat); } return p.at(-1).x; }
function layoutFlow() { // ย่อให้พอดีความสูง และเห็นอย่างน้อยสองห้อง
  const box = el.stage.getBoundingClientRect(), bar = F.r.width / BARS; F.scale = Math.min(box.height / F.r.height, box.width / (F.headWidth + bar * 1.9)); F.boxWidth = box.width; const h = F.r.height * F.scale, top = (box.height - h) / 2; Object.assign(F.strip.style, { width: `${F.r.width * F.scale}px`, height: `${h}px` }); F.strip.parentElement.style.top = F.head.style.top = `${top}px`; F.head.setAttribute('viewBox', `0 0 ${F.headWidth} ${F.r.height}`); Object.assign(F.head.style, { width: `${F.headWidth * F.scale}px`, height: `${h}px` }); F.offset = null; slideTo(F.bar || 0);
}
function slideTo(bar) { // เลื่อนเมื่อห้องถัดไปยังไม่พ้นขอบจอเท่านั้น ตาจึงมีเวลามองล่วงหน้า
  const right = F.barX[Math.min(BARS, bar + 2)] * F.scale; if (F.offset !== null && right - F.offset <= F.boxWidth) return; const max = Math.max(0, F.r.width * F.scale - F.boxWidth), want = bar ? (F.barX[bar] - F.headWidth) * F.scale : 0; F.offset = clamp(want, 0, max); F.strip.parentElement.style.transform = `translateX(${-F.offset}px)`; F.head.classList.toggle('covering', F.offset > 0);
}
function idleFlow() { if (P.blind && blindReady()) jumpKey(); F = { run: false, events: compose(), bpm: flowBpm(), bar: 0, idleAt: performance.now() }; mountFlow(); say('กดเริ่ม หรือกดคีย์ไหนก็ได้บนเปียโน'); aim([F.events.find(e => !e.rest).note]); context(); hud(); }
const toggleFlow = () => (F?.run ? cancelFlow() : startFlow());
async function startFlow() {
  if (panel) closePanel(); const c = audio.unlock(); if (!c) return say('เบราว์เซอร์นี้เล่นเสียงไม่ได้', 'bad'); if (c.state !== 'running') { await Promise.race([c.resume().catch(() => { }), new Promise(r => setTimeout(r, 500))]); if (c.state !== 'running') return say('แตะจอหนึ่งครั้งเพื่อเปิดเสียง แล้วกดเริ่มอีกที', 'warn'); } if (!host || D.mode < FLOW || F?.run) return;
  if (!F || F.used) F = { events: compose(), bar: 0 }; clearHolds(); piano.clear(); const bpm = flowBpm(); Object.assign(F, { run: true, used: true, bpm, bar: 0, times: [], dts: [], extra: 0, restHits: 0, late: 0, short: 0, raisedAt: 0, recent: [], cursor: 0, map: Infinity }); ses = newSession(); mountFlow(); const t0 = audio.now() + 0.3; for (let i = 0; i <= 4 + BARS * 4; i++) F.times.push(t0 + (i * 60) / bpm); const run = F;
  // คลิกและเวลาตัดสินใช้ตารางเดียวกัน (วินาทีของ AudioContext) จึงไม่คลาดกันแม้ปรับความเร็วกลางเพลง
  scheduler.add('sr-flow', { start: t0, interval: i => run.times[i + 1] - run.times[i], count: 4 + BARS * 4, play: (when, i) => audio.click(when, i % 4 ? 1 : 2) }); syncClock(); context(); hud(); const loop = () => { if (F !== run || !run.run) return; tick(performance.now()); if (run.run) run.frame = requestAnimationFrame(loop); }; loop();
}
function syncClock() { const s = audio.audibleTime(0); F.map = s < F.map ? s : F.map + (s - F.map) * 0.01; } // เวลาจอของวินาทีเสียงที่ 0 กรองความสั่นของนาฬิกาเสียง
const perfAt = beat => { const x = clamp(beat + 4, 0, F.times.length - 1), i = Math.min(F.times.length - 2, Math.floor(x)); return F.map + 1000 * (F.times[i] + (F.times[i + 1] - F.times[i]) * (x - i)); };
const beatAt = now => { const t = (now - F.map) / 1000, a = F.times; let i = 0; while (i < a.length - 2 && a[i + 1] <= t) i++; return i + (t - a[i]) / (a[i + 1] - a[i]) - 4; };
const beatMs = beat => { const i = clamp(Math.floor(beat + 4), 0, F.times.length - 2); return 1000 * (F.times[i + 1] - F.times[i]); }, windowAt = beat => Math.min(300, beatMs(beat) * 0.36), releaseSlack = beat => Math.max(120, beatMs(beat) * 0.3);
function tick(now) {
  syncClock(); const beat = beatAt(now), bar = clamp(Math.floor((beat + 0.35) / 4), 0, BARS - 1); if (beat < -0.1) { const n = String(clamp(Math.floor(beat + 5), 1, 4)); el.score.querySelector('.sr-count').hidden = false; el.score.querySelector('.sr-count').textContent = n; say('เตรียมตัว'); } else if (!F.started) { F.started = true; el.score.querySelector('.sr-count').hidden = true; say(D.mode === VANISH ? 'มองตัวถัดไป ไม่ใช่ตัวที่กำลังกด' : 'เล่นตามแถบ ยกนิ้วเมื่อถึงตัวหยุด'); }
  if (bar !== F.bar) { F.bar = bar; if (D.mode === VANISH) adaptTempo(bar); slideTo(bar); } F.playhead.setAttribute('transform', `translate(${xAt(Math.max(-0.6, beat))} 0)`); F.playhead.style.opacity = clamp(0.34 - 0.2 * ((beat + 8) % 1), 0.1, 0.34);
  for (const e of F.events) {
    if (e.at > beat + 8) break; if (e.rest) { if (!e.res && beat >= e.at + e.beats) { e.res = 'ok'; tally(true, 0); hud(); } continue; } if (!e.res && now > perfAt(e.at) + windowAt(e.at)) judge(e, false, null);
    if (e.onAt && !e.offAt && !e.late && now > perfAt(e.at + e.beats) + releaseSlack(e.at)) { e.late = true; F.late++; D.release.n++; D.release.late++; if (e.res === 'ok') { ses.ok--; ses.streak = 0; F.recent.push(0); } F.nodes.get(e.id).classList.add('late'); const rest = F.events.some(x => x.rest && x.clef === e.clef && x.at === e.at + e.beats); say(`${e.note.finger && P.fingers ? `นิ้ว ${e.note.finger} ` : pretty(e.note.pitch)} ค้างเกิน${rest ? ' ตรงนี้เป็นตัวหยุด' : ''} ปล่อยได้แล้ว`, 'warn'); hud(); }
  }
  if (D.mode === VANISH) for (const e of F.events) { const g = F.nodes.get(e.id).classList, past = beat > e.at + 0.7; g.toggle('gone', beat >= e.at - Number(P.lead) - 0.01 && !past); g.toggle('past', past); g.toggle('far', e.at > Math.max(-1, Math.floor(beat - Number(P.lead) + 0.01)) + Number(P.ahead)); }
  if (P.keyGuide === 'always') { const next = F.events.find(e => !e.rest && !e.res); if (next && next.id !== F.guided) { F.guided = next.id; piano.setTargets([{ midi: next.note.midi, finger: P.fingers ? next.note.finger : null, hand: handOf(next.clef) }]); } } if (beat >= BARS * 4 + 0.5) finishFlow();
}
function adaptTempo(bar) { // ถูกติดกัน 8 = เร็วขึ้น, พลาด 2 ใน 4 ตัวล่าสุด = ช้าลง มีผลตั้งแต่ห้องถัดไป
  const up = ses.streak >= 8 && ses.streak - F.raisedAt >= 8, down = F.recent.slice(-4).filter(x => !x).length >= 2; if (!ses.streak) F.raisedAt = 0; const bpm = clamp(F.bpm + (up ? 4 : down ? -4 : 0), 40, 140), from = 4 + (bar + 1) * 4; if (bpm === F.bpm || from >= F.times.length) return; if (up) F.raisedAt = ses.streak; F.bpm = bpm; for (let i = from + 1; i < F.times.length; i++) F.times[i] = F.times[i - 1] + 60 / bpm; context(); say(up ? `ถูกติดกัน ${ses.streak} ตัว เร็วขึ้นเป็น ${bpm}` : `ช้าลงเป็น ${bpm} ให้ตั้งหลัก`, up ? 'ok' : 'warn');
}
function judge(e, ok, dt) {
  e.res = ok ? 'ok' : 'bad'; tally(ok, 0); F.recent.push(ok ? 1 : 0); if (dt !== null) { ses.dt.push(dt); if (ses.dt.length > 40) ses.dt.shift(); F.dts.push(dt); } learn(noteId(e.note), ok, null); recordPair(e.prev, e.note, ok); trackKey(ok); D.turn++; F.nodes.get(e.id)?.classList.add(e.res); hud();
}
function flowOn({ midi, time, source }) {
  if (!F.run) { if (source.startsWith('midi') && time - F.idleAt > 1200) startFlow(); return; } const near = F.events.filter(e => !e.rest && !e.res && Math.abs(time - perfAt(e.at)) <= windowAt(e.at)).sort((a, b) => Math.abs(time - perfAt(a.at)) - Math.abs(time - perfAt(b.at))), e = near.find(x => x.note.midi === midi);
  if (e) { e.onAt = time; judge(e, !e.err, time - perfAt(e.at)); piano.flash(midi, e.err ? 'bad' : 'ok', 200); startHold(e.note, Math.max(60, perfAt(e.at + e.beats) - performance.now()), e.id); return; }
  if (near[0]) { near[0].err = true; ses.streak = 0; store.recordConfusion(pitchName(near[0].note.pitch), pitchName(spellMidi(midi, D.key))); piano.flash(midi, 'bad', 220); hud(); return; } const beat = beatAt(time); if (beat < -0.4 || beat > BARS * 4) return; ses.streak = 0; piano.flash(midi, 'bad', 220);
  const rest = F.events.find(x => x.rest && beat >= x.at && beat < x.at + x.beats); if (!rest) { F.extra++; hud(); return; } F.restHits++; say('ตัวหยุด: ช่วงนี้ไม่ต้องกด', 'warn'); if (rest.res) { hud(); return; } rest.res = 'bad'; tally(false, 0); F.recent.push(0); F.nodes.get(rest.id).classList.add('bad'); hud();
}
function flowOff({ midi, time }) { endHold(midi); if (!F?.run) return; const e = F.events.find(x => x.onAt && !x.offAt && x.note.midi === midi); if (!e) return; e.offAt = time; if (e.late) return; D.release.n++; const length = perfAt(e.at + e.beats) - perfAt(e.at); if (e.beats >= 1 && time - e.onAt < length * 0.5) { F.short++; D.release.early++; } else D.release.ok++; }
function stopFlow() { scheduler.remove('sr-flow'); clearHolds(); if (F) { F.run = false; cancelAnimationFrame(F.frame); } }
function cancelFlow() { stopFlow(); ses = newSession(); idleFlow(); }
function finishFlow() {
  const f = F; stopFlow(); f.idleAt = performance.now(); piano.clear(); const total = f.events.length, good = f.events.filter(e => e.res === 'ok' && !e.late).length, pct = Math.round((100 * good) / (total + f.extra)), avg = f.dts.length ? mean(f.dts) : 0, bpm = Math.round(f.bpm), bad = [...new Set(f.events.filter(e => !e.rest && e.res === 'bad').map(e => pretty(e.note.pitch)))].slice(0, 6), up = Math.min(140, bpm + 5), down = Math.max(40, bpm - 5), next = pct >= 90 && up > bpm ? up : pct < 70 && down < bpm ? down : 0; if (pct >= 90 && bpm > (D.bestBpm[D.mode] || 0)) D.bestBpm[D.mode] = bpm; touch();
  const facts = [f.dts.length ? (Math.abs(avg) < 25 ? 'จังหวะตรงดี' : `กด${avg < 0 ? 'เร็ว' : 'ช้า'}ไปเฉลี่ย ${Math.round(Math.abs(avg))} ms`) : 'ยังไม่มีตัวที่ตรงจังหวะ', f.restHits && `กดในตัวหยุด ${f.restHits} ครั้ง`, f.late && `ค้างเกิน ${f.late} ตัว`, f.short && `ปล่อยเร็ว ${f.short} ตัว`, f.extra && `กดเกิน ${f.extra} ครั้ง`, bad.length && `พลาด ${bad.join(' ')}`].filter(Boolean);
  showPanel(`<h2>${pct}%</h2><p>${facts.join(' · ')}</p><p>${next > bpm ? `ผ่านแล้ว ลองเพิ่มเป็น ${next}` : next ? `ลองลดเหลือ ${next} ก่อน` : pct >= 90 ? 'ผ่านที่ความเร็วสูงสุดแล้ว' : 'เล่นความเร็วนี้ซ้ำอีกรอบ'}</p><div class="sr-actions"><button type="button" class="sr-go" data-do="again">เล่นอีกรอบ</button>${next ? `<button type="button" data-do="tempo" data-bpm="${next}">เล่นที่ ${next}</button>` : ''}${rankedMisses().length ? '<button type="button" data-do="drill">ฝึกคู่ที่พลาด</button>' : ''}</div>`, 'done'); say('กดคีย์ไหนก็ได้บนเปียโนเพื่อเล่นอีกรอบ'); context(); hud();
}

/* ================= แผนที่ความแม่น ================= */
function showPanel(html, kind) { panel = kind; el.panel.innerHTML = html; el.panel.hidden = false; }
function closePanel() { panel = null; el.panel.hidden = true; el.panel.replaceChildren(); el.heat.setAttribute('aria-pressed', 'false'); }
function toggleHeat() {
  if (panel === 'heat') { closePanel(); if (D.mode >= FLOW && !drill) { if (!F) idleFlow(); } else if (Q && !Q.done) Q.stepAt = performance.now(); else nextQuestion(); return; } if (F?.run) cancelFlow(); clearTimeout(timer); el.heat.setAttribute('aria-pressed', 'true'); const cells = [], measure = {};
  for (const c of CLEFS) measure[c] = (c === 'treble' ? steps(28, 42) : steps(14, 28)).map(i => { const n = noteAt(c, i), open = openIndexes(c).includes(i), grade = open ? gradeOf(noteId(n)) : 'locked'; cells.push({ n, grade, s: stat(noteId(n)) }); return { id: noteId(n), pitches: [n.pitch], duration: 4, beam: false, className: `hm-${grade}` }; });
  const r = engrave({ key: D.key, width: 760, measures: [measure], label: 'แผนที่ความแม่นของโน้ตทุกตัว' }), times = cells.map((c, i) => (c.s?.ms && c.grade !== 'locked' ? `<text class="sr-ms" x="${r.columns[i % 15].x}" y="${i < 15 ? r.staffTop.treble + 62 : r.staffTop.bass - 12}">${seconds(c.s.ms)}</text>` : '')).join(''), weak = cells.filter(c => ['red', 'yellow'].includes(c.grade)).sort((a, b) => (b.s.ms || 0) / 1000 + 4 * (1 - b.s.acc) - (a.s.ms || 0) / 1000 - 4 * (1 - a.s.acc)).slice(0, 5), pairs = rankedMisses().slice(0, 5), groups = rankedMisses(true).slice(0, 3);
  showPanel(`<div class="sr-heat"><div class="sr-legend">${Object.entries(GRADES).map(([g, t]) => `<span class="hm-${g}"><i></i>${t}</span>`).join('')}</div><svg class="sr-map" viewBox="${r.viewBox}" role="img">${r.svg}${times}</svg><p class="sr-detail" aria-live="polite">แตะโน้ตเพื่อดูรายละเอียด</p>${weak.length ? `<p><b>ควรซ้อมเพิ่ม:</b> ${weak.map(c => `${pretty(c.n.pitch)} ${Math.round(c.s.acc * 100)}%`).join(' · ')}</p>` : ''}${pairs.length ? `<p><b>คู่ที่พลาดบ่อย:</b> ${pairs.map(t => `${pairLabel(t)} (พลาด ${t.miss} จาก ${t.n})`).join(' · ')}</p>` : ''}${groups.length ? `<p><b>แบบที่พลาดบ่อย:</b> ${groups.map(t => `${categoryLabel(t)} (${t.miss} จาก ${t.n})`).join(' · ')}</p>` : ''}<div class="sr-actions">${pairs.length ? '<button type="button" data-do="drill">ฝึกคู่ที่พลาด</button>' : ''}<button type="button" data-do="copy">คัดลอกผลส่งให้ Claude</button><button type="button" class="sr-go" data-do="heat">กลับไปซ้อม</button></div><textarea readonly hidden aria-label="ผลการซ้อม"></textarea></div>`, 'heat');
  el.panel.querySelector('.sr-map').onclick = e => { const g = e.target.closest('.ev[data-id]'), c = g && cells.find(x => noteId(x.n) === g.dataset.id); if (c) el.panel.querySelector('.sr-detail').textContent = `${pretty(c.n.pitch)} ${handName(c.n.clef)}: ${c.grade === 'locked' || !c.s ? GRADES[c.grade] : `แม่น ${Math.round(c.s.acc * 100)}%${c.s.ms ? ` เฉลี่ย ${Math.round(c.s.ms)} ms` : ''} เล่นแล้ว ${c.s.n} ครั้ง`}`; };
}
async function copyReport() {
  const line = id => { const s = stat(id); return s && `${id} | ${Math.round(s.acc * 100)}% | ${s.ms ? Math.round(s.ms) : '-'} | ${s.n}`; }, r = D.release, text = [`ผลซ้อมอ่านโน้ตของผม คีย์ ${D.key} ปลดล็อกขวา ${D.unlocked.treble} ซ้าย ${D.unlocked.bass} โน้ต เปิดแล้ว ${P.allKeys ? 15 : D.keysOpen} คีย์`, `การปล่อยนิ้ว: ตรง ${r.ok} เร็ว ${r.early} ช้า ${r.late} จาก ${r.n}`, 'รายการ | แม่น | เฉลี่ย ms | ครั้ง', ...[...Object.keys(D.notes), ...Object.keys(D.drills)].map(line).filter(Boolean), 'คู่ที่พลาดบ่อย', ...rankedMisses().slice(0, 10).map(t => `${t.id} พลาด ${t.miss} จาก ${t.n}`), ...rankedMisses(true).slice(0, 5).map(t => `${categoryLabel(t)} พลาด ${t.miss} จาก ${t.n}`)].join('\n');
  const ta = el.panel.querySelector('textarea'), detail = el.panel.querySelector('.sr-detail'); ta.value = text; ta.hidden = false; try { await navigator.clipboard.writeText(text); detail.textContent = 'คัดลอกแล้ว ไปวางในแชตได้เลย'; } catch { ta.focus(); ta.select(); detail.textContent = 'เลือกข้อความให้แล้ว กดคัดลอกได้เลย'; }
}

/* ================= คีย์เพลง โหมด และตัวเลือก ================= */
const prettyKey = k => k.replace('#', '♯').replace(/b$/, '♭');
function fillKeys() { el.key.innerHTML = KEY_PATH.map(k => { const f = KEYS[k].fifths, open = keyIsOpen(k); return `<option value="${k}"${k === D.key ? ' selected' : ''}${open ? '' : ' disabled'}>${prettyKey(k)} / ${prettyKey(KEYS[k].minor)}m${f ? ` ${Math.abs(f)}${f > 0 ? '♯' : '♭'}` : ''}${open ? '' : ' (ล็อก)'}</option>`; }).join(''); }
function changeKey(to) { // ย้ายวลีที่กำลังเล่นไปคีย์ใหม่ทันที
  const from = D.key; if (from === to) return; D.key = to; homeKey = null; piano.setKey(to); touch(); if (drill) return mountPrompt();
  if (D.mode >= FLOW) { if (!F) return idleFlow(); const moved = F.events.map(e => (e.rest ? null : transposeNote(e.note, from, to))); if (moved.some(n => n && (!playable(n) || Math.abs(n.pitch.alter) > 2))) return cancelFlow(); F.events.forEach((e, i) => { if (moved[i]) e.note = moved[i]; }); F.events.forEach(e => { if (e.prev) e.prev = transposeNote(e.prev, from, to); }); clearHolds(); mountFlow(); if (panel) closePanel(); return; }
  if ((D.mode === 1 || D.mode === 2) && Q && !Q.done) { const move = n => transposeNote(n, from, to), next = Q.steps.map(s => ({ ...s, notes: s.notes.map(move) })); if (next.every(s => s.notes.every(playable))) { Q.steps = next; if (Q.anchor) Q.anchor = next[0].notes[0]; Q.got.clear(); clearHolds(); Q.phase = 'ask'; piano.clear(); mountPrompt(); ask(); Q.stepAt = performance.now(); return; } } nextQuestion();
}
function setMode(i) { clearTimeout(timer); stopFlow(); closePanel(); piano.clear(); F = Q = drill = null; D.mode = i; songTurn = 0; ses = newSession(); last = {}; store.save(); el.modes.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i))); hud(); if (i >= FLOW) idleFlow(); else nextQuestion(); }
const OPTIONS = [
  ['การฝึก'], ['hand', 'มือที่ฝึก', '', [['both', 'สองมือ'], ['right', 'มือขวา'], ['left', 'มือซ้าย']]], ['range', 'ช่วงโน้ต', '', [['progressive', 'ปลดล็อกทีละตัว'], ['staff', 'C2 ถึง C6 ทั้งหมด'], ['all', 'ครบทุกคีย์ของเครื่อง']]], ['unlockMs', 'เกณฑ์เวลาปลดล็อก', '', [[1500, '1.5 วิ (มาตรฐาน)'], [2000, '2 วิ'], [3000, '3 วิ (เริ่มต้น)']]], ['allKeys', 'เปิดครบ 15 คีย์เลย', 'ปกติเปิดทีละคีย์เมื่อแม่น 90% ใน 40 ครั้ง'], ['chromatic', 'ใส่เสียงนอกคีย์', 'ฝึก ♯ ♭ ♮ ที่มีผลถึงเส้นกั้นห้อง'],
  ['เลขนิ้วและคีย์'], ['keyGuide', 'ระบายคีย์ที่ต้องกด', 'เลขนิ้วจะขึ้นบนคีย์ด้วย', [['hint', 'เมื่อผิด 2 ครั้ง'], ['always', 'ตลอดเวลา'], ['off', 'ไม่ต้องบอก']]], ['figured', 'ตัวเลขกำกับเบส', 'ใต้คอร์ดในโหมดคอร์ด'],
  ['ค้างแล้วปล่อย'], ['holdGuide', 'แสดงแถบค้างของแต่ละนิ้ว', 'วงเต็ม = ถึงเวลาปล่อย'], ['waitHold', 'โหมด 1–4 ต้องค้างให้ครบจังหวะ', 'ใช้ความเร็วเดียวกับโหมดตามจังหวะ'], ['windowMs', 'สองมือกดห่างกันได้', '', 'range', 60, 160, 10],
  ['เล่นตามจังหวะ'], ['rhythm', 'จังหวะ', '', [['1', 'ดำ ขาว และตัวหยุด'], ['2', 'เพิ่มเขบ็ต ประจุด และหยุดเขบ็ต']]], ['flowHands', 'สองมือ', '', [['alternate', 'สลับมือทีละห้อง'], ['together', 'ซ้ายค้างเสียงยาว ขวาเล่นทำนอง']]], ['ahead', 'โน้ตที่เห็นล่วงหน้า', 'โหมดอ่านล่วงหน้า', [[4, '4 ตัว'], [5, '5 ตัว'], [6, '6 ตัว']]], ['lead', 'โน้ตหายเมื่อไหร่', 'โหมดอ่านล่วงหน้า', [[0, 'ตรงจังหวะที่ต้องกด'], [1, 'ก่อนกด 1 จังหวะ']]]
];
function openOptions() {
  if (F?.run) cancelFlow(); clearTimeout(timer); const value = k => (k === 'hand' ? D.hand : P[k]), d = el.dialog;
  d.innerHTML = `<header><h2>ตัวเลือกอ่านโน้ต</h2><button type="button" data-do="close">ปิด</button></header>${OPTIONS.map(([k, t, hint, o, lo, hi, st]) => (!t ? `<h3>${k}</h3>` : `<label class="row" for="sr-${k}"><span>${t}${o === 'range' ? ` <output>${value(k)} ms</output>` : ''}${hint ? `<small>${hint}</small>` : ''}</span>${o === 'range' ? `<input type="range" id="sr-${k}" min="${lo}" max="${hi}" step="${st}" value="${value(k)}">` : o ? `<select id="sr-${k}">${o.map(([v, n]) => `<option value="${v}"${String(v) === String(value(k)) ? ' selected' : ''}>${n}</option>`).join('')}</select>` : `<input type="checkbox" id="sr-${k}"${value(k) ? ' checked' : ''}>`}</label>`)).join('')}<div class="sr-actions"><button type="button" data-do="reset">ล้างสถิติอ่านโน้ต</button></div>`;
  for (const [k, t] of OPTIONS) { if (!t) continue; const e = d.querySelector(`#sr-${k}`); e.oninput = () => { const v = e.type === 'checkbox' ? e.checked : typeof DEFAULT_PREFS[k] === 'number' ? Number(e.value) : e.value; if (k === 'hand') D.hand = v; else P[k] = v; if (e.type === 'range') e.closest('label').querySelector('output').textContent = `${v} ms`; if (k === 'allKeys' && !v && !keyIsOpen(D.key)) { D.key = 'C'; piano.setKey('C'); } touch(); }; }
  let sure = false; d.onclick = e => { const act = e.target.dataset?.do; if (e.target === d || act === 'close') d.close(); if (act === 'reset') { if (!sure) { sure = true; e.target.textContent = 'กดอีกครั้งเพื่อล้างจริง'; return; } store.reset('sightReading'); store.reset('transitions'); bind(); d.close(); } }; d.showModal(); d.scrollTop = 0;
}

/* ================= หน้าจอ ================= */
const STYLE = `
.sr{height:100%;min-height:230px;display:grid;grid-template-rows:auto minmax(120px,1fr) auto;padding:6px 10px}
.sr-top,.sr-modes,.sr-tools{display:flex;gap:6px;align-items:center}.sr-top{justify-content:space-between;flex-wrap:wrap}.sr-modes,.sr-tools{overflow-x:auto;scrollbar-width:none}.sr-top button{flex:none;padding-inline:11px;font-size:15px}.sr-tools select{max-width:150px}
.sr-go{background:var(--ink);color:var(--bg);font-weight:600}
.sr-stage{position:relative;overflow:hidden}.sr-scorebox{position:absolute;inset:0}.sr-score{width:100%;height:100%}
.sr-strip{position:absolute;left:0;will-change:transform;transition:transform .22s ease-out}.sr-strip svg{display:block}.sr-head{position:absolute;left:0;background:var(--panel)}.sr-head.covering{box-shadow:10px 0 12px var(--panel)}
.sr-playhead{fill:var(--ink);opacity:.15}.sr-count{position:absolute;inset:0;display:grid;place-items:center;font-size:96px;font-weight:700;color:var(--warn);pointer-events:none}.sr-count[hidden]{display:none}
.sr .ev{transition:opacity .12s,filter .12s}.sr .ev.gone,.sr .ev.far{opacity:0}.sr .ev.gone{filter:blur(4px)}.sr .ev.past{opacity:.35}.sr .ev.late{color:var(--warn)}.sr .ev.rest.ok{color:var(--ink)}
.sr-track{opacity:0;transition:opacity .1s}.sr-track.active{opacity:1}.sr-track rect{fill:var(--raised)}.sr-track .fill{fill:var(--ok);transform-box:fill-box;transform-origin:left}.sr-track path{stroke:var(--warn);stroke-width:2.5}
.sr-figure{font:700 12px Georgia,serif;fill:var(--warn);text-anchor:middle}
.sr-bottom{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:6px 14px;align-items:center;min-height:46px}.sr-stats,.sr-context{display:flex;gap:4px 14px;align-items:center;color:var(--muted);font-size:15px;white-space:nowrap;overflow:hidden}.sr-stats b{color:var(--ink);font-variant-numeric:tabular-nums}.sr-context{justify-content:flex-end}.sr-context label{display:flex;gap:8px;align-items:center}.sr-context input{width:120px}.sr-context output{color:var(--ink);font-weight:600;min-width:3ch}.sr-context select{color:var(--ink)}
.sr-mid{display:flex;gap:12px;align-items:center;justify-content:center;max-width:52vw}.sr-say{font-size:18px;font-weight:600;text-align:center;line-height:1.3}.sr-say.ok{color:var(--ok)}.sr-say.bad{color:var(--bad)}.sr-say.warn{color:var(--warn)}
.sr-holds{display:flex;gap:6px}.sr-hold{position:relative;display:flex;align-items:center;gap:6px;color:var(--right)}.sr-hold.lh{color:var(--left)}.sr-hold svg{width:44px;height:44px;transform:rotate(-90deg)}.sr-hold circle{fill:none;stroke:var(--raised);stroke-width:5}.sr-hold .ring{stroke:currentColor;stroke-dasharray:${RING}}.sr-hold b{position:absolute;left:0;width:44px;text-align:center;font-size:20px;color:var(--ink)}.sr-hold em{font-style:normal;font-weight:600}.sr-hold.release{color:var(--ok)}.holding .sr-say:not(.warn){display:none}
.sr-panel{position:absolute;inset:0;overflow:auto;background:var(--panel);display:flex;flex-direction:column;align-items:center;justify-content:safe center;gap:6px;text-align:center;-webkit-user-select:text;user-select:text}.sr-panel[hidden]{display:none}.sr-panel h2{font-size:28px;line-height:1.2}.sr-panel p{color:var(--muted);max-width:80ch}.sr-panel b{color:var(--ink)}.sr-panel ul{margin:0;padding:0;list-style:none}
.sr-actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;padding:6px 0}.sr-heat{width:100%;display:flex;flex-direction:column;align-items:center;gap:4px}.sr-map{width:min(100%,900px);max-height:31dvh}.sr-map .ev{cursor:pointer}.sr-map .ev path[stroke-width="1.3"]{display:none}.sr-ms{font-size:9px;fill:var(--muted);text-anchor:middle}
.sr-legend{display:flex;flex-wrap:wrap;gap:2px 14px;justify-content:center;font-size:14px}.sr-legend i{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:6px;background:currentColor;vertical-align:-1px}.sr-legend span{color:var(--ink)}
.ev.hm-green,.hm-green i{color:var(--ok)}.ev.hm-yellow,.hm-yellow i{color:var(--warn)}.ev.hm-red,.hm-red i{color:var(--bad)}.ev.hm-new,.hm-new i{color:var(--ink)}.ev.hm-locked,.hm-locked i{color:var(--muted);opacity:.45}
.sr-heat textarea{width:min(100%,640px);height:110px;background:var(--bg);color:inherit;border:0;border-radius:8px;padding:8px}
.sr-dialog{margin:0 0 0 auto;width:min(480px,100vw);height:100dvh;max-height:none;border:0;padding:0 18px 24px;background:var(--panel);color:var(--ink);overflow-y:auto}.sr-dialog::backdrop{background:#0009}.sr-dialog header{position:sticky;top:0;z-index:1;display:flex;justify-content:space-between;align-items:center;padding:12px 0 8px;background:var(--panel)}.sr-dialog h2{font-size:22px}.sr-dialog h3{font-size:17px;margin:18px 0 2px}
@media(max-width:900px){.sr-bottom{grid-template-columns:1fr auto}.sr-mid{grid-column:1/-1;grid-row:1;max-width:none}}@media(prefers-reduced-motion:reduce){.sr-strip,.sr .ev{transition:none}}`;
function act(name, target) { if (name === 'drill') startDrill(); if (name === 'heat') toggleHeat(); if (name === 'copy') copyReport(); if (name === 'back') setMode(D.mode); if (name === 'again') startFlow(); if (name === 'tempo') { store.set('settings.bpm', Number(target.dataset.bpm)); startFlow(); } }
const blocked = () => el.dialog?.open || document.querySelector('dialog[open]');

export default {
  id: TAB, label: 'อ่านโน้ต', title: 'อ่านโน้ต',
  mount(container, ctx) {
    host = container; piano = ctx.piano; bind(); homeKey = null; lastLog = 0; const style = document.createElement('style'); style.textContent = STYLE; document.head.append(style);
    host.innerHTML = `<section class="sr"><div class="sr-top"><div class="sr-modes" role="group" aria-label="โหมดฝึก">${MODES.map((m, i) => `<button type="button" data-mode="${i}">${i + 1} ${m}</button>`).join('')}</div><div class="sr-tools"><select aria-label="คีย์เพลง"></select><button type="button" data-tool="fingers">เลขนิ้ว</button><button type="button" data-tool="blind">สลับสุ่ม</button><button type="button" data-tool="drill"></button><button type="button" data-tool="heat">แผนที่</button><button type="button" data-tool="options">ตัวเลือก</button></div></div><div class="sr-stage"><div class="sr-scorebox"></div><div class="sr-panel" hidden></div></div><div class="sr-bottom"><div class="sr-stats"></div><div class="sr-mid"><div class="sr-holds"></div><div class="sr-say" aria-live="polite"></div></div><div class="sr-context"></div></div></section><dialog class="sr-dialog" aria-label="ตัวเลือกอ่านโน้ต"></dialog>`;
    const q = s => host.querySelector(s), tool = n => q(`[data-tool=${n}]`); el = { modes: q('.sr-modes'), key: q('.sr-tools select'), drill: tool('drill'), heat: tool('heat'), stage: q('.sr-stage'), score: q('.sr-scorebox'), panel: q('.sr-panel'), bottom: q('.sr-bottom'), stats: q('.sr-stats'), holds: q('.sr-holds'), say: q('.sr-say'), context: q('.sr-context'), dialog: q('.sr-dialog') };
    const paintToggles = () => { tool('fingers').setAttribute('aria-pressed', String(P.fingers)); tool('blind').setAttribute('aria-pressed', String(P.blind)); el.heat.setAttribute('aria-pressed', String(panel === 'heat')); }; fillKeys(); paintToggles(); piano.setKey(D.key); el.modes.onclick = e => { const b = e.target.closest('[data-mode]'); if (b) { setMode(Number(b.dataset.mode)); if (e.detail) b.blur(); } }; el.key.onchange = () => { changeKey(el.key.value); el.key.blur(); };
    q('.sr-tools').onclick = e => { const b = e.target.closest('[data-tool]'); if (!b) return; if (e.detail) b.blur(); const t = b.dataset.tool; if (t === 'fingers') { P.fingers = !P.fingers; touch(); if (F) { if (!F.run) mountFlow(); } else if (Q) mountPrompt(); } if (t === 'blind') { P.blind = !P.blind; touch(); if (!P.blind && homeKey) { D.key = homeKey; homeKey = null; el.key.value = D.key; piano.setKey(D.key); } if (!drill && !F?.run) setMode(D.mode); } if (t === 'drill') { if (drill) setMode(D.mode); else startDrill(); } if (t === 'heat') toggleHeat(); if (t === 'options') openOptions(); paintToggles(); };
    el.panel.onclick = e => { const b = e.target.closest('[data-do]'); if (b) act(b.dataset.do, b); }; el.dialog.onclose = () => { fillKeys(); setMode(D.mode); }; const resize = new ResizeObserver(() => { if (F?.r) layoutFlow(); }); resize.observe(el.stage);
    const onKey = e => { if (e.code === 'Enter' && !e.repeat && D.mode >= FLOW && !drill && !blocked() && !/^(BUTTON|SELECT|INPUT|TEXTAREA|A)$/.test(e.target.tagName)) { e.preventDefault(); toggleFlow(); } }, onHide = () => { if (document.hidden) { if (F?.run) cancelFlow(); clearHolds(); } else if (Q && Q.phase === 'ask') Q.stepAt = performance.now(); }; addEventListener('keydown', onKey); document.addEventListener('visibilitychange', onHide);
    off = [bus.on('noteon', e => { if (blocked() || panel === 'heat') return; if (F && !drill) flowOn(e); else if (!panel) waitOn(e); }), bus.on('noteoff', e => { if (F && !drill) flowOff(e); else waitOff(e); }), bus.on('panic', () => { clearHolds(); if (F?.run) cancelFlow(); else if (Q?.phase === 'hold') nextQuestion(); }), bus.on('settings', ({ path }) => { if (path === '*') { bind(); fillKeys(); paintToggles(); piano.setKey(D.key); setMode(D.mode); } }), () => resize.disconnect(), () => removeEventListener('keydown', onKey), () => document.removeEventListener('visibilitychange', onHide), () => style.remove()]; setMode(D.mode); if (P.pending === 'drill') { P.pending = null; startDrill(); } // มาจากลิงก์ของโค้ช
  },
  unmount() { clearTimeout(timer); stopFlow(); if (el.dialog?.open) { el.dialog.onclose = null; el.dialog.close(); } if (homeKey) D.key = homeKey; off.forEach(f => f()); off = []; piano.clear(); F = Q = drill = panel = host = null; store.save(); }
};
