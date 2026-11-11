'use strict';
/**
 * Parser voor WhatsApp-exports (.txt).
 *
 * Ondersteunt:
 *  - iOS:     [11-11-2025, 17:15:03] Naam: bericht
 *  - Android: 11-11-2025 17:15 - Naam: bericht   (ook 11/11/25, 5:15 PM - ...)
 *  - berichten over meerdere regels
 *  - systeemmeldingen (toegevoegd, versleuteld, groepsnaam gewijzigd, ...)
 *  - media, verwijderde en bewerkte berichten
 *
 * Tijden worden als "wandklok-tijd" bewaard (Date.UTC met de getallen uit de
 * export), zodat de servertijdzone nooit meespeelt. Gebruik dus altijd de
 * getUTC*-methodes om uren en dagen uit `t` te lezen.
 */

const INVISIBLE = /[‎‏‪-‮⁦-⁩﻿]/g;
const SPACES = /[  ]/g;

const TIME = String.raw`(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([ap]\.?\s?m\.?)?`;
const DATE = String.raw`(\d{1,4})[-\/.](\d{1,2})[-\/.](\d{1,4})`;
const IOS_RE = new RegExp(String.raw`^\[${DATE},?\s+${TIME}\]\s(.*)$`, 'i');
const ANDROID_RE = new RegExp(String.raw`^${DATE},?\s+${TIME}\s+[-–]\s(.*)$`, 'i');

// Een "naam" die eigenlijk een systeemmelding is (bijv. 'Ingo heeft de groepsnaam gewijzigd naar "X: Y"')
const SYSTEM_PREFIX_RE =
  /\b(heeft|has|hat)\b|\b(toegevoegd|verwijderd|added|removed|left|verlaten|joined|created|gemaakt|changed|gewijzigd|toegetreden)\b|end-to-end|versleuteld|encrypted/i;

const MEDIA_RE = new RegExp(
  '^(' +
    [
      '<media (weggelaten|omitted)>',
      '<(bijlage|attached)\\s*:[^>]*>',
      '(afbeelding|video|audio|sticker|gif|document|contact|contactkaart|image|voice message|spraakbericht|videonotitie|locatie)\\s+(weggelaten|omitted)',
      '.*\\((bestand bijgevoegd|file attached)\\)',
    ].join('|') +
    ')$',
  'i'
);

const DELETED_RE =
  /^(dit bericht is verwijderd|je hebt dit bericht verwijderd|this message was deleted|you deleted this message)\.?$/i;
const EDITED_SUFFIX_RE = /\s*<(dit bericht is bewerkt|this message was edited)>$/i;

function to24h(h, ampm) {
  if (!ampm) return h;
  const pm = /^p/i.test(ampm);
  if (pm && h < 12) return h + 12;
  if (!pm && h === 12) return 0;
  return h;
}

/** Bepaal de volgorde van de datumdelen over alle regels heen. */
function detectOrder(rows, forced) {
  if (forced) return forced;
  if (rows.some((r) => r.a.length === 4)) return 'YMD';
  let aOver12 = false;
  let bOver12 = false;
  for (const r of rows) {
    if (Number(r.a) > 12) aOver12 = true;
    if (Number(r.b) > 12) bOver12 = true;
  }
  if (aOver12) return 'DMY';
  if (bOver12) return 'MDY';
  return 'DMY'; // Nederlandse default
}

function toTimestamp(r, order) {
  let y, mo, d;
  if (order === 'YMD') [y, mo, d] = [r.a, r.b, r.c];
  else if (order === 'MDY') [mo, d, y] = [r.a, r.b, r.c];
  else [d, mo, y] = [r.a, r.b, r.c];
  let year = Number(y);
  if (y.length <= 2) year += 2000;
  const h = to24h(Number(r.h), r.ampm);
  return Date.UTC(year, Number(mo) - 1, Number(d), h, Number(r.mi), Number(r.s || 0));
}

function classify(body) {
  const clean = body.replace(EDITED_SUFFIX_RE, '').trim();
  if (MEDIA_RE.test(clean)) return { kind: 'media', text: '' };
  if (DELETED_RE.test(clean)) return { kind: 'deleted', text: '' };
  return { kind: 'text', text: clean };
}

/**
 * @param {string} raw  inhoud van het exportbestand
 * @param {{dateOrder?: 'DMY'|'MDY'|'YMD'}} [opts]
 */
function parseChat(raw, opts = {}) {
  const lines = String(raw).replace(/\r\n?/g, '\n').split('\n');
  const rows = [];
  let cur = null;
  let format = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(INVISIBLE, '').replace(SPACES, ' ');
    let m = IOS_RE.exec(line);
    let fmt = 'ios';
    if (!m) {
      m = ANDROID_RE.exec(line);
      fmt = 'android';
    }
    if (m) {
      cur = { a: m[1], b: m[2], c: m[3], h: m[4], mi: m[5], s: m[6], ampm: m[7], body: m[8] };
      format = format || fmt;
      rows.push(cur);
    } else if (cur) {
      cur.body += '\n' + line;
    }
  }

  const order = detectOrder(rows, opts.dateOrder);
  const messages = [];
  let systemCount = 0;

  for (const r of rows) {
    const body = r.body.replace(/\s+$/, '');
    const idx = body.indexOf(': ');
    const name = idx > 0 && idx <= 60 ? body.slice(0, idx).trim() : '';
    if (!name || name.includes('\n') || SYSTEM_PREFIX_RE.test(name)) {
      systemCount++;
      continue;
    }
    const { kind, text } = classify(body.slice(idx + 2));
    messages.push({ t: toTimestamp(r, order), author: name.replace(/^~\s?/, ''), kind, text });
  }

  messages.sort((x, y) => x.t - y.t);
  return { messages, systemCount, format, dateOrder: order };
}

module.exports = { parseChat };
