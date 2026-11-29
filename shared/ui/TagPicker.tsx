import { useMemo, useRef, useState } from 'react';
import type { Tag } from '../db';

interface Props {
  allTags: Tag[];
  selected: string[]; // tag names (new names allowed)
  onChange: (names: string[]) => void;
  autoFocus?: boolean;
}

/** Spec C3: type to filter, Enter creates a new tag, multiple tags, 5 recent tags as chips. */
export function TagPicker({ allTags, selected, onChange, autoFocus }: Props) {
  const [text, setText] = useState('');
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const lowerSel = new Set(selected.map((s) => s.toLowerCase()));

  const recent = useMemo(
    () =>
      [...allTags]
        .sort((a, b) => b.last_used_at.localeCompare(a.last_used_at))
        .filter((t) => !lowerSel.has(t.name.toLowerCase()))
        .slice(0, 5),
    [allTags, selected],
  );

  const q = text.trim().toLowerCase();
  const matches = q
    ? allTags
        .filter((t) => !lowerSel.has(t.name.toLowerCase()) && t.name.toLowerCase().includes(q))
        .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
        .slice(0, 8)
    : [];
  const exact = allTags.some((t) => t.name.toLowerCase() === q) || lowerSel.has(q);
  const options: { label: string; name: string; isNew: boolean }[] = [
    ...matches.map((t) => ({ label: t.name, name: t.name, isNew: false })),
    ...(q && !exact ? [{ label: `Create "${text.trim()}"`, name: text.trim().replace(/\s+/g, ' '), isNew: true }] : []),
  ];

  const add = (name: string) => {
    if (!name || lowerSel.has(name.toLowerCase())) return;
    onChange([...selected, name]);
    setText('');
    setHi(0);
    inputRef.current?.focus();
  };
  const remove = (name: string) => onChange(selected.filter((s) => s !== name));

  return (
    <div className="tagpicker">
      <div className="tp-box" onClick={() => inputRef.current?.focus()}>
        {selected.map((s) => (
          <span key={s} className="chip chip-on">
            {s}
            <button type="button" aria-label={`Remove ${s}`} onClick={() => remove(s)}>
              ×
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          value={text}
          placeholder={selected.length ? '' : 'Type a tag…'}
          onChange={(e) => {
            setText(e.target.value);
            setHi(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || (e.key === ',' && q)) {
              if (!q) return; // let Enter submit the form when the box is empty
              e.preventDefault();
              const opt = options[hi] ?? options[0];
              if (opt) add(opt.name);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setHi((h) => Math.min(h + 1, options.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHi((h) => Math.max(h - 1, 0));
            } else if (e.key === 'Backspace' && !text && selected.length) {
              remove(selected[selected.length - 1]);
            } else if (e.key === 'Escape') {
              setText('');
            }
          }}
        />
      </div>
      {options.length > 0 && (
        <ul className="tp-menu" role="listbox">
          {options.map((o, i) => (
            <li
              key={o.label}
              role="option"
              aria-selected={i === hi}
              className={i === hi ? 'hi' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                add(o.name);
              }}
            >
              {o.isNew ? <em>{o.label}</em> : o.label}
            </li>
          ))}
        </ul>
      )}
      {!q && recent.length > 0 && (
        <div className="tp-recent">
          <span className="muted">Recent:</span>
          {recent.map((t) => (
            <button type="button" key={t.id} className="chip" onClick={() => add(t.name)}>
              + {t.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
