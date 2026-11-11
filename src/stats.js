'use strict';
/**
 * Berekent alle Wrapped-statistieken uit geparseerde berichten.
 * Tijden zijn "wandklok" (zie parser.js): lees ze met getUTC*.
 */

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const CONVERSATION_GAP = 6 * HOUR; // langer stil = nieuw gesprek
const MIN_ACTIVE = 5; // minimaal aantal berichten om mee te doen in de prijzen

const PALETTE = [
  '#ff5d73', '#ffc233', '#2ee6a6', '#4cc9f0', '#b388ff', '#ff8a3d',
  '#7bd88f', '#f06bd1', '#6ea8ff', '#e9ff70', '#ff7b54', '#5ad2c7',
];

const STOPWORDS = new Set(
  (
    'de het een en van ik te dat die in is niet op aan met als voor had maar om er zijn ze zo ook nog wel nu ' +
    'dan wat je we hij zij ben mijn jij jou hem haar ons hun dit deze wordt worden heb heeft hebben kan kunnen ' +
    'moet moeten zal zullen wil willen gaat gaan kom komt naar bij uit over door tot toch even maar dus want ' +
    'of al alle ja nee oke ok jaa nou echt gewoon heel erg meer mee hoe waar wie wanneer waarom daar hier ' +
    'mij jullie jou zich hebt bent kunt mag moest weer nog heeft was waren werd zou zouden zeg zegt iets niets iemand iedereen alles me u ie ff the and you'
  ).split(' ')
);

const URL_RE = /(https?:\/\/|www\.)\S+/gi;
const LAUGH_RE = /\b(?:ha|he){2,}h?\b|\bhah+a+h*\b|\blol+\b|\blmao+\b|😂|🤣|😆/i;
const EMOJI_RE = /\p{Emoji_Presentation}|\p{Extended_Pictographic}️|[☀-➿⭐⭕⬛⬜]/u;
const SKIN_VS = /[\u{1F3FB}-\u{1F3FF}️]/gu;
const segmenter = new Intl.Segmenter('nl', { granularity: 'grapheme' });

function extractEmoji(text) {
  const out = [];
  for (const { segment } of segmenter.segment(text)) {
    if (EMOJI_RE.test(segment)) out.push(segment.replace(SKIN_VS, ''));
  }
  return out;
}

