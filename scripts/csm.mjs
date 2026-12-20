// Common Sense Media: find each title's review page, so the site can link to it directly instead of to
// a search. Review addresses follow the original title (commonsensemedia.org/movie-reviews/the-dark-knight,
// /tv-reviews/friends); a second film with the same name gets the year added (/movie-reviews/dune-1984).
// A page counts only when its release year is within a year of the title's (for series, up to 5 years
// earlier too, as HBO may give a later season's year), so a namesake is not linked.
// Only the address is kept, nothing from the page. Results are cached in .cache/csm.json: found pages
// are checked again after 90 days, missing ones after 30, and one build checks at most MAX_CHECKS titles.

import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://www.commonsensemedia.org/';
const DAY = 86400000;
const FOUND_TTL = 90 * DAY, MISS_TTL = 30 * DAY;
const MAX_CHECKS = 1500;
const UA = 'hbo-max-bg link check (+https://github.com/immitev/hbo-max-bg)';

export function slugify(s) {
  return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/['’`]/g, '').replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const kindOf = t => (['MOVIE', 'STANDALONE'].includes(t.type) ? 'movie-reviews' : 'tv-reviews');

// The release year on a review page, or null when there is no such page.
async function pageYear(p, attempt = 0) {
  const res = await fetch(BASE + p, { headers: { 'User-Agent': UA }, redirect: 'follow' });
  if (res.status === 404 || res.status === 410) return null;
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await new Promise(r => setTimeout(r, 2000 * 2 ** attempt));
    return pageYear(p, attempt + 1);
  }
  if (!res.ok) throw new Error(`Common Sense ${res.status} ${p}`);
  const m = (await res.text()).match(/"csm_title_release_date":"(\d{4})/);
  return m ? Number(m[1]) : 0;
}

export async function csmEnrich(titles, cacheFile) {
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (_) {}
  const now = Date.now();
  const keyOf = t => { const s = slugify(t.orig || t.name); return s && t.year ? `${kindOf(t)}/${s}|${t.year}` : null; };
  const fresh = e => e && now - e.at < (e.path ? FOUND_TTL : MISS_TTL);
  const keys = [...new Set(titles.map(keyOf).filter(Boolean))];
  const due = keys.filter(k => !fresh(cache[k]));
  const todo = due.slice(0, MAX_CHECKS);
  console.log(`Common Sense: ${keys.length - due.length} cached, checking ${todo.length}` +
    (due.length > todo.length ? `, ${due.length - todo.length} left for the next build…` : '…'));

  let i = 0, errors = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (i < todo.length) {
      const key = todo[i++];
      const [p, y] = key.split('|'), year = Number(y);
      try {
        let found = null;
        // Sequels are often written with Roman numerals there: men-in-black-iii.
        const roman = p.replace(/-([2-5])$/, (_, d) => '-' + ['ii', 'iii', 'iv', 'v'][d - 2]);
        const early = p.startsWith('tv-') ? 5 : 1;
        for (const cand of [...new Set([p, `${p}-${year}`, roman])]) {
          const py = await pageYear(cand);
          if (py && py - year <= 1 && year - py <= early) { found = cand; break; }
        }
        cache[key] = { at: now, path: found };
      } catch (_) { errors++; }
    }
  }));

  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(cache));
  let n = 0;
  for (const t of titles) {
    const e = cache[keyOf(t)];
    if (e?.path) { t.csm = e.path; n++; }
  }
  console.log(`Common Sense: review pages for ${n}/${titles.length} titles (${errors} errors).`);
}
