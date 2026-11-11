import { h, nf, fmtDay, fmtShort, fmtMonth, fmtDuration, getJSON, prefersReducedMotion } from './common.js';

const id = location.pathname.split('/').pop();
const story = document.getElementById('story');
const loading = document.getElementById('loading');
const progress = document.getElementById('progress');
const reduced = prefersReducedMotion();

/* ---------- bouwstenen ---------- */

function slide(theme, opts, ...children) {
  const inner = h('div', { class: 'inner' + (opts.center ? ' center' : '') }, ...children);
  for (const el of inner.children) el.classList.add('anim');
  return h('section', { class: `slide ${theme}` }, inner, opts.hint ? h('div', { class: 'hint', text: opts.hint }) : null);
}
const kicker = (text) => h('div', { class: 'kicker', text });
const countEl = (n) => h('span', { dataset: { count: n }, text: nf.format(n) });
const first = (name) => (/^[+\d]/.test(name) ? name : name.split(' ')[0]);
const pct = (x) => `${Math.round(x * 100)}%`;

function bars(items, max) {
  return h(
    'div',
    { class: 'bars' },
    items.map((it) =>
      h(
        'div',
        { class: 'bar-row' },
        h('span', { class: 'bar-name', text: it.name }),
        h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: { '--w': `${Math.max(3, (it.value / max) * 100)}%`, '--c': it.color || '#fff' } })),
        h('span', { class: 'bar-val', text: nf.format(it.value) })
      )
    )
  );
}

/* ---------- slides ---------- */

