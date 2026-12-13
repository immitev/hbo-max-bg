const TYPE_LABEL = {
  MOVIE: 'Филм',
  STANDALONE: 'Специален',
  SERIES: 'Сериал',
  MINISERIES: 'Минисериал',
  TOPICAL: 'Предаване',
};
const MOVIE_TYPES = new Set(['MOVIE', 'STANDALONE']);

const $ = id => document.getElementById(id);
// NICAM age codes: AL = all ages, otherwise the minimum age.
const ageNum = code => code == null ? null : code === 'AL' ? 0 : Number(code) || null;
const ageLabel = code => code == null ? '' : code === 'AL' ? 'Всички' : `${code}+`;
const state = { titles: {}, scans: [], sort: { key: 'firstSeen', desc: true } };

const fmtDate = ts => ts ? new Date(ts).toLocaleDateString('bg-BG') : '';
const fmtDateTime = ts => ts ? new Date(ts).toLocaleString('bg-BG', { dateStyle: 'medium', timeStyle: 'short' }) : '';

async function load() {
  const data = await chrome.storage.local.get(['titles', 'scans', 'scanState', 'settings']);
  state.titles = data.titles || {};
  state.scans = data.scans || [];
  $('schedule').value = (data.settings && data.settings.schedule) || 'weekly';
  renderStatus(data.scanState);
  renderStats();
  renderTable();
  renderHistory();
}

function latest() { return state.scans[0]; }

function renderStatus(s) {
  const el = $('status');
  const scanning = s && s.status === 'running' && Date.now() - (s.updatedAt || 0) < 2 * 60000;
  $('scan').disabled = scanning;
  $('progress').hidden = !scanning;
  el.classList.toggle('error', !!(s && s.status === 'error'));

  if (scanning) {
    if (s.phase === 'catalog') {
      el.textContent = `Обхождам каталога… ${s.done || 0}/${s.total || '?'} списъка, ${s.found || 0} заглавия`;
      $('bar').style.width = s.total ? `${(s.done / s.total) * 30}%` : '2%';
    } else if (s.phase === 'details') {
      el.textContent = `Проверявам езиците… ${s.done || 0}/${s.total || '?'} заглавия`;
      $('bar').style.width = s.total ? `${30 + (s.done / s.total) * 70}%` : '30%';
    } else {
      el.textContent = 'Започвам сканиране…';
      $('bar').style.width = '1%';
    }
    return;
  }
  if (s && s.status === 'error') {
    el.textContent = 'Грешка: ' + (s.message || 'неизвестна');
    return;
  }
  const l = latest();
  el.textContent = l
    ? `Последно сканиране: ${fmtDateTime(l.at)}` +
      (l.restricted ? ` · ${l.restricted} заглавия са скрити от възрастовото ограничение на профила` : '') +
      (l.failed ? ` · ${l.failed} не успях да проверя` : '')
    : 'Още няма сканиране. Натиснете „Сканирай сега“ (трябва да сте влезли в HBO Max в този браузър).';
}

function renderStats() {
  const l = latest();
  const box = $('stats');
  box.innerHTML = '';
  if (!l) return;
  const items = [
    [l.total, 'заглавия в каталога'],
    [l.bgSubs, 'с български субтитри'],
    [l.bgAudio, 'с български дублаж'],
    [l.newIds.length, 'нови от предишното сканиране'],
    [(l.newBgIds || []).length, 'нови с БГ субтитри'],
  ];
  for (const [n, label] of items) {
    const d = document.createElement('div');
    d.className = 'stat';
    d.innerHTML = `<b>${n}</b><span>${label}</span>`;
    box.appendChild(d);
  }
}

