// app.js — เปลือกแอป 5 แท็บ แถบบน ลิ้นชักตั้งค่า และการล้างทุกอย่างเมื่อเปลี่ยนแท็บ
import { bus, store, audio, scheduler, metronome, midi, input, wakeLock, panic, pedalState } from './core.js';
import { PianoBar } from './piano-bar.js';
import { hw, mountProfiles } from './hardware-profiles.js';
import { mountGlossary } from './thai-glossary.js';
import sightReading from './sight-reading.js';
import rhythmPedal from './rhythm-pedal.js';
import technique, { metro } from './technique.js';
import theory from './theory-chords.js';
import jamCoach, { resumeSession } from './jam-coach.js';

const $ = id => document.getElementById(id), piano = new PianoBar($('piano')), TABS = [sightReading, rhythmPedal, technique, theory, jamCoach]; // แต่ละโมดูล = { id, label, title, mount(host, ctx), unmount() }

/* ---------- ตัวสลับแท็บ ---------- */
let current = null;
function show(id, { push = true, force = false } = {}) {
  const tab = TABS.find(t => t.id === id) || TABS[0]; if (tab === current && !force) return; if (current) { try { current.unmount(); } catch (e) { console.error(e); } } scheduler.clear(); metronome.stop(); metro.stop(); piano.clear(); // ล้างเสียงที่จองไว้และเครื่องหมายบนคีย์ทุกครั้ง
  current = tab; $('view').replaceChildren(); tab.mount($('view'), { piano, store }); document.querySelectorAll('#tabs [data-tab]').forEach(b => { const on = b.dataset.tab === tab.id; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }); $('view').setAttribute('aria-labelledby', `tab-${tab.id}`); document.title = `${tab.title} · Piano Mastery Studio`; store.set('settings.lastTab', tab.id); if (push && location.hash !== `#${tab.id}`) history.replaceState(null, '', `#${tab.id}`);
}
$('tabs').innerHTML = TABS.map(t => `<button type="button" role="tab" id="tab-${t.id}" data-tab="${t.id}" aria-controls="view">${t.label}</button>`).join(''); $('tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) { show(b.dataset.tab); if (e.detail) b.blur(); } };
$('tabs').onkeydown = e => { const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!step) return; e.preventDefault(); const n = TABS[(TABS.indexOf(current) + step + TABS.length) % TABS.length]; show(n.id); $(`tab-${n.id}`).focus(); }; addEventListener('hashchange', () => show(location.hash.slice(1), { push: false })); bus.on('navigate', ({ tab }) => show(tab, { force: true })); // ลิงก์ตรงจากโค้ช

/* ---------- แถบบน ---------- */
const applyTheme = () => { document.documentElement.dataset.theme = store.settings.theme; $('theme').textContent = store.settings.theme === 'dark' ? 'โหมดสว่าง' : 'โหมดมืด'; }; $('theme').onclick = () => { store.set('settings.theme', store.settings.theme === 'dark' ? 'light' : 'dark'); applyTheme(); };
$('panic').onclick = () => { panic(); $('panic').classList.add('done'); setTimeout(() => $('panic').classList.remove('done'), 500); }; const MIDI_TEXT = { idle: 'ต่อเปียโน', waiting: 'ยังไม่พบเปียโน', denied: 'MIDI ไม่ได้รับอนุญาต', unsupported: 'ไม่รองรับ MIDI' };
bus.on('midi', ({ status, active }) => { const b = $('midi'); b.classList.toggle('on', status === 'connected'); b.textContent = status === 'connected' ? (active.length > 1 ? `ต่อแล้ว ${active.length} เครื่อง` : `ต่อแล้ว: ${active[0].name}`) : MIDI_TEXT[status]; }); $('midi').onclick = () => { if (midi.status === 'connected' || midi.status === 'unsupported' || midi.status === 'denied') openDrawer(); midi.connect(); };
const paintWake = () => { const b = $('wake'); b.setAttribute('aria-pressed', String(wakeLock.active)); b.disabled = !wakeLock.supported; b.textContent = !wakeLock.supported ? 'กันจอดับไม่ได้' : wakeLock.active ? 'จอไม่ดับ' : store.settings.wakeLock ? 'รอกันจอดับ' : 'จอดับได้'; }; bus.on('wakelock', paintWake); let wokeAt = null; $('wake').onpointerdown = () => { wokeAt = wakeLock.active; }; $('wake').onclick = async () => { const was = wokeAt ?? wakeLock.active; wokeAt = null; await wakeLock.toggle(!was); if (!was && !wakeLock.active) { $('wake').textContent = 'เครื่องยังไม่ยอมกันจอดับ'; setTimeout(paintWake, 2000); } }; addEventListener('pointerdown', () => { if (store.settings.wakeLock && !wakeLock.active) wakeLock.apply(); });

