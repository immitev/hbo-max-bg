// Builds the GitHub Pages site into _site/:
//   copies site/, then writes _site/data.json = data/titles.json + IMDb id, rating and genres.
// IMDb data comes from the free non-commercial datasets at https://datasets.imdbws.com/.
//
// Usage: node scripts/build-site.mjs [--imdb-dir <folder with *.tsv.gz>]
// Without --imdb-dir the datasets are downloaded.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { writeSeoPages } from './seo-pages.mjs';
import { csmEnrich } from './csm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '_site');
const dataFile = path.join(root, 'data', 'titles.json');
const argDir = process.argv.indexOf('--imdb-dir');
const imdbDir = argDir > 0 ? process.argv[argDir + 1] : null;

const MOVIE_TYPES = new Set(['movie', 'tvMovie', 'tvSpecial', 'video', 'short', 'tvShort']);
const SERIES_TYPES = new Set(['tvSeries', 'tvMiniSeries']);
const SHORT_TYPES = new Set(['short', 'tvShort']);
const TYPE_RANK = { movie: 0, tvSeries: 0, tvMiniSeries: 1, tvMovie: 1, tvSpecial: 2, video: 3, short: 4, tvShort: 5 };

export function norm(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\(\d{4}\)\s*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const isLatin = s => /[a-z]/i.test(s || '');

// HBO marks some versions in the name; IMDb lists only the work itself.
const dropEdition = s => String(s || '')
  .replace(/\s*\((?:with|с)\s+ASL\)\s*$/i, '')
  .replace(/\s*\(?(?:extended edition|удължена версия)\)?\s*$/i, '');

// Title keys to look up, each with whether it is a Bulgarian (Cyrillic) name. A Bulgarian name
// may only match a title's own name or its Bulgarian alternate title, not e.g. a Russian one.
function keysFor(t) {
  const keys = new Map();
  for (const s of [t.orig, t.name]) {
    for (const v of [s, dropEdition(s)]) {
      const k = norm(v);
      if (k && !keys.has(k)) keys.set(k, !isLatin(v));
    }
  }
  return [...keys].map(([k, bg]) => ({ k, bg }));
}

async function openTsv(name) {
  if (imdbDir) return fs.createReadStream(path.join(imdbDir, name)).pipe(zlib.createGunzip());
  const res = await fetch('https://datasets.imdbws.com/' + name);
  if (!res.ok) throw new Error(`Download ${name}: HTTP ${res.status}`);
  return Readable.fromWeb(res.body).pipe(zlib.createGunzip());
}

async function eachLine(name, fn) {
  const rl = readline.createInterface({ input: await openTsv(name), crlfDelay: Infinity });
  let first = true;
  for await (const line of rl) {
    if (first) { first = false; continue; }
    fn(line.split('\t'));
  }
}

export async function enrich(titles) {
  const wanted = new Map(); // normalized title -> candidates[]
  for (const t of titles) for (const { k } of keysFor(t)) wanted.set(k, []);

  // HBO's English name is often only an alternate title in IMDb (e.g. the Bulgarian series
  // "Вина" is "The Grapes of Guilt" only as its title for Bulgaria), so read those too.
  console.log(`Reading title.akas for ${wanted.size} title keys…`);
  const akaHits = new Map(); // tconst -> [{ k, region }]
  await eachLine('title.akas.tsv.gz', ([tconst, , title, region]) => {
    const k = norm(title);
    if (!wanted.has(k)) return;
    const hits = akaHits.get(tconst) || [];
    if (!hits.some(h => h.k === k && h.region === region)) hits.push({ k, region });
    akaHits.set(tconst, hits);
  });

  console.log(`Reading title.basics…`);
  await eachLine('title.basics.tsv.gz', c => {
    const [tconst, type, primary, original, , start, , runtime, genres] = c;
    if (!MOVIE_TYPES.has(type) && !SERIES_TYPES.has(type)) return;
    const cand = { tconst, type, year: start === '\\N' ? null : Number(start), genres: genres === '\\N' ? [] : genres.split(','), runtime: runtime === '\\N' ? null : Number(runtime) };
    const own = new Set([norm(primary), norm(original)]);
    for (const k of own) wanted.get(k)?.push({ ...cand, aka: null });
    for (const h of akaHits.get(tconst) || []) {
      if (!own.has(h.k)) wanted.get(h.k)?.push({ ...cand, aka: h.region });
    }
  });

  const needRatings = new Set();
  for (const list of wanted.values()) for (const c of list) needRatings.add(c.tconst);
  const ratings = new Map();
  console.log(`Reading title.ratings for ${needRatings.size} candidates…`);
  await eachLine('title.ratings.tsv.gz', ([tconst, rating, votes]) => {
    if (needRatings.has(tconst)) ratings.set(tconst, { rating: Number(rating), votes: Number(votes) });
  });

  const byYear = t => (a, b) =>
    Math.abs(a.year - t.year) - Math.abs(b.year - t.year) ||
    (TYPE_RANK[a.type] ?? 9) - (TYPE_RANK[b.type] ?? 9) ||
    (a.aka !== null) - (b.aka !== null) ||
    b.votes - a.votes;
  const byVotes = (a, b) => b.votes - a.votes;
  const sole = list => list.length === 1 && list[0].votes >= 20 ? list[0] : null;

  // A clearly dominant title: enough votes and far more than the runner-up.
  const dominant = list => {
    const [a, b] = [...list].sort(byVotes);
    return a && a.votes >= 1000 && (!b || a.votes >= 10 * b.votes) ? a : null;
  };

  const stats = { bgName: 0, year: 0, crossType: 0, dominant: 0, single: 0, none: 0 };
  for (const t of titles) {
    const series = !['MOVIE', 'STANDALONE'].includes(t.type);
    const allowed = series ? SERIES_TYPES : MOVIE_TYPES;
    const all = new Map();
    const hitBg = new Set(), hitLatin = new Set(); // tconsts found by the Bulgarian / the Latin name
    const keys = keysFor(t);
    for (const { k, bg } of keys) {
      for (const c of wanted.get(k) || []) {
        if (bg && c.aka !== null && c.aka !== 'BG') continue;
        (bg ? hitBg : hitLatin).add(c.tconst);
        const prev = all.get(c.tconst);
        if (!prev || (prev.aka !== null && c.aka === null)) all.set(c.tconst, c);
      }
    }
    const cands = [...all.values()].map(c => ({ ...c, ...(ratings.get(c.tconst) || { rating: null, votes: 0 }) }))
      // A feature-length HBO title is not an IMDb short of the same name.
      .filter(c => !(t.minutes > 45 && SHORT_TYPES.has(c.type)));
    const own = cands.filter(c => c.aka === null), aka = cands.filter(c => c.aka !== null);
    const same = list => list.filter(c => allowed.has(c.type));
    const near = list => t.year ? list.filter(c => c.year && Math.abs(c.year - t.year) <= 1).sort(byYear(t)) : [];

    // The title's own name always wins over an alternate title; alternate titles are used
    // only in the safest steps.
    let best, how;
    // 0. Bulgarian productions (HBO marks Bulgarian as the original audio): HBO's year for a series is
    //    often the date it was added, so the year steps can pick a newer foreign namesake. A title of
    //    the same kind found both by its Bulgarian name (own title or Bulgarian alternate title) and by
    //    its Latin name is the work itself, e.g. "Под прикритие" / "Undercover" (2011).
    const hboBg = (t.audio || []).includes('Български - Оригинал');
    const needLatin = keys.some(x => !x.bg);
    const bgNamed = hboBg ? same(cands).filter(c => hitBg.has(c.tconst) && (!needLatin || hitLatin.has(c.tconst))) : [];
    // Outside the ±1 year window only when no rated title of the same kind has exactly HBO's year
    // (e.g. "Анна (2022)" is the 2022 Bulgarian film, not the 2019 "Anna" whose Bulgarian title is "Анна").
    const exact = same(own).some(c => t.year && c.year === t.year && c.votes >= 20);
    if ((best = near(bgNamed)[0] || (!exact && [...bgNamed].sort(byVotes)[0]))) how = 'bgName';
    // 1. Same kind (film/series), premiere year within ±1.
    else if ((best = near(same(own))[0] || near(same(aka))[0])) how = 'year';
    // 2. Other kind (e.g. HBO "miniseries" that IMDb lists as a film), same year, some votes.
    else if ((best = near(own).find(c => c.votes >= 100))) how = 'crossType';
    // 3. HBO often gives the date it added a series instead of its premiere: take a dominant
    //    title of the same kind that premiered no later than that.
    else if ((best = dominant(same(own).filter(c => !t.year || (c.year && c.year <= t.year))))) how = 'dominant';
    // 4. No year from HBO and only one title of the same kind under that name.
    else if (!t.year && (best = sole(same(own)) || (!same(own).length && sole(same(aka))))) how = 'single';
    else how = 'none';

    stats[how]++;
    if (best) t.imdb = { id: best.tconst, rating: best.rating, votes: best.votes, genres: best.genres, runtime: best.runtime };
  }
  console.log(`IMDb matches: ${titles.length - stats.none}/${titles.length}`, stats);
}

// ---- TMDB: official age ratings (US and Germany) for titles that have an IMDb id ----
// Needs TMDB_API_KEY (v3 key or v4 read token). Results are cached in .cache/tmdb.json and
// refreshed after TMDB_TTL_DAYS, so a weekly build only asks for new or stale titles.
const TMDB_TTL_DAYS = 30;
const tmdbCacheFile = path.join(root, '.cache', 'tmdb.json');

function strictest(country, values) {
  const order = country === 'US'
    ? ['TV-Y', 'G', 'TV-G', 'TV-Y7', 'PG', 'TV-PG', 'PG-13', 'TV-14', 'R', 'TV-MA', 'NC-17']
    : ['0', '6', '12', '16', '18'];
  const known = values.filter(v => order.includes(v));
  return known.sort((a, b) => order.indexOf(b) - order.indexOf(a))[0] || null;
}

async function tmdbEnrich(titles) {
  const key = (process.env.TMDB_API_KEY || '').trim();
  if (!key) { console.log('TMDB_API_KEY not set; skipping TMDB ratings.'); return false; }
  const bearer = key.startsWith('eyJ');
  const get = async (p, attempt = 0) => {
    const url = `https://api.themoviedb.org/3${p}${p.includes('?') ? '&' : '?'}${bearer ? '' : 'api_key=' + key}`;
    const res = await fetch(url, bearer ? { headers: { Authorization: 'Bearer ' + key } } : {});
    if (res.status === 429 && attempt < 5) { await new Promise(r => setTimeout(r, 1000 * 2 ** attempt)); return get(p, attempt + 1); }
    if (res.status === 401) throw new Error('TMDB rejected the API key (401)');
    if (!res.ok) throw new Error(`TMDB ${res.status} ${p}`);
    return res.json();
  };

  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(tmdbCacheFile, 'utf8')); } catch (_) {}
  const now = Date.now();
  // Entries from before original-language or country support lack `lang` or `oc` and are fetched again.
  const fresh = e => e && 'lang' in e && 'oc' in e && now - e.at < TMDB_TTL_DAYS * 86400000;
  const ids = [...new Set(titles.filter(t => t.imdb).map(t => t.imdb.id))];
  const todo = ids.filter(id => !fresh(cache[id]));
  console.log(`TMDB: ${ids.length - todo.length} cached, fetching ${todo.length}…`);

  let i = 0, errors = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < todo.length) {
      const id = todo[i++];
      try {
        const f = await get(`/find/${id}?external_source=imdb_id`);
        const movie = (f.movie_results || [])[0], tv = (f.tv_results || [])[0];
        const entry = { at: now, us: null, de: null, lang: (movie || tv)?.original_language || null, oc: null };
        // Country of origin: TMDB's origin_country, else the production countries.
        const countries = d => {
          const oc = (d.origin_country || []).length ? d.origin_country : (d.production_countries || []).map(c => c.iso_3166_1);
          return oc.length ? [...new Set(oc)].slice(0, 4) : null;
        };
        if (movie) {
          const d = await get(`/movie/${movie.id}?append_to_response=release_dates`);
          for (const c of ['US', 'DE']) {
            const rel = (d.release_dates?.results || []).find(x => x.iso_3166_1 === c);
            entry[c.toLowerCase()] = rel ? strictest(c, rel.release_dates.map(x => x.certification)) : null;
          }
          entry.oc = countries(d);
          entry.tmdb = `movie/${movie.id}`;
        } else if (tv) {
          const d = await get(`/tv/${tv.id}?append_to_response=content_ratings`);
          for (const c of ['US', 'DE']) {
            entry[c.toLowerCase()] = strictest(c, (d.content_ratings?.results || []).filter(x => x.iso_3166_1 === c).map(x => x.rating));
          }
          entry.oc = countries(d);
          entry.tmdb = `tv/${tv.id}`;
        }
        cache[id] = entry;
      } catch (e) {
        if (/401/.test(e.message)) throw e;
        errors++;
      }
    }
  }));

  fs.mkdirSync(path.dirname(tmdbCacheFile), { recursive: true });
  fs.writeFileSync(tmdbCacheFile, JSON.stringify(cache));
  let rated = 0;
  for (const t of titles) {
    const e = t.imdb && cache[t.imdb.id];
    if (!e) continue;
    if (e.tmdb) t.tmdb = e.tmdb;
    if (e.lang) t.lang = e.lang;
    if (e.oc) t.oc = e.oc;
    if (e.us || e.de) { t.cert = { us: e.us, de: e.de }; rated++; }
  }
  console.log(`TMDB: ratings for ${rated}/${titles.length} titles (${errors} errors).`);
  return true;
}

