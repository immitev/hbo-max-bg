const TYPE_LABEL = { MOVIE: 'Филм', STANDALONE: 'Специален', SERIES: 'Сериал', MINISERIES: 'Минисериал', TOPICAL: 'Предаване' };
const MOVIE_TYPES = new Set(['MOVIE', 'STANDALONE']);
// Regions for the origin filter (ISO 3166 country codes). A title counts when any of its countries is in the region.
const REGIONS = {
  bg: { name: 'България', codes: ['BG'] },
  balkans: { name: 'Балкани', codes: ['BG', 'RO', 'GR', 'HR', 'RS', 'SI', 'BA', 'MK', 'ME', 'AL', 'XK', 'TR'] },
  eu: { name: 'Европа (без Великобритания)', codes: ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IT', 'LV', 'LT', 'LU',
    'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'NO', 'CH', 'LI', 'MC', 'AD', 'SM', 'RS', 'BA', 'MK', 'ME', 'AL', 'XK', 'MD', 'UA', 'BY', 'RU', 'GE', 'AM'] },
  uk: { name: 'Великобритания и Ирландия', codes: ['GB', 'IE'] },
  nordic: { name: 'Скандинавия', codes: ['SE', 'NO', 'DK', 'FI', 'IS'] },
  na: { name: 'САЩ и Канада', codes: ['US', 'CA'] },
  latam: { name: 'Латинска Америка', codes: ['MX', 'AR', 'BR', 'CO', 'CL', 'PE', 'VE', 'UY', 'PY', 'BO', 'EC', 'CU', 'DO', 'PR', 'CR', 'PA', 'GT', 'SV', 'HN', 'NI'] },
  asia: { name: 'Азия', codes: ['JP', 'KR', 'CN', 'TW', 'HK', 'IN', 'TH', 'PH', 'ID', 'VN', 'MY', 'SG', 'PK', 'BD', 'KZ', 'MN'] },
  me: { name: 'Близък изток', codes: ['TR', 'IL', 'PS', 'LB', 'JO', 'SY', 'IQ', 'IR', 'SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'YE', 'EG'] },
};
const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['bg'], { type: 'region' }) : null;
const countryName = c => { try { return regionNames?.of(c) || c; } catch (_) { return c; } };
// The countries in a row's meta line; left out for US-only titles, which are most of the catalogue.
const originText = t => (t.oc || []).length && !(t.oc.length === 1 && t.oc[0] === 'US') ? t.oc.slice(0, 2).map(countryName).join(', ') : '';
const SHORT_MAX = 45; // minutes; a film this long or shorter counts as a short film
// movie | short | series
const kindOf = t => !MOVIE_TYPES.has(t.type) ? 'series' : t.len && t.len <= SHORT_MAX ? 'short' : 'movie';
const typeLabel = t => t.kind === 'short' && t.type === 'MOVIE' ? 'Кратък филм' : TYPE_LABEL[t.type] || '';
const GENRES = {
  Action: 'Екшън', Adventure: 'Приключения', Animation: 'Анимация', Biography: 'Биография', Comedy: 'Комедия',
  Crime: 'Криминален', Documentary: 'Документален', Drama: 'Драма', Family: 'Семеен', Fantasy: 'Фентъзи',
  History: 'Исторически', Horror: 'Хорър', Music: 'Музика', Musical: 'Мюзикъл', Mystery: 'Мистерия',
  Romance: 'Романтика', 'Sci-Fi': 'Научна фантастика', Sport: 'Спорт', Thriller: 'Трилър', War: 'Военен',
  Western: 'Уестърн', 'Reality-TV': 'Риалити', 'Talk-Show': 'Токшоу', 'Game-Show': 'Игрално шоу',
  News: 'Новини', Short: 'Кратък', Adult: 'За възрастни', 'Film-Noir': 'Ноар',
};
// NICAM age codes: AL = all ages, otherwise the minimum age.
const ageNum = code => code == null ? null : code === 'AL' ? 0 : Number(code);
const ageLabel = code => code === 'AL' ? 'Всички' : `${code}+`;
const ageText = n => n === 0 ? 'Всички' : `${n}+`;
// Approximate minimum ages for US ratings, to compare them with the NICAM and FSK ages.
const US_AGE = { G: 0, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, PG: 8, 'TV-PG': 10, 'PG-13': 13, 'TV-14': 14, R: 17, 'TV-MA': 17, 'NC-17': 18 };
const ageClass = n => n == null ? '' : n <= 6 ? 'age-low' : n <= 12 ? 'age-mid' : n <= 14 ? 'age-high' : 'age-adult';
function fmtLen(min, series) {
  if (!min) return '';
  const h = Math.floor(min / 60), m = min % 60;
  const txt = h ? (m ? `${h} ч ${m} мин` : `${h} ч`) : `${m} мин`;
  return series ? `~${txt}/еп.` : txt;
}
const PAGE = 60;
const NEW_DAYS = 30;
const BADGE_DAYS = 60;  // show the leaving date on the title
const DAY = 86400000;

const $ = id => document.getElementById(id);
const S = { titles: [], shown: 0, rows: [], type: 'all' };

const fmtDate = ts => new Date(ts).toLocaleDateString('bg-BG', { day: 'numeric', month: 'long', year: 'numeric' });
const genreLabel = g => GENRES[g] || g;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Weighted IMDb score, so a 9.4 from 30 votes does not outrank a 8.5 from 500k.
function score(t) {
  if (!t.imdb || t.imdb.rating == null) return -1;
  const v = t.imdb.votes, m = 3000, C = 6.4;
  return (v / (v + m)) * t.imdb.rating + (m / (v + m)) * C;
}

// Search key: Cyrillic written in Latin letters, accents dropped and similar sounds merged,
// so "masha i mechoka", "Маша и мечока" and "Masha and the Bear" all find the same title.
const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sht', ъ: 'a',
  ь: 'y', ю: 'yu', я: 'ya', ё: 'yo', ы: 'i', э: 'e', є: 'e', і: 'i', ї: 'i' };
function loose(s) {
  return s.toLowerCase()
    .replace(/[а-яёєії]/g, ch => TRANSLIT[ch] ?? ch)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/sh/g, 's').replace(/zh/g, 'z').replace(/ch|ts|tz/g, 'c').replace(/kh/g, 'h').replace(/ph/g, 'f')
    .replace(/c/g, 'k').replace(/q/g, 'k').replace(/x/g, 'ks').replace(/w/g, 'v').replace(/[jy]/g, 'i')
    .replace(/[^a-z0-9]+/g, ' ').replace(/(.)\1+/g, '$1').trim();
}

