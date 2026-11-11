import { getJSON } from './common.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const fileInput = $('file');
const drop = $('drop');
const errorBox = $('error');

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.hidden = !msg;
}

function showFile() {
  const f = fileInput.files[0];
  $('drop-title').textContent = f ? f.name : 'Kies je exportbestand';
  $('drop-sub').textContent = f ? `${(f.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB · klik om te wisselen` : 'of sleep het hierheen (.txt of .zip)';
}

fileInput.addEventListener('change', showFile);
for (const ev of ['dragenter', 'dragover']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
}
for (const ev of ['dragleave', 'drop']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); });
}
drop.addEventListener('drop', (e) => {
  if (e.dataTransfer?.files?.length) {
    fileInput.files = e.dataTransfer.files;
    showFile();
  }
});

getJSON('/api/config').then((cfg) => {
  $('pw-wrap').hidden = !cfg.passwordRequired;
  $('days').textContent = `na ${cfg.retentionDays} dagen`;
}).catch(() => {});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('');
  if (!fileInput.files[0]) return showError('Kies eerst een exportbestand (.txt of .zip).');

  const btn = $('submit');
  btn.disabled = true;
  $('spin').hidden = false;
  $('submit-label').textContent = 'Bezig met tellen…';
  try {
    const res = await fetch('/api/upload', { method: 'POST', body: new FormData(form) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Upload mislukt.');
    try { localStorage.setItem(`wrapped-token-${body.id}`, body.deleteToken); } catch { /* privémodus */ }
    location.href = body.url;
  } catch (err) {
    showError(err.message);
    btn.disabled = false;
    $('spin').hidden = true;
    $('submit-label').textContent = 'Maak onze terugblik';
  }
});
