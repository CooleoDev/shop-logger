import { useCallback, useEffect, useState } from 'react';
import type { AppData } from '../main';
import { db } from '../db';
import { fetchMeta, formatPrice, type Tag } from '../../../shared/db';
import {
  CLAUDE_PROMPT, deleteRequest, dismissSuggestion, keepSuggestion, listProfiles, listRequests, listSuggestions,
  restoreSuggestion, saveProfile, setRequestStatus, getOverall, saveOverall,
  type OverallProfile, type Suggestion, type SuggestionRequest, type TasteProfile,
} from '../../../shared/suggest';

const STATUS_LABEL: Record<string, string> = {
  queued: 'Waiting for your AI', working: 'AI is working on it', done: 'Done', failed: 'Failed', cancelled: 'Cancelled',
};

export function SuggestionsPage({ data, onCounts }: { data: AppData; onCounts: () => void }) {
  const [reqs, setReqs] = useState<SuggestionRequest[]>([]);
  const [sugs, setSugs] = useState<Suggestion[]>([]);
  const [profiles, setProfiles] = useState<TasteProfile[]>([]);
  const [overall, setOverall] = useState<OverallProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await listRequests(db);
      const [s, p, o] = await Promise.all([listSuggestions(db, r.map((x) => x.id)), listProfiles(db), getOverall(db)]);
      setOverall(o);
      setReqs(r);
      setSugs(s);
      setProfiles(p);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setLoading(false);
      onCounts();
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  // refresh while a request is being processed
  useEffect(() => {
    if (!reqs.some((r) => r.status === 'queued' || r.status === 'working')) return;
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [reqs, load]);

  const tagName = (id: string) => data.tags.find((t) => t.id === id)?.name ?? '?';

  return (
    <div>
      <div className="toolbar">
        <h1 style={{ margin: 0 }}>Suggestions</h1>
        <span className="sep" />
        <label className="small"><input type="checkbox" style={{ width: 'auto' }} checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show kept and dismissed</label>
        <button onClick={load} disabled={loading}>{loading ? <span className="spinner" /> : 'Refresh'}</button>
      </div>
      {err && <p className="banner err small">{err}</p>}
      <OverallEditor overall={overall} onSaved={load} />
      <TypeProfiles profiles={profiles} onSaved={load} />
      {!loading && reqs.length === 0 && (
        <div className="panel">
          <p>No requests yet. In the Library, filter to a tag (e.g. "sconce") and click <strong>Ask AI</strong>.</p>
          <p className="small muted">Your AI assistant needs the Shop Logger connector; see Help.</p>
        </div>
      )}
      {reqs.map((r) => (
        <RequestBlock
          key={r.id}
          r={r}
          sugs={sugs.filter((s) => s.request_id === r.id)}
          showAll={showAll}
          tags={data.tags}
          tagName={tagName}
          reload={load}
          reloadItems={data.reload}
        />
      ))}
    </div>
  );
}

function RequestBlock({ r, sugs, showAll, tags, tagName, reload, reloadItems }: {
  r: SuggestionRequest; sugs: Suggestion[]; showAll: boolean; tags: Tag[]; tagName: (id: string) => string;
  reload: () => Promise<void>; reloadItems: () => Promise<void>;
}) {
  const [copied, setCopied] = useState(false);
  const visible = showAll ? sugs : sugs.filter((s) => s.status === 'new');
  const counts = { new: sugs.filter((s) => s.status === 'new').length, kept: sugs.filter((s) => s.status === 'kept').length, dismissed: sugs.filter((s) => s.status === 'dismissed').length };
  const pending = r.status === 'queued' || r.status === 'working';

  return (
    <section className="panel">
      <div className="btnrow" style={{ marginTop: 0, justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div className="tagbar" style={{ marginBottom: 4 }}>
            {r.tag_ids.length ? r.tag_ids.map((t) => <span key={t} className="chip">{tagName(t)}</span>) : <span className="chip">all items</span>}
            <span className={`status ${r.status === 'done' ? 'status-purchased' : r.status === 'failed' ? 'status-rejected' : 'status-wishlist'}`}>{STATUS_LABEL[r.status]}</span>
            <span className="small muted">{new Date(r.created_at).toLocaleString()}</span>
          </div>
          <p style={{ margin: '4px 0' }}>{r.request_text}</p>
          <p className="small muted" style={{ margin: 0 }}>
            {[r.budget_max != null && `max ${formatPrice(r.budget_max, 'USD')}`, r.exclude_retailers && `avoid ${r.exclude_retailers}`, `${counts.new} new, ${counts.kept} kept, ${counts.dismissed} dismissed`].filter(Boolean).join(' · ')}
          </p>
          {r.result_note && <p className="small" style={{ marginTop: 6 }}><strong>AI note:</strong> {r.result_note}</p>}
        </div>
        <div className="btnrow" style={{ marginTop: 0 }}>
          {r.status === 'queued' && (
            <>
              <button
                className="small"
                onClick={async () => {
                  await navigator.clipboard.writeText(CLAUDE_PROMPT).catch(() => {});
                  setCopied(true);
                }}
                title={CLAUDE_PROMPT}
              >
                {copied ? 'Copied' : 'Copy prompt for AI'}
              </button>
              <button className="small" onClick={() => setRequestStatus(db, r.id, 'cancelled').then(reload)}>Cancel</button>
            </>
          )}
          {(r.status === 'working' || r.status === 'failed') && (
            <button className="small" onClick={() => setRequestStatus(db, r.id, 'queued').then(reload)} title="Put it back in the queue">Retry</button>
          )}
          {!pending && (
            <button
              className="small danger"
              onClick={() => {
                if (confirm('Delete this request and its suggestions? Kept items stay in your library.')) deleteRequest(db, r.id).then(reload);
              }}
            >
              Delete
            </button>
          )}
        </div>
      </div>

      {pending && <p className="small muted" style={{ marginTop: 8 }}><span className="spinner" /> This page refreshes every 20 seconds while your AI works.</p>}
      {visible.length > 0 && (
        <div className="grid" style={{ marginTop: 10 }}>
          {visible.map((s) => (
            <SuggestionCard key={s.id} s={s} tagIds={r.tag_ids.filter((id) => tags.some((t) => t.id === id))} reload={reload} reloadItems={reloadItems} />
          ))}
        </div>
      )}
      {!pending && !visible.length && sugs.length > 0 && <p className="small muted" style={{ marginTop: 8 }}>All suggestions handled.</p>}
    </section>
  );
}

function OverallEditor({ overall, onSaved }: { overall: OverallProfile | null; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(overall?.profile ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(overall?.profile ?? ''), [overall?.profile]);
  return (
    <section className="panel">
      <div className="btnrow" style={{ marginTop: 0, justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>Your overall taste</h2>
        {!editing && <button className="small" onClick={() => setEditing(true)}>Edit</button>}
      </div>
      {!editing &&
        (overall ? (
          <>
            <p style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{overall.profile}</p>
            <p className="small muted" style={{ margin: 0 }}>Written by {overall.updated_by === 'ai' ? 'AI' : 'you'}, {overall.updated_at.slice(0, 10)}. The AI keeps your wording and builds on it.</p>
          </>
        ) : (
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            Not written yet. Your AI writes it on its next run, or choose <strong>Ask AI → Describe my taste</strong>.
          </p>
        ))}
      {editing && (
        <div style={{ marginTop: 6 }}>
          <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Overall, you like modern, colorful pieces from mid-level retailers…" />
          <div className="btnrow" style={{ marginTop: 4 }}>
            <button
              className="small primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await saveOverall(db, text).finally(() => setBusy(false));
                setEditing(false);
                onSaved();
              }}
            >
              Save
            </button>
            <button className="small" onClick={() => { setEditing(false); setText(overall?.profile ?? ''); }}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

function TypeProfiles({ profiles, onSaved }: { profiles: TasteProfile[]; onSaved: () => void }) {
  const [adding, setAdding] = useState(false);
  const [newType, setNewType] = useState('');
  return (
    <section className="panel">
      <strong>Taste by item type</strong>{' '}
      <span className="small muted">
        Your most common kinds of item (up to 4, each with at least 4 saved), grouped by what they are rather than by tag. The AI writes and refreshes these.
      </span>
      {profiles.length === 0 && <p className="small muted" style={{ margin: '6px 0 0' }}>None yet. Ask AI with "Describe my taste" to create them.</p>}
      {profiles.map((p) => <ProfileEditor key={p.item_type} itemType={p.item_type} profile={p} onSaved={onSaved} />)}
      <div className="small" style={{ marginTop: 8 }}>
        {adding ? (
          <span className="btnrow" style={{ marginTop: 0 }}>
            <input style={{ maxWidth: 220 }} value={newType} onChange={(e) => setNewType(e.target.value)} placeholder="Item type, e.g. rugs" />
            <button className="small" disabled={!newType.trim()} onClick={async () => { await saveProfile(db, newType, `When it comes to ${newType.trim()}, you like `); setAdding(false); setNewType(''); onSaved(); }}>Add</button>
            <button className="small" onClick={() => setAdding(false)}>Cancel</button>
          </span>
        ) : (
          <button className="link" onClick={() => setAdding(true)}>+ Add an item type yourself</button>
        )}
      </div>
    </section>
  );
}

function ProfileEditor({ itemType, profile, onSaved }: { itemType: string; profile: TasteProfile; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(profile.profile);
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(profile.profile), [profile.profile]);
  const save = async (value: string) => {
    setBusy(true);
    await saveProfile(db, itemType, value, profile.item_count).finally(() => setBusy(false));
    onSaved();
  };
  return (
    <div className="small" style={{ marginTop: 8 }}>
      <button className="link" onClick={() => setOpen((o) => !o)}>
        {open ? '▾' : '▸'} {itemType}
      </button>{' '}
      <span className="muted">
        ({profile.item_count ? `${profile.item_count} items, ` : ''}by {profile.updated_by === 'ai' ? 'AI' : 'you'}, {profile.updated_at.slice(0, 10)})
      </span>
      {open && (
        <div style={{ marginTop: 4 }}>
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="btnrow" style={{ marginTop: 4 }}>
            <button className="small primary" disabled={busy} onClick={() => save(text)}>Save</button>
            <button className="small danger" disabled={busy} onClick={() => { if (confirm(`Delete the "${itemType}" profile?`)) save(''); }}>Delete</button>
            <span className="muted">The AI keeps your wording and builds on it.</span>
          </div>
        </div>
      )}
    </div>
  );
}

function SuggestionCard({ s, tagIds, reload, reloadItems }: { s: Suggestion; tagIds: string[]; reload: () => Promise<void>; reloadItems: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [why, setWhy] = useState('');
  const [broken, setBroken] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [img, setImg] = useState(s.image_url);
  // fallback for suggestions saved without an image: look it up once and store it
  useEffect(() => {
    if (s.image_url || s.status !== 'new') return;
    let live = true;
    fetchMeta(db, s.url).then(async (m) => {
      if (!live || !m.image) return;
      setImg(m.image);
      await db.from('suggestions').update({ image_url: m.image }).eq('id', s.id);
    });
    return () => {
      live = false;
    };
  }, [s.id]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await reload();
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`card ${s.status !== 'new' ? 'muted-card' : ''}`}>
      <a className="thumb" href={s.url} target="_blank" rel="noopener noreferrer">
        {img && !broken ? <img src={img} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : <div className="noimg">No image</div>}
      </a>
      <div className="body">
        <a className="title" href={s.url} target="_blank" rel="noopener noreferrer">{s.title || s.url}</a>
        <div className="meta">{[s.retailer, formatPrice(s.price, s.currency)].filter(Boolean).join(' · ')}</div>
        {s.reason && <div className="small">{s.reason}</div>}
        {s.status === 'new' && !dismissing && (
          <div className="actions">
            <button className="small primary" disabled={busy} onClick={() => act(async () => { await keepSuggestion(db, { ...s, image_url: img }, tagIds); await reloadItems(); })}>Keep</button>
            <button className="small" disabled={busy} onClick={() => setDismissing(true)}>Dismiss</button>
          </div>
        )}
        {dismissing && (
          <form className="form" onSubmit={(e) => { e.preventDefault(); act(() => dismissSuggestion(db, s.id, why)); }} style={{ gap: 4 }}>
            <input autoFocus placeholder="Why? (optional, e.g. too modern)" value={why} onChange={(e) => setWhy(e.target.value)} />
            <div className="actions">
              <button className="small" disabled={busy}>Dismiss</button>
              <button type="button" className="small link" onClick={() => setDismissing(false)}>cancel</button>
            </div>
          </form>
        )}
        {s.status === 'kept' && <div className="small ok">Kept: now in your library{s.kept_item_id ? '' : ' (item since deleted)'}</div>}
        {s.status === 'dismissed' && (
          <div className="small muted">
            Dismissed{s.dismiss_reason ? `: ${s.dismiss_reason}` : ''} · <button className="link small" onClick={() => act(() => restoreSuggestion(db, s.id))}>undo</button>
          </div>
        )}
        {err && <div className="err small">{err}</div>}
      </div>
    </div>
  );
}
