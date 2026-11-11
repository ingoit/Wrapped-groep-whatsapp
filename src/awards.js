'use strict';
/**
 * Prijzen: een deterministisch deel (uit de cijfers) en een optioneel deel
 * waarin een lokaal LLM per persoon een titel + roast schrijft.
 *
 * Privacy: naar het LLM gaan alleen samengevatte cijfers en namen, nooit de
 * inhoud van berichten.
 */

const fmtMin = (ms) => (ms < 90e3 ? `${Math.round(ms / 1000)} sec` : ms < 90 * 60e3 ? `${Math.round(ms / 60e3)} min` : `${(ms / 3600e3).toFixed(1).replace('.', ',')} uur`);

/** @returns {Array<{id,title,emoji,winner,stat}>} */
function ruleAwards(stats) {
  const active = stats.authors.filter((a) => !a.minor);
  const out = [];
  const wins = new Map();
  const MAX_PER_PERSON = 2; // spreid de prijzen over de groep
  const pick = (score, { min = -Infinity } = {}) => {
    const ranked = active
      .map((a) => ({ a, s: score(a) }))
      .filter((x) => x.s !== null && x.s !== undefined && !Number.isNaN(x.s) && x.s >= min)
      .sort((x, y) => y.s - x.s);
    const hit = ranked.find((x) => (wins.get(x.a.name) || 0) < MAX_PER_PERSON);
    return hit ? { author: hit.a, value: hit.s } : null;
  };
  const add = (id, title, emoji, hit, stat) => {
    if (!hit) return;
    wins.set(hit.author.name, (wins.get(hit.author.name) || 0) + 1);
    out.push({ id, title, emoji, winner: hit.author.name, stat: stat(hit.author, hit.value) });
  };

  add('chatty', 'Kletsmajoor', '📢', pick((a) => a.count),
    (a) => `${a.count.toLocaleString('nl-NL')} berichten`);
  add('quiet', 'Stille Kracht', '🤫', pick((a) => -a.count),
    (a) => `slechts ${a.count.toLocaleString('nl-NL')} berichten`);
  add('night', 'Nachtbraker', '🦉', pick((a) => a.night, { min: 3 }),
    (a) => `${a.night} berichten tussen 00:00 en 05:00`);
  add('early', 'Vroege Vogel', '🐓', pick((a) => a.morning, { min: 3 }),
    (a) => `${a.morning} berichten tussen 05:00 en 08:00`);
  add('fast', 'Bliksemreageerder', '⚡', pick((a) => (a.medianResponseMs ? -a.medianResponseMs : null)),
    (a) => `reageert binnen ${fmtMin(a.medianResponseMs)}`);
  add('ghost', 'Ghoster van het Jaar', '👻', pick((a) => a.medianResponseMs),
    (a) => `reageert pas na ${fmtMin(a.medianResponseMs)}`);
  add('novel', 'De Romanschrijver', '📜', pick((a) => a.avgWords),
    (a) => `${a.avgWords.toFixed(1).replace('.', ',')} woorden per bericht`);
  add('starter', 'Gespreksstarter', '🎤', pick((a) => a.starts, { min: 3 }),
    (a) => `begon ${a.starts} gesprekken`);
  add('media', 'Meme-dealer', '📸', pick((a) => a.media, { min: 3 }),
    (a) => `${a.media} foto’s, filmpjes en stickers`);
  add('regret', 'Spijtoptant', '🗑️', pick((a) => a.deleted, { min: 3 }),
    (a) => `verwijderde ${a.deleted} berichten`);
  add('laugh', 'Lachebek', '😂', pick((a) => a.laugh, { min: 5 }),
    (a) => `${a.laugh} keer hardop gelachen in tekst`);
  return out;
}

