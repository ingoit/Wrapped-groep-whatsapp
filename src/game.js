'use strict';
/**
 * "Wie zei het?" – realtime quiz via Socket.io.
 *
 * Rollen:
 *  - host   : de tv / laptop (toont bericht, timer, scorebord)
 *  - player : telefoon (kiest wie het bericht stuurde)
 *
 * Alle spelstatus staat in het geheugen; een herstart van de server beëindigt
 * lopende spellen. Het is een feestje, geen bank.
 */

const crypto = require('crypto');

const MAX_PLAYERS = 40;
const MAX_OPTIONS = 6;
const SPARES = 6; // reserve-berichten voor de "sla over"-knop
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const GAME_TTL_MS = 3 * 3600e3;
const LOBBY_GRACE_MS = 8000;

const dbg = (...a) => { if (process.env.DEBUG_GAME) console.log('[game]', new Date().toISOString().slice(11, 23), ...a); };

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

function newCode(taken) {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += LETTERS[crypto.randomInt(LETTERS.length)];
    if (!taken.has(c)) return c;
  }
}

/** Kies berichten, verdeeld over auteurs, nooit twee dezelfde auteurs achter elkaar. */
function buildRounds(quotes, members, wanted) {
  const byAuthor = new Map();
  for (const q of shuffle(quotes)) {
    if (!byAuthor.has(q.author)) byAuthor.set(q.author, []);
    byAuthor.get(q.author).push(q);
  }
  const order = shuffle([...byAuthor.keys()]);
  const target = wanted + SPARES;
  const picked = [];
  while (picked.length < target) {
    let any = false;
    for (const a of order) {
      const list = byAuthor.get(a);
      if (list.length) {
        picked.push(list.pop());
        any = true;
        if (picked.length >= target) break;
      }
    }
    if (!any) break;
  }
  const mixed = shuffle(picked);
  for (let i = 1; i < mixed.length; i++) {
    if (mixed[i].author === mixed[i - 1].author) {
      const j = mixed.findIndex((q, k) => k > i && q.author !== mixed[i - 1].author && q.author !== (mixed[i + 1] || {}).author);
      if (j > -1) [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
    }
  }
  const rounds = mixed.map((q) => ({
    text: q.text,
    author: q.author,
    options: shuffle([q.author, ...shuffle(members.filter((m) => m !== q.author)).slice(0, MAX_OPTIONS - 1)]),
  }));
  return { rounds: rounds.slice(0, wanted), spares: rounds.slice(wanted) };
}

function cleanName(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
}

/**
 * @param {import('socket.io').Server} io
 * @param {{ loadQuiz: (wrappedId: string) => ({title:string, members:string[], quotes:{author:string,text:string}[]}|null) }} deps
 */
function attachGame(io, { loadQuiz }) {
  const games = new Map();

  const hostRoom = (g) => `h:${g.code}`;
  const toHost = (g, ev, data) => io.to(hostRoom(g)).emit(ev, data);
  const touch = (g) => { g.lastActivity = Date.now(); };

  const ranked = (g) =>
    [...g.players.values()]
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .map((p, i) => ({ rank: i + 1, name: p.name, score: p.score, delta: p.delta, connected: p.connected }));

  const rankOf = (g, p) => ranked(g).find((r) => r.name === p.name)?.rank || null;
  const connectedPlayers = (g) => [...g.players.values()].filter((p) => p.connected);
  const answeredCount = (g) => connectedPlayers(g).filter((p) => p.answer).length;

  function questionPayload(g) {
    const r = g.rounds[g.idx];
    // `now` laat clients hun eigen klokverschil wegrekenen
    return { idx: g.idx, total: g.rounds.length, text: r.text, options: r.options, secs: g.secs, endsAt: g.endsAt, now: Date.now() };
  }

  function revealForHost(g) {
    const r = g.rounds[g.idx];
    const counts = r.options.map(() => 0);
    for (const p of g.players.values()) if (p.answer) counts[p.answer.choice]++;
    return {
      idx: g.idx, total: g.rounds.length, text: r.text, author: r.author, options: r.options, counts,
      correctIndex: r.options.indexOf(r.author), leaderboard: ranked(g).slice(0, 8),
      players: g.players.size, last: g.idx >= g.rounds.length - 1,
    };
  }

  function revealForPlayer(g, p) {
    const r = g.rounds[g.idx];
    return {
      author: r.author, correctIndex: r.options.indexOf(r.author), options: r.options,
      choice: p.answer ? p.answer.choice : null, correct: p.answer ? p.answer.points > 0 : null,
      points: p.delta, score: p.score, rank: rankOf(g, p), players: g.players.size, last: g.idx >= g.rounds.length - 1,
    };
  }

  function snapshot(g, role, p) {
    const base = { phase: g.phase, code: g.code, title: g.title };
    if (g.phase === 'lobby') return { ...base, players: [...g.players.values()].map((x) => x.name), total: g.rounds.length };
    if (g.phase === 'question') {
      return {
        ...base, ...questionPayload(g),
        answered: role === 'player' ? Boolean(p.answer) : undefined,
        answers: { count: answeredCount(g), total: connectedPlayers(g).length },
      };
    }
    if (g.phase === 'reveal') return { ...base, ...(role === 'host' ? revealForHost(g) : revealForPlayer(g, p)) };
    return { ...base, leaderboard: ranked(g), me: p ? { score: p.score, rank: rankOf(g, p) } : undefined };
  }

  function startQuestion(g) {
    dbg(g.code, 'startQuestion idx', g.idx + 1, 'spelers', connectedPlayers(g).length);
    clearTimeout(g.timer);
    g.phase = 'question';
    g.idx++;
    g.endsAt = Date.now() + g.secs * 1000;
    for (const p of g.players.values()) { p.answer = null; p.delta = 0; }
    toHost(g, 'question', questionPayload(g));
    for (const p of connectedPlayers(g)) io.to(p.socketId).emit('question', { ...questionPayload(g), answered: false });
    g.timer = setTimeout(() => reveal(g), g.secs * 1000 + 400);
    touch(g);
  }

  function reveal(g) {
    if (g.phase !== 'question') return;
    dbg(g.code, 'reveal idx', g.idx, 'beantwoord', answeredCount(g), '/', connectedPlayers(g).length, new Error().stack.split('\n')[2].trim());
    clearTimeout(g.timer);
    g.phase = 'reveal';
    toHost(g, 'reveal', revealForHost(g));
    for (const p of connectedPlayers(g)) io.to(p.socketId).emit('reveal', revealForPlayer(g, p));
    touch(g);
  }

  function finish(g) {
    clearTimeout(g.timer);
    g.phase = 'done';
    toHost(g, 'done', { leaderboard: ranked(g) });
    for (const p of connectedPlayers(g)) io.to(p.socketId).emit('done', { leaderboard: ranked(g).slice(0, 5), me: { score: p.score, rank: rankOf(g, p) } });
    touch(g);
  }

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [code, g] of games) if (now - g.lastActivity > GAME_TTL_MS) { clearTimeout(g.timer); games.delete(code); }
  }, 10 * 60e3);
  sweep.unref();

  io.on('connection', (socket) => {
    const game = () => games.get(socket.data.code);
    const isHost = () => socket.data.role === 'host' && game();
    const safe = (fn) => (...args) => {
      const ack = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
      try { fn(...args); } catch (err) { console.error('[game]', err); ack?.({ ok: false, error: 'Er ging iets mis.' }); }
    };

    socket.on('host:create', safe((data, ack) => {
      const quiz = loadQuiz(String(data?.wid || ''));
      if (!quiz) return ack?.({ ok: false, error: 'Deze terugblik bestaat niet meer.' });
      const wanted = Math.min(30, Math.max(3, Number(data?.rounds) || 12));
      const secs = Math.min(40, Math.max(8, Number(data?.seconds) || 20));
      const { rounds, spares } = buildRounds(quiz.quotes, quiz.members, wanted);
      if (rounds.length < 3) return ack?.({ ok: false, error: 'Te weinig geschikte berichten voor een quiz.' });
      const code = newCode(games);
      const g = {
        code, wid: data.wid, title: quiz.title, hostToken: crypto.randomBytes(12).toString('base64url'),
        phase: 'lobby', players: new Map(), rounds, spares, idx: -1, secs, timer: null, endsAt: 0, lastActivity: Date.now(),
      };
      games.set(code, g);
      socket.data = { role: 'host', code };
      socket.join(hostRoom(g));
      ack?.({ ok: true, code, hostToken: g.hostToken, total: rounds.length, secs });
    }));

    socket.on('host:reconnect', safe((data, ack) => {
      const g = games.get(String(data?.code || ''));
      if (!g || g.hostToken !== data?.hostToken) return ack?.({ ok: false, error: 'Spel niet gevonden.' });
      socket.data = { role: 'host', code: g.code };
      socket.join(hostRoom(g));
      ack?.({ ok: true, state: snapshot(g, 'host') });
    }));

    socket.on('host:start', safe(() => {
      const g = isHost();
      if (!g || g.phase !== 'lobby' || g.players.size === 0) return;
      startQuestion(g);
    }));

    socket.on('host:next', safe(() => {
      const g = isHost();
      if (!g || g.phase !== 'reveal') return;
      if (g.idx >= g.rounds.length - 1) finish(g);
      else startQuestion(g);
    }));

    // Bericht te pittig voor deze groep? Vervang het door een reserve.
    socket.on('host:skip', safe(() => {
      const g = isHost();
      if (!g || g.phase !== 'question') return;
      clearTimeout(g.timer);
      for (const p of g.players.values()) { p.score -= p.answer?.points || 0; p.answer = null; p.delta = 0; }
      if (g.spares.length) g.rounds[g.idx] = g.spares.pop();
      else g.rounds.splice(g.idx, 1);
      g.idx--;
      g.phase = 'reveal'; // zodat startQuestion/finish logisch doorlopen
      if (g.idx + 1 >= g.rounds.length) finish(g);
      else startQuestion(g);
    }));

    socket.on('player:join', safe((data, ack) => {
      const g = games.get(String(data?.code || '').toUpperCase().trim());
      if (!g) return ack?.({ ok: false, error: 'Dit spel bestaat niet (meer). Check de code.' });

      const existing = data?.token ? [...g.players.values()].find((p) => p.token === data.token) : null;
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        socket.data = { role: 'player', code: g.code, pid: existing.id };
        socket.join(`p:${g.code}`);
        return ack?.({ ok: true, name: existing.name, token: existing.token, state: snapshot(g, 'player', existing) });
      }

      if (g.phase !== 'lobby') return ack?.({ ok: false, error: 'Het spel is al begonnen.' });
      if (g.players.size >= MAX_PLAYERS) return ack?.({ ok: false, error: 'Het spel zit vol.' });
      let name = cleanName(data?.name);
      if (!name) return ack?.({ ok: false, error: 'Vul een naam in.' });
      const taken = new Set([...g.players.values()].map((p) => p.name.toLowerCase()));
      if (taken.has(name.toLowerCase())) {
        let n = 2;
        while (taken.has(`${name} ${n}`.toLowerCase())) n++;
        name = `${name} ${n}`;
      }
      const p = {
        id: crypto.randomBytes(6).toString('hex'), token: crypto.randomBytes(12).toString('base64url'),
        name, score: 0, delta: 0, socketId: socket.id, connected: true, answer: null,
      };
      g.players.set(p.id, p);
      socket.data = { role: 'player', code: g.code, pid: p.id };
      socket.join(`p:${g.code}`);
      dbg(g.code, 'join', p.name);
      toHost(g, 'lobby', { players: [...g.players.values()].map((x) => x.name) });
      touch(g);
      ack?.({ ok: true, name: p.name, token: p.token, state: snapshot(g, 'player', p) });
    }));

    socket.on('player:answer', safe((data, ack) => {
      const g = game();
      const p = g?.players.get(socket.data.pid);
      if (!g || !p || g.phase !== 'question') return ack?.({ ok: false, error: 'Er loopt geen vraag.' });
      if (p.answer) return ack?.({ ok: false, error: 'Je hebt al geantwoord.' });
      const now = Date.now();
      if (now > g.endsAt + 500) return ack?.({ ok: false, error: 'Te laat.' });
      const r = g.rounds[g.idx];
      const choice = Number(data?.choice);
      if (!Number.isInteger(choice) || choice < 0 || choice >= r.options.length) return ack?.({ ok: false, error: 'Ongeldige keuze.' });
      const correct = r.options[choice] === r.author;
      const left = Math.max(0, g.endsAt - now) / (g.secs * 1000);
      const points = correct ? 500 + Math.round(500 * left) : 0;
      p.answer = { choice, points: correct ? points : 0, wrong: !correct };
      p.score += p.answer.points;
      p.delta = p.answer.points;
      ack?.({ ok: true });
      toHost(g, 'answers', { count: answeredCount(g), total: connectedPlayers(g).length });
      if (answeredCount(g) >= connectedPlayers(g).length) {
        clearTimeout(g.timer);
        g.timer = setTimeout(() => reveal(g), 700);
      }
    }));

    socket.on('disconnect', (reason) => {
      const g = game();
      dbg('disconnect', socket.data?.role, socket.data?.code, reason);
      if (!g || socket.data.role !== 'player') return;
      const p = g.players.get(socket.data.pid);
      if (!p || p.socketId !== socket.id) return;
      p.connected = false;
      if (g.phase === 'lobby') {
        setTimeout(() => {
          if (!p.connected && g.phase === 'lobby') {
            g.players.delete(p.id);
            toHost(g, 'lobby', { players: [...g.players.values()].map((x) => x.name) });
          }
        }, LOBBY_GRACE_MS).unref();
      } else if (g.phase === 'question' && answeredCount(g) >= connectedPlayers(g).length && connectedPlayers(g).length > 0) {
        clearTimeout(g.timer);
        g.timer = setTimeout(() => reveal(g), 700);
      }
    });
  });

  return { games, buildRounds };
}

module.exports = { attachGame, buildRounds };
