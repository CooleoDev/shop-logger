import { useEffect, useMemo, useState } from 'react';
import { db } from '../db';
import type { Item, Tag } from '../../../shared/db';
import { CLAUDE_PROMPT, NO_RESULTS_TEMPLATES, TEMPLATES, createRequest, fillTemplate } from '../../../shared/suggest';

/** Creates a suggestion request for the user's own AI assistant to pick up through the connector. */
export function AskAI({ tags, initialTagIds, itemCount, checked, onClose, onCreated }: {
  tags: Tag[]; initialTagIds: string[]; itemCount: number; checked: Item[]; onClose: () => void; onCreated: () => void;
}) {
  const [tagIds, setTagIds] = useState<string[]>(initialTagIds);
  const [scope, setScope] = useState<'tags' | 'checked'>(checked.length ? 'checked' : 'tags');
  const useChecked = scope === 'checked' && checked.length > 0;
  const [template, setTemplate] = useState(checked.length >= 2 ? 'compare' : 'similar');
  const [n, setN] = useState(8);
  const [budget, setBudget] = useState('');
  const [exclude, setExclude] = useState('');
  const [text, setText] = useState('');
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [copied, setCopied] = useState(false);

  const names = useMemo(() => tagIds.map((id) => tags.find((t) => t.id === id)?.name).filter(Boolean) as string[], [tagIds, tags]);
  useEffect(() => {
    if (!edited) setText(fillTemplate(TEMPLATES.find((t) => t.id === template)!.text, n, names, useChecked ? checked.length : 0));
  }, [template, n, names.join('|'), edited, useChecked]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  const sorted = [...tags].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-label="Ask AI for suggestions" style={{ width: 'min(620px, 100%)' }}>
        <div className="btnrow" style={{ marginTop: 0, justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Ask AI for suggestions</h2>
          <button onClick={onClose}>Close</button>
        </div>

        {done ? (
          <div className="panel" style={{ marginTop: 12 }}>
            <h3 className="ok">Request saved</h3>
            <p>Now ask your AI assistant (with the Sideboard connector on) to process it:</p>
            <code className="block">{CLAUDE_PROMPT}</code>
            <div className="btnrow">
              <button
                className="primary"
                onClick={async () => {
                  await navigator.clipboard.writeText(CLAUDE_PROMPT).catch(() => {});
                  setCopied(true);
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
              <a href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">Open Claude ↗</a>
              <a href="#/suggestions" onClick={onClose}>Go to Suggestions</a>
            </div>
            <p className="small muted" style={{ marginTop: 8 }}>Results appear on the Suggestions page as they are found.</p>
          </div>
        ) : (
          <form
            className="form"
            style={{ marginTop: 12 }}
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setErr(null);
              try {
                const b = parseFloat(budget.replace(/[^\d.]/g, ''));
                await createRequest(db, {
                  tag_ids: tagIds,
                  item_ids: useChecked ? checked.map((i) => i.id) : [],
                  template,
                  request_text: text.trim(),
                  max_results: n,
                  budget_max: isFinite(b) ? b : null,
                  exclude_retailers: exclude.trim(),
                });
                setDone(true);
                onCreated();
              } catch (x: any) {
                setErr(String(x?.message ?? x));
              } finally {
                setBusy(false);
              }
            }}
          >
            {checked.length > 0 && (
              <div className="small">
                <label style={{ display: 'inline', fontWeight: 'normal' }}>
                  <input type="radio" style={{ width: 'auto' }} checked={useChecked} onChange={() => { setScope('checked'); setEdited(false); }} /> The {checked.length} checked item{checked.length > 1 ? 's' : ''}
                </label>{'  '}
                <label style={{ display: 'inline', fontWeight: 'normal', marginLeft: 12 }}>
                  <input type="radio" style={{ width: 'auto' }} checked={!useChecked} onChange={() => { setScope('tags'); setEdited(false); }} /> All items with the tags below
                </label>
                {useChecked && <div className="muted" style={{ marginTop: 4 }}>{checked.slice(0, 6).map((i) => i.title || i.retailer || 'Untitled').join(' · ')}{checked.length > 6 ? ` · +${checked.length - 6} more` : ''}</div>}
              </div>
            )}
            {!useChecked && <div>
              <div className="small muted" style={{ marginBottom: 4 }}>
                Based on items tagged (all of): {names.length ? '' : <em>no tag selected, uses all items ({itemCount})</em>}
              </div>
              <div className="tagbar" style={{ marginBottom: 0 }}>
                {sorted.map((t) => (
                  <button
                    type="button"
                    key={t.id}
                    className={`chip ${tagIds.includes(t.id) ? 'chip-on' : ''}`}
                    onClick={() => setTagIds((x) => (x.includes(t.id) ? x.filter((i) => i !== t.id) : [...x, t.id]))}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>}
            <label>
              What you want
              <select value={template} onChange={(e) => { setTemplate(e.target.value); setEdited(false); }}>
                {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
            <label>
              Request (edit freely)
              <textarea rows={4} required value={text} onChange={(e) => { setText(e.target.value); setEdited(true); }} />
            </label>
            {!NO_RESULTS_TEMPLATES.includes(template) && <div className="row">
              <label style={{ width: 110 }}>
                How many
                <input type="number" min={1} max={25} value={n} onChange={(e) => setN(Math.max(1, Math.min(25, Number(e.target.value) || 1)))} />
              </label>
              <label style={{ width: 140 }}>
                Max price (optional)
                <input inputMode="decimal" placeholder="e.g. 300" value={budget} onChange={(e) => setBudget(e.target.value)} />
              </label>
              <label className="grow">
                Avoid retailers (optional)
                <input placeholder="e.g. Wayfair, Amazon" value={exclude} onChange={(e) => setExclude(e.target.value)} />
              </label>
            </div>}
            <div className="btnrow">
              <button className="primary" disabled={busy || !text.trim()}>{busy ? <span className="spinner" /> : 'Save request'}</button>
              {edited && <button type="button" className="link" onClick={() => setEdited(false)}>reset to template text</button>}
              {err && <span className="err small">{err}</span>}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