function fallbackRoast(a, awardsWon, stats) {
  const first = /^[+\d]/.test(a.name) ? a.name : a.name.split(' ')[0];
  const rank = stats.authors.indexOf(a) + 1;
  const emoji = a.topEmoji[0]?.e;
  const lines = [];
  if (awardsWon.some((w) => w.id === 'chatty')) lines.push(`${first} stuurde ${a.count.toLocaleString('nl-NL')} berichten. Een mute-knop was hier niet misstaan.`);
  if (awardsWon.some((w) => w.id === 'quiet')) lines.push(`${first} zegt weinig, maar als het gebeurt luistert iedereen. Of niemand, dat weten we niet.`);
  if (awardsWon.some((w) => w.id === 'night')) lines.push(`Terwijl de rest sliep stuurde ${first} er ${a.night} de nacht in. Gaat het goed?`);
  if (awardsWon.some((w) => w.id === 'ghost')) lines.push(`Een bericht aan ${first} is een brief in een fles: je weet niet wanneer hij aankomt.`);
  if (awardsWon.some((w) => w.id === 'fast')) lines.push(`${first} reageert zo snel dat je je afvraagt of er nog een leven buiten WhatsApp is.`);
  if (awardsWon.some((w) => w.id === 'novel')) lines.push(`${first} typt geen berichten maar hoofdstukken.`);
  if (awardsWon.some((w) => w.id === 'regret')) lines.push(`${first} typte en verwijderde ${a.deleted} berichten. We zullen nooit weten wat er stond.`);
  if (awardsWon.some((w) => w.id === 'early')) lines.push(`${first} stuurde ${a.morning} berichten voor 08:00. Niemand heeft daar om gevraagd.`);
  if (awardsWon.some((w) => w.id === 'starter')) lines.push(`${first} begon ${a.starts} gesprekken. Zonder ${first} was het hier doodstil geweest.`);
  if (awardsWon.some((w) => w.id === 'laugh')) lines.push(`${first} lachte ${a.laugh} keer in tekst. Of er ook echt gelachen is, weten we niet.`);
  if (awardsWon.some((w) => w.id === 'media')) lines.push(`${first} communiceert vooral in beeld. Woorden zijn voor anderen.`);
  if (emoji && a.topEmoji[0].n >= 10) lines.push(`${first} gebruikte ${emoji} maar liefst ${a.topEmoji[0].n} keer. Een heel gevoelsleven in één icoontje.`);
  if (a.signatureWord) lines.push(`Het woord “${a.signatureWord}” zegt ${first} vaker dan wie ook. Dat vertelt genoeg.`);
  lines.push(`Plek ${rank} in de groep met ${a.count.toLocaleString('nl-NL')} berichten. Een vaste waarde.`);
  return lines[0];
}

function buildPrompt(stats) {
  const people = stats.authors.filter((a) => !a.minor).slice(0, 12).map((a) => ({
    naam: a.name,
    berichten: a.count,
    woorden_per_bericht: Math.round(a.avgWords * 10) / 10,
    nachtberichten: a.night,
    media: a.media,
    verwijderd: a.deleted,
    reactietijd_mediaan_sec: a.medianResponseMs ? Math.round(a.medianResponseMs / 1000) : null,
    gesprekken_gestart: a.starts,
    favoriete_emoji: a.topEmoji.map((e) => e.e).join(' '),
    kenmerkend_woord: a.signatureWord,
  }));
  return [
    {
      role: 'system',
      content:
        'Je schrijft korte, grappige en vriendelijke roasts voor een Nederlandse vriendengroep, op basis van statistieken van hun groepsapp. ' +
        'Houd het speels: nooit gemeen, niets over uiterlijk, gezondheid, afkomst, geloof, geld of relaties. Schrijf in het Nederlands, in de jij-vorm gericht aan de groep over de persoon (derde persoon). ' +
        'Geef per persoon een "titel" (maximaal 4 woorden, creatief) en een "roast" (één zin, maximaal 150 tekens) die verwijst naar de cijfers. ' +
        'Antwoord UITSLUITEND met JSON in dit formaat: {"personen":[{"naam":"...","titel":"...","roast":"..."}]}',
    },
    { role: 'user', content: JSON.stringify({ totaal_berichten: stats.total, personen: people }) },
  ];
}

function clean(s, max) {
  return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

async function llmRoasts(stats, cfg) {
  if (!cfg.url) return null;
  try {
    const res = await fetch(cfg.url.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: cfg.model, messages: buildPrompt(stats), temperature: 0.9, stream: false }),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const content = (await res.json()).choices?.[0]?.message?.content || '';
    const json = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
    const map = new Map();
    for (const p of json.personen || []) {
      const naam = clean(p.naam, 80);
      const roast = clean(p.roast, 200);
      if (naam && roast) map.set(naam.toLowerCase(), { title: clean(p.titel, 40), roast });
    }
    return map.size ? map : null;
  } catch (err) {
    console.warn('[awards] LLM niet gebruikt:', err.message);
    return null;
  }
}

/** Voegt per persoon een roast toe (LLM als dat kan, anders sjablonen). */
async function buildAwards(stats, cfg) {
  const awards = ruleAwards(stats);
  const llm = await llmRoasts(stats, cfg);
  const roasts = stats.authors
    .filter((a) => !a.minor)
    .slice(0, 12)
    .map((a) => {
      const won = awards.filter((w) => w.winner === a.name);
      const fromLlm = llm?.get(a.name.toLowerCase());
      return {
        name: a.name,
        title: fromLlm?.title || won[0]?.title || 'Vaste waarde',
        roast: fromLlm?.roast || fallbackRoast(a, won, stats),
        source: fromLlm ? 'llm' : 'template',
      };
    });
  return { awards, roasts, llm: Boolean(llm) };
}

module.exports = { buildAwards, ruleAwards };