// Edit distance, giving up once it is clearly above max.
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

// Titles matching the search text, across the whole catalog: exact first, then allowing typos.
function searchHits(q) {
  const raw = q.toLowerCase(), key = loose(q);
  const exact = S.titles.filter(t => t.hay.includes(raw) || (key && t.key.includes(key)));
  if (exact.length || !key) return { set: new Set(exact), fuzzy: false };
  const words = key.split(' ');
  const wordOk = (w, last) => {
    const max = w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0;
    return hw => hw.includes(w) || (max && (lev(w, hw, max) <= max || (last && lev(w, hw.slice(0, w.length), max) <= max)));
  };
  const tests = words.map((w, i) => wordOk(w, i === words.length - 1));
  return { set: new Set(S.titles.filter(t => tests.every(ok => t.words.some(ok)))), fuzzy: true };
}

const LANG_NAMES = { orig: 'български', dub: 'БГ дублаж', subs: 'БГ субтитри' };

// Google Analytics event; quietly does nothing when GA is blocked.
function track(name, params) {
  try { if (window.gtag) gtag('event', name, params); } catch (e) { /* ignore */ }
}

// When the data was refreshed, and when the next weekly scan is due; details in a tooltip.
const UPDATE_DAYS = 7;
function updatedBadge(at) {
  const d = new Date(at);
  const short = `към ${d.getDate()} ${['яну', 'фев', 'мар', 'апр', 'май', 'юни', 'юли', 'авг', 'сеп', 'окт', 'ное', 'дек'][d.getMonth()]}`;
  const next = at + UPDATE_DAYS * DAY;
  const nextText = next > Date.now() + DAY / 2
    ? `Следващото обновяване: около ${fmtDate(next)}`
    : 'Следващото обновяване се очаква всеки момент';
  const tip = `Обновено на ${fmtDate(at)}. ${nextText}. Данните се обновяват автоматично веднъж седмично.`;
  return ` <button type="button" class="upd" aria-label="${esc(tip)}"><span>${esc(short)}</span>` +
    `<span class="upd-tip" role="tooltip">Обновено на <b>${esc(fmtDate(at))}</b><br>${esc(nextText)}<br><small>Данните се обновяват автоматично веднъж седмично.</small></span></button>`;
}