// Country of origin for titles TMDB gave none: from HBO's original audio track, when the language
// points to one country. English, French, Spanish and the like are left out: too many countries speak them.
const ORIG_COUNTRY = { 'Български': 'BG', 'Полски': 'PL', 'Чешки': 'CZ', 'Словашки': 'SK', 'Унгарски': 'HU', 'Румънски': 'RO',
  'Хърватски': 'HR', 'Сръбски': 'RS', 'Словенски': 'SI', 'Турски': 'TR', 'Гръцки': 'GR', 'Шведски': 'SE', 'Норвежки': 'NO',
  'Датски': 'DK', 'Фински': 'FI', 'Исландски': 'IS', 'Холандски': 'NL', 'Италиански': 'IT', 'Немски': 'DE', 'Японски': 'JP',
  'Корейски': 'KR', 'Украински': 'UA', 'Испански (Испания)': 'ES', 'Португалски (Бразилия)': 'BR' };
function originFromAudio(titles) {
  let n = 0;
  for (const t of titles) {
    if (t.oc) continue;
    const orig = (t.audio || []).find(a => / - Оригинал$/.test(a));
    const lang = orig && orig.replace(/ - Оригинал$/, '').replace(/ \((Молдова|кир\.|лат\.)\)$/, '');
    if (ORIG_COUNTRY[lang]) { t.oc = [ORIG_COUNTRY[lang]]; n++; }
  }
  console.log(`Country of origin from HBO audio: ${n}; titles with a country: ${titles.filter(t => t.oc).length}/${titles.length}`);
}

