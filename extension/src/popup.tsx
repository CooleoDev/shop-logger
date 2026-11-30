import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import '../../shared/ui/styles.css';
import './popup.css';
import { makeExtClient } from './chromeStorage';
import { collectPageData } from './pageScripts';
import { extract, type Extracted } from '../../shared/extract';
import { findByUrl, listTags, type Details, type Item, type Tag } from '../../shared/db';
import { APP_URL, APP_VERSION } from '../../shared/config';
import { Login } from '../../shared/ui/Login';
import { ItemForm, emptyForm, type FormValues } from '../../shared/ui/ItemForm';
import { formFromItem, saveForm } from '../../shared/ui/formSave';
import type { CaptureRequest } from './background';

const db = makeExtClient();

function Popup() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [v, setV] = useState<FormValues | null>(null);
  const [existing, setExisting] = useState<Item | null>(null);
  const [retake, setRetake] = useState(false);
  const [phase, setPhase] = useState<'loading' | 'form' | 'saving' | 'saved' | 'unsupported'>('loading');
  const [err, setErr] = useState<string | null>(null);
  const [lastErr, setLastErr] = useState<string | null>(null);
  const [details, setDetails] = useState<Details | null>(null);

  useEffect(() => {
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_e, s) => setSession(s));
    chrome.storage.local.get('lastCaptureError').then((r) => setLastErr((r.lastCaptureError as string) ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;
    (async () => {
      const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
      setTab(t ?? null);
      if (!t?.id || !t.url || !/^https?:/.test(t.url)) {
        setPhase('unsupported');
        return;
      }
      let ex: Extracted = { title: t.title ?? null, image: null, price: null, currency: null, retailer: null, description: null, specs: {}, pageText: null };
      const pagePromise = chrome.scripting
        .executeScript({ target: { tabId: t.id }, func: collectPageData })
        .then((r) => (r[0]?.result ? extract(r[0].result) : ex))
        .catch(() => ex);
      try {
        const [allTags, dup, page] = await Promise.all([listTags(db), findByUrl(db, t.url), pagePromise]);
        ex = page;
        setDetails({ description: ex.description, specs: ex.specs, page_text: ex.pageText });
        setTags(allTags);
        if (dup) {
          const f = formFromItem(dup, allTags);
          // C7 backfill: fill fields that are still empty (e.g. saved from a phone)
          if (!f.title || f.title === new URL(dup.url).hostname.replace(/^www\./, '')) f.title = ex.title ?? f.title;
          if (!f.image_url) f.image_url = ex.image ?? '';
          if (!f.retailer) f.retailer = ex.retailer ?? '';
          if (!f.price && ex.price != null) {
            f.price = String(ex.price);
            f.currency = ex.currency ?? '';
          }
          setExisting(dup);
          setV(f);
        } else {
          const f = emptyForm(t.url);
          f.title = ex.title ?? '';
          f.image_url = ex.image ?? '';
          f.retailer = ex.retailer ?? '';
          f.price = ex.price == null ? '' : String(ex.price);
          f.currency = ex.currency ?? '';
          setV(f);
        }
        setPhase('form');
      } catch (e: any) {
        setErr(String(e?.message ?? e));
        setV({ ...emptyForm(t.url), title: ex.title ?? '' });
        setPhase('form');
      }
    })();
  }, [session?.user.id]);

  if (session === undefined) return <div className="pad"><span className="spinner" /></div>;
  if (!session) return <div className="pad"><Login db={db} emailLink={false} /></div>;

  const save = async () => {
    if (!v || !tab?.id) return;
    setPhase('saving');
    setErr(null);
    try {
      const item = await saveForm(db, v, [...tags], 'extension', details);
      const needSnap = !item.snapshot_path || retake;
      const needImage = !!item.image_url && (!item.image_path || item.image_url !== existing?.image_url);
      const req: CaptureRequest = { type: 'capture', tabId: tab.id, itemId: item.id, imageUrl: item.image_url, snapshot: needSnap, image: needImage };
      chrome.runtime.sendMessage(req).catch(() => {});
      setPhase('saved');
      setTimeout(() => window.close(), needSnap ? 1200 : 700);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
      setPhase('form');
    }
  };

  return (
    <div className="pad">
      <header className="ph">
        <strong>Shop Logger</strong>
        <a href={APP_URL} target="_blank" rel="noopener">Open library ↗</a>
      </header>
      {phase === 'loading' && <p><span className="spinner" /> Reading page…</p>}
      {phase === 'unsupported' && <p className="muted">This page can't be saved. Open a product page (http or https) and try again.</p>}
      {phase === 'saved' && (
        <p className="ok big">
          Saved ✓{(!existing?.snapshot_path || retake) && <span className="small muted"> Capturing page snapshot. Keep this tab open a few seconds.</span>}
        </p>
      )}
      {(phase === 'form' || phase === 'saving') && v && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {existing && (
            <p className="banner warn small">
              Already saved on {new Date(existing.created_at).toLocaleDateString()}.
              {!existing.snapshot_path && ' No page snapshot yet; saving will capture one.'}
            </p>
          )}
          <div className="top">
            {v.image_url ? <img src={v.image_url} alt="" referrerPolicy="no-referrer" /> : <div className="noimg">No image</div>}
            <div className="small muted url" title={v.url}>{v.retailer || new URL(v.url).hostname}</div>
          </div>
          <ItemForm values={v} onChange={setV} allTags={tags} compact autoFocusTags />
          {existing?.snapshot_path && (
            <label className="small check">
              <input type="checkbox" checked={retake} onChange={(e) => setRetake(e.target.checked)} /> Retake page snapshot
            </label>
          )}
          <div className="btnrow">
            <button className="primary" disabled={phase === 'saving'}>
              {phase === 'saving' ? <span className="spinner" /> : existing ? (existing.snapshot_path ? 'Save changes' : 'Save & capture snapshot') : 'Save'}
            </button>
            {err && <span className="err small">{err}</span>}
          </div>
        </form>
      )}
      {lastErr && phase !== 'saved' && <p className="small warn">Last capture: {lastErr}</p>}
      <footer className="small muted">
        v{APP_VERSION} · {session.user.email}{' '}
        <button className="link" onClick={() => db.auth.signOut({ scope: 'local' })}>sign out</button>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
