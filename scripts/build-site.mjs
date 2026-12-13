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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '_site');
const dataFile = path.join(root, 'data', 'titles.json');
const argDir = process.argv.indexOf('--imdb-dir');
const imdbDir = argDir > 0 ? process.argv[argDir + 1] : null;

const MOVIE_TYPES = new Set(['movie', 'tvMovie', 'tvSpecial', 'video', 'short', 'tvShort']);
const SERIES_TYPES = new Set(['tvSeries', 'tvMiniSeries']);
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

function keysFor(t) {
  const keys = new Set();
  if (t.orig) keys.add(norm(t.orig));
  if (isLatin(t.name)) keys.add(norm(t.name));
  return [...keys].filter(Boolean);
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

async function enrich(titles) {
  const wanted = new Map(); // normalized title -> candidates[]
  for (const t of titles) for (const k of keysFor(t)) wanted.set(k, []);

  console.log(`Reading title.basics for ${wanted.size} title keys…`);
  await eachLine('title.basics.tsv.gz', c => {
    const [tconst, type, primary, original, , start, , runtime, genres] = c;
    if (!MOVIE_TYPES.has(type) && !SERIES_TYPES.has(type)) return;
    const cand = { tconst, type, year: start === '\\N' ? null : Number(start), genres: genres === '\\N' ? [] : genres.split(','), runtime: runtime === '\\N' ? null : Number(runtime) };
    const seen = new Set();
    for (const k of [norm(primary), norm(original)]) {
      if (seen.has(k)) continue;
      seen.add(k);
      const list = wanted.get(k);
      if (list) list.push(cand);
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
    b.votes - a.votes;
  const byVotes = (a, b) => b.votes - a.votes;

  // A clearly dominant title: enough votes and far more than the runner-up.
  const dominant = list => {
    const [a, b] = [...list].sort(byVotes);
    return a && a.votes >= 1000 && (!b || a.votes >= 10 * b.votes) ? a : null;
  };

  const stats = { year: 0, crossType: 0, dominant: 0, none: 0 };
  for (const t of titles) {
    const series = !['MOVIE', 'STANDALONE'].includes(t.type);
    const allowed = series ? SERIES_TYPES : MOVIE_TYPES;
    const all = new Map();
    for (const k of keysFor(t)) for (const c of wanted.get(k) || []) all.set(c.tconst, c);
    const cands = [...all.values()].map(c => ({ ...c, ...(ratings.get(c.tconst) || { rating: null, votes: 0 }) }));
    const sameType = cands.filter(c => allowed.has(c.type));
    const near = list => t.year ? list.filter(c => c.year && Math.abs(c.year - t.year) <= 1).sort(byYear(t)) : [];

    let best, how;
    // 1. Same kind (film/series), premiere year within ±1.
    if ((best = near(sameType)[0])) how = 'year';
    // 2. Other kind (e.g. HBO "miniseries" that IMDb lists as a film), same year, some votes.
    else if ((best = near(cands).find(c => c.votes >= 100))) how = 'crossType';
    // 3. HBO often gives the date it added a series instead of its premiere: take a dominant
    //    title of the same kind that premiered no later than that.
    else if ((best = dominant(sameType.filter(c => !t.year || (c.year && c.year <= t.year))))) how = 'dominant';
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
  // Entries from before original-language support have no `lang` key and are fetched again.
  const fresh = e => e && 'lang' in e && now - e.at < TMDB_TTL_DAYS * 86400000;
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
        const entry = { at: now, us: null, de: null, lang: (movie || tv)?.original_language || null };
        if (movie) {
          const r = await get(`/movie/${movie.id}/release_dates`);
          for (const c of ['US', 'DE']) {
            const rel = (r.results || []).find(x => x.iso_3166_1 === c);
            entry[c.toLowerCase()] = rel ? strictest(c, rel.release_dates.map(d => d.certification)) : null;
          }
          entry.tmdb = `movie/${movie.id}`;
        } else if (tv) {
          const r = await get(`/tv/${tv.id}/content_ratings`);
          for (const c of ['US', 'DE']) {
            entry[c.toLowerCase()] = strictest(c, (r.results || []).filter(x => x.iso_3166_1 === c).map(x => x.rating));
          }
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
    if (e.us || e.de) { t.cert = { us: e.us, de: e.de }; rated++; }
  }
  console.log(`TMDB: ratings for ${rated}/${titles.length} titles (${errors} errors).`);
  return true;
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
  fs.writeFileSync(path.join(out, 'data.json'), JSON.stringify(data));
  console.log(`Wrote ${path.relative(root, out)}/data.json with ${data.titles.length} titles.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e); process.exit(1); });
}
