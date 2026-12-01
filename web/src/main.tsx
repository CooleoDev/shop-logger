import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import '../../shared/ui/styles.css';
import './app.css';
import { listItems, listTags, type Item, type Tag } from '../../shared/db';
import { db } from './db';
import { findUrls } from '../../shared/normalize';
import { Login } from '../../shared/ui/Login';
import { SUPABASE_URL } from '../../shared/config';
import { Library } from './pages/Library';
import { AddPage } from './pages/Add';
import { TagsPage } from './pages/Tags';
import { ImportPage } from './pages/Import';
import { SettingsPage } from './pages/Settings';
import { HelpPage } from './pages/Help';
import { TastePage } from './pages/Taste';
import { SuggestionsPage } from './pages/Suggestions';
import { inboxCounts } from '../../shared/suggest';

/** Android share target and the iOS Shortcut arrive as ?url= / ?text= on the app root. */
function captureShareParams() {
  const p = new URLSearchParams(location.search);
  if (!p.has('url') && !p.has('text') && !p.has('title')) return;
  const candidate = p.get('url') || findUrls(`${p.get('text') ?? ''} ${p.get('title') ?? ''}`)[0] || '';
  const src = p.get('src') || (p.has('text') || p.has('title') ? 'android' : 'ios');
  history.replaceState(null, '', location.pathname + `#/add?url=${encodeURIComponent(candidate)}&src=${src}`);
}
captureShareParams();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

function useHashRoute() {
  const read = () => {
    const h = location.hash.replace(/^#/, '') || '/';
    const [path, query = ''] = h.split('?');
    return { path, query: new URLSearchParams(query) };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}

export interface AppData {
  items: Item[];
  tags: Tag[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const route = useHashRoute();
  const [items, setItems] = useState<Item[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState({ newSuggestions: 0, pending: 0 });
  const refreshCounts = useCallback(() => {
    inboxCounts(db).then(setCounts).catch(() => {});
  }, []);

  useEffect(() => {
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [i, t] = await Promise.all([listItems(db), listTags(db)]);
      setItems(i);
      setTags(t);
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (userId) reload();
  }, [userId, reload]);
  useEffect(() => {
    if (userId) refreshCounts();
  }, [userId, route.path, refreshCounts]);

  if (SUPABASE_URL.includes('YOUR-PROJECT'))
    return <div className="page"><p className="err">Not configured yet: the database address has not been set.</p></div>;
  if (session === undefined) return <div className="page"><span className="spinner" /></div>;
  if (!session)
    return (
      <div className="page narrow">
        <Login db={db} emailLink />
      </div>
    );

  const data: AppData = { items, tags, loading, error, reload };
  const nav = [
    ['/', 'Library'],
    ['/suggestions', 'Suggestions'],
    ['/taste', 'My taste'],
    ['/add', 'Add'],
    ['/tags', 'Tags'],
    ['/import', 'Import'],
    ['/settings', 'Settings'],
    ['/help', 'Help'],
  ];
  let page;
  switch (route.path) {
    case '/add':
      page = <AddPage data={data} query={route.query} />;
      break;
    case '/tags':
      page = <TagsPage data={data} />;
      break;
    case '/import':
      page = <ImportPage data={data} />;
      break;
    case '/settings':
      page = <SettingsPage data={data} email={session.user.email ?? ''} />;
      break;
    case '/help':
      page = <HelpPage />;
      break;
    case '/taste':
      page = <TastePage />;
      break;
    case '/suggestions':
      page = <SuggestionsPage data={data} onCounts={refreshCounts} />;
      break;
    default:
      page = <Library data={data} query={route.query} onRequestCreated={refreshCounts} />;
  }

  return (
    <>
      <header className="topbar">
        <a href="#/" className="brand">
          <img src="icon-192.png" alt="" width={22} height={22} /> Sideboard
        </a>
        <nav>
          {nav.map(([p, label]) => (
            <a key={p} href={`#${p}`} className={route.path === p ? 'on' : ''}>
              {label}
              {p === '/suggestions' && counts.newSuggestions + counts.pending > 0 && (
                <span className="badge" title={`${counts.newSuggestions} new suggestions, ${counts.pending} requests in progress`}>
                  {counts.newSuggestions || '…'}
                </span>
              )}
            </a>
          ))}
        </nav>
      </header>
      <main className="page">{page}</main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