function filtered() {
  const l = latest();
  const at = l ? l.at : 0;
  const newSet = new Set(l ? l.newIds : []);
  const q = $('q').value.trim().toLowerCase();
  const type = $('type').value;
  const onlyBg = $('onlyBg').checked;
  const onlyDub = $('onlyDub').checked;
  const onlyNew = $('onlyNew').checked;
  const showGone = $('showGone').checked;

  const rows = Object.values(state.titles).filter(t => {
    const gone = t.lastSeen !== at;
    if (gone && !showGone) return false;
    if (onlyBg && !t.bgSubs) return false;
    if (onlyDub && !t.bgAudio) return false;
    if (onlyNew && !newSet.has(t.id)) return false;
    if (type === 'movie' && !MOVIE_TYPES.has(t.type)) return false;
    if (type === 'series' && MOVIE_TYPES.has(t.type)) return false;
    if (q && !(`${t.name} ${t.orig}`.toLowerCase().includes(q))) return false;
    return true;
  }).map(t => ({ ...t, ageNum: ageNum(t.age), isNew: newSet.has(t.id), gone: t.lastSeen !== at }));

  const { key, desc } = state.sort;
  const dir = desc ? -1 : 1;
  rows.sort((a, b) => {
    let x = a[key], y = b[key];
    if (key === 'type') { x = TYPE_LABEL[x] || x; y = TYPE_LABEL[y] || y; }
    if (typeof x === 'boolean') { x = +x; y = +y; }
    if (x == null) x = ''; if (y == null) y = '';
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'bg');
    return c * dir || String(a.name).localeCompare(String(b.name), 'bg');
  });
  return rows;
}

function cell(tr, text, cls) {
  const td = document.createElement('td');
  if (cls) td.className = cls;
  td.textContent = text;
  tr.appendChild(td);
  return td;
}

function yesNo(tr, val, known, list) {
  const td = cell(tr, !known ? '?' : val ? '✓' : '—', 'c ' + (!known ? 'unknown' : val ? 'yes' : 'no'));
  td.title = known ? (list || []).join(', ') || 'няма' : 'Няма данни за езиците';
}

function renderTable() {
  const rows = filtered();
  const body = $('rows');
  body.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const t of rows) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    const a = document.createElement('a');
    a.href = 'https://www.hbomax.com' + t.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = t.name || t.orig || t.id;
    td.appendChild(a);
    if (t.isNew) td.insertAdjacentHTML('beforeend', '<span class="badge">ново</span>');
    if (t.gone) td.insertAdjacentHTML('beforeend', '<span class="badge gone">премахнато</span>');
    tr.appendChild(td);
    cell(tr, t.orig && t.orig !== t.name ? t.orig : '', 'orig');
    cell(tr, TYPE_LABEL[t.type] || t.type || '');
    cell(tr, t.year || '', 'num');
    cell(tr, ageLabel(t.age), 'c').title = (t.warnings || []).join(', ');
    cell(tr, t.minutes || '', 'num');
    const known = t.hasLangInfo !== false;
    yesNo(tr, t.bgSubs, known, t.subs);
    yesNo(tr, t.bgAudio, known, t.audio);
    cell(tr, fmtDate(t.firstSeen), 'date');
    frag.appendChild(tr);
  }
  body.appendChild(frag);
  $('count').textContent = `${rows.length} заглавия`;
  const empty = $('empty');
  empty.hidden = rows.length > 0;
  empty.textContent = Object.keys(state.titles).length ? 'Няма заглавия по тези филтри.' : '';

  document.querySelectorAll('th[data-sort]').forEach(th => {
    th.classList.toggle('sorted', th.dataset.sort === state.sort.key);
    th.classList.toggle('desc', th.dataset.sort === state.sort.key && state.sort.desc);
  });
}

function renderHistory() {
  const body = $('history');
  body.innerHTML = '';
  for (const s of state.scans) {
    const tr = document.createElement('tr');
    cell(tr, fmtDateTime(s.at));
    cell(tr, s.total, 'num');
    cell(tr, s.bgSubs, 'num');
    cell(tr, s.newIds.length, 'num');
    cell(tr, (s.newBgIds || []).length, 'num');
    cell(tr, (s.removedIds || []).length, 'num');
    body.appendChild(tr);
  }
}

