// Runs inside www.hbomax.com tabs. Idle until the background asks it to scan.
// The scan calls the same API the HBO Max web app uses, with the user's own session cookies.

(() => {
  if (window.__hboBgSubsLoaded) return;
  window.__hboBgSubsLoaded = true;

  const FALLBACK_API = 'https://default.any-emea.prd.api.hbomax.com';
  const HEADERS = {
    'x-disco-client': 'WEB:NT 10.0:hbomax:22.2.2',
    'x-disco-params': 'realm=bolt,bid=beam,features=ar',
    'x-device-info': 'hbomax/22.2.2 (desktop/desktop; Windows/NT 10.0; hbo-bg-subs/scanner)',
  };
  const BASE_ROUTES = ['/home', '/movies', '/series'];
  const SKIP_ROUTES = new Set(['/search', '/my-stuff', '/live-sports-schedule']);
  const MAX_PAGES = 60;
  const MAX_DEPTH = 3;
  const CONCURRENCY = 4;
  const BG = /^(Български|Bulgarian)/i;

  let running = false;

  class AuthError extends Error {}
  class RestrictedError extends Error {}
  class ProfileError extends Error {}

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'hbobg-scan') {
      const started = !running;
      if (started) scan().catch(() => {});
      sendResponse({ started, running: true });
    } else if (msg && msg.type === 'hbobg-ping') {
      sendResponse({ ok: true, running });
    }
  });

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function apiBase() {
    // The web app talks to a regional host (e.g. default.any-emea...). Read it from the page's own requests.
    for (let i = 0; i < 20; i++) {
      const hit = performance.getEntriesByType('resource')
        .map(e => e.name)
        .map(u => u.match(/^(https:\/\/default\.any-[a-z0-9]+\.prd\.api\.hbomax\.com)\/cms\//))
        .find(Boolean);
      if (hit) return hit[1];
      await sleep(500);
    }
    return FALLBACK_API;
  }

  function makeGet(base) {
    return async function get(path) {
      for (let attempt = 0; ; attempt++) {
        let res;
        try {
          res = await fetch(base + path, { credentials: 'include', headers: HEADERS });
        } catch (e) {
          if (attempt >= 3) throw e;
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        if (res.ok) return res.json();
        if (res.status === 401 || res.status === 403) {
          let code = '';
          try { code = ((await res.json()).errors || [])[0].code || ''; } catch (_) {}
          // Age-restricted titles answer 403 too; that is not a sign-in problem.
          if (code.startsWith('access.denied.age')) throw new RestrictedError(code);
          throw new AuthError(`${res.status} ${code}`);
        }
        if ((res.status === 429 || res.status >= 500) && attempt < 3) {
          await sleep(2000 * 2 ** attempt);
          continue;
        }
        throw new Error(`HTTP ${res.status} ${path}`);
      }
    };
  }

  // A profile with an age limit hides titles from every list (Game of Thrones, The Sopranos…),
  // so a scan from it would publish an incomplete catalog.
  async function checkProfile(base) {
    const beam = base.replace('default.any-', 'default.beam-');
    const get = async p => {
      const res = await fetch(beam + p, { credentials: 'include', headers: HEADERS });
      if (res.status === 401 || res.status === 403) throw new AuthError(String(res.status));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    };
    let me, profiles;
    try {
      [me, profiles] = await Promise.all([get('/users/me'), get('/users/me/profiles')]);
    } catch (e) {
      if (e instanceof AuthError) throw e;
      return null; // could not tell; do not block the scan
    }
    const list = (profiles.data || []).map(p => ({ id: p.id, name: p.attributes.profileName, rating: Number(p.attributes.normalizedRating || p.attributes.adultRating) || 0 }));
    const sel = list.find(p => p.id === me.data.attributes.selectedProfileId);
    if (!sel) return null;
    const max = Math.max(...list.map(p => p.rating));
    if (sel.rating < max) {
      throw new ProfileError(`Избран е профилът „${sel.name}“ с ограничение ${sel.rating}+, който скрива част от каталога. Превключете на профил без ограничение в HBO Max и сканирайте отново.`);
    }
    return { name: sel.name, rating: sel.rating };
  }

  async function pool(items, worker, onProgress) {
    let i = 0, done = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (i < items.length) {
        const item = items[i++];
        await worker(item);
        done++;
        if (onProgress) await onProgress(done, items.length);
      }
    }));
  }

  function index(doc) {
    const m = new Map();
    for (const it of doc.included || []) m.set(it.type + ':' + it.id, it);
    return m;
  }

  async function setState(patch) {
    const { scanState = {} } = await chrome.storage.local.get('scanState');
    await chrome.storage.local.set({ scanState: { ...scanState, ...patch, updatedAt: Date.now() } });
  }

  // Pages are crawled breadth-first: the start pages link to genre, editorial, franchise and
  // channel pages, whose collections hold the titles. Title pages themselves are not crawled.
  const TITLE_ROUTE = /^\/(movie|show|video|standalone|mini-series|topical|sport|sports|channel\/watch)\//;

  async function collectCatalog(get) {
    const seenRoutes = new Set(BASE_ROUTES);
    const seenCollections = new Set();
    const shows = new Map(); // id -> {id, type, url}
    let pages = 0, doneCollections = 0, totalCollections = 0;

    const addRoutes = (doc, queue) => {
      for (const it of doc.included || []) {
        const url = it.type === 'route' && it.attributes && it.attributes.url;
        if (!url || !url.startsWith('/') || TITLE_ROUTE.test(url) || SKIP_ROUTES.has(url) || seenRoutes.has(url)) continue;
        seenRoutes.add(url);
        queue.push(url);
      }
    };
    const addShows = doc => {
      const idx = index(doc);
      for (const it of doc.included || []) {
        if (it.type !== 'show' || shows.has(it.id)) continue;
        const routeRef = it.relationships && it.relationships.routes && it.relationships.routes.data && it.relationships.routes.data[0];
        const route = routeRef && idx.get('route:' + routeRef.id);
        const type = it.attributes && it.attributes.showType;
        const fallback = (type === 'MOVIE' || type === 'STANDALONE' ? '/movie/' : '/show/') + it.id;
        shows.set(it.id, { id: it.id, type, url: (route && route.attributes.url) || fallback });
      }
    };
    const tolerate = e => { if (e instanceof AuthError) throw e; };
    const progress = () => setState({ phase: 'catalog', done: doneCollections, total: totalCollections, pages, found: shows.size });

    try {
      const nav = await get('/cms/collections/navigation-menu-web?include=default');
      addRoutes(nav, []);
    } catch (e) { tolerate(e); }

    let queue = [...seenRoutes];
    for (let depth = 0; queue.length && depth < MAX_DEPTH; depth++) {
      const next = [], collections = [];
      await pool(queue, async url => {
        try {
          const d = await get(`/cms/routes${url}?include=default&page[items.size]=1`);
          if (++pages % 25 === 0) await progress();
          addRoutes(d, next);
          for (const it of d.included || []) {
            if (it.type === 'collection' && !seenCollections.has(it.id)) {
              seenCollections.add(it.id);
              collections.push(it.id);
            }
          }
        } catch (e) { tolerate(e); }
      });
      totalCollections += collections.length;
      await pool(collections, async id => {
        let page = 1, total = 1;
        do {
          let d;
          try {
            d = await get(`/cms/collections/${id}?include=default&page[items.number]=${page}&page[items.size]=100`);
          } catch (e) { tolerate(e); return; }
          total = (d.data && d.data.meta && d.data.meta.itemsTotalPages) || 1;
          addShows(d);
          addRoutes(d, next);
          page++;
        } while (page <= total && page <= MAX_PAGES);
      }, () => { doneCollections++; return doneCollections % 10 ? null : progress(); });
      queue = next;
    }
    await progress();
    return [...shows.values()];
  }

  async function titleDetails(get, show) {
    const d = await get(`/cms/routes${show.url}?include=default&page[items.size]=1`);
    const idx = index(d);
    const s = idx.get('show:' + show.id);
    const vids = (d.included || []).filter(i =>
      i.type === 'video' && i.relationships && i.relationships.edit &&
      i.relationships.show && i.relationships.show.data && i.relationships.show.data.id === show.id);
    const v = vids.find(x => ['MOVIE', 'STANDALONE', 'EPISODE'].includes(x.attributes.videoType)) || vids[0];
    const edit = v && idx.get('edit:' + v.relationships.edit.data.id);
    const a = (s && s.attributes) || {};
    const subs = (edit && edit.attributes.subtitles) || [];
    const audio = (edit && edit.attributes.audioTracks) || [];
    // Age rating (NICAM: AL, 6, 9, 12, 14, 16, 18). The title's own rating covers all seasons;
    // fall back to the episode's.
    const refs = rel => (rel && rel.data) || [];
    const ratingOf = obj => {
      const r = obj && refs(obj.relationships && obj.relationships.ratings).map(x => idx.get('contentRating:' + x.id)).find(Boolean);
      return r ? r.attributes.code : null;
    };
    const warnings = s ? refs(s.relationships && s.relationships.ratingDescriptors)
      .map(x => idx.get('contentDescriptor:' + x.id)).filter(Boolean).map(x => x.attributes.code) : [];
    // A title that is only announced has just a trailer: its length and end date say nothing about the film.
    const trailer = !!v && v.attributes.videoType === 'TRAILER';
    const ms = !trailer && edit && edit.attributes.duration;
    // Poster (2:3) for the list; the site asks the image CDN for a small size.
    const images = s ? refs(s.relationships && s.relationships.images).map(x => idx.get('image:' + x.id)).filter(Boolean) : [];
    const img = ['poster-with-logo', 'cover-artwork', 'default']
      .map(k => images.find(i => i.attributes.kind === k)).find(Boolean);
    return {
      name: a.name || '',
      orig: a.originalName || '',
      year: a.premiereDate ? Number(a.premiereDate.slice(0, 4)) : null,
      subs,
      audio,
      bgSubs: subs.some(x => BG.test(x)),
      bgAudio: audio.some(x => BG.test(x)),
      hasLangInfo: !!edit,
      age: ratingOf(s) || ratingOf(v),
      warnings,
      minutes: ms ? Math.round(ms / 60000) : null,
      img: img ? img.attributes.src : null,
      // Last day it can be played under the current licence. Far-future placeholders (2099…) mean no planned end.
      // When HBO Max added the title (for the "new" filter).
      added: a.firstAvailableDate || null,
      until: (!trailer && edit && edit.attributes.playableEnd) || null,
      trailerOnly: trailer,
      imgKind: img ? img.attributes.kind : null,
    };
  }

  async function scan() {
    running = true;
    const startedAt = Date.now();
    await setState({ status: 'running', phase: 'start', done: 0, total: 0, found: 0, message: '', startedAt });
    try {
      const base = await apiBase();
      await checkProfile(base);
      const get = makeGet(base);
      const catalog = await collectCatalog(get);
      if (catalog.length === 0) throw new Error('Каталогът е празен. Вероятно HBO Max е сменил своя API.');

      const { titles: prev = {}, scans = [] } = await chrome.storage.local.get(['titles', 'scans']);
      const firstScan = Object.keys(prev).length === 0;
      const titles = { ...prev };
      let failed = 0, restricted = 0;

      await pool(catalog, async show => {
        const old = prev[show.id];
        let info;
        try {
          info = await titleDetails(get, show);
        } catch (e) {
          if (e instanceof AuthError) throw e;
          if (e instanceof RestrictedError) {
            // The profile's age limit hides this title; keep whatever we knew, else skip it.
            restricted++;
            if (!old) return;
            info = { restricted: true };
          } else {
            failed++;
            if (!old) return;
            info = {};
          }
        }
        titles[show.id] = {
          ...(old || {}),
          ...info,
          id: show.id,
          type: show.type,
          url: show.url,
          firstSeen: old ? old.firstSeen : startedAt,
          lastSeen: startedAt,
        };
      }, async (done, all) => {
        if (done % 25 === 0 || done === all) await setState({ phase: 'details', done, total: all });
      });

      const current = Object.values(titles).filter(t => t.lastSeen === startedAt);
      const newIds = firstScan ? [] : current.filter(t => !prev[t.id]).map(t => t.id);
      const removedIds = Object.values(prev).filter(t => t.lastSeen === (scans[0] && scans[0].at) && titles[t.id].lastSeen !== startedAt).map(t => t.id);
      const summary = {
        at: startedAt,
        finishedAt: Date.now(),
        total: current.length,
        bgSubs: current.filter(t => t.bgSubs).length,
        bgAudio: current.filter(t => t.bgAudio).length,
        newIds,
        newBgIds: newIds.filter(id => titles[id].bgSubs),
        removedIds,
        failed,
        restricted,
      };
      await chrome.storage.local.set({ titles, scans: [summary, ...scans].slice(0, 30) });
      await setState({ status: 'done', phase: 'done', message: '' });
      chrome.runtime.sendMessage({ type: 'hbobg-finished', ok: true }).catch(() => {});
    } catch (e) {
      const auth = e instanceof AuthError;
      await setState({
        status: 'error',
        auth,
        message: auth ? 'Не сте влезли в HBO Max. Влезте в профила си и пуснете сканирането отново.' : String(e && e.message || e),
      });
      // For a sign-in or profile problem the user has to act in the HBO Max tab, so keep it open.
      chrome.runtime.sendMessage({ type: 'hbobg-finished', ok: false, auth: auth || e instanceof ProfileError }).catch(() => {});
    } finally {
      running = false;
    }
  }
})();