function buildSlides(data) {
  const { stats, awards, title } = data;
  const authors = stats.authors;
  const byName = new Map(authors.map((a) => [a.name, a]));
  const award = (key) => awards.awards.find((a) => a.id === key);
  const out = [];

  // 1 intro
  const y0 = new Date(stats.period.from).getUTCFullYear();
  const y1 = new Date(stats.period.to).getUTCFullYear();
  const period = y0 === y1 ? String(y1) : `${fmtMonth(stats.period.from)} t/m ${fmtMonth(stats.period.to)}`;
  out.push(slide('t-pink', { center: true, hint: 'Swipe omhoog ↑' },
    kicker('Groepsapp Wrapped'),
    h('h1', { class: 'big mid', text: title }),
    h('p', { class: 'sub', text: `Jullie ${period} in berichten.` })));

  // 2 totaal
  const pages = Math.max(1, Math.round(stats.totalWords / 250));
  out.push(slide('t-blue', {},
    kicker('Samen stuurden jullie'),
    h('div', { class: 'big' }, countEl(stats.total)),
    h('p', { class: 'headline', text: 'berichten' }),
    h('p', {
      class: 'sub',
      text:
        `Verdeeld over ${nf.format(stats.activeDays)} dagen waarop er gepraat werd: gemiddeld ${nf.format(Math.round(stats.total / stats.activeDays))} per dag. ` +
        `Samen ${nf.format(stats.totalWords)} woorden, zo’n ${nf.format(pages)} bladzijden boek.` +
        (stats.media ? ` Plus ${nf.format(stats.media)} foto’s, filmpjes en stickers.` : ''),
    })));

  // 3 ranglijst
  const top = authors[0];
  const top3 = authors.slice(0, 3).reduce((s, a) => s + a.share, 0);
  out.push(slide('t-purple', {},
    kicker('Wie praat het meest?'),
    h('h2', { class: 'headline', text: `${top.name} is de Kletsmajoor met ${pct(top.share)} van alle berichten.` }),
    bars(authors.slice(0, 8).map((a) => ({ name: a.name, value: a.count, color: a.color })), top.count),
    h('p', { class: 'sub', text: `De top 3 is samen goed voor ${pct(top3)} van het gepraat.` })));

  // 4 stille kracht
  const quiet = award('quiet');
  if (quiet) {
    const a = byName.get(quiet.winner);
    out.push(slide('t-lime', {},
      kicker('De stille kracht'),
      h('div', { class: 'big small', text: quiet.winner }),
      h('p', { class: 'headline', text: `${quiet.stat}, ${pct(a.share)} van alles.` }),
      h('p', { class: 'sub', text: `${first(a.name)} laat anderen praten en kijkt rustig toe. Of leest alles in de ochtend door in één keer.` })));
  }

  // 5 drukste dag
  const bd = stats.busiestDay;
  out.push(slide('t-orange', {},
    kicker('De drukste dag'),
    h('div', { class: 'big small', text: fmtDay(bd.date) }),
    h('p', { class: 'headline' }, countEl(bd.count), ' berichten op één dag'),
    bd.author ? h('p', { class: 'sub', text: `${bd.author} stuurde er die dag alleen al ${nf.format(bd.authorCount)}.` }) : null));

  // 6 uren
  const maxH = Math.max(...stats.hours);
  const peak = stats.hours.indexOf(maxH);
  const night = award('night');
  out.push(slide('t-night', {},
    kicker('Wanneer zijn jullie wakker?'),
    h('h2', { class: 'headline', text: `Piekuur: ${String(peak).padStart(2, '0')}:00.` }),
    h('div', { class: 'hours', role: 'img', 'aria-label': 'Berichten per uur van de dag' },
      stats.hours.map((v, i) => h('div', { class: 'hour' + (i === peak ? ' peak' : i < 5 ? ' night' : '') }, h('i', { style: { '--h': `${(v / maxH) * 100}%` } })))),
    h('div', { class: 'hour-axis' }, ['00:00', '06:00', '12:00', '18:00', '23:00'].map((t) => h('span', { text: t }))),
    night ? h('p', { class: 'sub', text: `🦉 ${night.winner} is de Nachtbraker: ${night.stat}.` }) : null));

  // 7 reactietijd
  const fast = award('fast');
  const slow = award('ghost');
  if (fast && slow) {
    out.push(slide('t-teal', {},
      kicker('Hoe snel reageren jullie?'),
      h('div', { class: 'duo' },
        h('div', { class: 'duo-card' }, h('div', { class: 'label', text: '⚡ Bliksemreageerder' }), h('div', { class: 'who', text: fast.winner }), h('div', { class: 'what', text: fast.stat })),
        h('div', { class: 'duo-card' }, h('div', { class: 'label', text: '👻 Ghoster van het jaar' }), h('div', { class: 'who', text: slow.winner }), h('div', { class: 'what', text: slow.stat }))),
      h('p', { class: 'sub', text: 'Gemeten als de mediane tijd tot iemands antwoord in een lopend gesprek.' })));
  }

  // 8 stilte & reeks
  const sil = stats.longestSilence;
  const hasSilence = sil.ms >= 36 * 3600e3;
  const hasStreak = stats.streak.days >= 3;
  if (hasSilence || hasStreak) {
    out.push(slide('t-yellow', {},
      kicker(hasSilence ? 'De langste stilte' : 'De langste reeks'),
      hasSilence
        ? [h('div', { class: 'big small', text: fmtDuration(sil.ms) }), h('p', { class: 'headline', text: `Tussen ${fmtShort(sil.from)} en ${fmtShort(sil.to)} zei niemand iets.` })]
        : [h('div', { class: 'big small', text: `${stats.streak.days} dagen` }), h('p', { class: 'headline', text: 'achter elkaar berichten.' })],
      hasSilence && hasStreak
        ? h('p', { class: 'sub', text: `Gelukkig was er ook een reeks van ${stats.streak.days} dagen achter elkaar (${fmtShort(Date.parse(stats.streak.from))} t/m ${fmtShort(Date.parse(stats.streak.to))}).` })
        : null));
  }

  // 9 emoji
  if (stats.topEmoji.length) {
    const [e0, ...rest] = stats.topEmoji;
    const withEmoji = authors.filter((a) => a.topEmoji.length).slice(0, 8);
    out.push(slide('t-pink', {},
      kicker('Jullie favoriete emoji'),
      h('p', { class: 'emoji-hero', text: e0.e }),
      h('p', { class: 'headline' }, countEl(e0.n), ' keer gebruikt'),
      rest.length ? h('div', { class: 'emoji-row' }, rest.slice(0, 4).map((x) => h('span', {}, x.e, h('small', { text: nf.format(x.n) })))) : null,
      h('div', { class: 'people-emoji' }, withEmoji.map((a) => h('div', {}, h('span', { text: a.name }), h('span', { text: a.topEmoji[0].e }))))));
  }

  // 10 woorden
  if (stats.topWords.length >= 5) {
    const words = stats.topWords.slice(0, 8);
    const maxW = words[0].n;
    const sig = authors.filter((a) => a.signatureWord).slice(0, 6);
    out.push(slide('t-blue', {},
      kicker('Jullie woordenschat'),
      h('div', { class: 'cloud' }, words.map((w) => h('span', { text: w.w, style: { fontSize: `${Math.round(18 + 24 * Math.sqrt(w.n / maxW))}px` } }))),
      sig.length ? h('p', { class: 'sub', text: 'Typisch voor…' }) : null,
      sig.length ? h('div', { class: 'sig' }, sig.map((a) => h('div', {}, h('b', { text: first(a.name) }), ` · “${a.signatureWord}”`))) : null));
  }

  // 11 maanden
  if (stats.months.length >= 3) {
    const months = stats.months.slice(-12);
    const maxM = Math.max(...months.map((m) => m.count));
    const bm = stats.busiestMonth;
    const label = (key) => new Intl.DateTimeFormat('nl-NL', { month: 'short', timeZone: 'UTC' }).format(new Date(`${key}-01T00:00:00Z`)).replace('.', '');
    out.push(slide('t-purple', {},
      kicker('Het verloop'),
      h('h2', { class: 'headline', text: `${fmtMonth(Date.parse(`${bm.key}-01T00:00:00Z`))} was de drukste maand, met ${nf.format(bm.count)} berichten.` }),
      h('div', { class: 'months', role: 'img', 'aria-label': 'Berichten per maand' },
        months.map((m) => h('div', { class: 'month' + (m.key === bm.key ? ' peak' : '') }, h('div', { class: 'col' }, h('i', { style: { '--h': `${(m.count / maxM) * 100}%` } })), h('span', { text: label(m.key) }))))));
  }

  // 12 prijzen
  const cards = awards.awards;
  for (let i = 0, n = Math.ceil(cards.length / 4); i < cards.length; i += 4) {
    out.push(slide('t-lime', {},
      kicker(`De prijzen · ${i / 4 + 1}/${n}`),
      h('div', { class: 'awards' }, cards.slice(i, i + 4).map((c) =>
        h('div', { class: 'award' },
          h('div', { class: 'award-emoji', text: c.emoji }),
          h('div', {}, h('div', { class: 'award-title', text: c.title }), h('div', { class: 'award-who', text: c.winner }), h('div', { class: 'award-stat', text: c.stat })))))));
  }

  // 13 roasts
  const rotate = ['t-orange', 't-teal', 't-blue', 't-pink', 't-purple'];
  awards.roasts.forEach((r, i) => {
    const a = byName.get(r.name);
    const rank = authors.indexOf(a) + 1;
    out.push(slide(rotate[i % rotate.length], {},
      kicker(`Roast ${i + 1}/${awards.roasts.length}`),
      h('div', { class: 'big small roast-name', text: r.name }),
      h('span', { class: 'chip', text: r.title }),
      h('p', { class: 'quote', text: `“${r.roast}”` }),
      h('div', { class: 'facts' },
        h('span', { class: 'chip', text: `#${rank} · ${nf.format(a.count)} berichten` }),
        a.topEmoji[0] ? h('span', { class: 'chip', text: `${a.topEmoji[0].e} ${nf.format(a.topEmoji[0].n)}×` }) : null),
      r.source === 'llm' ? h('p', { class: 'ai-note', text: 'Roast geschreven door een lokaal taalmodel, op basis van alleen de cijfers.' }) : null));
  });

  // 14 finale
  out.push(finale(data));
  return out;
}

