import { h, nf, getJSON } from './common.js';

const wid = location.pathname.split('/').pop();
const stage = document.getElementById('stage');
const topCount = document.getElementById('topcount');
const skipBtn = document.getElementById('skip');
const socket = window.io();
const STORE = 'quiz-host';

let game = null; // { code, hostToken, total, secs }
let phase = 'setup';
let timerId = null;
let settings = { rounds: 12, seconds: 20 };
let title = '';

const LETTERS = 'ABCDEF';
const joinUrl = () => `${location.origin}/play`;

function save() { try { sessionStorage.setItem(STORE, JSON.stringify({ wid, ...game })); } catch { /* */ } }
function load() {
  try { const v = JSON.parse(sessionStorage.getItem(STORE) || 'null'); return v && v.wid === wid ? v : null; } catch { return null; }
}
function clear() { try { sessionStorage.removeItem(STORE); } catch { /* */ } game = null; }

function show(...nodes) {
  clearInterval(timerId);
  stage.replaceChildren(...nodes.flat().filter(Boolean));
}

/* ---------- schermen ---------- */

function renderSetup(error) {
  phase = 'setup';
  skipBtn.hidden = true;
  topCount.textContent = '';
  const seg = (key, values, suffix) =>
    h('div', { class: 'seg', role: 'group' }, values.map((v) => {
      const b = h('button', { type: 'button', 'aria-pressed': String(settings[key] === v), text: `${v}${suffix}` });
      b.addEventListener('click', () => { settings[key] = v; renderSetup(); });
      return b;
    }));
  const start = h('button', { class: 'btn', type: 'button', text: 'Maak spel' });
  start.addEventListener('click', () => {
    start.disabled = true;
    socket.emit('host:create', { wid, rounds: settings.rounds, seconds: settings.seconds }, (res) => {
      if (!res?.ok) { renderSetup(res?.error || 'Spel maken mislukt.'); return; }
      game = { code: res.code, hostToken: res.hostToken, total: res.total, secs: res.secs };
      save();
      renderLobby({ players: [] });
    });
  });
  show(h('div', { class: 'setup' },
    h('h1', { text: 'Wie zei het?' }),
    h('p', { text: title ? `Echte berichten uit ${title}. Iedereen raadt op zijn eigen telefoon wie het stuurde. Snel antwoorden levert meer punten op.` : 'Echte berichten uit de groep. Raad wie ze stuurde.' }),
    h('div', { class: 'opt-group' }, h('span', { text: 'Aantal vragen' }), seg('rounds', [8, 12, 20], '')),
    h('div', { class: 'opt-group' }, h('span', { text: 'Seconden per vraag' }), seg('seconds', [15, 20, 30], '')),
    error ? h('div', { class: 'err', role: 'alert', text: error }) : null,
    start,
    h('p', { class: 'kbd-hint', text: 'Pittig bericht voorbij gekomen? Met “Sla dit bericht over” vervang je het meteen.' })));
}

