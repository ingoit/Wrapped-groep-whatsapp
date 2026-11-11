'use strict';
/**
 * Genereert een nep-WhatsApp-groepschat (deterministisch) voor tests en demo.
 *   node test/make-chat.js android > chat-android.txt
 *   node test/make-chat.js ios     > chat-ios.txt
 */

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PEOPLE = [
  { name: 'Bas', weight: 10, night: 0.35, emoji: ['😂', '🍺'], long: 0.05, media: 0.04, del: 0.01 },
  { name: 'Sanne', weight: 8, night: 0.03, emoji: ['😂', '❤️', '🙌🏽'], long: 0.08, media: 0.06, del: 0.01 },
  { name: 'Mark', weight: 2, night: 0.05, emoji: ['👍'], long: 0.02, media: 0.02, del: 0 },
  { name: 'Lieke', weight: 5, night: 0.04, emoji: ['😍', '🥳'], long: 0.1, media: 0.28, del: 0.02 },
  { name: 'Joris', weight: 4, night: 0.06, emoji: ['🤔'], long: 0.45, media: 0.02, del: 0.01 },
  { name: 'Femke', weight: 6, night: 0.02, emoji: ['🔥', '😅'], long: 0.1, media: 0.05, del: 0.01 },
  { name: 'Dennis', weight: 5, night: 0.12, emoji: ['💀', '😂'], long: 0.04, media: 0.05, del: 0.14 },
  { name: '+31 6 12345678', weight: 1, night: 0, emoji: [], long: 0.02, media: 0.01, del: 0 },
];

const SHORT = [
  'ja ben er over tien minuten', 'haha echt niet waar', 'wie neemt de chips mee', 'ik kom later, file op de A67',
  'dat meen je niet', 'zaterdag kan ik niet helaas', 'hahaha die was goed', 'wat een weer vandaag zeg',
  'zullen we vrijdag gaan eten', 'ik ben al onderweg', 'wie heeft er nog een oplader', 'kijk even in de agenda',
  'lekker bezig jongens', 'ik heb echt zin in dit weekend', 'ok prima voor mij', 'volgende keer bij mij dan',
  'dat was echt een topavond', 'ik moet morgen vroeg op', 'wie rijdt er zaterdag', 'echt niet normaal dit',
  'lol', 'hahahaha', 'top', 'nice', 'ja', 'oké', 'ben er bijna', 'sorry was even druk',
];
const LONG = [
  'Even voor de duidelijkheid: ik heb vorige week al gezegd dat ik de barbecue wil regelen, dus laat die van jullie maar thuis staan.',
  'Ik heb gisteren een kaartje gekocht voor het festival en ik wil graag weten wie er allemaal meegaat zodat we de auto kunnen regelen.',
  'Ik zat te denken: als we nu alvast een huisje boeken voor de zomer, dan zijn we er goedkoop vanaf en hoeven we later niet te zeuren.',
  'Het ging vanochtend helemaal mis op het werk, de koffiemachine was kapot en mijn laptop deed het niet, dus ik heb eigenlijk niks gedaan.',
];

const dateFmt = {
  android: (d) => `${p2(d.getUTCDate())}-${p2(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`,
  ios: (d) => `[${p2(d.getUTCDate())}-${p2(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}, ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}]`,
};
const p2 = (n) => String(n).padStart(2, '0');

function generate(format = 'android', seed = 42) {
  const r = rng(seed);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const totalW = PEOPLE.reduce((s, p) => s + p.weight, 0);
  const pickPerson = (exclude) => {
    for (;;) {
      let x = r() * totalW;
      for (const p of PEOPLE) { x -= p.weight; if (x <= 0) { if (p !== exclude) return p; break; } }
    }
  };

  const out = [];
  const stamp = (t) => dateFmt[format](new Date(t));
  const line = (t, who, text) =>
    format === 'ios' ? `${stamp(t)} ${who}: ${text}` : `${stamp(t)} - ${who}: ${text}`;
  const sys = (t, text) => (format === 'ios' ? `${stamp(t)} ${text}` : `${stamp(t)} - ${text}`);

  const start = Date.UTC(2026, 0, 1, 12, 0, 0);
  out.push(sys(start, 'Berichten en oproepen zijn end-to-end versleuteld. Alleen mensen in deze chat kunnen ze lezen.'));
  out.push(sys(start + 1000, 'Bas heeft de groep "Vrienden: de club" gemaakt'));
  out.push(sys(start + 2000, 'Bas heeft Sanne toegevoegd'));

  const silenceFrom = Date.UTC(2026, 2, 10);
  const silenceTo = Date.UTC(2026, 2, 21);
  const partyDay = Date.UTC(2026, 5, 13);

  for (let day = 0; day < 305; day++) {
    const dayStart = Date.UTC(2026, 0, 1 + day);
    if (dayStart >= silenceFrom && dayStart < silenceTo) continue;
    if (r() < 0.12) continue;
    const isParty = dayStart === partyDay;
    const bursts = isParty ? 6 : 1 + Math.floor(r() * 3);
    for (let b = 0; b < bursts; b++) {
      const night = r() < 0.07;
      const hour = night ? Math.floor(r() * 5) : 7 + Math.floor(r() * 17);
      let t = dayStart + hour * 3600e3 + Math.floor(r() * 3600e3);
      const n = isParty ? 25 + Math.floor(r() * 15) : 3 + Math.floor(r() * 14);
      let prev = null;
      let starter = true;
      for (let i = 0; i < n; i++) {
        let who = pickPerson(prev);
        // nachtberichten komen vooral van "nachtbrakers"
        if (night && r() > who.night * 4 + 0.3) who = PEOPLE[r() < 0.7 ? 0 : 6];
        if (starter && r() < 0.5) who = PEOPLE[5]; // Femke start vaak
        starter = false;
        const slow = who.name === 'Lieke' ? 1 : 0;
        t += Math.floor((slow ? 90e3 + r() * 1500e3 : 8e3 + r() * 120e3) * (0.5 + r()));
        const roll = r();
        if (roll < who.media) { out.push(line(t, who.name, format === 'ios' ? 'afbeelding weggelaten' : '<Media weggelaten>')); }
        else if (roll < who.media + who.del) { out.push(line(t, who.name, 'Dit bericht is verwijderd')); }
        else {
          let text = r() < who.long ? pick(LONG) : pick(SHORT);
          if (who.emoji.length && r() < 0.35) text += ' ' + pick(who.emoji);
          if (r() < 0.03) text += '\nen dan nog een tweede regel\nen een derde';
          out.push(line(t, who.name, text));
        }
        prev = who;
      }
    }
    if (day === 120) out.push(sys(Date.UTC(2026, 4, 1, 10, 0), 'Dennis heeft Hanneke verwijderd'));
  }
  return out.join('\n') + '\n';
}

if (require.main === module) {
  process.stdout.write(generate(process.argv[2] === 'ios' ? 'ios' : 'android'));
}
module.exports = { generate };
