// Static collection pages for search engines: each is a plain HTML list (no JavaScript) of one
// selection of the catalog, e.g. /bg-dublazh/, with a link that opens the same selection in the
// interactive site. Also writes sitemap.xml. Called by build-site.mjs after the data is enriched.

import fs from 'node:fs';
import path from 'node:path';

export const SITE = 'https://immitev.github.io/hbo-max-bg/';
const DAY = 86400000;
const MONTHS = ['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември'];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// HBO dates are midnight in Sofia (22:00Z in winter), so format in Sofia time, as visitors' browsers do.
const sofia = ms => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Sofia', day: 'numeric', month: 'numeric', year: 'numeric' })
    .formatToParts(new Date(ms)).map(x => [x.type, Number(x.value)]));
  return p;
};
const dayMonth = ms => { const p = sofia(ms); return `${p.day} ${MONTHS[p.month - 1]}`; };
const fmtDate = ms => `${dayMonth(ms)} ${sofia(ms).year} г.`;
const isMovie = t => ['MOVIE', 'STANDALONE'].includes(t.type);
// A full-length film, as the site's "Филми" button counts it (site/app.js kindOf, SHORT_MAX).
const isFeature = t => { const len = t.minutes || t.imdb?.runtime; return isMovie(t) && !(len && len <= 45); };
const subs = t => t.bgSubs || t.bgOrig;
const addedAt = t => (t.added ? Date.parse(t.added) : null);
const leftDays = (t, now) => {
  const end = t.until ? Date.parse(t.until) : NaN;
  return end > now && end - now < 3650 * DAY ? Math.floor((end - now) / DAY) : null;
};
// The same weighted IMDb score as the site (site/app.js score()), so a 9.5 from 19 votes does not lead.
function score(t) {
  if (!t.imdb || t.imdb.rating == null) return -1;
  const v = t.imdb.votes, m = 3000, C = 6.4;
  return (v / (v + m)) * t.imdb.rating + (m / (v + m)) * C;
}
// Age as the site shows it (site/app.js): the stricter of the US and German ratings from TMDB, else HBO's NICAM age.
const US_AGE = { G: 0, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, PG: 8, 'TV-PG': 10, 'PG-13': 13, 'TV-14': 14, R: 17, 'TV-MA': 17, 'NC-17': 18 };
function ageOf(t) {
  const tmdb = [t.cert?.us != null ? US_AGE[t.cert.us] ?? null : null, t.cert?.de != null ? Number(t.cert.de) : null].filter(n => n != null);
  if (tmdb.length) return Math.max(...tmdb);
  return t.age == null ? null : t.age === 'AL' ? 0 : Number(t.age);
}
const byRating = (a, b) => score(b) - score(a) || String(a.name).localeCompare(String(b.name), 'bg');