// Bulgarian productions: HBO marks the original audio track ("Български - Оригинал").
// When HBO marks no original track at all, TMDB's original language decides.
function markBulgarian(titles) {
  let n = 0;
  for (const t of titles) {
    const audio = t.audio || [];
    const hboOrig = audio.find(a => / - Оригинал$/.test(a));
    t.bgOrig = hboOrig ? hboOrig.startsWith('Български') : (t.lang === 'bg' && t.bgAudio);
    if (t.bgOrig) n++;
  }
  console.log(`Bulgarian productions: ${n}`);
}

async function main() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'site'), out, { recursive: true });
  // Cache-busting: browsers keep GitHub Pages files for ~10 minutes; a new build gets new URLs.
  const v = Date.now().toString(36);
  const indexFile = path.join(out, 'index.html');
  fs.writeFileSync(indexFile, fs.readFileSync(indexFile, 'utf8')
    .replace('href="style.css"', `href="style.css?v=${v}"`)
    .replace('src="app.js"', `src="app.js?v=${v}"`));

  if (!fs.existsSync(dataFile)) {
    console.log('No data/titles.json yet; publishing an empty site.');
    fs.writeFileSync(path.join(out, 'data.json'), JSON.stringify({ version: 1, updatedAt: null, scans: [], titles: [] }));
    return;
  }
  const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  try {
    await enrich(data.titles);
    data.imdbAt = Date.now();
  } catch (e) {
    // The site still works without IMDb data; it falls back to IMDb search links.
    console.warn('IMDb enrichment failed:', e.message);
  }
  try {
    if (await tmdbEnrich(data.titles)) data.tmdbAt = Date.now();
  } catch (e) {
    console.warn('TMDB enrichment failed:', e.message);
  }
  markBulgarian(data.titles);
  originFromAudio(data.titles);
  try {
    await csmEnrich(data.titles, path.join(root, '.cache', 'csm.json'));
  } catch (e) {
    // Without it the site links to a Common Sense search instead.
    console.warn('Common Sense lookup failed:', e.message);
  }
  fs.writeFileSync(path.join(out, 'data.json'), JSON.stringify(data));
  writeSeoPages(out, data, v);
  console.log(`Wrote ${path.relative(root, out)}/data.json with ${data.titles.length} titles.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e); process.exit(1); });
}