async function init() {
  let data;
  try {
    const res = await fetch('data.json', { cache: 'no-cache' });
    data = await res.json();
  } catch (e) {
    $('summary').textContent = 'Данните не можаха да се заредят.';
    return;
  }
  const titles = data.titles || [];
  if (!titles.length) {
    $('summary').textContent = 'Още няма данни. Ще се появят след първото сканиране.';
    return;
  }
  const initialAt = Math.min(...titles.map(t => t.firstSeen || Infinity));
  const now = Date.now(), newSince = now - NEW_DAYS * DAY;
  for (const t of titles) {
    // HBO's own date the title became available; older data only has the scan that first saw it.
    t.addedAt = t.added ? Date.parse(t.added) : (t.firstSeen > initialAt ? t.firstSeen : null);
    t.isNew = t.addedAt != null && t.addedAt >= newSince && t.addedAt <= now;
    // Days since it was added (for the "Нови" period filter).
    t.addedDays = t.addedAt != null && t.addedAt <= now ? (now - t.addedAt) / DAY : null;
    t.score = score(t);
    t.hay = `${t.name} ${t.orig}`.toLowerCase();
    t.key = loose(`${t.name} ${t.orig}`);
    t.words = t.key.split(' ');
    t.ageHbo = ageNum(t.age);
    t.ageUs = t.cert?.us != null ? US_AGE[t.cert.us] ?? null : null;
    t.ageDe = t.cert?.de != null ? Number(t.cert.de) : null;
    // Age by TMDB: the stricter of the US and German ratings; HBO's own rating only when TMDB has none.
    const tmdb = [t.ageUs, t.ageDe].filter(n => n != null);
    t.ageTmdb = tmdb.length ? Math.max(...tmdb) : null;
    t.ageSrc = t.ageTmdb != null ? 'tmdb' : 'hbo';
    t.len = t.minutes || t.imdb?.runtime || null;
    t.kind = kindOf(t);
    // Days left before the title leaves HBO Max; null when there is no end within ~10 years (2099 placeholders).
    const end = t.until ? Date.parse(t.until) : NaN;
    t.left = end > Date.now() && end - Date.now() < 3650 * DAY ? Math.floor((end - Date.now()) / DAY) : null;
  }
  S.titles = titles;
  S.byUrl = new Map(titles.map(t => [t.url, t]));

  const bg = titles.filter(t => t.bgSubs).length;
  const dub = titles.filter(t => t.bgAudio).length;
  const bgo = titles.filter(t => t.bgOrig).length;
  const bgLabel = '<span class="bg-full">български</span><span class="bg-short">БГ</span>';
  $('summary').innerHTML =
    `<b>${titles.length}</b> заглавия, ` +
    `<b>${bg}</b> с ${bgLabel} субтитри и <b>${dub}</b> с ${bgLabel} дублаж` +
    (bgo ? `, <b>${bgo}</b> ${bgLabel} продукции` : '');
  $('summary').insertAdjacentHTML('beforeend', ' ·' + updatedBadge(data.updatedAt));
  // Keep the tooltip inside the screen.
  const upd = $('summary').querySelector('.upd'), tip = upd.querySelector('.upd-tip');
  const place = () => {
    tip.style.left = '0px';
    const r = tip.getBoundingClientRect(), over = r.right - (document.documentElement.clientWidth - 12);
    if (over > 0) tip.style.left = `${-over}px`;
  };
  upd.addEventListener('mouseenter', place);
  upd.addEventListener('focus', place);
  // The same for "родители" and "ценители" in the tagline. Safari does not focus a tapped button, so focus it.
  document.querySelectorAll('.aud').forEach(b => {
    const t = b.querySelector('.aud-tip');
    const put = () => {
      t.style.left = '0px';
      const r = t.getBoundingClientRect(), over = r.right - (document.documentElement.clientWidth - 12);
      if (over > 0) t.style.left = `${-over}px`;
    };
    b.addEventListener('mouseenter', put);
    b.addEventListener('focus', put);
    b.addEventListener('click', () => b.focus());
  });

  // Country of origin: regions first, then the countries, most titles first.
  const ocCount = {};
  titles.forEach(t => (t.oc || []).forEach(c => { ocCount[c] = (ocCount[c] || 0) + 1; }));
  const inRegion = (t, r) => (t.oc || []).some(c => REGIONS[r].codes.includes(c));
  $('origin').insertAdjacentHTML('beforeend', '<optgroup label="Региони">' + Object.keys(REGIONS).map(r =>
    `<option value="${r}" data-n="${titles.filter(t => inRegion(t, r)).length}">${esc(REGIONS[r].name)}</option>`).join('') + '</optgroup>' +
    '<optgroup label="Държави">' + Object.keys(ocCount).sort((a, b) => ocCount[b] - ocCount[a] || countryName(a).localeCompare(countryName(b), 'bg'))
      .map(c => `<option value="${c}" data-n="${ocCount[c]}">${esc(countryName(c))}</option>`).join('') + '</optgroup>');
  // Counts show in the open list only; the closed select shows just the name so it fits.
  for (const o of $('origin').querySelectorAll('option[data-n]')) o.dataset.name = o.textContent;
  const originFull = () => { for (const o of $('origin').querySelectorAll('option[data-n]')) o.textContent = `${o.dataset.name} (${o.dataset.n})`; };
  S.originShort = () => { for (const o of $('origin').querySelectorAll('option[data-n]')) o.textContent = o.selected ? o.dataset.name : `${o.dataset.name} (${o.dataset.n})`; };
  ['focus', 'mousedown', 'keydown'].forEach(ev => $('origin').addEventListener(ev, originFull));
  $('origin').addEventListener('blur', () => S.originShort());

  const genreCount = {};
  titles.forEach(t => (t.imdb?.genres || []).forEach(g => { genreCount[g] = (genreCount[g] || 0) + 1; }));
  Object.keys(genreCount)
    .filter(g => genreCount[g] >= 5)
    .sort((a, b) => genreLabel(a).localeCompare(genreLabel(b), 'bg'))
    .forEach(g => $('genre').insertAdjacentHTML('beforeend', `<option value="${esc(g)}">${esc(genreLabel(g))}</option>`));

  // Arrived on a link with filters in it (shared on Facebook etc.).
  if (location.search.length > 1) track('shared_link', { params: location.search.slice(1, 101) });
  readUrl();
  langDropdown();
  bind();
  apply();
}