function finale(data) {
  let token = null;
  try { token = localStorage.getItem(`wrapped-token-${id}`); } catch { /* privémodus */ }

  const shareBtn = h('button', { class: 'btn ghost', type: 'button', text: 'Deel deze Wrapped' });
  shareBtn.addEventListener('click', async () => {
    try {
      if (navigator.share) return await navigator.share({ title: data.title, url: location.href });
      await navigator.clipboard.writeText(location.href);
      shareBtn.textContent = 'Link gekopieerd ✓';
    } catch { /* geannuleerd */ }
  });

  const del = token
    ? h('button', { class: 'btn danger', type: 'button', text: 'Verwijder deze Wrapped nu', onclick: async () => {
        if (!confirm('Alles van deze Wrapped definitief verwijderen, inclusief de quiz?')) return;
        const res = await fetch(`/api/wrapped/${id}`, { method: 'DELETE', headers: { 'x-delete-token': token } });
        if (res.ok) {
          try { localStorage.removeItem(`wrapped-token-${id}`); } catch { /* */ }
          location.href = '/';
        } else alert('Verwijderen lukte niet.');
      } })
    : null;

  return slide('t-night', { center: true },
    kicker('Dat was het'),
    h('h2', { class: 'big small', text: 'Tijd voor de borrel.' }),
    h('p', { class: 'sub', text: data.quizReady ? 'Weet je nog wie wat zei? Zet de tv aan, pak je telefoon en speel Wie zei het? met echte berichten uit de groep.' : 'Voor de quiz zijn te weinig geschikte berichten gevonden, maar de Wrapped is er.' }),
    h('div', { class: 'actions' },
      data.quizReady ? h('a', { class: 'btn', href: `/host/${id}`, text: 'Speel “Wie zei het?”' }) : null,
      shareBtn,
      del),
    h('p', { class: 'small-print', text: `Wordt automatisch verwijderd na ${data.retentionDays} dagen.` }));
}