// `app` is the query string that opens the same selection in the interactive site.
export const COLLECTIONS = [
  { slug: 'bg-dublazh', nav: 'БГ дублаж', app: '',
    title: 'Филми и сериали в HBO Max с български дублаж',
    intro: n => `Всички ${n} заглавия в HBO Max България, които имат българско аудио, подредени по рейтинг в IMDb.`,
    pick: t => t.bgAudio, sort: byRating },
  { slug: 'animacii-bg-dublazh', nav: 'Анимации с БГ дублаж', app: 'g=Animation',
    title: 'Анимационни филми и сериали в HBO Max с български дублаж',
    intro: n => `${n} анимации в HBO Max България с българско аудио, подходящи за гледане с деца, подредени по рейтинг в IMDb.`,
    pick: t => t.bgAudio && (t.imdb?.genres || []).includes('Animation'), sort: byRating },
  { slug: 'film-za-semeystvoto', nav: 'Филм за цялото семейство', app: 't=movie&a=9',
    title: 'Филми за цялото семейство в HBO Max с български дублаж',
    intro: n => `${n} пълнометражни филма в HBO Max България с българско аудио и възрастово ограничение до 9+, подходящи за гледане с деца. Подредени по рейтинг в IMDb.`,
    pick: t => { const a = ageOf(t); return t.bgAudio && isFeature(t) && a != null && a <= 9; }, sort: byRating },
  { slug: 'bg-subtitri', nav: 'БГ субтитри', app: 'lang=subs',
    title: 'Филми и сериали в HBO Max с български субтитри',
    intro: n => `${n} заглавия в HBO Max България имат български субтитри. Ето най-високо оценените в IMDb.`,
    pick: subs, sort: byRating, max: 500 },
  { slug: 'bulgarski', nav: 'Български филми', app: 'lang=orig',
    title: 'Български филми и сериали в HBO Max',
    intro: n => `${n} български продукции в каталога на HBO Max, подредени по рейтинг в IMDb.`,
    pick: t => t.bgOrig, sort: byRating },
  { slug: 'novi', nav: 'Нови', app: 'lang=all&new=1&s=new',
    title: 'Ново в HBO Max: добавени през последните 30 дни',
    intro: n => `${n} филма и сериала, добавени в HBO Max България през последните 30 дни, от най-новите.`,
    pick: (t, now) => { const a = addedAt(t); return a != null && a <= now && now - a <= 30 * DAY; },
    sort: (a, b) => addedAt(b) - addedAt(a) || byRating(a, b), date: t => `добавено на ${dayMonth(addedAt(t))}` },
  { slug: 'iztichashti', nav: 'Изтичащи', app: 'lang=all&soon=1&s=leaving',
    title: 'Изтичащи от HBO Max през следващите 30 дни',
    intro: n => `${n} филма и сериала, които HBO Max България ще свали през следващите 30 дни. Гледайте ги, докато са налични.`,
    pick: (t, now) => { const d = leftDays(t, now); return d != null && d <= 30; },
    sort: (a, b) => Date.parse(a.until) - Date.parse(b.until) || byRating(a, b), date: t => `до ${dayMonth(Date.parse(t.until))}` },
  { slug: 'iztichashti-bg-dublazh', nav: 'Изтичащи с БГ дублаж', app: 'soon=1&s=leaving',
    title: 'Изтичащи от HBO Max с български дублаж през следващите 30 дни',
    intro: n => `${n} филма и сериала с българско аудио, които HBO Max България ще свали през следващите 30 дни.`,
    pick: (t, now) => { const d = leftDays(t, now); return t.bgAudio && d != null && d <= 30; },
    sort: (a, b) => Date.parse(a.until) - Date.parse(b.until) || byRating(a, b), date: t => `до ${dayMonth(Date.parse(t.until))}` },
];

// The links under "Често търсени", here and on the main page (site/index.html).
const OFTEN = ['bulgarski', 'animacii-bg-dublazh', 'film-za-semeystvoto', 'iztichashti-bg-dublazh'];

function row(t, c) {
  const meta = [
    t.orig && t.orig !== t.name ? t.orig : '',
    t.year || '',
    isMovie(t) ? 'Филм' : 'Сериал',
    t.bgOrig ? 'българска продукция' : t.bgAudio ? 'БГ дублаж' : '',
    t.bgSubs ? 'БГ субтитри' : '',
    c.date ? c.date(t) : '',
  ].filter(Boolean).join(' · ');
  const r = t.imdb?.rating;
  const imdb = r ? `<a class="imdb" href="https://www.imdb.com/title/${esc(t.imdb.id)}/" target="_blank" rel="noopener" title="Рейтинг в IMDb">★ ${r.toFixed(1)}</a>` : '';
  const href = `https://www.hbomax.com${esc(t.url)}`;
  const img = t.img ? `<img src="${esc(t.img)}?w=96&amp;f=webp" alt="" width="48" height="72" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
  return `<li class="item"><a class="poster" href="${href}" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true">${img}</a>` +
    `<div class="main"><a class="title" href="${href}" target="_blank" rel="noopener">${esc(t.name || t.orig)}</a>` +
    `<div class="meta">${esc(meta)}</div></div>${imdb}</li>`;
}