function readUrl() {
  const p = new URLSearchParams(location.search);
  $('q').value = p.get('q') || '';
  S.type = ['movie', 'short', 'series'].includes(p.get('t')) ? p.get('t') : 'all';
  S.view = p.get('v') === 'grid' ? 'grid' : 'list';
  setView();
  // Language: one of orig / dub / subs / all. Older links used separate o=1, bg=1 and dub=0 flags.
  const lang = p.get('lang') || (p.get('o') === '1' ? 'orig' : p.get('dub') !== '0' ? 'dub' : p.get('bg') === '1' ? 'subs' : 'all');
  $('lang').value = ['orig', 'dub', 'subs', 'all'].includes(lang) ? lang : 'dub';
  $('new').checked = p.get('new') === '1';
  $('soon').checked = p.get('soon') === '1' && p.get('new') !== '1';
  if (['7', '30', '90', '180'].includes(p.get('sd'))) $('soonDays').value = p.get('sd');
  if (['14', '30', '90', '180'].includes(p.get('nd'))) $('newDays').value = p.get('nd');
  if (p.get('g')) $('genre').value = p.get('g');
  if (p.get('c')) $('origin').value = p.get('c');
  if (p.get('a')) $('age').value = p.get('a');
  if (p.get('l')) $('len').value = p.get('l');
  if (p.get('r')) $('rating').value = p.get('r');
  if (p.get('s')) $('sort').value = p.get('s');
  document.querySelectorAll('#type button').forEach(b => b.classList.toggle('on', b.dataset.v === S.type));
}

function writeUrl() {
  const p = new URLSearchParams();
  if ($('q').value.trim()) p.set('q', $('q').value.trim());
  if (S.type !== 'all') p.set('t', S.type);
  if (S.view === 'grid') p.set('v', 'grid');
  if ($('lang').value !== 'dub') p.set('lang', $('lang').value);
  if ($('new').checked) p.set('new', '1');
  if ($('soon').checked) p.set('soon', '1');
  if ($('soon').checked && $('soonDays').value !== '30') p.set('sd', $('soonDays').value);
  if ($('new').checked && $('newDays').value !== '30') p.set('nd', $('newDays').value);
  if ($('genre').value) p.set('g', $('genre').value);
  if ($('origin').value) p.set('c', $('origin').value);
  if ($('age').value) p.set('a', $('age').value);
  if ($('len').value) p.set('l', $('len').value);
  if ($('rating').value !== '0') p.set('r', $('rating').value);
  if ($('sort').value !== 'rating') p.set('s', $('sort').value);
  const qs = p.toString();
  history.replaceState(null, '', qs ? '?' + qs : location.pathname);
}

