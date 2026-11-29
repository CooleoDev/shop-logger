// Background service worker: full-page snapshot + image copy after Save (C5), saved-page badges (C7).
import { makeExtClient } from './chromeStorage';
import { preparePage, scrollToY, hideFloating, restorePage, collectPageData } from './pageScripts';
import { extract } from '../../shared/extract';
import { normalizeUrl } from '../../shared/normalize';
import { storeImage, updateItem, uploadMedia } from '../../shared/db';

const db = makeExtClient();
const INDEX_KEY = 'savedIndex';
const INDEX_TTL = 10 * 60 * 1000;
const MAX_WIDTH = 1280;
const MAX_CSS_HEIGHT = 15000;

type Index = { at: number; urls: Record<string, boolean> }; // normalized url -> has snapshot

async function loadIndex(force = false): Promise<Index | null> {
  const cur = (await chrome.storage.local.get(INDEX_KEY))[INDEX_KEY] as Index | undefined;
  if (cur && !force && Date.now() - cur.at < INDEX_TTL) return cur;
  const { data: s } = await db.auth.getSession();
  if (!s.session) return cur ?? null;
  const urls: Record<string, boolean> = {};
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('items').select('url_normalized,snapshot_path').range(from, from + 999);
    if (error) return cur ?? null;
    for (const r of data ?? []) urls[r.url_normalized] = !!r.snapshot_path;
    if (!data || data.length < 1000) break;
  }
  const idx = { at: Date.now(), urls };
  await chrome.storage.local.set({ [INDEX_KEY]: idx });
  return idx;
}

async function updateBadge(tabId: number, url?: string) {
  if (!url || !/^https?:/.test(url)) {
    chrome.action.setBadgeText({ tabId, text: '' });
    return;
  }
  const idx = await loadIndex();
  const state = idx?.urls[normalizeUrl(url)];
  if (state === undefined) {
    chrome.action.setBadgeText({ tabId, text: '' });
    chrome.action.setTitle({ tabId, title: 'Save to Shop Logger' });
  } else if (state) {
    chrome.action.setBadgeText({ tabId, text: '✓' });
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#2e7d4f' });
    chrome.action.setTitle({ tabId, title: 'Saved in Shop Logger' });
  } else {
    chrome.action.setBadgeText({ tabId, text: '!' });
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#b26a00' });
    chrome.action.setTitle({ tabId, title: 'Saved, but no page snapshot yet. Click to capture one.' });
  }
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === 'complete' || info.url) updateBadge(tabId, tab.url);
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) updateBadge(tabId, tab.url);
});
chrome.alarms.create('refresh-index', { periodInMinutes: 15 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'refresh-index') loadIndex(true);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = async <T,>(tabId: number, func: (...a: any[]) => T, args: any[] = []): Promise<T> =>
  (await chrome.scripting.executeScript({ target: { tabId }, func: func as any, args }))[0].result as T;

async function captureFullPage(tabId: number): Promise<Blob> {
  const tab = await chrome.tabs.get(tabId);
  const m = await run(tabId, preparePage);
  const height = Math.min(m.total, MAX_CSS_HEIGHT);
  const positions: number[] = [];
  for (let y = 0; y < height; y += m.vh) positions.push(Math.min(y, Math.max(0, height - m.vh)));
  const frames: { y: number; bmp: ImageBitmap }[] = [];
  let last = 0;
  try {
    for (let i = 0; i < positions.length; i++) {
      const actual = await run(tabId, scrollToY, [positions[i]]);
      await sleep(Math.max(300, 550 - (Date.now() - last))); // let lazy images paint; captureVisibleTab allows ~2 calls/s
      const active = (await chrome.tabs.query({ active: true, windowId: tab.windowId }))[0];
      if (active?.id !== tabId) throw new Error('Tab changed during capture');
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 85 });
      last = Date.now();
      frames.push({ y: actual, bmp: await createImageBitmap(await (await fetch(dataUrl)).blob()) });
      if (i === 0) await run(tabId, hideFloating);
      if (positions[i + 1] === positions[i]) break;
    }
  } finally {
    await run(tabId, restorePage).catch(() => {});
  }
  const nativeW = frames[0].bmp.width;
  const pxPerCss = nativeW / m.vw;
  const scale = Math.min(1, MAX_WIDTH / nativeW);
  const W = Math.round(nativeW * scale);
  const H = Math.round(height * pxPerCss * scale);
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  for (const f of frames) {
    ctx.drawImage(f.bmp, 0, Math.round(f.y * pxPerCss * scale), W, Math.round(f.bmp.height * scale));
    f.bmp.close();
  }
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };

async function copyImage(uid: string, itemId: string, imageUrl: string) {
  try {
    const res = await fetch(imageUrl, { credentials: 'omit' });
    const blob = await res.blob();
    const ext = EXT[blob.type];
    if (!res.ok || !ext || blob.size > 8_000_000) throw new Error('unusable image');
    const path = `${uid}/images/${itemId}.${ext}`;
    await uploadMedia(db, path, blob);
    await updateItem(db, itemId, { image_path: path });
  } catch {
    await storeImage(db, itemId, imageUrl).catch(() => {}); // server-side fallback
  }
}

export interface CaptureRequest {
  type: 'capture';
  tabId: number;
  itemId: string;
  imageUrl: string | null;
  snapshot: boolean;
  image: boolean;
}

async function handleCapture(req: CaptureRequest) {
  const { data } = await db.auth.getSession();
  const uid = data.session?.user.id;
  if (!uid) return;
  const errors: string[] = [];
  if (req.snapshot) {
    chrome.action.setBadgeText({ tabId: req.tabId, text: '…' });
    chrome.action.setBadgeBackgroundColor({ tabId: req.tabId, color: '#2f5d8a' });
    try {
      const blob = await captureFullPage(req.tabId);
      const path = `${uid}/snapshots/${req.itemId}.jpg`;
      await uploadMedia(db, path, blob);
      await updateItem(db, req.itemId, { snapshot_path: path });
    } catch (e: any) {
      errors.push(`Snapshot failed: ${e?.message ?? e}`);
    }
  }
  if (req.image && req.imageUrl) await copyImage(uid, req.itemId, req.imageUrl);
  await chrome.storage.local.set({ lastCaptureError: errors.join(' ') || null });
  await loadIndex(true);
  const tab = await chrome.tabs.get(req.tabId).catch(() => null);
  if (tab) updateBadge(req.tabId, tab.url);
}

// Hooks for automated tests (inspectable from the service worker console).
(self as any).__sl = {
  captureFullPage,
  loadIndex,
  readPage: async (tabId: number) => extract(await run(tabId, collectPageData)),
};

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'capture') {
    handleCapture(msg as CaptureRequest).finally(() => reply({ done: true }));
    return true; // keep the worker alive until the capture finishes
  }
  if (msg?.type === 'refresh-index') {
    loadIndex(true).then(() => reply({ done: true }));
    return true;
  }
});
