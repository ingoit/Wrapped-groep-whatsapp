'use strict';

const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const Database = require('better-sqlite3');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { unzipSync } = require('fflate');

const { parseChat } = require('./parser');
const { computeStats, MIN_ACTIVE } = require('./stats');
const { buildAwards } = require('./awards');
const { attachGame } = require('./game');

const ID_RE = /^[\w-]{6,32}$/;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

class UserError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT) || 3000,
    dataDir: env.DATA_DIR || path.join(__dirname, '..', 'data'),
    uploadPassword: env.UPLOAD_PASSWORD || '',
    retentionDays: Number(env.RETENTION_DAYS) || 60,
    maxUploadMb: Number(env.MAX_UPLOAD_MB) || 25,
    uploadsPerHour: Number(env.UPLOADS_PER_HOUR) || 20,
    llm: {
      url: env.LLM_URL || '',
      model: env.LLM_MODEL || 'llama3.1',
      apiKey: env.LLM_API_KEY || '',
      timeoutMs: Number(env.LLM_TIMEOUT_MS) || 90000,
    },
  };
}

/** Haal de chattekst uit een .txt of uit de .zip die iOS maakt. */
function readExport(buffer) {
  let buf = buffer;
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    let files;
    try {
      files = unzipSync(new Uint8Array(buf), { filter: (f) => /\.txt$/i.test(f.name) && f.originalSize < 100 * 1024 * 1024 });
    } catch {
      throw new UserError('Dit zipbestand kan ik niet openen.');
    }
    const names = Object.keys(files);
    if (!names.length) throw new UserError('Geen chatbestand (.txt) gevonden in de zip.');
    buf = files[names.find((n) => /_chat\.txt$/i.test(n)) || names[0]];
  }
  return new TextDecoder('utf-8').decode(buf);
}

function titleFromFilename(original) {
  // multer levert bestandsnamen als latin1; zet terug naar utf8
  const name = Buffer.from(original || '', 'latin1').toString('utf8');
  const t = name
    .replace(/\.(txt|zip)$/i, '')
    .replace(/^WhatsApp(\s+(Chat|gesprek))?(\s+(met|with|-))?\s*/i, '')
    .replace(/^_chat$/i, '')
    .trim();
  return t.slice(0, 60);
}

/** Berichten die geschikt zijn voor "Wie zei het?": herkenbaar, kort, zonder links of nummers. */
function buildQuotes(messages, members) {
  const ok = new Set(members);
  const perAuthor = new Map();
  for (const m of messages) {
    if (m.kind !== 'text' || !ok.has(m.author)) continue;
    const t = m.text;
    if (t.length < 20 || t.length > 160 || t.includes('\n')) continue;
    if (/https?:|www\.|@|\d{6,}/i.test(t)) continue;
    if (t.split(/\s+/).length < 4) continue;
    if (!/\p{L}{3,}/u.test(t)) continue;
    if (!perAuthor.has(m.author)) perAuthor.set(m.author, []);
    perAuthor.get(m.author).push({ author: m.author, text: t });
  }
  const out = [];
  for (const list of perAuthor.values()) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    out.push(...list.slice(0, 60));
  }
  return out.slice(0, 600);
}