function bind() {
  let timer, searchTimer, lastSearch = '';
  $('q').addEventListener('input', () => {
    clearTimeout(timer); timer = setTimeout(apply, 120);
    // Report the search once the user stops typing, not on every keystroke.
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const q = $('q').value.trim();
      if (!q || q === lastSearch) return;
      lastSearch = q;
      track('search', { search_term: q.slice(0, 100), results: S.rows.length });
    }, 1500);
  });
  // Picking a period turns the expiry filter on; turning it on sorts by expiry date (unless another sort was chosen).
  // "Нови" and "Изтичащи" exclude each other: together they almost never match anything.
  // Turning one on sorts by its date (newest / leaving first), unless another sort was chosen.
  const dateSort = () => {
    const s = $('sort'), auto = s.value === 'rating' || s.value === 'new' || s.value === 'leaving';
    if (auto) s.value = $('soon').checked ? 'leaving' : $('new').checked ? 'new' : 'rating';
  };
  const only = (on, off) => { if ($(on).checked) $(off).checked = false; dateSort(); };
  $('soonDays').addEventListener('change', () => { $('soon').checked = true; only('soon', 'new'); });
  $('newDays').addEventListener('change', () => { $('new').checked = true; only('new', 'soon'); });
  $('soon').addEventListener('change', () => only('soon', 'new'));
  $('new').addEventListener('change', () => only('new', 'soon'));
  ['lang', 'origin', 'new', 'newDays', 'soon', 'soonDays', 'age', 'len', 'genre', 'rating', 'sort'].forEach(id => $(id).addEventListener('change', () => {
    apply();
    const el = $(id);
    track('filter', { filter: id, value: el.type === 'checkbox' ? (el.checked ? 'on' : 'off') : (el.value || 'all') });
  }));
  document.querySelectorAll('#type button').forEach(b => b.addEventListener('click', () => {
    track('filter', { filter: 'type', value: b.dataset.v });
    S.type = b.dataset.v;
    document.querySelectorAll('#type button').forEach(x => x.classList.toggle('on', x === b));
    apply();
  }));
  document.querySelectorAll('#view button').forEach(b => b.addEventListener('click', () => {
    if (S.view === b.dataset.v) return;
    S.view = b.dataset.v;
    setView();
    track('view', { view: S.view });
    apply();
  }));
  // Poster grid on a touch screen: the first tap shows the details, a second tap opens HBO Max.
  $('list').addEventListener('click', e => {
    const a = e.target.closest('.card .poster');
    if (!a || matchMedia('(hover: hover)').matches) return;
    const card = a.closest('.card');
    if (card.classList.contains('open')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    $('list').querySelectorAll('.card.open').forEach(c => c.classList.remove('open'));
    card.classList.add('open');
  });
  // Larger poster next to the thumbnail on hover (devices with a mouse only).
  if (matchMedia('(hover: hover)').matches) {
    const peek = $('peek');
    let cur = null;
    // The image CDN sometimes fails the first request for a new size; retry once.
    peek.addEventListener('error', () => {
      if (!peek.src.includes('&r=1')) setTimeout(() => { peek.src += '&r=1'; }, 400);
    });
    $('list').addEventListener('mouseover', e => {
      const a = S.view === 'grid' ? null : e.target.closest('.poster');
      if (a === cur) return;
      cur = a;
      const img = a && a.querySelector('img');
      if (!img) { peek.hidden = true; return; }
      const r = a.getBoundingClientRect(), W = 200, H = 300;
      peek.src = img.src.replace('?w=96', '?w=400');
      peek.style.left = `${Math.min(r.right + 12, innerWidth - W - 8)}px`;
      peek.style.top = `${Math.max(8, Math.min(r.top + r.height / 2 - H / 2, innerHeight - H - 8))}px`;
      peek.hidden = false;
    });
    const hide = () => { cur = null; peek.hidden = true; };
    $('list').addEventListener('mouseleave', hide);
    addEventListener('scroll', hide, { passive: true });
  }
  $('list').addEventListener('click', e => {
    const b = e.target.closest('.tag');
    if (!b) return;
    const g = b.dataset.g, sel = $('genre');
    if (![...sel.options].some(o => o.value === g))
      sel.insertAdjacentHTML('beforeend', `<option value="${esc(g)}">${esc(genreLabel(g))}</option>`);
    sel.value = sel.value === g ? '' : g;
    track('genre_tag', { genre: g, value: sel.value ? 'on' : 'off' });
    apply();
    scrollTo({ top: $('list').getBoundingClientRect().top + scrollY - $('controls').offsetHeight - 8, behavior: 'smooth' });
  });
  // Clicks that leave the site: the title in HBO Max, IMDb, Common Sense.
  $('list').addEventListener('click', e => {
    const a = e.target.closest('a');
    const t = a && S.byUrl.get(a.closest('.item')?.dataset.u);
    if (!t) return;
    const title = (t.name || t.orig || '').slice(0, 100);
    if (a.matches('.poster, .title'))
      track('open_title', { title, dub: t.bgAudio ? 'yes' : 'no', bg_subs: t.bgSubs ? 'yes' : 'no', from: a.matches('.poster') ? 'poster' : 'title' });
    else if (a.matches('.imdb')) track('imdb_click', { title, matched: a.matches('.search') ? 'no' : 'yes' });
    else if (a.matches('.csm')) track('csm_click', { title });
  });
  $('filtersBtn').addEventListener('click', () => {
    const open = $('controls').classList.toggle('open');
    $('filtersBtn').setAttribute('aria-expanded', open);
  });
  $('moreBtn').addEventListener('click', renderMore);
  new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) renderMore(); }, { rootMargin: '600px' })
    .observe($('more'));
}

// The language filter: a button and a list with icons, kept in step with the hidden <select id="lang">.
function langDropdown() {
  const sel = $('lang'), dd = $('langDd'), btn = dd.querySelector('.dd-btn'), list = dd.querySelector('.dd-list');
  const items = [...list.children];
  let act = -1;
  const show = () => {
    const cur = items.find(li => li.dataset.v === sel.value);
    btn.innerHTML = cur.innerHTML;
    S.langShow = show;
    items.forEach(li => li.setAttribute('aria-selected', li === cur));
  };
  const highlight = i => { act = i; items.forEach((li, k) => li.classList.toggle('act', k === i)); };
  const open = () => {
    list.hidden = false; btn.setAttribute('aria-expanded', 'true');
    highlight(items.findIndex(li => li.dataset.v === sel.value)); list.focus();
  };
  const close = focus => { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (focus) btn.focus(); };
  const pick = li => {
    close(true);
    if (sel.value === li.dataset.v) return;
    sel.value = li.dataset.v; show();
    sel.dispatchEvent(new Event('change'));
  };
  btn.addEventListener('click', () => (list.hidden ? open() : close()));
  btn.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); } });
  list.addEventListener('click', e => { const li = e.target.closest('li'); if (li) pick(li); });
  list.addEventListener('mousemove', e => { const li = e.target.closest('li'); if (li) highlight(items.indexOf(li)); });
  list.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') highlight(Math.min(act + 1, items.length - 1));
    else if (e.key === 'ArrowUp') highlight(Math.max(act - 1, 0));
    else if (e.key === 'Enter' || e.key === ' ') pick(items[act]);
    else if (e.key === 'Escape' || e.key === 'Tab') return close(e.key === 'Escape');
    else return;
    e.preventDefault();
  });
  document.addEventListener('click', e => { if (!list.hidden && !dd.contains(e.target)) close(); });
  show();
}

