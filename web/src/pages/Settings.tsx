import { useEffect, useState } from 'react';
import type { AppData } from '../main';
import { db } from '../db';
import { APP_VERSION } from '../../../shared/config';
import { updateItem } from '../../../shared/db';

const LIMIT = 1024 ** 3; // Supabase Free: 1 GB file storage

export function SettingsPage({ data, email }: { data: AppData; email: string }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwMsg, setPwMsg] = useState<{ t: string; err?: boolean } | null>(null);
  const [usage, setUsage] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const loadUsage = () => db.rpc('storage_usage').then((r) => setUsage(r.error ? null : Number(r.data)));
  useEffect(() => {
    loadUsage();
  }, []);

  const rejectedSnaps = data.items.filter((i) => i.status === 'rejected' && i.snapshot_path);
  const pct = usage == null ? 0 : usage / LIMIT;

  return (
    <div className="narrow">
      <h1>Settings</h1>

      <section className="panel">
        <h2>Account</h2>
        <p>Signed in as <strong>{email}</strong></p>
        <button onClick={() => db.auth.signOut({ scope: 'local' })}>Sign out on this device</button>
      </section>

      <section className="panel">
        <h2>Password</h2>
        <p className="small muted">Set a password so other devices can sign in without an emailed link.</p>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (pw.length < 8) return setPwMsg({ t: 'Use at least 8 characters.', err: true });
            if (pw !== pw2) return setPwMsg({ t: "The passwords don't match.", err: true });
            const { error } = await db.auth.updateUser({ password: pw });
            setPwMsg(error ? { t: error.message, err: true } : { t: 'Password set. Use it to sign in on other devices.' });
            if (!error) { setPw(''); setPw2(''); }
          }}
        >
          <input type="password" autoComplete="new-password" placeholder="New password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <input type="password" autoComplete="new-password" placeholder="Repeat password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          <button className="primary">Set password</button>
          {pwMsg && <p className={pwMsg.err ? 'err small' : 'ok small'}>{pwMsg.t}</p>}
        </form>
      </section>

      <section className="panel">
        <h2>Storage</h2>
        {usage == null ? (
          <p className="muted small">Usage unavailable.</p>
        ) : (
          <>
            <div className={`meter ${pct >= 0.8 ? 'warn' : ''}`}><div style={{ width: `${Math.min(100, pct * 100)}%` }} /></div>
            <p className="small">
              {(usage / 1024 ** 2).toFixed(1)} MB of 1,024 MB used ({(pct * 100).toFixed(1)}%) for images and snapshots.
            </p>
            {pct >= 0.8 && <p className="banner warn small">Storage is over 80% full. Delete snapshots you no longer need.</p>}
          </>
        )}
        <div className="btnrow">
          <button
            disabled={!rejectedSnaps.length || busy}
            onClick={async () => {
              if (!confirm(`Delete the page snapshots of ${rejectedSnaps.length} Rejected item(s)? The items stay.`)) return;
              setBusy(true);
              try {
                await db.storage.from('media').remove(rejectedSnaps.map((i) => i.snapshot_path!));
                for (const i of rejectedSnaps) await updateItem(db, i.id, { snapshot_path: null });
                await data.reload();
                await loadUsage();
              } finally {
                setBusy(false);
              }
            }}
          >
            Delete snapshots of Rejected items ({rejectedSnaps.length})
          </button>
          {busy && <span className="spinner" />}
        </div>
      </section>

      <section className="panel">
        <h2>Chrome extension</h2>
        <p className="small"><a href="shop-logger-extension.zip" download>Download the extension (.zip)</a>. Install steps are on the <a href="#/help">Help</a> page.</p>
        <p className="small muted">Web app version {APP_VERSION}</p>
      </section>
    </div>
  );
}
