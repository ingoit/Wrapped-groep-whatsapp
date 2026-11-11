import { h, nf } from './common.js';

const stage = document.getElementById('stage');
const top = document.getElementById('top');
const socket = window.io();
const STORE = 'quiz-player';
const LETTERS = 'ABCDEF';

let me = null; // { code, token, name }
let score = 0;
let timerId = null;
let current = null; // lopende vraag

function save() { try { sessionStorage.setItem(STORE, JSON.stringify(me)); } catch { /* */ } }
function load() { try { return JSON.parse(sessionStorage.getItem(STORE) || 'null'); } catch { return null; } }
function forget() { try { sessionStorage.removeItem(STORE); } catch { /* */ } me = null; }

function show(...nodes) {
  clearInterval(timerId);
  stage.replaceChildren(...nodes.flat().filter(Boolean));
}

function setTop() {
  top.replaceChildren(
    ...[
      me ? h('span', { class: 'me', text: me.name }) : h('span', { class: 'logo', text: 'Wie zei het?' }),
      me ? h('span', { class: 'pts', text: `${nf.format(score)} pt` }) : null,
    ].filter(Boolean));
}

/* ---------- schermen ---------- */

function renderJoin(error) {
  setTop();
  const params = new URLSearchParams(location.search);
  const code = h('input', { class: 'codeinput', id: 'code', maxlength: '4', autocomplete: 'off', autocapitalize: 'characters', inputmode: 'text', spellcheck: 'false', value: (params.get('code') || '').toUpperCase().slice(0, 4), placeholder: 'ABCD', 'aria-label': 'Spelcode' });
  const name = h('input', { id: 'name', maxlength: '20', autocomplete: 'nickname', placeholder: 'Jouw naam', 'aria-label': 'Jouw naam' });
  const btn = h('button', { class: 'btn', type: 'submit', text: 'Meedoen' });
  const err = h('div', { class: 'err', role: 'alert', text: error || '' });
  err.hidden = !error;
  const form = h('form', { class: 'p-card' },
    h('h1', { text: 'Doe mee' }),
    h('p', { text: 'Vul de code in die op de tv staat.' }),
    h('label', { class: 'field' }, 'Code', code),
    h('label', { class: 'field' }, 'Naam', name),
    err, btn);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    btn.disabled = true;
    join({ code: code.value.trim().toUpperCase(), name: name.value.trim() }, (message) => {
      btn.disabled = false;
      err.textContent = message;
      err.hidden = false;
    });
  });
  show(form);
  (code.value ? name : code).focus();
}

function renderLobby() {
  setTop();
  show(h('div', { class: 'p-card' },
    h('h1', { text: `Je bent erin, ${me.name}!` }),
    h('p', {}, 'Kijk naar de tv. Zodra de host start, verschijnt hier het eerste bericht', h('span', { class: 'dots' }))));
}

function startTimer(q) {
  const end = Date.now() + (q.endsAt - q.now);
  const total = q.secs * 1000;
  const fill = h('div', { class: 'timer-fill' });
  const tick = () => {
    const left = Math.max(0, end - Date.now());
    fill.style.width = `${(left / total) * 100}%`;
    fill.classList.toggle('low', left < 5000);
  };
  tick();
  timerId = setInterval(tick, 100);
  return h('div', { class: 'timer', role: 'timer' }, fill);
}

function renderQuestion(q) {
  current = q;
  setTop();
  const wrap = h('div', { class: 'p-tiles' });
  q.options.forEach((name, i) => {
    const t = h('button', { class: `tile c${i}`, type: 'button' }, h('span', { class: 'letter', text: LETTERS[i] }), h('span', { class: 'name', text: name }));
    t.addEventListener('click', () => answer(i, t, wrap));
    wrap.append(t);
  });
  show(
    startTimer(q),
    h('p', { class: 'p-quote', text: `“${q.text}”` }),
    wrap,
    h('div', { class: 'waiting', id: 'wait', hidden: true }, 'Antwoord vast. Wachten op de rest', h('span', { class: 'dots' })));
  if (q.answered) lockTiles(wrap, q.choice);
}

