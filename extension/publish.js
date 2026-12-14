// Uploads the latest scan to a GitHub repository as data/titles.json (GitHub contents API).
// Used by the background service worker; it reads everything it needs from chrome.storage.

const DEFAULT_PATH = 'data/titles.json';

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

// One title per line, sorted by id, so commits show readable diffs.
function buildExport(titles, scans) {
  const latest = scans[0];
  if (!latest) return null;
  const current = Object.values(titles)
    .filter(t => t.lastSeen === latest.at)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map(t => ({
      id: t.id,
      name: t.name,
      orig: t.orig,
      type: t.type,
      year: t.year,
      url: t.url,
      bgSubs: !!t.bgSubs,
      bgAudio: !!t.bgAudio,
      subs: t.subs || [],
      audio: t.audio || [],
      age: t.age || null,
      warnings: t.warnings || [],
      minutes: t.minutes || null,
      img: t.img || null,
      imgKind: t.imgKind || null,
      until: t.until || null,
      added: t.added || null,
      firstSeen: t.firstSeen,
    }));
  const head = {
    version: 1,
    updatedAt: latest.at,
    scans: scans.map(s => ({
      at: s.at,
      total: s.total,
      bgSubs: s.bgSubs,
      bgAudio: s.bgAudio,
      newIds: s.newIds || [],
      removed: (s.removedIds || []).length,
    })),
  };
  const headJson = JSON.stringify(head);
  return headJson.slice(0, -1) + ',"titles":[\n' + current.map(t => JSON.stringify(t)).join(',\n') + '\n]}\n';
}

async function gh(token, method, url, body) {
  const res = await fetch('https://api.github.com' + url, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function publishToGitHub() {
  const { titles = {}, scans = [], github = {} } = await chrome.storage.local.get(['titles', 'scans', 'github']);
  const repo = (github.repo || '').trim();
  const token = (github.token || '').trim();
  if (!repo || !token) return { ok: false, skipped: true };

  const setPublish = patch => chrome.storage.local.set({ publishState: { ...patch, updatedAt: Date.now() } });
  await setPublish({ status: 'running' });
  try {
    const content = buildExport(titles, scans);
    if (!content) throw new Error('Още няма сканиране за публикуване.');
    const path = (github.path || DEFAULT_PATH).replace(/^\/+/, '');
    const url = `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;

    const current = await gh(token, 'GET', url);
    if (current.res.status === 401) throw new Error('GitHub отказа токена (401). Проверете го в настройките.');
    if (!current.res.ok && current.res.status !== 404) throw new Error(`GitHub: ${current.res.status} ${current.data.message || ''}`);

    const date = new Date(scans[0].at).toISOString().slice(0, 10);
    const put = await gh(token, 'PUT', url, {
      message: `Данни от сканиране ${date}`,
      content: toBase64(content),
      ...(current.res.ok && current.data.sha ? { sha: current.data.sha } : {}),
    });
    if (!put.res.ok) throw new Error(`GitHub: ${put.res.status} ${put.data.message || ''}`);

    await setPublish({ status: 'done', at: Date.now(), commitUrl: put.data.commit && put.data.commit.html_url });
    return { ok: true };
  } catch (e) {
    await setPublish({ status: 'error', message: String(e && e.message || e) });
    return { ok: false, error: String(e && e.message || e) };
  }
}