function page(c, rows, total, all, updated, built, v) {
  const url = `${SITE}${c.slug}/`;
  const desc = c.intro(total);
  const nav = OFTEN.map(slug => all.find(o => o.slug === slug)).map(o => o === c
    ? `<b aria-current="page">${esc(o.nav)}</b>`
    : `<a href="../${o.slug}/">${esc(o.nav)}</a>`).join('');
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: c.title, description: desc, url, inLanguage: 'bg',
    isPartOf: { '@type': 'WebSite', name: 'Търсачката за HBO Max', url: SITE }, dateModified: new Date(built).toISOString() };
  return `<!DOCTYPE html>
<html lang="bg">
<head>
  <meta charset="utf-8">
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-VNT5T05YWE"></script>
  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-VNT5T05YWE');</script>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(c.title)} (${total})</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="canonical" href="${url}">
  <meta name="theme-color" content="#0f0e13">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Търсачката за HBO Max">
  <meta property="og:locale" content="bg_BG">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="${esc(c.title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:image" content="${SITE}share.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" type="image/png" sizes="32x32" href="../favicon.png">
  <link rel="apple-touch-icon" href="../icon.png">
  <link rel="manifest" href="../manifest.webmanifest">
  <link rel="stylesheet" href="../style.css${v ? '?v=' + v : ''}">
  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head>
<body class="seo">
  <header class="top">
    <div class="wrap">
      <p class="crumb"><a href="../"><span class="brand-sm">HBO Max</span> търсачката за родители и ценители</a></p>
      <h1 class="page-h">${esc(c.title)}</h1>
      <p class="summary">${esc(desc)} Обновено на ${esc(fmtDate(updated))}</p>
      <p><a class="open-app" href="../${c.app ? '?' + esc(c.app) : ''}">Отвори в търсачката с филтри →</a></p>
      <nav class="picks" aria-label="Често търсени"><span>Често търсени:</span>${nav}</nav>
    </div>
  </header>
  <main class="wrap">
    <ol class="list seo-list">
${rows.map(t => row(t, c)).join('\n')}
    </ol>
${rows.length < total ? `    <p class="seo-more">Показани са ${rows.length} заглавия с най-висок рейтинг от общо ${total}. <a href="../${c.app ? '?' + esc(c.app) : ''}">Виж всички в търсачката →</a></p>\n` : ''}
  </main>
  <footer class="foot">
    <div class="wrap foot-bar">
      <a href="../">← Към търсачката</a>
      <span class="credits">Данни: <a href="https://www.imdb.com" target="_blank" rel="noopener">IMDb</a><span class="hide-sm"> · Неофициален сайт, не е свързан с HBO Max</span></span>
    </div>
  </footer>
</body>
</html>
`;
}

export function writeSeoPages(out, data, v) {
  const now = Date.now();
  const updated = data.updatedAt || now;
  const titles = data.titles || [];
  const urls = [{ loc: SITE, priority: '1.0' }];
  for (const c of COLLECTIONS) {
    const all = titles.filter(t => c.pick(t, now)).sort(c.sort);
    const rows = c.max ? all.slice(0, c.max) : all;
    fs.mkdirSync(path.join(out, c.slug), { recursive: true });
    fs.writeFileSync(path.join(out, c.slug, 'index.html'), page(c, rows, all.length, COLLECTIONS, updated, now, v));
    urls.push({ loc: `${SITE}${c.slug}/`, priority: '0.8' });
    console.log(`SEO page /${c.slug}/: ${rows.length} of ${all.length} titles`);
  }
  // The pages change on every build (IMDb ratings, the 30-day windows), not only after a scan.
  const lastmod = new Date(now).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url><loc>${u.loc}</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>${u.priority}</priority></url>`).join('\n')}
</urlset>
`);
}