/** Zet een genormaliseerde emoji terug in emoji-vorm (❤ -> ❤️). */
function showEmoji(e) {
  const cps = [...e];
  return cps.length === 1 && cps[0].codePointAt(0) < 0x1f000 ? e + '\uFE0F' : e;
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const monthKey = (t) => new Date(t).toISOString().slice(0, 7);

function topN(map, n) {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(URL_RE, ' ')
    .split(/[^\p{L}\p{N}']+/u)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOPWORDS.has(w));
}

/**
 * @param {Array<{t:number, author:string, kind:string, text:string}>} allMessages
 * @param {{year?: number|null}} [opts]
 */
function computeStats(allMessages, opts = {}) {
  const messages = opts.year
    ? allMessages.filter((m) => new Date(m.t).getUTCFullYear() === opts.year)
    : allMessages;
  if (messages.length === 0) return null;

  const people = new Map();
  const get = (name) => {
    if (!people.has(name)) {
      people.set(name, {
        name, count: 0, text: 0, media: 0, deleted: 0, words: 0, night: 0, morning: 0, laugh: 0, starts: 0,
        responses: [], emoji: new Map(), wordFreq: new Map(),
      });
    }
    return people.get(name);
  };

  const hours = new Array(24).fill(0);
  const weekdays = new Array(7).fill(0); // 0 = maandag
  const perDay = new Map();
  const perDayAuthor = new Map();
  const perMonth = new Map();
  const groupWords = new Map();
  const groupEmoji = new Map();
  let totalWords = 0;
  let longestSilence = { ms: 0, from: null, to: null };

  let prev = null;
  for (const m of messages) {
    const p = get(m.author);
    p.count++;
    const d = new Date(m.t);
    const hour = d.getUTCHours();
    hours[hour]++;
    weekdays[(d.getUTCDay() + 6) % 7]++;
    if (hour < 5) p.night++;
    else if (hour < 8) p.morning++;

    const dk = dayKey(m.t);
    perDay.set(dk, (perDay.get(dk) || 0) + 1);
    const dak = dk + '|' + m.author;
    perDayAuthor.set(dak, (perDayAuthor.get(dak) || 0) + 1);
    const mk = monthKey(m.t);
    perMonth.set(mk, (perMonth.get(mk) || 0) + 1);

    if (m.kind === 'media') p.media++;
    else if (m.kind === 'deleted') p.deleted++;
    else {
      p.text++;
      const words = tokenize(m.text);
      const wc = m.text.split(/\s+/).filter(Boolean).length;
      p.words += wc;
      totalWords += wc;
      for (const w of words) {
        p.wordFreq.set(w, (p.wordFreq.get(w) || 0) + 1);
        groupWords.set(w, (groupWords.get(w) || 0) + 1);
      }
      for (const e of extractEmoji(m.text)) {
        p.emoji.set(e, (p.emoji.get(e) || 0) + 1);
        groupEmoji.set(e, (groupEmoji.get(e) || 0) + 1);
      }
      if (LAUGH_RE.test(m.text)) p.laugh++;
    }

    if (prev) {
      const gap = m.t - prev.t;
      if (gap > longestSilence.ms) longestSilence = { ms: gap, from: prev.t, to: m.t };
      if (gap >= CONVERSATION_GAP) p.starts++;
      else if (prev.author !== m.author) p.responses.push(gap);
    } else {
      p.starts++;
    }
    prev = m;
  }

  // dagen en streak
  const dayKeys = [...perDay.keys()].sort();
  let streak = { days: 0, from: null, to: null };
  let runStart = 0;
  for (let i = 0; i < dayKeys.length; i++) {
    const consecutive = i > 0 && Date.parse(dayKeys[i]) - Date.parse(dayKeys[i - 1]) === DAY;
    if (!consecutive) runStart = i;
    const len = i - runStart + 1;
    if (len > streak.days) streak = { days: len, from: dayKeys[runStart], to: dayKeys[i] };
  }

  const [busiestKey, busiestCount] = topN(perDay, 1)[0];
  let busiestAuthor = null;
  let busiestAuthorCount = 0;
  for (const [k, v] of perDayAuthor) {
    if (k.startsWith(busiestKey + '|') && v > busiestAuthorCount) {
      busiestAuthor = k.slice(busiestKey.length + 1);
      busiestAuthorCount = v;
    }
  }

  // kenmerkend woord per persoon: relatief vaker gebruikt dan de groep
  const groupWordTotal = [...groupWords.values()].reduce((a, b) => a + b, 0) || 1;
  const signature = (p) => {
    const total = [...p.wordFreq.values()].reduce((a, b) => a + b, 0);
    if (!total) return null;
    let best = null;
    let bestScore = 0;
    for (const [w, n] of p.wordFreq) {
      if (n < 5 || w.length < 4) continue;
      const score = (n / total) / ((groupWords.get(w) || 1) / groupWordTotal);
      if (score > bestScore) { bestScore = score; best = w; }
    }
    return best;
  };

  const total = messages.length;
  const sorted = [...people.values()].sort((a, b) => b.count - a.count);
  const authors = sorted.map((p, i) => ({
    name: p.name,
    color: PALETTE[i % PALETTE.length],
    count: p.count,
    share: p.count / total,
    text: p.text,
    media: p.media,
    deleted: p.deleted,
    words: p.words,
    avgWords: p.text ? p.words / p.text : 0,
    night: p.night,
    nightShare: p.count ? p.night / p.count : 0,
    morning: p.morning,
    laugh: p.laugh,
    starts: p.starts,
    responses: p.responses.length,
    medianResponseMs: p.responses.length >= 10 ? median(p.responses) : null,
    topEmoji: topN(p.emoji, 3).map(([e, n]) => ({ e: showEmoji(e), n })),
    signatureWord: signature(p),
    minor: p.count < MIN_ACTIVE,
  }));

  const months = [...perMonth.entries()].sort().map(([key, count]) => ({ key, count }));
  const busiestMonth = months.reduce((a, b) => (b.count > a.count ? b : a), months[0]);

  return {
    total,
    media: authors.reduce((s, a) => s + a.media, 0),
    totalWords,
    period: { from: messages[0].t, to: messages[messages.length - 1].t },
    spanDays: Math.round((messages[messages.length - 1].t - messages[0].t) / DAY) + 1,
    activeDays: perDay.size,
    authors,
    busiestDay: { date: busiestKey, count: busiestCount, author: busiestAuthor, authorCount: busiestAuthorCount },
    busiestMonth,
    months,
    longestSilence,
    streak,
    hours,
    weekdays,
    topWords: topN(groupWords, 12).map(([w, n]) => ({ w, n })),
    topEmoji: topN(groupEmoji, 6).map(([e, n]) => ({ e: showEmoji(e), n })),
  };
}

module.exports = { computeStats, extractEmoji, median, MIN_ACTIVE };