function apply() {
  S.originShort?.();
  const q = $('q').value.trim();
  const f = {
    lang: $('lang').value, fresh: $('new').checked, newDays: Number($('newDays').value), soon: $('soon').checked, soonDays: Number($('soonDays').value),
    genre: $('genre').value, origin: $('origin').value, minRating: Number($('rating').value), type: S.type,
    maxAge: $('age').value === '' ? null : Number($('age').value),
    len: $('len').value ? $('len').value.split('-').map(Number) : null,
  };
  const sort = $('sort').value;
  const pass = (t, f) =>
    (f.lang !== 'subs' || t.bgSubs || t.bgOrig) &&
    (f.lang !== 'dub' || t.bgAudio) &&
    (f.lang !== 'orig' || t.bgOrig) &&
    (!f.origin || (REGIONS[f.origin] ? (t.oc || []).some(c => REGIONS[f.origin].codes.includes(c)) : (t.oc || []).includes(f.origin))) &&
    (!f.fresh || (t.addedDays != null && t.addedDays <= f.newDays)) &&
    (!f.soon || (t.left != null && t.left <= f.soonDays)) &&
    (f.type === 'all' || f.type === t.kind) &&
    (f.maxAge == null || (ageOf(t) != null && ageOf(t) <= f.maxAge)) &&
    (!f.len || (t.len != null && t.len > f.len[0] && t.len <= f.len[1])) &&
    (!f.genre || (t.imdb?.genres || []).includes(f.genre)) &&
    (!f.minRating || (t.imdb?.rating ?? 0) >= f.minRating);

  const hits = q ? searchHits(q) : null;
  const pool = hits ? [...hits.set] : S.titles;
  const rows = pool.filter(t => pass(t, f));
  showHint(q, hits, pool, rows, f, pass);

  const az = (a, b) => (a.name || '').localeCompare(b.name || '', 'bg');
  const cmp = {
    rating: (a, b) => b.score - a.score || az(a, b),
    new: (a, b) => (b.addedAt <= Date.now() ? b.addedAt : 0) - (a.addedAt <= Date.now() ? a.addedAt : 0) || b.score - a.score,
    year: (a, b) => (b.year || 0) - (a.year || 0) || b.score - a.score,
    short: (a, b) => (a.len || 1e9) - (b.len || 1e9) || b.score - a.score,
    leaving: (a, b) => (a.left ?? 1e9) - (b.left ?? 1e9) || b.score - a.score,
    az,
  }[sort];
  rows.sort(cmp);

  S.rows = rows;
  S.shown = 0;
  $('list').innerHTML = '';
  $('count').textContent = `${rows.length} ${rows.length === 1 ? 'заглавие' : 'заглавия'}`;
  // Phone layout: filters are folded behind a button that shows how many are on and the result count.
  const active = ($('lang').value !== 'all' ? 1 : 0) + ['new', 'soon'].filter(id => $(id).checked).length +
    ['origin', 'age', 'len', 'genre'].filter(id => $(id).value).length + ($('rating').value !== '0' ? 1 : 0);
  $('filtersBtn').innerHTML = `Филтри${active ? ` <b>${active}</b>` : ''} <span>· ${rows.length}</span>`;
  $('empty').hidden = rows.length > 0 || !$('hint').hidden;
  renderMore();
  writeUrl();
}

// Under the search box: titles the search found but the filters hide, and a button to show them.
function showHint(q, hits, pool, rows, f, pass) {
  const el = $('hint');
  el.hidden = true;
  if (!hits) return;
  const quote = `„${esc(q)}“`;
  const n = k => `<b>${k}</b> ${k === 1 ? 'заглавие' : 'заглавия'}`;
  const fuzzy = hits.fuzzy && pool.length ? `Няма точно съвпадение за ${quote}, показани са близки заглавия. ` : '';
  // Hidden only by the language filter: offer the narrowest language that shows them all.
  const byLang = f.lang === 'all' ? [] : pool.filter(t => !rows.includes(t) && pass(t, { ...f, lang: 'all' }));
  let html = '', action = null;
  if (byLang.length) {
    const to = f.lang === 'dub' && byLang.every(t => t.bgSubs || t.bgOrig) ? 'subs' : 'all';
    html = rows.length
      ? `Още ${n(byLang.length)} за ${quote} ${byLang.length === 1 ? 'няма' : 'нямат'} ${LANG_NAMES[f.lang]}.`
      : `Няма заглавия с ${LANG_NAMES[f.lang]} за ${quote}, но има ${n(byLang.length)} ${to === 'subs' ? 'със субтитри' : 'на други езици'}.`;
    html += ` <button type="button">Покажи ${to === 'subs' ? 'със субтитри' : 'всички езици'}</button>`;
    action = () => { $('lang').value = to; S.langShow(); track('search_hint', { action: 'lang_' + to }); };
  } else if (!rows.length && pool.length) {
    html = `Има ${n(pool.length)} за ${quote}, но другите филтри ги скриват. <button type="button">Махни филтрите</button>`;
    action = () => {
      $('lang').value = 'all'; S.langShow();
      ['new', 'soon'].forEach(id => { $(id).checked = false; });
      ['origin', 'age', 'len', 'genre'].forEach(id => { $(id).value = ''; });
      $('rating').value = '0';
      S.type = 'all';
      document.querySelectorAll('#type button').forEach(b => b.classList.toggle('on', b.dataset.v === 'all'));
      track('search_hint', { action: 'clear_filters' });
    };
  }
  if (!fuzzy && !html) return;
  el.innerHTML = fuzzy + html;
  el.hidden = false;
  const btn = el.querySelector('button');
  if (btn) btn.onclick = () => { action(); apply(); };
}