function createApp(config) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const db = new Database(path.join(config.dataDir, 'wrapped.sqlite'));
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    delete_hash TEXT NOT NULL,
    title TEXT NOT NULL,
    stats TEXT NOT NULL,
    awards TEXT NOT NULL,
    members TEXT NOT NULL,
    quotes TEXT NOT NULL
  )`);

  const insert = db.prepare('INSERT INTO sessions VALUES (@id, @created_at, @delete_hash, @title, @stats, @awards, @members, @quotes)');
  const byId = db.prepare('SELECT * FROM sessions WHERE id = ?');
  const removeStmt = db.prepare('DELETE FROM sessions WHERE id = ?');
  const purge = db.prepare('DELETE FROM sessions WHERE created_at < ?');
  const runPurge = () => purge.run(Date.now() - config.retentionDays * 86400e3);
  runPurge();
  const purgeTimer = setInterval(runPurge, 3600e3);
  purgeTimer.unref();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });

  // eenvoudige rate limit op uploads
  const hits = new Map();
  const limiter = (req, res, next) => {
    const now = Date.now();
    const list = (hits.get(req.ip) || []).filter((t) => now - t < 3600e3);
    if (list.length >= config.uploadsPerHour) return res.status(429).json({ error: 'Te veel uploads, probeer het later opnieuw.' });
    list.push(now);
    hits.set(req.ip, list);
    next();
  };

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 } });

  app.get('/api/config', (req, res) => res.json({ passwordRequired: Boolean(config.uploadPassword), maxUploadMb: config.maxUploadMb, retentionDays: config.retentionDays }));

  app.post('/api/upload', limiter, upload.single('chat'), async (req, res, next) => {
    try {
      if (config.uploadPassword) {
        const a = Buffer.from(sha(String(req.body.password || '')));
        const b = Buffer.from(sha(config.uploadPassword));
        if (!crypto.timingSafeEqual(a, b)) throw new UserError('Onjuist wachtwoord.', 401);
      }
      if (!req.file) throw new UserError('Kies eerst een exportbestand (.txt of .zip).', 400);

      const parsed = parseChat(readExport(req.file.buffer));
      if (parsed.messages.length === 0) {
        throw new UserError('Ik kan hier geen WhatsApp-berichten in vinden. Is dit wel een chat-export?');
      }

      const yearRaw = String(req.body.year || '').trim();
      const year = /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : null;
      const stats = computeStats(parsed.messages, { year });
      if (!stats) {
        const years = [...new Set(parsed.messages.map((m) => new Date(m.t).getUTCFullYear()))].sort();
        throw new UserError(`Geen berichten in ${year}. Deze chat bevat: ${years.join(', ')}.`);
      }
      const members = stats.authors.filter((a) => !a.minor).map((a) => a.name);
      if (stats.total < 50 || members.length < 2) {
        throw new UserError(`Te weinig berichten voor een Wrapped (minstens 50 berichten van 2 personen met elk ${MIN_ACTIVE}+ berichten).`);
      }

      const scoped = year ? parsed.messages.filter((m) => new Date(m.t).getUTCFullYear() === year) : parsed.messages;
      const quotes = buildQuotes(scoped, members);
      const awards = await buildAwards(stats, config.llm);

      const title = String(req.body.title || '').trim().slice(0, 60) || titleFromFilename(req.file.originalname) || 'Jullie groepsapp';
      const id = crypto.randomBytes(9).toString('base64url');
      const deleteToken = crypto.randomBytes(16).toString('base64url');
      insert.run({
        id, created_at: Date.now(), delete_hash: sha(deleteToken), title,
        stats: JSON.stringify(stats), awards: JSON.stringify(awards), members: JSON.stringify(members), quotes: JSON.stringify(quotes),
      });
      res.json({ id, deleteToken, url: `/w/${id}`, llm: awards.llm, quizReady: quotes.length >= 12 && members.length >= 3 });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/wrapped/:id', (req, res) => {
    const row = ID_RE.test(req.params.id) ? byId.get(req.params.id) : null;
    if (!row) return res.status(404).json({ error: 'Deze Wrapped bestaat niet (meer).' });
    const members = JSON.parse(row.members);
    const quotes = JSON.parse(row.quotes);
    res.json({
      id: row.id, title: row.title, createdAt: row.created_at, retentionDays: config.retentionDays,
      stats: JSON.parse(row.stats), awards: JSON.parse(row.awards),
      quizReady: quotes.length >= 12 && members.length >= 3,
    });
  });

  app.delete('/api/wrapped/:id', (req, res) => {
    const row = ID_RE.test(req.params.id) ? byId.get(req.params.id) : null;
    const token = String(req.get('x-delete-token') || '');
    if (!row || !token) return res.status(404).json({ error: 'Niet gevonden.' });
    const ok = crypto.timingSafeEqual(Buffer.from(sha(token)), Buffer.from(row.delete_hash));
    if (!ok) return res.status(403).json({ error: 'Geen toegang.' });
    removeStmt.run(row.id);
    res.json({ ok: true });
  });

  app.get('/api/qr', async (req, res) => {
    const u = String(req.query.u || '');
    if (!/^https?:\/\//i.test(u) || u.length > 300) return res.status(400).end();
    const svg = await QRCode.toString(u, { type: 'svg', margin: 1, color: { dark: '#111111', light: '#ffffff' } });
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(svg);
  });

  const page = (file) => (req, res) => res.sendFile(path.join(__dirname, '..', 'public', file));
  app.get('/w/:id', page('wrapped.html'));
  app.get('/host/:id', page('host.html'));
  app.get('/play', page('play.html'));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // eigen foutafhandeling: nette JSON in het Nederlands
  app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `Dit bestand is groter dan ${config.maxUploadMb} MB.` : 'Upload mislukt.';
      return res.status(413).json({ error: msg });
    }
    if (err instanceof UserError) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Er ging iets mis op de server.' });
  });

  const server = http.createServer(app);
  const io = new Server(server);
  const game = attachGame(io, {
    loadQuiz(id) {
      const row = ID_RE.test(id) ? byId.get(id) : null;
      if (!row) return null;
      const members = JSON.parse(row.members);
      const quotes = JSON.parse(row.quotes);
      return quotes.length >= 12 && members.length >= 3 ? { title: row.title, members, quotes } : null;
    },
  });

  return {
    app, server, io, db, game,
    close: () => new Promise((resolve) => { io.close(() => { db.close(); resolve(); }); }),
  };
}

if (require.main === module) {
  const config = loadConfig();
  const { server } = createApp(config);
  server.listen(config.port, () => {
    console.log(`Groepsapp Wrapped draait op http://localhost:${config.port}`);
    console.log(`  LLM-roasts: ${config.llm.url ? config.llm.url + ' (' + config.llm.model + ')' : 'uit (sjablonen)'}`);
    console.log(`  Upload-wachtwoord: ${config.uploadPassword ? 'aan' : 'uit'} · bewaartijd: ${config.retentionDays} dagen`);
  });
}

module.exports = { createApp, loadConfig, readExport, buildQuotes, titleFromFilename };
