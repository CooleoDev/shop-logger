import { useCallback, useEffect, useState } from 'react';
import { db } from '../db';
import { getOverall, listProfiles, saveOverall, saveProfile, type OverallProfile, type TasteProfile } from '../../../shared/suggest';

/** "My taste": the overall taste profile and the per-item-type profiles, readable and editable. */
export function TastePage() {
  const [profiles, setProfiles] = useState<TasteProfile[]>([]);
  const [overall, setOverall] = useState<OverallProfile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setErr(null);
    try {
      const [p, o] = await Promise.all([listProfiles(db), getOverall(db)]);
      setProfiles(p);
      setOverall(o);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  return (
    <div>
      <h1>My taste</h1>
      <p className="small muted">
        Your AI assistant writes these from your saved items and uses them to pick suggestions. Edit anything: the AI keeps your wording and only adds to it.
        To create or refresh them, use <strong>Ask AI → Describe my taste</strong> in the Library.
      </p>
      {err && <p className="banner err small">{err}</p>}
      {!loading && <OverallEditor overall={overall} onSaved={load} />}
      {!loading && <TypeProfiles profiles={profiles} onSaved={load} />}
    </div>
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