/* ---------- ลิ้นชักตั้งค่า ---------- */
const PEDAL_NAMES = [['sustain', 'ซัสเทน (CC64)'], ['sostenuto', 'ซอสเตนูโต (CC66)'], ['soft', 'อูนาคอร์ดา (CC67)']], row = (id, label, control, hint = '') => `<label class="row" for="${id}"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>${control}</label>`, options = (list, value) => list.map(([v, t]) => `<option value="${v}"${String(v) === String(value) ? ' selected' : ''}>${t}</option>`).join('');
let drawerOff = [], calibration = null;
function openDrawer() {
  const d = $('drawer'); if (d.open) return; const s = store.settings;
  d.innerHTML = `<header><h2>ตั้งค่าและปรับเทียบ</h2><button type="button" data-do="close">ปิด</button></header><p class="note" aria-live="polite"></p>
  <h3>เปียโน MIDI</h3>${row('d-device', 'เครื่องที่ใช้', '<select id="d-device"></select>')}<p class="midi-help"></p>${row('d-curve', 'น้ำหนักนิ้ว', `<select id="d-curve">${options([['soft', 'เบามือ: กดเบาก็ดัง'], ['linear', 'ตามจริง'], ['hard', 'หนักมือ: ต้องกดแรง'], ['tame', 'คีย์สปริงเบา: ลดเสียงพุ่ง']], s.velocityCurve)}</select>`, '<span class="last-velocity">ลองกดเปียโนเพื่อดูแรงกด</span>')}${row('d-sound', 'เสียงแอปเมื่อกดเปียโนจริง', `<input type="checkbox" id="d-sound"${s.midiSound ? ' checked' : ''}>`, 'ปิดไว้ถ้าเปียโนมีเสียงในตัว')}
  <h3>เพดัล</h3><p>ถ้าแถบเต็มตอนยังไม่เหยียบ ให้เปิดกลับขั้ว</p>${PEDAL_NAMES.map(([id, name]) => `<label class="row" for="d-${id}"><span>${name}<span class="meter" data-meter="${id}"><i></i></span></span><span class="invert">กลับขั้ว<input type="checkbox" id="d-${id}"${s.invertPedals[id] ? ' checked' : ''}></span></label>`).join('')}
  <h3>เสียง</h3>${row('d-volume', 'ระดับเสียง', `<input type="range" id="d-volume" min="0" max="1" step="0.05" value="${s.masterVolume}">`)}${row('d-latency', 'ชดเชยความหน่วงเสียง', `<input type="range" id="d-latency" min="-50" max="400" step="5" value="${s.latencyOffsetMs}">`, `<output class="latency">${s.latencyOffsetMs} ms</output>`)}<div class="bar"><button type="button" data-do="calibrate">วัดความหน่วงให้</button></div>
  <h3>แถบคีย์</h3>${row('d-size', 'จำนวนคีย์', `<select id="d-size"${hw.id === 'home' ? '' : ' disabled'}>${options(hw.id === 'home' ? [[25, '25 คีย์'], [49, '49 คีย์'], [61, '61 คีย์'], [88, '88 คีย์']] : [[s.keyboard.size, `ตาม ${hw.label}`]], s.keyboard.size)}</select>`)}
  <h3>ข้อมูลการซ้อม</h3><p>เก็บในเบราว์เซอร์นี้เท่านั้น สำรองไว้ก่อนล้างข้อมูล Chrome</p><div class="bar"><button type="button" data-do="export">สำรองข้อมูล</button><button type="button" data-do="import">กู้คืนข้อมูล</button><button type="button" data-do="reset">ล้างความคืบหน้า</button><input type="file" accept="application/json,.json" hidden></div>`;
  const q = x => d.querySelector(x), note = t => { q('.note').textContent = t; d.scrollTop = 0; }, devices = () => { const list = midi.devices; q('#d-device').innerHTML = options([['all', list.length ? 'ทุกเครื่องที่ต่ออยู่' : 'ยังไม่พบเครื่อง'], ...list.map(x => [x.id, x.name])], s.midiDeviceId); for (const o of q('#d-device').options) o.textContent = o.textContent.replace(/&#\d+;/g, ''); q('.midi-help').textContent = { unsupported: 'เบราว์เซอร์นี้ไม่รองรับ MIDI ใช้ Chrome บน Android หรือคอม หรือแตะคีย์บนจอแทนได้', denied: 'Chrome ไม่อนุญาต MIDI เปิดผ่านลิงก์ https แล้วกดรูปข้างลิงก์ เลือกสิทธิ์ MIDI เป็นอนุญาต', waiting: 'ไม่พบเปียโน ลองเปิดเปียโนแล้วเสียบสายใหม่', idle: '' }[midi.status] || ''; };
  const meters = () => { const p = pedalState(); for (const [id] of PEDAL_NAMES) q(`[data-meter=${id}] i`).style.transform = `scaleX(${p[id].value / 127})`; }; devices(); meters(); const on = (id, path, get) => { q(id).oninput = e => store.set(`settings.${path}`, get(e.target)); };
  q('#d-device').onchange = e => midi.select(e.target.value); on('#d-curve', 'velocityCurve', e => e.value); on('#d-sound', 'midiSound', e => e.checked); on('#d-volume', 'masterVolume', e => Number(e.value)); on('#d-size', 'keyboard.size', e => Number(e.value)); const setLatency = v => { store.set('settings.latencyOffsetMs', v); q('#d-latency').value = v; q('.latency').textContent = `${v} ms`; }; q('#d-latency').oninput = e => setLatency(Number(e.target.value)); for (const [id] of PEDAL_NAMES) q(`#d-${id}`).onchange = e => { store.set(`settings.invertPedals.${id}`, e.target.checked); input.refreshPolarity(id); };
  let sure = false; d.onclick = e => {
    if (e.target === d) return d.close(); const act = e.target.dataset?.do; if (act === 'close') d.close();
    if (act === 'export') { const url = URL.createObjectURL(new Blob([store.exportJSON()], { type: 'application/json' })), a = document.createElement('a'); a.href = url; a.download = 'piano-studio-progress.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); note('บันทึกไฟล์ piano-studio-progress.json แล้ว'); }
    if (act === 'import') q('input[type=file]').click(); if (act === 'reset') { if (!sure) { sure = true; e.target.textContent = 'กดอีกครั้งเพื่อล้างจริง'; } else { store.reset(); sure = false; e.target.textContent = 'ล้างความคืบหน้า'; note('ล้างความคืบหน้าแล้ว การตั้งค่ายังอยู่'); } } if (act === 'calibrate') calibrate(q, note, setLatency);
  };
  q('input[type=file]').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { store.importJSON(await f.text()); applyTheme(); midi.connect(); d.close(); openDrawer(); $('drawer').querySelector('.note').textContent = 'กู้คืนข้อมูลแล้ว'; } catch (err) { note(`กู้คืนไม่ได้: ${err.message}`); } };
  drawerOff = [bus.on('midi', devices), bus.on('pedal', meters), bus.on('noteon', n => { const v = q('.last-velocity'); if (v) v.textContent = `แรงกดล่าสุด ${n.velocity} จาก 127`; })]; d.showModal(); d.scrollTop = 0;
}
function calibrate(q, note, setLatency) { // ฟังคลิก 12 ครั้งแล้วกดตาม ใช้ค่ากลาง จึงไม่เพี้ยนเพราะกดพลาดบางครั้ง
  stopCalibration(); const beats = [], taps = [], before = store.settings.latencyOffsetMs; store.settings.latencyOffsetMs = 0; const off = bus.on('noteon', n => taps.push(n.time)); q('[data-do=calibrate]').disabled = true; note('กดคีย์ไหนก็ได้ให้ตรงกับเสียงคลิก');
  calibration = { finish(ok) { off(); scheduler.remove('calibration'); calibration = null; store.settings.latencyOffsetMs = before; const b = q('[data-do=calibrate]'); if (b) b.disabled = false; if (!ok) return; const d = taps.map(t => Math.min(...beats.slice(2).map(b2 => ({ v: t - b2, a: Math.abs(t - b2) })).sort((x, y) => x.a - y.a).slice(0, 1).map(x => x.v))).filter(x => Math.abs(x) < 300).sort((x, y) => x - y); if (d.length < 5) return note('จับจังหวะได้น้อยไป ลองใหม่ โดยกดตามทุกคลิก'); const mid = Math.max(-50, Math.min(400, Math.round(d[Math.floor(d.length / 2)] / 5) * 5)); setLatency(mid); note(`ตั้งค่าชดเชยเป็น ${mid} ms แล้ว`); } };
  scheduler.add('calibration', { interval: 0.65, count: 12, play: (when, i) => { audio.click(when, i % 4 ? 1 : 2); beats.push(audio.audibleTime(when)); }, onEnd: () => setTimeout(() => calibration?.finish(true), 900) });
}
const stopCalibration = () => calibration?.finish(false); $('settings').onclick = openDrawer; $('drawer').addEventListener('close', () => { stopCalibration(); drawerOff.forEach(f => f()); drawerOff = []; });

/* ---------- คู่มือไทย ---------- */
mountGlossary({ button: $('glossary'), dialog: $('thai-glossary'), piano });

/* ---------- เริ่ม ---------- */
bus.on('settings', ({ path }) => { if (path === '*') applyTheme(); }); applyTheme(); paintWake(); metro.mount($('hud')); mountProfiles($('hud'), { bpm: v => metro.setBpm(v), play: () => { if (metro.on) metro.stop(); else document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true })); } }); show(TABS.some(t => t.id === location.hash.slice(1)) ? location.hash.slice(1) : store.settings.lastTab); resumeSession(); wakeLock.apply(); midi.autoConnect().then(ok => { if (!ok) addEventListener('pointerup', () => { if (midi.status === 'idle') midi.connect(); }, { once: true }); });