/* ---------- navigatie en animaties ---------- */

function countUp(el) {
  const target = Number(el.dataset.count);
  if (reduced || !Number.isFinite(target)) return;
  const t0 = performance.now();
  const dur = 1300;
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    el.textContent = nf.format(Math.round(target * (1 - Math.pow(1 - p, 3))));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function start(data) {
  document.title = `${data.title} · Wrapped`;
  const slides = buildSlides(data);
  story.replaceChildren(...slides);
  loading.hidden = true;

  let current = 0;
  const seen = new WeakSet();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      current = slides.indexOf(e.target);
      progress.style.width = `${(current / Math.max(1, slides.length - 1)) * 100}%`;
      if (!seen.has(e.target)) {
        seen.add(e.target);
        e.target.classList.add('in');
        e.target.querySelectorAll('[data-count]').forEach(countUp);
      }
    }
  }, { root: story, threshold: 0.55 });
  slides.forEach((s) => io.observe(s));

  const go = (to) => {
    const i = Math.max(0, Math.min(slides.length - 1, to));
    slides[i].scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  };
  document.getElementById('next').addEventListener('click', () => go(current + 1));
  document.getElementById('prev').addEventListener('click', () => go(current - 1));
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const onControl = e.target.closest?.('button, a');
    if (['ArrowDown', 'ArrowRight', 'PageDown'].includes(e.key) || (e.key === ' ' && !onControl)) { e.preventDefault(); go(current + 1); }
    else if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); go(current - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(slides.length - 1); }
  });
  story.focus({ preventScroll: true });
}

getJSON(`/api/wrapped/${encodeURIComponent(id)}`)
  .then(start)
  .catch((err) => {
    loading.classList.add('err');
    loading.replaceChildren(h('div', {}, h('p', { text: err.message }), h('a', { href: '/', style: { color: '#c6ff3d' }, text: 'Maak een nieuwe Wrapped' })));
  });