function renderLobby({ players }) {
  phase = 'lobby';
  skipBtn.hidden = true;
  topCount.textContent = `${game.total} vragen`;
  const goto = joinUrl().replace(/^https?:\/\//, '');
  const startBtn = h('button', { class: 'btn', type: 'button', text: 'Start het spel', disabled: players.length === 0 });
  startBtn.addEventListener('click', () => socket.emit('host:start'));
  show(h('div', { class: 'lobby' },
    h('div', { class: 'join-card' },
      h('div', { class: 'goto' }, 'Ga naar ', h('b', { text: goto }), ' en vul de code in'),
      h('div', { class: 'code', text: game.code, 'aria-label': `Code ${game.code.split('').join(' ')}` }),
      h('img', { class: 'qr', alt: 'QR-code om mee te doen', width: 260, height: 260, src: `/api/qr?u=${encodeURIComponent(`${joinUrl()}?code=${game.code}`)}` })),
    h('div', { class: 'players-box' },
      h('h2', { text: players.length ? `${players.length} ${players.length === 1 ? 'speler' : 'spelers'} binnen` : 'Wachten op spelers…' }),
      h('div', { class: 'chips', id: 'chips' }, players.length ? players.map((p) => h('span', { class: 'chip', text: p })) : h('span', { class: 'empty', text: 'Scan de QR-code met je telefoon.' })),
      startBtn,
      h('p', { class: 'kbd-hint', text: 'Tip: druk op spatie om te starten.' }))));
}

function tiles(options, extra = {}) {
  return h('div', { class: 'tiles' + (extra.reveal ? ' reveal' : '') },
    options.map((name, i) => {
      const cls = ['tile', `c${i}`];
      if (extra.reveal) cls.push(i === extra.correctIndex ? 'right' : 'dim');
      return h('div', { class: cls.join(' ') },
        h('span', { class: 'letter', text: LETTERS[i] }),
        h('span', { class: 'name', text: name }),
        extra.counts ? h('span', { class: 'n', text: String(extra.counts[i]) }) : null);
    }));
}

function renderQuestion(q) {
  phase = 'question';
  skipBtn.hidden = false;
  topCount.textContent = `Vraag ${q.idx + 1} van ${q.total}`;
  const fill = h('div', { class: 'timer-fill' });
  const secsLeft = h('span', { text: String(q.secs) });
  const answered = h('span', { id: 'answered', text: '0 antwoorden' });
  show(
    h('div', { class: 'quote-box' }, h('div', { class: 'label', text: 'Wie zei dit?' }), h('p', { class: 'quote-text', text: `“${q.text}”` })),
    tiles(q.options),
    h('div', { class: 'timer', role: 'timer' }, fill),
    h('div', { class: 'status-row' }, answered, h('span', {}, secsLeft, ' sec')));

  // eigen klok = servertijd verschoven met het klokverschil
  const end = Date.now() + (q.endsAt - q.now);
  const total = q.secs * 1000;
  timerId = setInterval(() => {
    const left = Math.max(0, end - Date.now());
    fill.style.width = `${(left / total) * 100}%`;
    fill.classList.toggle('low', left < 5000);
    secsLeft.textContent = String(Math.ceil(left / 1000));
  }, 100);
}

function renderReveal(r) {
  phase = 'reveal';
  skipBtn.hidden = true;
  topCount.textContent = `Vraag ${r.idx + 1} van ${r.total}`;
  const next = h('button', { class: 'btn', type: 'button', text: r.last ? 'Naar de eindstand' : 'Volgende vraag' });
  next.addEventListener('click', () => socket.emit('host:next'));
  show(
    h('div', { class: 'quote-box' }, h('p', { class: 'quote-text compact', text: `“${r.text}”` })),
    h('p', { class: 'verdict' }, 'Dat was ', h('em', { text: r.author }), '!'),
    tiles(r.options, { reveal: true, correctIndex: r.correctIndex, counts: r.counts }),
    leaderboard(r.leaderboard.slice(0, 5), 'compact'),
    h('div', { class: 'final-actions sticky' }, next));
}

function leaderboard(rows, extra = '') {
  return h('div', { class: `lb ${extra}`.trim() }, rows.map((p) =>
    h('div', { class: 'lb-row' },
      h('span', { class: 'rank', text: String(p.rank) }),
      h('span', { class: 'name', text: p.name }),
      h('span', { class: 'delta' + (p.delta ? '' : ' zero'), text: p.delta ? `+${nf.format(p.delta)}` : '–' }),
      h('span', { class: 'score', text: nf.format(p.score) }))));
}

function renderDone(rows) {
  phase = 'done';
  skipBtn.hidden = true;
  topCount.textContent = 'Eindstand';
  const pod = (i, cls) => rows[i]
    ? h('div', { class: `pod ${cls}` }, h('div', { class: 'who', text: rows[i].name }), h('div', { class: 'pts', text: `${nf.format(rows[i].score)} punten` }), h('div', { class: 'block', text: String(i + 1) }))
    : h('div');
  const again = h('button', { class: 'btn', type: 'button', text: 'Nog een potje' });
  again.addEventListener('click', () => { clear(); renderSetup(); });
  show(
    h('div', { class: 'podium' }, pod(1, 'p2'), pod(0, 'p1'), pod(2, 'p3')),
    rows.length > 3 ? leaderboard(rows.slice(3, 8).map((r) => ({ ...r, delta: 0 }))) : null,
    h('div', { class: 'final-actions' }, again, h('a', { class: 'btn ghost', href: `/w/${wid}`, text: 'Terug naar de terugblik' })));
}

/* ---------- toestand herstellen (pagina vernieuwd of verbinding verbroken) ---------- */

function apply(state) {
  if (state.phase === 'lobby') return renderLobby(state);
  if (state.phase === 'question') return renderQuestion(state);
  if (state.phase === 'reveal') return renderReveal(state);
  if (state.phase === 'done') return renderDone(state.leaderboard);
}

function reconnect() {
  if (!game) return renderSetup();
  socket.emit('host:reconnect', { code: game.code, hostToken: game.hostToken }, (res) => {
    if (res?.ok) apply(res.state);
    else { clear(); renderSetup(); }
  });
}

/* ---------- events ---------- */

socket.on('lobby', ({ players }) => { if (phase === 'lobby') renderLobby({ players }); });
socket.on('question', renderQuestion);
socket.on('answers', ({ count, total }) => {
  const el = document.getElementById('answered');
  if (el) el.textContent = `${count} van ${total} hebben geantwoord`;
});
socket.on('reveal', renderReveal);
socket.on('done', ({ leaderboard: rows }) => renderDone(rows));

let firstConnect = true;
socket.on('connect', () => {
  if (firstConnect) { firstConnect = false; return; }
  reconnect(); // na een netwerkonderbreking opnieuw in de kamer
});

skipBtn.addEventListener('click', () => socket.emit('host:skip'));
document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('button, a, input') && e.key !== ' ') return;
  if (e.key !== ' ' && e.key !== 'Enter') return;
  if (phase === 'lobby') { e.preventDefault(); socket.emit('host:start'); }
  else if (phase === 'reveal') { e.preventDefault(); socket.emit('host:next'); }
});

/* ---------- start ---------- */

getJSON(`/api/wrapped/${encodeURIComponent(wid)}`)
  .then((data) => {
    title = data.title;
    document.title = `Wie zei het? · ${data.title}`;
    if (!data.quizReady) return show(h('div', { class: 'setup' }, h('h1', { text: 'Geen quiz' }), h('p', { text: 'Er zijn te weinig geschikte berichten gevonden om een quiz te maken.' }), h('a', { class: 'btn', href: `/w/${wid}`, text: 'Terug naar de terugblik' })));
    game = load();
    if (game) reconnect(); else renderSetup();
  })
  .catch((err) => show(h('div', { class: 'setup' }, h('h1', { text: 'Oeps' }), h('p', { text: err.message }), h('a', { class: 'btn', href: '/', text: 'Maak een nieuwe terugblik' }))));
