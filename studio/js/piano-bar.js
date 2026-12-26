// piano-bar.js — คีย์บอร์ดหลายนิ้วสำหรับทุกโมดูล ไม่มีชื่อคีย์เป็นค่าเริ่มต้น
import { bus, store, input, activeNotes, pedalState, sustainState, midi as midiPort } from './core.js';
import { spellMidi, noteName, prettyName } from './theory-core.js';
import { hw } from './hardware-profiles.js';

const RANGES = { 25: [48, 72], 49: [36, 84], 61: [36, 96], 88: [21, 108] }, BLACK = new Set([1, 3, 6, 8, 10]), isBlack = m => BLACK.has(m % 12);
const LOW_ROW = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM'], HIGH_ROW = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU']; // ใช้ตำแหน่งปุ่ม จึงกดได้แม้เปิดแป้นไทย
const PEDALS = [['sustain', 'SUST', 'ซัสเทน'], ['sostenuto', 'SOST', 'ซอสเตนูโต'], ['soft', 'SOFT', 'อูนาคอร์ดา']], MARKS = ['target', 'right', 'left', 'ok', 'bad'];

export class PianoBar {
  constructor(host) {
    this.host = host; this.marks = new Map(); this.holds = new Map(); this.pointers = new Map(); this.keysDown = new Map(); this.elements = new Map(); this.key = 'C'; this.subs = [];
    host.innerHTML = `<div class="pb-bar"><div class="pb-pills"><button type="button" class="pb-hold" data-hold aria-pressed="false" hidden>HOLD SUST</button>${PEDALS.map(([id, text, name]) => `<button type="button" class="pill" data-pedal="${id}" aria-pressed="false" aria-label="เพดัล ${name}"><i></i><span>${text}</span></button>`).join('')}</div>
      <div class="pb-tools"><button type="button" data-act="lower" aria-label="เลื่อนไปทางเสียงต่ำ">ต่ำลง</button><label>ช่วงที่เห็น <select data-act="span"><option value="0">ทั้งหมด</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}">${n} ช่วงเสียง</option>`).join('')}</select></label><button type="button" data-act="higher" aria-label="เลื่อนไปทางเสียงสูง">สูงขึ้น</button><button type="button" data-act="peek" aria-pressed="false">แอบดูชื่อ</button><button type="button" data-act="hide">ซ่อนคีย์</button></div></div>
      <div class="pb-keys" role="group" aria-label="คีย์เปียโน"></div>`;
    this.keys = host.querySelector('.pb-keys'); this.bindPointers(); this.bindTools(); this.bindHold(); this.bindKeyboard();
    this.subs.push(bus.on('noteon', () => this.paint()), bus.on('noteoff', () => this.paint()), bus.on('pedal', () => { this.paintPedals(); this.paint(); }), bus.on('midi', () => this.updateHints()), bus.on('panic', () => { this.pointers.clear(); this.keysDown.clear(); this.clear(); }), bus.on('settings', ({ path }) => { if (path === '*' || path.startsWith('settings.keyboard') || path.startsWith('settings.hardware')) this.render(); }));
    this.render(); this.paintPedals();
  }
  get config() { return store.settings.keyboard; }
  get bounds() { return hw.id === 'home' ? RANGES[this.config.size] : [hw.min, hw.max]; } // DORM และ CUSTOM ล็อกตามคีย์จริง

  /* ---------- ช่วงคีย์ที่แสดง ---------- */
  window() {
    const [lo, hi] = this.bounds, span = this.config.span; if (!span || span * 12 >= hi - lo) return [lo, hi]; const c = Math.floor(this.config.focus / 12) * 12 - Math.floor((span - 1) / 2) * 12; let start = Math.max(lo, c), end = start + span * 12; if (end > hi) { end = hi; start = Math.max(lo, hi - span * 12); } while (isBlack(start)) start--; while (isBlack(end)) end++; return [start, end];
  }
  shift(octaves) { const [lo, hi] = this.bounds; store.set('settings.keyboard.focus', Math.min(hi, Math.max(lo, this.config.focus + octaves * 12))); }
  /** เลื่อนให้เห็นโน้ตเหล่านี้ เมื่อซูมอยู่ */
  focusOn(midis) { if (!midis.length || !this.config.span) return; const [a, b] = this.window(), lo = Math.min(...midis), hi = Math.max(...midis); if (lo >= a && hi <= b) return; store.set('settings.keyboard.focus', Math.round((lo + hi) / 2)); }
  render() {
    const { visible, peekLabels, span } = this.config, [lo, hi] = this.window(); this.host.querySelector('[data-hold]').hidden = !hw.noPedal; this.host.querySelector('[data-pedal=sustain]').hidden = hw.noPedal; this.host.classList.toggle('collapsed', !visible); this.host.querySelector('[data-act=hide]').textContent = visible ? 'ซ่อนคีย์' : 'แสดงคีย์'; this.host.querySelector('[data-act=peek]').setAttribute('aria-pressed', String(peekLabels)); this.host.querySelector('[data-act=span]').value = String(span); for (const a of ['lower', 'higher']) this.host.querySelector(`[data-act=${a}]`).disabled = !span || (a === 'lower' ? lo <= this.bounds[0] : hi >= this.bounds[1]);
    this.whites = []; for (let m = lo; m <= hi; m++) if (!isBlack(m)) this.whites.push(m); const w = 100 / this.whites.length; this.range = [lo, hi]; this.elements.clear(); this.keys.replaceChildren();
    const make = (m, cls, left, width) => { const e = document.createElement('div'); e.className = `pk ${cls}`; e.dataset.m = m; e.style.left = `${left}%`; e.style.width = `${width}%`; e.innerHTML = '<i class="pk-hold"></i><b class="pk-finger"></b><span class="pk-name"></span><kbd></kbd>'; this.keys.append(e); this.elements.set(m, e); };
    this.whites.forEach((m, i) => make(m, 'white', i * w, w)); this.whites.forEach((m, i) => { if (m + 1 <= hi && isBlack(m + 1)) make(m + 1, 'black', (i + 1) * w - w * 0.3, w * 0.6); }); this.updateLabels(); this.updateHints(); this.paint(); for (const [m, h] of this.holds) this.drawHold(m, h);
  }
  updateLabels() { const show = this.config.peekLabels; for (const [m, e] of this.elements) { const p = show ? spellMidi(m, this.key) : null; e.querySelector('.pk-name').textContent = p ? prettyName(p) + (noteName(p) === 'C' && !isBlack(m) ? p.octave : '') : ''; } }
  setKey(key) { this.key = key; this.updateLabels(); }

  /* ---------- สถานะบนคีย์ ---------- */
  paint() {
    const now = new Map(activeNotes().map(n => [n.midi, n])); for (const [m, e] of this.elements) { const n = now.get(m), k = this.marks.get(m); e.classList.toggle('pressed', !!n?.down); e.classList.toggle('latched', !!n && !n.down); for (const c of MARKS) e.classList.toggle(c, k?.state === c); const f = e.querySelector('.pk-finger'), t = k?.finger ? String(k.finger) : ''; if (f.textContent !== t) f.textContent = t; }
  }
  /** setTargets([{ midi, finger, hand:'RH'|'LH' }]) */
  setTargets(list) { this.marks.clear(); for (const t of list) this.marks.set(t.midi, { state: t.state || (t.hand === 'RH' ? 'right' : t.hand === 'LH' ? 'left' : 'target'), finger: t.finger >= 1 && t.finger <= 5 ? t.finger : null }); this.focusOn(list.map(t => t.midi)); this.paint(); }
  mark(midi, state, finger = null) { this.marks.set(midi, { state, finger }); this.paint(); }
  unmark(midi) { this.marks.delete(midi); this.paint(); }
  flash(midi, state, ms = 400) { const before = this.marks.get(midi), k = { state, finger: before?.finger ?? null }; this.marks.set(midi, k); this.paint(); setTimeout(() => { if (this.marks.get(midi) !== k) return; if (before) this.marks.set(midi, before); else this.marks.delete(midi); this.paint(); }, ms); }
  clear() { this.marks.clear(); for (const m of [...this.holds.keys()]) this.cancelHold(m); this.paint(); }

  /* ---------- ตัวบอกค้างแล้วปล่อย: แถบเต็ม = ถึงเวลายกนิ้ว ---------- */
  startHold(midi, durationMs, onRelease) { this.cancelHold(midi); const h = { start: performance.now(), durationMs, timer: 0 }; h.timer = setTimeout(() => { h.done = true; this.elements.get(midi)?.classList.add('release-now'); onRelease?.(midi); }, durationMs); this.holds.set(midi, h); this.drawHold(midi, h); }
  drawHold(midi, h) { const e = this.elements.get(midi); if (!e) return; const p = Math.min(1, (performance.now() - h.start) / h.durationMs); e.classList.add('holding'); e.classList.toggle('release-now', !!h.done); e.querySelector('.pk-hold').animate([{ transform: `scaleY(${p})` }, { transform: 'scaleY(1)' }], { duration: Math.max(1, h.durationMs * (1 - p)), fill: 'forwards', easing: 'linear' }); }
  cancelHold(midi) { const h = this.holds.get(midi); if (!h) return; clearTimeout(h.timer); this.holds.delete(midi); const e = this.elements.get(midi); if (!e) return; e.classList.remove('holding', 'release-now'); e.querySelector('.pk-hold').getAnimations().forEach(a => a.cancel()); }

  /* ---------- หลายนิ้วและการรูด ---------- */
  hit(x, y) { // หาคีย์จากตำแหน่งนิ้ว ไม่พึ่ง elementFromPoint จึงใช้กับ setPointerCapture ได้
    const r = this.keys.getBoundingClientRect(); if (x < r.left || x >= r.right || y < r.top - 12 || y > r.bottom + 12) return null; const w = r.width / this.whites.length, u = (x - r.left) / w, i = Math.min(this.whites.length - 1, Math.floor(u)), white = this.whites[i], [lo, hi] = this.range;
    if (y - r.top < r.height * 0.62) { const f = u - i; if (f < 0.3 && isBlack(white - 1) && white - 1 >= lo) return white - 1; if (f > 0.7 && isBlack(white + 1) && white + 1 <= hi) return white + 1; } return white;
  }
  bindPointers() {
    const k = this.keys, velocity = e => { const r = k.getBoundingClientRect(); return 50 + Math.round(65 * Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))); }, move = (id, m, v, t) => { const old = this.pointers.get(id); if (old === m) return; const source = `touch:${id}`; if (old !== null && old !== undefined) input.release(old, source, t); this.pointers.set(id, m); if (m !== null) input.press(m, v, source, t); };
    k.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button !== 0) return; e.preventDefault(); try { k.setPointerCapture(e.pointerId); } catch { /* นิ้วยกไปแล้ว */ } this.pointers.set(e.pointerId, null); move(e.pointerId, this.hit(e.clientX, e.clientY), velocity(e), e.timeStamp); });
    k.addEventListener('pointermove', e => { if (this.pointers.has(e.pointerId)) move(e.pointerId, this.hit(e.clientX, e.clientY), velocity(e), e.timeStamp); });
    const end = e => { if (!this.pointers.has(e.pointerId)) return; move(e.pointerId, null, 0, e.timeStamp); this.pointers.delete(e.pointerId); }; for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) k.addEventListener(t, end); k.addEventListener('contextmenu', e => e.preventDefault());
  }
  releaseAll() { for (const [id, m] of this.pointers) if (m !== null) input.release(m, `touch:${id}`); this.pointers.clear(); for (const [code, m] of this.keysDown) input.release(m, `key:${code}`); this.keysDown.clear(); }
  bindTools() {
    this.host.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.pedal) { const p = pedalState()[b.dataset.pedal]; input.setPedal(b.dataset.pedal, p.value > 0 ? 0 : 127, 'touch'); } const act = b.dataset.act; if (act === 'lower') this.shift(-1); if (act === 'higher') this.shift(1); if (act === 'peek') store.set('settings.keyboard.peekLabels', !this.config.peekLabels); if (act === 'hide') { this.releaseAll(); store.set('settings.keyboard.visible', !this.config.visible); } if (e.detail) b.blur(); });
    this.host.querySelector('[data-act=span]').addEventListener('change', e => { this.releaseAll(); store.set('settings.keyboard.span', Number(e.target.value)); e.target.blur(); });
  }
  bindHold() { // กดค้าง = ค้างเสียงเท่าที่กด, แตะสั้น = ล็อกไว้ แตะอีกทีเพื่อปล่อย
    const b = this.host.querySelector('[data-hold]'); let at = 0, was = false; const down = () => pedalState().sustain.value > 0, end = () => { if (!at) return; const held = performance.now() - at; at = 0; if (was || held > 300) input.setPedal('sustain', 0, 'touch'); };
    b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* นิ้วยกไปแล้ว */ } was = down(); at = performance.now(); input.setPedal('sustain', 127, 'touch'); }); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, end); b.addEventListener('contextmenu', e => e.preventDefault()); b.addEventListener('click', e => { if (!e.detail) input.setPedal('sustain', down() ? 0 : 127, 'touch'); });
  }
  paintPedals() { const p = pedalState(), s = sustainState(); this.host.querySelectorAll('[data-pedal]').forEach(b => { const x = p[b.dataset.pedal], isSustain = b.dataset.pedal === 'sustain'; b.setAttribute('aria-pressed', String(isSustain ? s !== 'up' : x.down)); b.classList.toggle('half', isSustain && s === 'half'); b.querySelector('i').style.transform = `scaleX(${x.value / 127})`; }); const h = this.host.querySelector('[data-hold]'); h.setAttribute('aria-pressed', String(s !== 'up')); }

  /* ---------- คีย์บอร์ดคอม (สำรอง) ---------- */
  qwertyBase() { const [lo, hi] = this.range, c = this.config.span ? Math.ceil(lo / 12) * 12 : Math.floor(this.config.focus / 12) * 12 - 12; return Math.max(Math.ceil(lo / 12) * 12, Math.min(c, Math.floor(hi / 12) * 12 - 24 < lo ? c : Math.floor(hi / 12) * 12 - 24)); }
  codeToMidi(code) { let i = LOW_ROW.indexOf(code); if (i >= 0) return this.qwertyBase() + i; i = HIGH_ROW.indexOf(code); return i >= 0 ? this.qwertyBase() + 12 + i : null; }
  updateHints() { const on = midiPort.status !== 'connected' && matchMedia('(pointer: fine)').matches, base = this.qwertyBase(); this.host.classList.toggle('hints', on); for (const [m, e] of this.elements) { const i = m - base, c = i >= 0 && i < 12 ? LOW_ROW[i] : i >= 12 && i < 24 ? HIGH_ROW[i - 12] : ''; e.querySelector('kbd').textContent = on && c ? c.replace(/Key|Digit/, '') : ''; } }
  bindKeyboard() {
    const blocked = e => e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || /^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName);
    this.onDown = e => { if (blocked(e)) return; if (e.code === 'Space') { if (e.target.tagName === 'BUTTON' && e.target.matches(':focus-visible')) return; e.preventDefault(); if (!e.repeat) input.setPedal('sustain', 127, 'key'); return; } const m = this.codeToMidi(e.code); if (m === null) return; e.preventDefault(); if (e.repeat || this.keysDown.has(e.code)) return; this.keysDown.set(e.code, m); input.press(m, 88, `key:${e.code}`, e.timeStamp); };
    this.onUp = e => { if (e.code === 'Space') { input.setPedal('sustain', 0, 'key'); return; } const m = this.keysDown.get(e.code); if (m === undefined) return; this.keysDown.delete(e.code); input.release(m, `key:${e.code}`, e.timeStamp); }; this.onBlur = () => this.releaseAll();
    addEventListener('keydown', this.onDown); addEventListener('keyup', this.onUp); addEventListener('blur', this.onBlur);
  }
  destroy() { this.releaseAll(); this.clear(); this.subs.forEach(f => f()); removeEventListener('keydown', this.onDown); removeEventListener('keyup', this.onUp); removeEventListener('blur', this.onBlur); this.host.replaceChildren(); }
}