const ageOf = t => t.ageTmdb ?? t.ageHbo;

function ageBadge(t) {
  const n = ageOf(t);
  if (n == null) return '';
  const parts = [
    t.age ? `HBO (NICAM): ${ageLabel(t.age)}` : '',
    t.cert?.us ? `САЩ: ${t.cert.us}` : '',
    t.cert?.de ? `Германия (FSK): ${t.cert.de}` : '',
    (t.warnings || []).length ? `Съдържание: ${t.warnings.join(', ')}` : '',
  ].filter(Boolean);
  const label = t.ageSrc === 'tmdb' ? 'Възраст по TMDB' : 'Възраст по HBO (няма в TMDB)';
  return `<span class="pill age ${ageClass(n)}" title="${esc(label + ' · ' + parts.join(' · '))}">${esc(ageText(n))}</span>`;
}

function ageSources(t) {
  const parts = [
    t.age ? `HBO ${ageLabel(t.age)}` : '',
    t.cert?.us ? `US ${t.cert.us}` : '',
    t.cert?.de ? `DE ${t.cert.de}` : '',
  ].filter(Boolean);
  return parts.length > 1 ? parts.join(' / ') : '';
}

function imdbLink(t) {
  if (t.imdb) {
    const r = t.imdb.rating != null ? `<span class="star">★</span><b>${t.imdb.rating.toFixed(1)}</b>` : '';
    const votes = t.imdb.votes ? `${t.imdb.votes.toLocaleString('bg-BG')} гласа` : 'без рейтинг';
    return `<a class="imdb" href="https://www.imdb.com/title/${esc(t.imdb.id)}/" target="_blank" rel="noopener" title="IMDb · ${esc(votes)}">${r}<small>IMDb</small></a>`;
  }
  const q = encodeURIComponent(`${t.orig || t.name} ${t.year || ''}`.trim());
  return `<a class="imdb search" href="https://www.imdb.com/find/?q=${q}&s=tt" target="_blank" rel="noopener" title="Търсене в IMDb">IMDb ↗</a>`;
}

const svg = body => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICON_SUBS = svg('<rect x="2" y="4.5" width="20" height="15" rx="3"/><path d="M6 11h4m4 0h4M6 15h7m3 0h2"/>');
const ICON_AUDIO = svg('<path d="M11 4 5.5 9H2v6h3.5l5.5 5zM15 9a4.5 4.5 0 0 1 0 6M18 5.5a9 9 0 0 1 0 13"/>');

function leavingBadge(t) {
  if (t.left == null || t.left > BADGE_DAYS) return '';
  const d = new Date(t.until);
  const date = d.toLocaleDateString('bg-BG', { day: 'numeric', month: 'short' });
  const text = t.left === 0 ? 'изтича днес' : t.left === 1 ? 'изтича утре' : `изтича ${date}`;
  const tip = `Наличен в HBO Max до ${d.toLocaleDateString('bg-BG', { day: 'numeric', month: 'long', year: 'numeric' })} (остават ${t.left} дни). HBO понякога подновява лиценза.`;
  return `<span class="badge-leaving${t.left <= 7 ? ' urgent' : ''}" title="${esc(tip)}">${esc(text)}</span>`;
}