function exportCsv() {
  const rows = filtered();
  const esc = v => {
    const s = v == null ? '' : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    ['Заглавие', 'Оригинално заглавие', 'Тип', 'Година', 'Възраст', 'Минути', 'БГ субтитри', 'БГ аудио', 'Субтитри', 'Аудио', 'Открито', 'Връзка'],
    ...rows.map(t => [
      t.name, t.orig, TYPE_LABEL[t.type] || t.type, t.year, ageLabel(t.age), t.minutes,
      t.bgSubs ? 'да' : 'не', t.bgAudio ? 'да' : 'не',
      (t.subs || []).join(', '), (t.audio || []).join(', '),
      fmtDate(t.firstSeen), 'https://www.hbomax.com' + t.url,
    ]),
  ].map(r => r.map(esc).join(';'));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `hbomax-bg-subtitles-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

$('scan').addEventListener('click', async () => {
  $('scan').disabled = true;
  $('status').classList.remove('error');
  $('status').textContent = 'Отварям HBO Max…';
  await chrome.runtime.sendMessage({ type: 'hbobg-start' });
});
$('schedule').addEventListener('change', async e => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, schedule: e.target.value } });
  await chrome.runtime.sendMessage({ type: 'hbobg-schedule' });
});
['q', 'type', 'onlyBg', 'onlyDub', 'onlyNew', 'showGone'].forEach(id =>
  $(id).addEventListener(id === 'q' ? 'input' : 'change', renderTable));
$('csv').addEventListener('click', exportCsv);
document.querySelectorAll('th[data-sort]').forEach(th => th.addEventListener('click', () => {
  const key = th.dataset.sort;
  state.sort = { key, desc: state.sort.key === key ? !state.sort.desc : ['firstSeen', 'year', 'bgSubs', 'bgAudio', 'minutes'].includes(key) };
  renderTable();
}));

const DEFAULT_REPO = 'immitev/hbo-max-bg';

async function loadGitHub() {
  const { github = {}, publishState } = await chrome.storage.local.get(['github', 'publishState']);
  $('ghRepo').value = github.repo || DEFAULT_REPO;
  $('ghToken').value = github.token || '';
  const on = !!(github.repo && github.token);
  $('ghBadge').textContent = on ? '· включено' : '· изключено';
  $('ghBadge').classList.toggle('on', on);
  renderPublish(publishState);
}

function renderPublish(p) {
  const el = $('ghStatus');
  el.classList.toggle('error', !!(p && p.status === 'error'));
  $('ghPublish').disabled = !!(p && p.status === 'running');
  if (!p) { el.textContent = ''; return; }
  if (p.status === 'running') { el.textContent = 'Качвам…'; return; }
  if (p.status === 'error') { el.textContent = 'Грешка: ' + p.message; return; }
  el.textContent = `Последно публикуване: ${fmtDateTime(p.at)} `;
  if (p.commitUrl) {
    const a = document.createElement('a');
    a.href = p.commitUrl;
    a.target = '_blank';
    a.textContent = '(промяната в GitHub)';
    el.appendChild(a);
  }
}

$('ghSave').addEventListener('click', async () => {
  const repo = $('ghRepo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/+$/, '');
  const token = $('ghToken').value.trim();
  await chrome.storage.local.set({ github: { repo, token } });
  $('ghRepo').value = repo;
  $('ghBadge').textContent = repo && token ? '· включено' : '· изключено';
  $('ghBadge').classList.toggle('on', !!(repo && token));
  $('ghStatus').classList.remove('error');
  $('ghStatus').textContent = 'Запазено.';
});
$('ghPublish').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'hbobg-publish' });
  if (res && res.skipped) $('ghStatus').textContent = 'Първо въведете хранилище и токен и натиснете „Запази“.';
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.publishState) renderPublish(changes.publishState.newValue);
  if (changes.titles || changes.scans) return load();
  if (changes.scanState) renderStatus(changes.scanState.newValue);
});

load();
loadGitHub();
