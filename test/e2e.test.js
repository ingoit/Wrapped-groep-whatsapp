'use strict';
/**
 * End-to-end: upload -> API -> volledig quizspel met host + 3 spelers via Socket.io.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io: connect } = require('socket.io-client');

const { createApp, loadConfig } = require('../src/server');
const { generate } = require('./make-chat');

let ctx;
let base;

const emit = (socket, ev, data) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`geen ack op "${ev}"`)), 3000);
    socket.emit(ev, data, (res) => { clearTimeout(t); resolve(res); });
  });
const once = (socket, ev, ms = 4000) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout op "${ev}"`)), ms);
    socket.once(ev, (d) => { clearTimeout(t); resolve(d); });
  });
const client = () => connect(base, { transports: ['websocket'], forceNew: true });

async function upload(text, fields = {}, filename = 'WhatsApp Chat met Test.txt') {
  const fd = new FormData();
  fd.append('chat', new Blob([text]), filename);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fetch(`${base}/api/upload`, { method: 'POST', body: fd });
}

test.before(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-test-'));
  ctx = createApp({ ...loadConfig({}), dataDir, uploadPassword: 'geheim', uploadsPerHour: 100 });
  await new Promise((r) => ctx.server.listen(0, r));
  base = `http://127.0.0.1:${ctx.server.address().port}`;
});

test.after(async () => { await ctx.close(); });

test('upload: wachtwoord, foutmeldingen en succes', async () => {
  const chat = generate('android');
  let res = await upload(chat);
  assert.equal(res.status, 401);

  res = await upload('dit is geen chat', { password: 'geheim' });
  assert.equal(res.status, 422);

  res = await upload(chat, { password: 'geheim', year: '2026' });
  assert.equal(res.status, 200);
  ctx.upload = await res.json();
  assert.match(ctx.upload.id, /^[\w-]{12}$/);
  assert.equal(ctx.upload.quizReady, true);
});

test('API: stats zonder berichtinhoud, titel uit bestandsnaam, verwijderen met token', async () => {
  const { id, deleteToken } = ctx.upload;
  const res = await fetch(`${base}/api/wrapped/${id}`);
  const data = await res.json();
  assert.equal(data.title, 'Test');
  assert.equal(data.stats.total, 5176);
  assert.ok(data.awards.awards.length >= 8);
  assert.ok(!JSON.stringify(data).includes('ik kom later, file op de A67'), 'API mag geen berichtinhoud lekken');

  assert.equal((await fetch(`${base}/api/wrapped/${id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await fetch(`${base}/api/wrapped/${id}`, { method: 'DELETE', headers: { 'x-delete-token': 'fout' } })).status, 403);

  // tweede upload om weg te gooien
  const up = await (await upload(generate('ios'), { password: 'geheim' })).json();
  const del = await fetch(`${base}/api/wrapped/${up.id}`, { method: 'DELETE', headers: { 'x-delete-token': up.deleteToken } });
  assert.equal(del.status, 200);
  assert.equal((await fetch(`${base}/api/wrapped/${up.id}`)).status, 404);
  assert.ok(deleteToken);
});

test('QR-endpoint levert svg en weigert onzin', async () => {
  const ok = await fetch(`${base}/api/qr?u=${encodeURIComponent('http://x.nl/play?code=ABCD')}`);
  assert.equal(ok.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.equal((await fetch(`${base}/api/qr?u=javascript:alert(1)`)).status, 400);
});

test('quiz: volledig spel met host en drie spelers', async () => {
  const host = client();
  const p1 = client();
  const p2 = client();
  const p3 = client();
  const late = client();
  try {
    const created = await emit(host, 'host:create', { wid: ctx.upload.id, rounds: 3, seconds: 8 });
    assert.equal(created.ok, true, created.error);
    assert.match(created.code, /^[A-Z]{4}$/);
    const code = created.code;

    assert.equal((await emit(p1, 'player:join', { code: 'ZZZZ', name: 'X' })).ok, false);
    assert.equal((await emit(p1, 'player:join', { code, name: '  ' })).ok, false);

    const j1 = await emit(p1, 'player:join', { code, name: 'Anna' });
    const j2 = await emit(p2, 'player:join', { code: code.toLowerCase(), name: 'anna' }); // dubbele naam
    const j3 = await emit(p3, 'player:join', { code, name: '<b>Eve</b>' });
    assert.equal(j1.name, 'Anna');
    assert.equal(j2.name, 'anna 2');
    assert.equal(j3.name, 'bEve/b'); // < en > verwijderd

    // een tweede host kan een spel van een ander niet starten
    host.emit('host:start');
    p1.on('question', () => {});
    const q1p = [once(p1, 'question'), once(p2, 'question'), once(p3, 'question')];
    const q1h = once(host, 'question');
    await new Promise((r) => setTimeout(r, 50));
    const q = await q1h;
    const [a, b, c] = await Promise.all(q1p);
    assert.equal(q.idx, 0);
    assert.equal(q.total, 3);
    assert.ok(q.options.length >= 3 && q.options.length <= 6);
    assert.equal(a.text, q.text);
    assert.ok(Math.abs(q.now - Date.now()) < 2000);

    // laat spelen na start is niet meer toegestaan
    assert.equal((await emit(late, 'player:join', { code, name: 'Te laat' })).ok, false);

    // p1 antwoordt goed (weten we via de host-reveal), dus we gokken eerst en kijken naar de uitkomst
    const reveal = once(host, 'reveal');
    const pr1 = once(p1, 'reveal');
    const pr2 = once(p2, 'reveal');
    const pr3 = once(p3, 'reveal');
    assert.equal((await emit(p1, 'player:answer', { choice: 0 })).ok, true);
    assert.equal((await emit(p1, 'player:answer', { choice: 1 })).ok, false); // tweede antwoord wordt geweigerd
    assert.equal((await emit(p2, 'player:answer', { choice: 99 })).ok, false); // ongeldig
    assert.equal((await emit(p2, 'player:answer', { choice: 1 })).ok, true);
    await emit(p3, 'player:answer', { choice: 2 });
    const r = await reveal; // komt vroeg: iedereen heeft geantwoord
    const [rp1, rp2, rp3] = await Promise.all([pr1, pr2, pr3]);
    assert.equal(r.options[r.correctIndex], r.author);
    assert.equal(r.counts.reduce((x, y) => x + y, 0), 3);
    assert.equal(r.counts[0], 1, 'tweede antwoord van p1 telt niet');
    for (const [rp, choice] of [[rp1, 0], [rp2, 1], [rp3, 2]]) {
      assert.equal(rp.choice, choice);
      if (choice === r.correctIndex) { assert.ok(rp.points >= 500 && rp.points <= 1000); assert.equal(rp.correct, true); }
      else { assert.equal(rp.points, 0); assert.equal(rp.correct, false); }
    }

    // ronde 2: skip vervangt het bericht, scores van skip-ronde vervallen
    const q2 = once(host, 'question');
    host.emit('host:next');
    const second = await q2;
    assert.equal(second.idx, 1);
    await emit(p1, 'player:answer', { choice: 0 }); // p1 krijgt punten, die na skip moeten vervallen
    const q2b = once(host, 'question');
    host.emit('host:skip');
    const replaced = await q2b;
    assert.equal(replaced.idx, 1, 'zelfde vraagnummer na skip');
    assert.equal(replaced.total, 3);

    // niemand antwoordt: timer loopt af (8s) -> kort wachten is te lang, dus iedereen antwoordt
    const rv2 = once(host, 'reveal');
    await Promise.all([p1, p2, p3].map((p) => emit(p, 'player:answer', { choice: 0 })));
    const r2 = await rv2;
    assert.equal(r2.idx, 1);

    // p2 verliest verbinding en komt terug met token midden in het spel
    p2.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    const p2b = client();
    try {
      const back = await emit(p2b, 'player:join', { code, token: j2.token });
      assert.equal(back.ok, true);
      assert.equal(back.name, 'anna 2');
      assert.equal(back.state.phase, 'reveal');

      // laatste ronde
      const q3 = once(host, 'question');
      host.emit('host:next');
      await q3;
      const rv3 = once(host, 'reveal');
      await Promise.all([p1, p2b, p3].map((p) => emit(p, 'player:answer', { choice: 0 })));
      const r3 = await rv3;
      assert.equal(r3.last, true);

      const done = once(host, 'done');
      host.emit('host:next');
      const fin = await done;
      assert.equal(fin.leaderboard.length, 3);
      assert.deepEqual(fin.leaderboard.map((x) => x.rank), [1, 2, 3]);
      assert.ok(fin.leaderboard[0].score >= fin.leaderboard[1].score);

      // host herstelt na refresh
      const host2 = client();
      try {
        const rec = await emit(host2, 'host:reconnect', { code, hostToken: created.hostToken });
        assert.equal(rec.ok, true);
        assert.equal(rec.state.phase, 'done');
        assert.equal((await emit(host2, 'host:reconnect', { code, hostToken: 'fout' })).ok, false);
      } finally { host2.close(); }
    } finally { p2b.close(); }
  } finally {
    for (const s of [host, p1, p2, p3, late]) s.close();
  }
});

test('quiz: timer loopt af zonder antwoorden en geeft 0 punten', async () => {
  const host = client();
  const p = client();
  try {
    const { code } = await emit(host, 'host:create', { wid: ctx.upload.id, rounds: 3, seconds: 8 });
    await emit(p, 'player:join', { code, name: 'Slapper' });
    const q = once(host, 'question');
    host.emit('host:start');
    await q;
    const t0 = Date.now();
    const r = await once(host, 'reveal', 10000);
    assert.ok(Date.now() - t0 >= 7500, 'reveal pas na ~8s');
    assert.equal(r.leaderboard[0].score, 0);
  } finally { host.close(); p.close(); }
});

test('quiz: skip draait de punten van die ronde terug', async () => {
  const host = client();
  const p = client();
  try {
    const { code } = await emit(host, 'host:create', { wid: ctx.upload.id, rounds: 5, seconds: 15 });
    await emit(p, 'player:join', { code, name: 'Piet' });
    const q1 = once(host, 'question');
    host.emit('host:start');
    await q1;

    // de speler kent het juiste antwoord niet, maar de test mag in de spelstatus kijken
    const g = ctx.game.games.get(code);
    const right = g.rounds[g.idx].options.indexOf(g.rounds[g.idx].author);
    assert.equal((await emit(p, 'player:answer', { choice: right })).ok, true);
    assert.ok(g.players.values().next().value.score >= 500, 'goed antwoord geeft punten');

    const q2 = once(host, 'question');
    host.emit('host:skip');
    await q2;
    assert.equal(g.players.values().next().value.score, 0, 'punten zijn teruggedraaid na skip');

    // en na een fout antwoord blijft het 0
    const g2 = g.rounds[g.idx];
    const wrong = g2.options.findIndex((o) => o !== g2.author);
    const reveal = once(host, 'reveal');
    await emit(p, 'player:answer', { choice: wrong });
    const r = await reveal;
    assert.equal(r.leaderboard[0].score, 0);
  } finally { host.close(); p.close(); }
});