function lockTiles(wrap, picked) {
  wrap.classList.add('locked');
  if (Number.isInteger(picked)) wrap.children[picked]?.classList.add('picked');
  const w = document.getElementById('wait');
  if (w) w.hidden = false;
}

function answer(i, tile, wrap) {
  if (wrap.classList.contains('locked')) return;
  lockTiles(wrap, i);
  navigator.vibrate?.(20);
  socket.emit('player:answer', { choice: i });
}

function renderReveal(r) {
  score = r.score;
  setTop();
  const wrap = h('div', { class: 'p-tiles locked' });
  r.options.forEach((name, i) => {
    const cls = ['tile', `c${i}`];
    if (i === r.correctIndex) cls.push('right');
    else if (i === r.choice) cls.push('wrong');
    wrap.append(h('div', { class: cls.join(' ') }, h('span', { class: 'letter', text: LETTERS[i] }), h('span', { class: 'name', text: name })));
  });
  const head =
    r.correct === null ? h('div', { class: 'big no', text: 'Te laat!' })
    : r.correct ? h('div', { class: 'big ok', text: `+${nf.format(r.points)}` })
    : h('div', { class: 'big no', text: 'Helaas' });
  navigator.vibrate?.(r.correct ? 40 : [60, 40, 60]);
  show(
    h('div', { class: 'result' },
      head,
      h('div', { class: 'line' }, 'Het was ', h('b', { text: r.author })),
      h('div', { class: 'line' }, `Plek ${r.rank} van ${r.players} · ${nf.format(r.score)} punten`)),
    wrap,
    h('div', { class: 'waiting' }, r.last ? 'Eindstand komt eraan' : 'Volgende vraag komt eraan', h('span', { class: 'dots' })));
}

function renderDone(d) {
  score = d.me?.score ?? score;
  setTop();
  show(h('div', { class: 'p-card' },
    h('h1', { text: d.me ? `Plek ${d.me.rank}!` : 'Klaar!' }),
    h('p', { text: d.me ? `${nf.format(d.me.score)} punten. Kijk op de tv voor de eindstand.` : 'Kijk op de tv voor de eindstand.' }),
    h('button', { class: 'btn', type: 'button', text: 'Nog een keer meedoen', onclick: () => { forget(); setTop(); renderJoin(); } })));
}

function applyState(s) {
  if (!s) return;
  if (s.phase === 'lobby') return renderLobby();
  if (s.phase === 'question') {
    const picked = null; // keuze bij herverbinden is niet bekend; tegels blijven wel vergrendeld
    return renderQuestion({ ...s, choice: picked });
  }
  if (s.phase === 'reveal') return renderReveal(s);
  if (s.phase === 'done') return renderDone({ me: s.me });
}

/* ---------- verbinden ---------- */

function join({ code, name, token }, onError) {
  socket.emit('player:join', { code, name, token }, (res) => {
    if (!res?.ok) {
      if (token) { forget(); return renderJoin(res?.error); }
      return onError?.(res?.error || 'Meedoen is niet gelukt.');
    }
    me = { code, token: res.token, name: res.name };
    save();
    if (res.state?.score !== undefined) score = res.state.score;
    applyState(res.state);
  });
}

socket.on('question', renderQuestion);
socket.on('reveal', renderReveal);
socket.on('done', renderDone);

let firstConnect = true;
socket.on('connect', () => {
  const stored = me || load();
  if (firstConnect) {
    firstConnect = false;
    if (stored) { me = stored; join({ code: stored.code, token: stored.token }); }
    else renderJoin();
    return;
  }
  if (stored) join({ code: stored.code, token: stored.token }); // na wegvallen netwerk
});