function item(t) {
  const meta = [
    t.orig && t.orig !== t.name ? t.orig : '',
    t.year || '',
    typeLabel(t),
    fmtLen(t.len, !MOVIE_TYPES.has(t.type)),
    originText(t),
    ageSources(t),
  ].filter(Boolean).join(' · ');
  const curGenre = $('genre').value;
  const tags = (t.imdb?.genres || []).map(g =>
    `<button type="button" class="tag${g === curGenre ? ' on' : ''}" data-g="${esc(g)}" title="${g === curGenre ? 'Махни филтъра' : 'Покажи само ' + esc(genreLabel(g))}">${esc(genreLabel(g))}</button>`).join('');
  const subsTip = (t.subs || []).length ? 'Субтитри: ' + t.subs.join(', ') : 'Без субтитри';
  const audioTip = (t.audio || []).length ? 'Аудио: ' + t.audio.join(', ') : '';
  const href = `https://www.hbomax.com${esc(t.url)}`;
  const poster = t.img
    ? `<img src="${esc(t.img)}?w=96&amp;f=webp" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">`
    : '';
  return `<article class="item" data-u="${esc(t.url)}">
    <a class="poster" href="${href}" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true">${poster}</a>
    <div class="main">
      <a class="title" href="${href}" target="_blank" rel="noopener">${esc(t.name || t.orig)}</a>${t.isNew ? `<span class="badge-new" title="Добавено в HBO Max на ${fmtDate(t.addedAt)}">ново</span>` : ''}${leavingBadge(t)}
      <div class="meta">${esc(meta)}</div>
      ${tags ? `<div class="tags">${tags}</div>` : ''}
    </div>
    <div class="langs">
      ${ageBadge(t)}
      ${t.bgSubs ? `<span class="ico ok subs" role="img" title="${esc('С български субтитри · ' + subsTip)}" aria-label="С български субтитри">${ICON_SUBS}</span>` : ''}
      ${t.bgOrig ? `<span role="img" class="ico bgo dub" title="${esc('Българска продукция · ' + audioTip)}" aria-label="Българска продукция">БГ</span>`
        : t.bgAudio ? `<span role="img" class="ico ok dub" title="${esc('Български дублаж · ' + audioTip)}" aria-label="Български дублаж">${ICON_AUDIO}</span>` : ''}
    </div>
    ${imdbLink(t)}
    <a class="csm" href="https://www.commonsensemedia.org/${t.csm ? esc(t.csm) : 'search/' + encodeURIComponent(t.orig || t.name)}" target="_blank" rel="noopener" title="Ревюта за родители в Common Sense Media">Common Sense ↗</a>
  </article>`;
}

function setView() {
  $('list').classList.toggle('grid', S.view === 'grid');
  document.querySelectorAll('#view button').forEach(b => {
    b.classList.toggle('on', b.dataset.v === S.view);
    b.setAttribute('aria-pressed', b.dataset.v === S.view);
  });
}

// Poster grid: only the poster; the details appear over it on hover, focus or a first tap.
function card(t) {
  const name = t.name || t.orig;
  const meta = [t.year || '', typeLabel(t), fmtLen(t.len, !MOVIE_TYPES.has(t.type))].filter(Boolean).join(' · ');
  const href = `https://www.hbomax.com${esc(t.url)}`;
  const img = t.img
    ? `<img src="${esc(t.img)}?w=300&amp;f=webp" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">`
    : '';
  const tags = (t.imdb?.genres || []).slice(0, 2).map(g =>
    `<button type="button" class="tag" data-g="${esc(g)}" title="Покажи само ${esc(genreLabel(g))}">${esc(genreLabel(g))}</button>`).join('');
  return `<article class="item card" data-u="${esc(t.url)}">
    <a class="poster" href="${href}" target="_blank" rel="noopener" aria-label="${esc(name)}"><span class="ph">${esc(name)}</span>${img}</a>
    <div class="card-info">
      <a class="title" href="${href}" target="_blank" rel="noopener" tabindex="-1">${esc(name)}</a>${t.isNew ? '<span class="badge-new">ново</span>' : ''}${leavingBadge(t)}
      ${t.orig && t.orig !== t.name ? `<div class="meta orig">${esc(t.orig)}</div>` : ''}
      <div class="meta">${esc(meta)}</div>
      <div class="card-row">
        ${ageBadge(t)}
        ${t.bgSubs ? `<span class="ico ok subs" role="img" title="С български субтитри" aria-label="С български субтитри">${ICON_SUBS}</span>` : ''}
        ${t.bgOrig ? '<span role="img" class="ico bgo dub" title="Българска продукция" aria-label="Българска продукция">БГ</span>'
          : t.bgAudio ? `<span role="img" class="ico ok dub" title="Български дублаж" aria-label="Български дублаж">${ICON_AUDIO}</span>` : ''}
        ${imdbLink(t)}
      </div>
      ${tags ? `<div class="tags">${tags}</div>` : ''}
    </div>
  </article>`;
}

function renderMore() {
  if (S.shown >= S.rows.length) { $('more').hidden = true; return; }
  const next = S.rows.slice(S.shown, S.shown + PAGE);
  $('list').insertAdjacentHTML('beforeend', next.map(S.view === 'grid' ? card : item).join(''));
  S.shown += next.length;
  $('more').hidden = S.shown >= S.rows.length;
}

// "За сайта": the notes and data credits in a dialog; a click outside it closes it.
$('aboutBtn').addEventListener('click', () => { $('about').showModal(); track('about_open'); });
$('privacyBtn').addEventListener('click', () => { $('privacy').showModal(); track('privacy_open'); });
$('privacyLink').addEventListener('click', () => { $('about').close(); $('privacy').showModal(); track('privacy_open'); });
['about', 'privacy'].forEach(id => $(id).addEventListener('click', e => {
  const r = $(id).getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) $(id).close();
}));

init();

// Installable web app; the service worker only falls back to its copy when offline.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
