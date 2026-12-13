// Opens the results page, schedules automatic scans, runs a scan inside an HBO Max tab
// and, when a GitHub repository is configured, publishes the result there.

importScripts('publish.js');

const DAY = 24 * 60;
const PERIODS = { weekly: 7 * DAY, monthly: 30 * DAY };
const HOME = 'https://www.hbomax.com/home';

chrome.runtime.onInstalled.addListener(() => schedule());
chrome.runtime.onStartup.addListener(() => schedule());

chrome.action.onClicked.addListener(() => openDashboard());

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'scan') startScan({ auto: true });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === 'hbobg-start') {
    startScan({ auto: false }).then(sendResponse);
    return true;
  }
  if (msg.type === 'hbobg-schedule') {
    schedule().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'hbobg-publish') {
    publishToGitHub().then(sendResponse);
    return true;
  }
  if (msg.type === 'hbobg-finished') finished(msg);
});

async function openDashboard() {
  const url = chrome.runtime.getURL('dashboard.html');
  const [tab] = await chrome.tabs.query({ url });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

async function schedule() {
  const { settings = { schedule: 'weekly' }, scans = [] } = await chrome.storage.local.get(['settings', 'scans']);
  await chrome.alarms.clear('scan');
  const period = PERIODS[settings.schedule];
  if (!period) return;
  const last = scans[0] ? scans[0].at : 0;
  const due = last + period * 60000;
  const when = Math.max(due, Date.now() + 60000);
  await chrome.alarms.create('scan', { when, periodInMinutes: period });
}

function waitForLoad(tabId, timeoutMs = 30000) {
  return new Promise(resolve => {
    const done = () => { chrome.tabs.onUpdated.removeListener(listener); clearTimeout(t); resolve(); };
    const listener = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then(tab => { if (tab.status === 'complete') done(); }).catch(done);
  });
}

async function startScan({ auto }) {
  const { scanState } = await chrome.storage.local.get('scanState');
  if (scanState && scanState.status === 'running' && Date.now() - (scanState.updatedAt || 0) < 2 * 60000) {
    return { ok: true, already: true };
  }

  let [tab] = await chrome.tabs.query({ url: 'https://www.hbomax.com/*' });
  let opened = false;
  if (!tab) {
    tab = await chrome.tabs.create({ url: HOME, active: false });
    opened = true;
  }
  await chrome.storage.session.set({ scanTab: { id: tab.id, opened } });
  await waitForLoad(tab.id);

  for (let i = 0; i < 30; i++) {
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'hbobg-scan' });
      if (res) return { ok: true, auto };
    } catch (_) {
      // content script not ready yet
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  await chrome.storage.local.set({
    scanState: { status: 'error', message: 'Страницата на HBO Max не отговори. Отворете www.hbomax.com и опитайте отново.', updatedAt: Date.now() },
  });
  return { ok: false };
}

async function finished(msg) {
  const { scanTab } = await chrome.storage.session.get('scanTab');
  await chrome.storage.session.remove('scanTab');
  if (scanTab) {
    if (!msg.ok && msg.auth) {
      // Let the user sign in in that tab.
      chrome.tabs.update(scanTab.id, { active: true }).catch(() => {});
    } else if (scanTab.opened) {
      chrome.tabs.remove(scanTab.id).catch(() => {});
    }
  }
  if (msg.ok) {
    await schedule();
    await publishToGitHub();
  }
}
