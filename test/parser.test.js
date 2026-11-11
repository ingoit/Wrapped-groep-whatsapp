'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseChat } = require('../src/parser');
const { computeStats, extractEmoji } = require('../src/stats');
const { ruleAwards } = require('../src/awards');
const { buildRounds } = require('../src/game');

const hour = (m) => new Date(m.t).getUTCHours();

test('Android (NL): meerregelig bericht, systeemmelding met dubbele punt, media en verwijderd', () => {
  const raw = [
    '11-11-2025 17:15 - Berichten en oproepen zijn end-to-end versleuteld.',
    '11-11-2025 17:16 - Bas heeft de groep "Club: de beste" gemaakt',
    '11-11-2025 17:20 - Bas: eerste regel',
    'tweede regel',
    '',
    'derde regel',
    '11-11-2025 17:21 - Sanne: <Media weggelaten>',
    '11-11-2025 17:22 - Mark: Dit bericht is verwijderd',
    '12-11-2025 09:05 - Bas: tijd is 12:30 - dat klopt',
  ].join('\n');
  const r = parseChat(raw);
  assert.equal(r.format, 'android');
  assert.equal(r.systemCount, 2);
  assert.equal(r.messages.length, 4);
  assert.equal(r.messages[0].text, 'eerste regel\ntweede regel\n\nderde regel');
  assert.equal(r.messages[1].kind, 'media');
  assert.equal(r.messages[2].kind, 'deleted');
  assert.equal(r.messages[3].text, 'tijd is 12:30 - dat klopt');
});

test('iOS: onzichtbare tekens, afbeelding weggelaten en bewerkt-suffix', () => {
  const raw = [
    '‎[11-11-2025, 17:15:03] Bas: ‎afbeelding weggelaten',
    '[11-11-2025, 17:16:00] Sanne: hallo daar <Dit bericht is bewerkt>',
    '[12-11-2025, 08:00:00] ~ Joris: goedemorgen',
  ].join('\n');
  const r = parseChat(raw);
  assert.equal(r.format, 'ios');
  assert.deepEqual(r.messages.map((m) => m.kind), ['media', 'text', 'text']);
  assert.equal(r.messages[1].text, 'hallo daar');
  assert.equal(r.messages[2].author, 'Joris');
});

test('Datumvolgorde: DMY standaard, MDY als het tweede getal > 12 is, 12-uursklok met smalle spatie', () => {
  const us = parseChat('11/25/25, 5:15 PM - Bas: hoi\n11/26/25, 12:05 AM - Bas: nacht');
  assert.equal(us.dateOrder, 'MDY');
  assert.equal(new Date(us.messages[0].t).getUTCMonth(), 10);
  assert.equal(new Date(us.messages[0].t).getUTCDate(), 25);
  assert.equal(hour(us.messages[0]), 17);
  assert.equal(hour(us.messages[1]), 0);

  const nl = parseChat('03-04-2026 10:00 - Bas: hoi');
  assert.equal(nl.dateOrder, 'DMY');
  assert.equal(new Date(nl.messages[0].t).getUTCMonth(), 3); // april
});

test('Telefoonnummer als naam blijft heel', () => {
  const r = parseChat('01-01-2026 10:00 - +31 6 12345678: hoi');
  assert.equal(r.messages[0].author, '+31 6 12345678');
});

test('Emoji: huidskleur en variatie-selectoren worden samengevoegd, © niet meegeteld', () => {
  assert.deepEqual(extractEmoji('top 👍🏽 en 👍 en ❤️ ©'), ['👍', '👍', '❤']);
});

function makeChat() {
  const msgs = [];
  let t = Date.UTC(2026, 0, 1, 10, 0);
  const add = (author, text = 'een gewone zin met genoeg woorden', kind = 'text') => { t += 30e3; msgs.push({ t, author, text, kind }); };
  for (let i = 0; i < 30; i++) { add('Bas'); add('Sanne'); }
  for (let i = 0; i < 10; i++) add('Bas');
  for (let i = 0; i < 6; i++) add('Mark');
  add('Zeldzaam'); // 1 bericht: telt niet mee voor prijzen
  return msgs;
}

test('Stats: tellingen, minor-auteurs en prijzen met maximaal twee per persoon', () => {
  const s = computeStats(makeChat());
  assert.equal(s.total, 77);
  assert.equal(s.authors[0].name, 'Bas');
  assert.equal(s.authors.find((a) => a.name === 'Zeldzaam').minor, true);
  const awards = ruleAwards(s);
  const wins = {};
  for (const a of awards) wins[a.winner] = (wins[a.winner] || 0) + 1;
  assert.ok(Math.max(...Object.values(wins)) <= 2);
  assert.ok(!awards.some((a) => a.winner === 'Zeldzaam'));
});

test('Stats: jaarfilter en lege selectie', () => {
  assert.equal(computeStats(makeChat(), { year: 2019 }), null);
  assert.equal(computeStats(makeChat(), { year: 2026 }).total, 77);
});

test('Quiz-rondes: nooit dezelfde auteur twee keer achter elkaar, opties bevatten de auteur', () => {
  const members = ['A', 'B', 'C', 'D'];
  const quotes = [];
  for (const a of members) for (let i = 0; i < 12; i++) quotes.push({ author: a, text: `bericht ${a}${i} met genoeg tekst` });
  for (let run = 0; run < 50; run++) {
    const { rounds, spares } = buildRounds(quotes, members, 12);
    assert.equal(rounds.length, 12);
    assert.ok(spares.length > 0);
    rounds.forEach((r, i) => {
      assert.ok(r.options.includes(r.author));
      assert.equal(new Set(r.options).size, r.options.length);
      if (i > 0) assert.notEqual(r.author, rounds[i - 1].author);
    });
  }
});
