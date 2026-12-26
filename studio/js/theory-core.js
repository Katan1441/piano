// theory-core.js — การสะกดเสียง 15 คีย์, พจนานุกรมคอร์ด, ตัวเลขกำกับเบส
// Pitch = { letter:'C'..'B', alter:-3..3, octave } ตำแหน่งบนบรรทัดมาจาก letter+octave เท่านั้น เลข MIDI คำนวณแยก

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const NATURAL_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
const mod = (n, m) => ((n % m) + m) % m;

/* ---------- เสียง ---------- */
export const alterToText = a => (a === 0 ? '' : a === 2 ? 'x' : a > 0 ? (a % 2 ? '#' : '') + 'x'.repeat(Math.floor(a / 2)) : 'b'.repeat(-a));
export function textToAlter(t = '') {
  const s = t.replace(/♯/g, '#').replace(/♭/g, 'b').replace(/♮|n/g, '');
  return [...s].reduce((sum, c) => sum + (c === '#' ? 1 : c === 'x' ? 2 : c === 'b' ? -1 : 0), 0);
}
export const makePitch = (letter, alter = 0, octave = 4) => ({ letter, alter, octave });
export function parsePitch(text, defaultOctave = 4) {
  const m = /^\s*([A-Ga-g])(##|#x|x|♯♯|♯|#|bbb|bb|♭♭|♭|b|♮|n)?(-?\d+)?\s*$/.exec(String(text));
  if (!m) throw new Error(`อ่านชื่อโน้ตไม่ได้: ${text}`);
  return makePitch(m[1].toUpperCase(), textToAlter(m[2]), m[3] === undefined ? defaultOctave : Number(m[3]));
}
export const midiNumber = p => 12 * (p.octave + 1) + NATURAL_SEMITONES[p.letter] + p.alter; // Cb4 = 59, B#3 = 60
export const diatonicIndex = p => p.octave * 7 + LETTERS.indexOf(p.letter);                  // Cb4 อยู่ตำแหน่ง C4
export const pitchClass = p => mod(NATURAL_SEMITONES[p.letter] + p.alter, 12);
export const noteName = p => p.letter + alterToText(p.alter);
export const pitchName = p => noteName(p) + p.octave;
export const prettyName = p => p.letter + (p.alter > 0 ? '♯'.repeat(p.alter) : '♭'.repeat(-p.alter)); // ใช้ในข้อความ ไม่ใช้บนบรรทัดโน้ต
export const samePitch = (a, b) => a.letter === b.letter && a.alter === b.alter && a.octave === b.octave;

// เลื่อนเสียงโดยกำหนดทั้งจำนวนขั้น (ตัวอักษร) และครึ่งเสียง จึงสะกดถูกเสมอ
export function transpose(p, steps, semitones) {
  const index = diatonicIndex(p) + steps, letter = LETTERS[mod(index, 7)], octave = Math.floor(index / 7);
  return makePitch(letter, midiNumber(p) + semitones - midiNumber(makePitch(letter, 0, octave)), octave);
}
export function transposeInterval(p, interval, direction = 1) {
  const iv = typeof interval === 'string' ? parseInterval(interval) : interval;
  return transpose(p, direction * iv.steps, direction * iv.semitones);
}
export function parseInterval(text) { // P5, m3, M7, A4, d5, M9 ...
  const m = /^(P|M|m|A+|d+)(\d+)$/.exec(text); if (!m) throw new Error(`อ่านระยะห่างไม่ได้: ${text}`);
  const number = Number(m[2]), steps = number - 1, base = MAJOR_STEPS[steps % 7] + 12 * Math.floor(steps / 7), perfect = [0, 3, 4].includes(steps % 7), q = m[1];
  if (number < 1 || (perfect ? 'Mm' : 'P').includes(q)) throw new Error(`ไม่มีระยะห่างนี้: ${text}`);
  const delta = q === 'P' || q === 'M' ? 0 : q === 'm' ? -1 : q[0] === 'A' ? q.length : perfect ? -q.length : -q.length - 1;
  return { name: text, number, steps, semitones: base + delta };
}
export function intervalBetween(a, b) {
  let low = a, high = b; if (diatonicIndex(b) < diatonicIndex(a) || (diatonicIndex(a) === diatonicIndex(b) && midiNumber(b) < midiNumber(a))) [low, high] = [b, a];
  const steps = diatonicIndex(high) - diatonicIndex(low), semitones = midiNumber(high) - midiNumber(low), delta = semitones - (MAJOR_STEPS[steps % 7] + 12 * Math.floor(steps / 7)), perfect = [0, 3, 4].includes(steps % 7);
  const quality = delta === 0 ? (perfect ? 'P' : 'M') : delta > 0 ? 'A'.repeat(delta) : perfect ? 'd'.repeat(-delta) : delta === -1 ? 'm' : 'd'.repeat(-delta - 1);
  return { name: quality + (steps + 1), number: steps + 1, steps, semitones };
}

/* ---------- 15 เครื่องหมายประจำคีย์ ---------- */
export const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'], FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
export const KEY_SIGNATURE_OCTAVES = {
  treble: { sharp: [5, 5, 5, 5, 4, 5, 4], flat: [4, 5, 4, 5, 4, 5, 4] }, // F5 C5 G5 D5 A4 E5 B4 / B4 E5 A4 D5 G4 C5 F4
  bass:   { sharp: [3, 3, 3, 3, 2, 3, 2], flat: [2, 3, 2, 3, 2, 3, 2] }  // F3 C3 G3 D3 A2 E3 B2 / B2 E3 A2 D3 G2 C3 F2
};
const KEY_TABLE = [['Cb', 'Ab', -7], ['Gb', 'Eb', -6], ['Db', 'Bb', -5], ['Ab', 'F', -4], ['Eb', 'C', -3], ['Bb', 'G', -2], ['F', 'D', -1], ['C', 'A', 0], ['G', 'E', 1], ['D', 'B', 2], ['A', 'F#', 3], ['E', 'C#', 4], ['B', 'G#', 5], ['F#', 'D#', 6], ['C#', 'A#', 7]];
export const KEYS = Object.freeze(Object.fromEntries(KEY_TABLE.map(([major, minor, fifths]) => {
  const letters = (fifths >= 0 ? SHARP_ORDER : FLAT_ORDER).slice(0, Math.abs(fifths)), alter = Math.sign(fifths);
  return [major, Object.freeze({ id: major, major, minor, fifths, alterations: Object.freeze(Object.fromEntries(letters.map(l => [l, alter]))) })];
})));
export const KEY_IDS = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb'];
export function getKey(id = 'C') { // รับ 'D' หรือไมเนอร์ 'Bm'
  if (typeof id === 'object') return id; const minor = /^([A-G][#b]?)m$/.exec(id);
  const key = minor ? Object.values(KEYS).find(k => k.minor === minor[1]) : KEYS[id]; if (!key) throw new Error(`ไม่รู้จักคีย์: ${id}`); return key;
}
export const keyAlter = (key, letter) => getKey(key).alterations[letter] || 0;
export function keySignature(key, clef = 'treble') {
  const k = getKey(key), sharp = k.fifths >= 0, order = sharp ? SHARP_ORDER : FLAT_ORDER, octaves = KEY_SIGNATURE_OCTAVES[clef][sharp ? 'sharp' : 'flat'];
  return order.slice(0, Math.abs(k.fifths)).map((letter, i) => makePitch(letter, sharp ? 1 : -1, octaves[i]));
}

/* ---------- สเกล ---------- */
export const SCALES = {
  major: ['1', '2', '3', '4', '5', '6', '7'], naturalMinor: ['1', '2', 'b3', '4', '5', 'b6', 'b7'], harmonicMinor: ['1', '2', 'b3', '4', '5', 'b6', '7'], melodicMinor: ['1', '2', 'b3', '4', '5', '6', '7'],
  dorian: ['1', '2', 'b3', '4', '5', '6', 'b7'], phrygian: ['1', 'b2', 'b3', '4', '5', 'b6', 'b7'], lydian: ['1', '2', '3', '#4', '5', '6', '7'], mixolydian: ['1', '2', '3', '4', '5', '6', 'b7'], locrian: ['1', 'b2', 'b3', '4', 'b5', 'b6', 'b7'],
  majorPentatonic: ['1', '2', '3', '5', '6'], minorPentatonic: ['1', 'b3', '4', '5', 'b7'], blues: ['1', 'b3', '4', 'b5', '5', 'b7']
};
export function degreeToInterval(degree) {
  const m = /^(bb|b|##|#)?(\d+)$/.exec(degree); if (!m) throw new Error(`อ่านลำดับขั้นไม่ได้: ${degree}`);
  const steps = Number(m[2]) - 1; return { steps, semitones: MAJOR_STEPS[steps % 7] + 12 * Math.floor(steps / 7) + textToAlter(m[1]) };
}
const addDegree = (root, degree) => { const { steps, semitones } = degreeToInterval(degree); return transpose(root, steps, semitones); };
export function scale(tonic, type = 'major', octave = 4) {
  const root = typeof tonic === 'string' ? { ...parsePitch(tonic, octave) } : tonic; if (!SCALES[type]) throw new Error(`ไม่รู้จักสเกล: ${type}`);
  return SCALES[type].map(d => addDegree(root, d));
}
// เลือกชื่อโน้ตของเลข MIDI ให้เข้ากับคีย์
export function spellMidi(midi, key = 'C') {
  const k = getKey(key), pc = mod(midi, 12), build = (letter, alter) => makePitch(letter, alter, Math.round((midi - alter - NATURAL_SEMITONES[letter]) / 12) - 1);
  for (const l of LETTERS) if (mod(NATURAL_SEMITONES[l] + keyAlter(k, l), 12) === pc) return build(l, keyAlter(k, l));
  for (const l of LETTERS) if (NATURAL_SEMITONES[l] === pc) return build(l, 0);
  const alter = k.fifths < 0 ? -1 : 1; return build(LETTERS.find(l => mod(NATURAL_SEMITONES[l] + alter, 12) === pc), alter);
}

/* ---------- พจนานุกรมคอร์ด: omit = เสียงที่มักละตอนเล่นจริง ---------- */
const F = (label, degrees, aliases = [], omit = []) => ({ label, degrees: degrees.split(' '), aliases, omit });
export const CHORDS = {
  maj: F('', '1 3 5', ['maj', 'M']), min: F('m', '1 b3 5', ['m', 'min', '-']), dim: F('dim', '1 b3 b5', ['dim', 'o', '°']), aug: F('aug', '1 3 #5', ['aug', '+']),
  sus2: F('sus2', '1 2 5', ['2']), sus4: F('sus4', '1 4 5', ['sus', '4']), 5: F('5', '1 5'),
  6: F('6', '1 3 5 6', ['maj6', 'M6']), m6: F('m6', '1 b3 5 6', ['min6', '-6']), '6/9': F('6/9', '1 3 5 6 9', ['69', 'maj6/9', '6add9']), 'm6/9': F('m6/9', '1 b3 5 6 9', ['m69', 'min6/9', '-6/9']),
  add9: F('add9', '1 3 5 9', ['add2', 'majadd9']), madd9: F('madd9', '1 b3 5 9', ['madd2', 'minadd9']), add11: F('add11', '1 3 5 11', ['add4']), 'add#11': F('add#11', '1 3 5 #11', ['add#4']),
  7: F('7', '1 3 5 b7', ['dom7', 'dom']), maj7: F('maj7', '1 3 5 7', ['M7', 'Δ7', 'Δ', '^7', '^']), m7: F('m7', '1 b3 5 b7', ['min7', '-7']), mMaj7: F('mMaj7', '1 b3 5 7', ['mmaj7', 'mM7', 'minmaj7', 'mΔ7', 'mΔ', '-maj7', '-Δ7']),
  dim7: F('dim7', '1 b3 b5 bb7', ['o7', '°7']), m7b5: F('m7b5', '1 b3 b5 b7', ['ø7', 'ø', 'min7b5', '-7b5', 'halfdim', 'halfdim7']), '7sus4': F('7sus4', '1 4 5 b7', ['7sus']), '9sus4': F('9sus4', '1 4 5 b7 9', ['9sus']), '13sus4': F('13sus4', '1 4 5 b7 9 13', ['13sus']), '7sus2': F('7sus2', '1 2 5 b7'),
  'maj7#5': F('maj7#5', '1 3 #5 7', ['augmaj7', '+maj7', 'M7#5', 'maj7+5', 'Δ7#5']), maj7b5: F('maj7b5', '1 3 b5 7', ['M7b5', 'Δ7b5']), 'maj7#11': F('maj7#11', '1 3 5 7 #11', ['M7#11', 'Δ7#11']),
  9: F('9', '1 3 5 b7 9', ['dom9'], ['5']), m9: F('m9', '1 b3 5 b7 9', ['min9', '-9'], ['5']), maj9: F('maj9', '1 3 5 7 9', ['M9', 'Δ9'], ['5']), mMaj9: F('mMaj9', '1 b3 5 7 9', ['mmaj9', 'mM9'], ['5']),
  11: F('11', '1 3 5 b7 9 11', ['dom11'], ['3']), m11: F('m11', '1 b3 5 b7 9 11', ['min11', '-11'], ['5']), maj11: F('maj11', '1 3 5 7 9 11', ['M11'], ['3']),
  13: F('13', '1 3 5 b7 9 11 13', ['dom13'], ['5', '11']), m13: F('m13', '1 b3 5 b7 9 11 13', ['min13', '-13'], ['5', '11']), maj13: F('maj13', '1 3 5 7 9 11 13', ['M13', 'Δ13'], ['5', '11']),
  '7b5': F('7b5', '1 3 b5 b7', ['7-5']), '7#5': F('7#5', '1 3 #5 b7', ['7+5', '+7', '7+', 'aug7']), '7b9': F('7b9', '1 3 5 b7 b9', ['7-9']), '7#9': F('7#9', '1 3 5 b7 #9', ['7+9']), '7#11': F('7#11', '1 3 5 b7 #11', ['7+11']), '7b13': F('7b13', '1 3 5 b7 b13', ['7-13'], ['5']),
  '7b5b9': F('7b5b9', '1 3 b5 b7 b9'), '7b5#9': F('7b5#9', '1 3 b5 b7 #9'), '7#5b9': F('7#5b9', '1 3 #5 b7 b9', ['7b9#5']), '7#9#5': F('7#9#5', '1 3 #5 b7 #9', ['7#5#9']), '7b9#9': F('7b9#9', '1 3 5 b7 b9 #9'),
  '7b9#11': F('7b9#11', '1 3 5 b7 b9 #11'), '7#9#11': F('7#9#11', '1 3 5 b7 #9 #11'), '7b9b13': F('7b9b13', '1 3 5 b7 b9 b13', [], ['5']), '7#9b13': F('7#9b13', '1 3 5 b7 #9 b13', [], ['5']), '7#11b13': F('7#11b13', '1 3 5 b7 #11 b13', [], ['5']), '7b9#11b13': F('7b9#11b13', '1 3 5 b7 b9 #11 b13', [], ['5']),
  '7alt': F('7alt', '1 3 b7 b9 #9 #11 b13', ['alt']), '9#11': F('9#11', '1 3 5 b7 9 #11', [], ['5']), '13b9': F('13b9', '1 3 5 b7 b9 13', [], ['5']), '13#11': F('13#11', '1 3 5 b7 9 #11 13', [], ['5']), 'maj9#11': F('maj9#11', '1 3 5 7 9 #11', [], ['5']), 'maj13#11': F('maj13#11', '1 3 5 7 9 #11 13', [], ['5']),
  // โครงซ้อนคู่ 4: นับจากโน้ตต่ำสุดของรูปมือ
  quartal: F('quartal', '1 4 b7 b10', ['q', 'quartal4']), quartal3: F('quartal3', '1 4 b7', ['q3']), soWhat: F('soWhat', '1 4 b7 b10 12', ['sowhat'])
};
const ALIASES = new Map(); for (const [id, c] of Object.entries(CHORDS)) for (const a of [id, c.label, ...c.aliases]) if (!ALIASES.has(a)) ALIASES.set(a, id);
const ALIAS_LIST = [...ALIASES.keys()].sort((a, b) => b.length - a.length);
const degreeNumber = d => Number(d.replace(/^[b#]+/, '')), degreeSemis = d => degreeToInterval(d).semitones;
const sortDegrees = list => [...new Set(list)].sort((a, b) => degreeSemis(a) - degreeSemis(b) || degreeNumber(a) - degreeNumber(b));

function normalizeSuffix(text) {
  return text.replace(/♯/g, '#').replace(/♭/g, 'b').replace(/[−–]/g, '-').replace(/[\s(),]/g, '').replace(/major|maj/gi, 'maj').replace(/minor|min/gi, 'm').replace(/^MA(?=\d|$)/i, m => (m[0] === 'M' ? 'maj' : m)).replace(/^mi(?=\d|$)/, 'm').replace(/dim/gi, 'dim').replace(/aug/gi, 'aug').replace(/sus/gi, 'sus').replace(/add/gi, 'add').replace(/so-?what/i, 'sowhat').replace(/quartal/i, 'quartal');
}
function applyMods(degrees, mods) { // b5 #5 แทนคู่ 5, b9 #9 แทน 9 ธรรมชาติ, ซ้ำสองตัวเก็บทั้งคู่
  let out = [...degrees]; const touched = new Set();
  for (const m of mods) {
    const no = /^(?:no|omit)(\d+)$/.exec(m); if (no) { out = out.filter(d => degreeNumber(d) !== Number(no[1])); continue; }
    const degree = m.replace(/^add/, '').replace(/^\+/, '#').replace(/^-/, 'b'), n = degreeNumber(degree); if (/^sus/.test(m)) { out = out.filter(d => degreeNumber(d) !== 3); out.push(m === 'sus2' ? '2' : '4'); continue; }
    if (!/^add/.test(m) && !touched.has(n)) out = out.filter(d => d !== String(n)); touched.add(n); out.push(degree);
  }
  return sortDegrees(out);
}
const MOD = /^(?:add(?:#11|b13|b9|#9|13|11|9|6|4|2)|(?:no|omit)(?:3|5|7|9|11)|sus[24]|[b#+-](?:13|11|9|5))/;
function parseSuffix(raw) {
  const s = normalizeSuffix(raw); if (s === '') return { id: 'maj', degrees: CHORDS.maj.degrees }; if (ALIASES.has(s)) { const id = ALIASES.get(s); return { id, degrees: CHORDS[id].degrees }; }
  for (const a of ALIAS_LIST) {
    if (!s.startsWith(a)) continue; let rest = s.slice(a.length); const mods = []; for (let m; rest && (m = MOD.exec(rest)); rest = rest.slice(m[0].length)) mods.push(m[0]); if (rest) continue;
    const base = CHORDS[ALIASES.get(a)], degrees = applyMods(base.degrees, mods), known = Object.entries(CHORDS).find(([, c]) => sortDegrees(c.degrees).join() === degrees.join()); return { id: known ? known[0] : null, degrees };
  }
  return null;
}
const ROOT = /^([A-G])(##|x|bb|♯|♭|#|b)?/;
function readChord(text) { const m = ROOT.exec(text); if (!m) return null; const s = parseSuffix(text.slice(m[0].length)); return s && { root: { letter: m[1], alter: textToAlter(m[2]) }, ...s }; }

/** parseChord('C7#9b13') · 'G/B' · 'D/C7' (โพลีคอร์ด) · 'N6','bII6','It+6','Fr+6','Ger+6' (ต้องระบุ key) */
export function parseChord(symbol, { key = 'C' } = {}) {
  const text = String(symbol).trim().replace(/♯/g, '#').replace(/♭/g, 'b'), special = /^(N6|bII6|It\+?6|Fr\+?6|Ger\+?6)$/i.exec(text);
  if (special) { const s = special[1].toLowerCase(); return s === 'n6' || s === 'bii6' ? neapolitanSixth(key) : augmentedSixth(s.startsWith('it') ? 'It' : s.startsWith('fr') ? 'Fr' : 'Ger', key); }
  const whole = readChord(text); if (whole) return { type: 'chord', symbol: text, bass: null, ...whole, tones: tonesOf(whole.root, whole.degrees) };
  const cut = text.lastIndexOf('/'); if (cut > 0) {
    const top = readChord(text.slice(0, cut).trim()), low = text.slice(cut + 1).trim(), note = /^([A-G])(##|x|bb|#|b)?$/.exec(low);
    if (top && note) return { type: 'slash', symbol: text, ...top, bass: { letter: note[1], alter: textToAlter(note[2]) }, tones: tonesOf(top.root, top.degrees) };
    const lower = top && readChord(low); if (lower) return { type: 'poly', symbol: text, upper: { ...top, tones: tonesOf(top.root, top.degrees) }, lower: { ...lower, tones: tonesOf(lower.root, lower.degrees) }, root: lower.root, bass: null };
  }
  throw new Error(`อ่านคอร์ดไม่ได้: ${symbol}`);
}
const tonesOf = (root, degrees) => degrees.map(degree => { const p = addDegree(makePitch(root.letter, root.alter, 4), degree); return { degree, letter: p.letter, alter: p.alter }; });

/** คืนเสียงที่สะกดถูกต้อง เรียงจากต่ำไปสูง: inversion เลื่อนเสียงล่างขึ้นคู่แปด, practical ละเสียงที่มักไม่เล่น */
export function chordPitches(chord, { octave = 4, inversion = 0, practical = false } = {}) {
  const c = typeof chord === 'string' ? parseChord(chord) : chord; if (c.pitches) return c.pitches.map(p => ({ ...p, octave: p.octave + octave - 4 }));
  const build = (x, o) => { const omit = practical && CHORDS[x.id] ? CHORDS[x.id].omit : [], root = makePitch(x.root.letter, x.root.alter, o); return x.degrees.filter(d => !omit.includes(d)).map(d => addDegree(root, d)); };
  if (c.type === 'poly') { const low = build(c.lower, octave), top = Math.max(...low.map(midiNumber)); let o = octave, up = build(c.upper, o); while (Math.min(...up.map(midiNumber)) <= top) up = build(c.upper, ++o); return [...low, ...up]; }
  let notes = build(c, octave); for (let i = 0; i < inversion % notes.length; i++) { const p = notes.shift(); let up = { ...p, octave: p.octave + 1 }; while (midiNumber(up) <= midiNumber(notes[notes.length - 1])) up = { ...up, octave: up.octave + 1 }; notes.push(up); }
  if (c.bass) {
    const i = c.degrees.length <= 4 ? inversionOf(c, c.bass) : null; if (i) return chordPitches({ ...c, bass: null }, { octave: octave - 1, inversion: i, practical }); // G/B = B D G ชิดกัน
    let b = makePitch(c.bass.letter, c.bass.alter, notes[0].octave); while (midiNumber(b) >= midiNumber(notes[0])) b = { ...b, octave: b.octave - 1 }; if (i !== 0) notes = [b, ...notes.filter(p => !(p.letter === b.letter && p.alter === b.alter))];
  }
  return notes;
}
export const chordSymbol = c => (c.type === 'chord' && c.id ? noteName({ ...c.root }) + CHORDS[c.id].label : c.symbol);

/* ---------- คอร์ดโครมาติก ---------- */
const tonicOf = key => { const m = /^([A-G](?:#|b)?)(m)?$/.exec(typeof key === 'string' ? key : key.major); if (!m) throw new Error(`ไม่รู้จักคีย์: ${key}`); return parsePitch(m[1], 4); };
export function neapolitanSixth(key = 'C') { // bII เมเจอร์ พลิกกลับขั้นที่ 1: ใน C = F Ab Db
  const root = addDegree(tonicOf(key), 'b2'), pitches = [addDegree(root, '3'), addDegree(root, '5'), { ...root, octave: root.octave + 1 }];
  return { type: 'neapolitan', symbol: 'N6', id: 'maj', root: { letter: root.letter, alter: root.alter }, degrees: ['1', '3', '5'], tones: tonesOf(root, ['1', '3', '5']), inversion: 1, figures: ['6', '3'], bass: null, pitches, resolvesTo: 'V' };
}
export function augmentedSixth(kind = 'It', key = 'C') { // b6 · 1 · (2 หรือ b3) · #4
  const t = tonicOf(key), low = { ...addDegree(t, 'b6') }; low.octave -= 1; const middle = { It: [], Fr: ['2'], Ger: ['b3'] }[kind]; if (!middle) throw new Error(`ไม่รู้จักคอร์ดคู่ 6 ออกเมนเต็ด: ${kind}`);
  const pitches = [low, t, ...middle.map(d => addDegree(t, d)), addDegree(t, '#4')]; return { type: 'augmentedSixth', symbol: `${kind}+6`, id: null, root: { letter: low.letter, alter: low.alter }, degrees: ['b6', '1', ...middle, '#4'], tones: pitches.map((p, i) => ({ degree: ['b6', '1', ...middle, '#4'][i], letter: p.letter, alter: p.alter })), bass: null, pitches, resolvesTo: 'V' };
}
export function picardyThird(minorTonic, octave = 4) { // จบคีย์ไมเนอร์ด้วยคอร์ดเมเจอร์
  const root = parsePitch(String(minorTonic).replace(/m$/, ''), octave), pitches = ['1', '3', '5'].map(d => addDegree(root, d)); return { type: 'picardy', symbol: noteName(root), pitches, from: addDegree(root, 'b3'), to: pitches[1] };
}

/* ---------- คอร์ดในคีย์ ---------- */
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'], TRIAD_ROMAN = { maj: r => r, min: r => r.toLowerCase(), dim: r => r.toLowerCase() + '°', aug: r => r + '+' };
export function diatonicChords(tonic, type = 'major', { sevenths = false } = {}) {
  const s = scale(tonic, type, 4), at = i => ({ ...s[i % 7], octave: s[i % 7].octave + Math.floor(i / 7) });
  return s.map((root, i) => {
    const notes = (sevenths ? [0, 2, 4, 6] : [0, 2, 4]).map(k => at(i + k)), semis = notes.map(p => midiNumber(p) - midiNumber(notes[0])).join(), id = Object.keys(CHORDS).find(k => CHORDS[k].degrees.length === notes.length && CHORDS[k].degrees.every(d => d !== '2' && d !== '4') && CHORDS[k].degrees.map(degreeSemis).join() === semis);
    const tri = notes.slice(0, 3).map(p => midiNumber(p) - midiNumber(notes[0])).join(), kind = { '0,4,7': 'maj', '0,3,7': 'min', '0,3,6': 'dim', '0,4,8': 'aug' }[tri];
    const roman = sevenths ? (id === 'm7b5' ? ROMAN[i].toLowerCase() + 'ø7' : TRIAD_ROMAN[kind](ROMAN[i]) + (id === 'maj7' || id === 'mMaj7' || id === 'maj7#5' ? 'maj7' : '7')) : TRIAD_ROMAN[kind](ROMAN[i]); return { degree: i + 1, roman, id, symbol: noteName(root) + CHORDS[id].label, pitches: notes };
  });
}

/* ---------- ตัวเลขกำกับเบสและเลขนิ้ว ---------- */
const FIGURES = {
  triad: [['5', '3'], ['6', '3'], ['6', '4']], seventh: [['7'], ['6', '5'], ['4', '3'], ['4', '2']]
}, INVERSION_LABELS = ['รูปพื้นฐาน', 'พลิกกลับขั้นที่ 1', 'พลิกกลับขั้นที่ 2', 'พลิกกลับขั้นที่ 3'], INVERSION_LABELS_EN = ['Root position', '1st inversion', '2nd inversion', '3rd inversion'];
export function figuredBass(kind, inversion = 0) {
  const f = FIGURES[kind]?.[inversion]; if (!f) throw new Error(`ไม่มีการพลิกกลับนี้: ${kind} ${inversion}`); return { kind, inversion, figures: [...f], text: f.join('/'), label: INVERSION_LABELS[inversion], labelEn: INVERSION_LABELS_EN[inversion] };
}
export function inversionOf(chord, bassPitch) { // เสียงล่างสุดคือสมาชิกลำดับที่เท่าไร (null = ไม่ใช่เสียงในคอร์ด)
  const i = chord.tones.findIndex(t => t.letter === bassPitch.letter && t.alter === bassPitch.alter); return i < 0 || i > 3 ? null : i;
}
const FINGERINGS = { triad: { RH: [[1, 3, 5], [1, 2, 5], [1, 3, 5]], LH: [[5, 3, 1], [5, 3, 1], [5, 2, 1]] }, seventh: { RH: [[1, 2, 3, 5], [1, 2, 4, 5], [1, 2, 3, 5], [1, 2, 3, 5]], LH: [[5, 3, 2, 1], [5, 3, 2, 1], [5, 3, 2, 1], [5, 4, 2, 1]] } };
export function fingering(hand, kind, inversion = 0) { const f = FINGERINGS[kind]?.[hand]?.[inversion]; if (!f) throw new Error(`ไม่มีเลขนิ้วสำหรับ ${hand} ${kind} ${inversion}`); return [...f]; } // เรียงจากโน้ตต่ำไปสูง

/* ---------- ทายคอร์ดจากคีย์ที่กด ---------- */
const DETECT = ['maj', 'min', 'dim', 'aug', '7', 'maj7', 'm7', 'mMaj7', 'm7b5', 'dim7', 'sus4', 'sus2', '6', 'm6', '7sus4', 'add9', 'madd9', '9', 'm9', 'maj9', '6/9', 'm6/9', '7b9', '7#9', '7#5', '7b5', 'maj7#5', 'maj7b5', '7#11', 'maj7#11', '9sus4', '11', 'm11', '13', 'maj13', 'm13', '5'];
export function detectChord(midis, key = 'C') {
  const sorted = [...new Set(midis)].sort((a, b) => a - b); if (sorted.length < 2) return null; const pcs = [...new Set(sorted.map(m => mod(m, 12)))], bass = mod(sorted[0], 12), found = [];
  for (const root of pcs) DETECT.forEach((id, rank) => {
    const all = CHORDS[id].degrees.map(d => mod(degreeSemis(d), 12)), need = CHORDS[id].degrees.filter(d => !CHORDS[id].omit.includes(d)).map(d => mod(degreeSemis(d), 12)), have = pcs.map(p => mod(p - root, 12));
    if (have.every(x => all.includes(x)) && need.every(x => have.includes(x))) found.push({ id, root, score: rank + (root === bass ? 0 : 6) + (all.length - have.length) * 4 });
  });
  if (!found.length) return null; const best = found.sort((a, b) => a.score - b.score)[0], r = spellMidi(60 + best.root, key), b = tonesOf(r, CHORDS[best.id].degrees).find(t => mod(NATURAL_SEMITONES[t.letter] + t.alter, 12) === bass), symbol = noteName(r) + CHORDS[best.id].label;
  return { id: best.id, root: { letter: r.letter, alter: r.alter }, symbol: best.root === bass || !b ? symbol : `${symbol}/${noteName(b)}`, inverted: best.root !== bass };
}
