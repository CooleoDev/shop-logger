import { useState } from 'react';
import type { DB } from '../db';
import { APP_URL } from '../config';

/**
 * First sign-in: an emailed sign-in link (website only). Afterwards: email + password everywhere.
 * The free Supabase email service can't send codes without custom SMTP, so links are used.
 */
export function Login({ db, onDone, emailLink }: { db: DB; onDone?: () => void; emailLink: boolean }) {
  const [email, setEmail] = useState(() => localStorage.getItem('sl-email') ?? '');
  const [mode, setMode] = useState<'password' | 'link'>('password');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      localStorage.setItem('sl-email', email.trim());
      await fn();
    } catch (e: any) {
      const t = String(e?.message ?? e);
      setMsg({
        err: true,
        text: /rate limit|too many/i.test(t)
          ? 'Email limit reached (2 per hour). Wait, or sign in with a password if you have set one.'
          : /invalid login/i.test(t)
            ? emailLink
              ? 'Wrong email or password. If you have not set a password yet, use "Email me a sign-in link".'
              : 'Wrong email or password. Set a password on the Shop Logger website first (Settings).'
            : /sign-ups are closed|database error saving new user/i.test(t)
              ? 'This Shop Logger already has an account. Use that email address.'
              : t,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <h2>Sign in to Shop Logger</h2>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (mode === 'password')
            run(async () => {
              const { error } = await db.auth.signInWithPassword({ email: email.trim(), password });
              if (error) throw error;
              onDone?.();
            });
          else
            run(async () => {
              const { error } = await db.auth.signInWithOtp({
                email: email.trim(),
                options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname },
              });
              if (error) throw error;
              setMsg({ text: 'Email sent. Open it on this device and click the sign-in link (check spam too).' });
            });
        }}
      >
        <label>
          Email
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {mode === 'password' && (
          <label>
            Password
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        )}
        <button className="primary" disabled={busy}>
          {busy ? <span className="spinner" /> : mode === 'password' ? 'Sign in' : 'Email me a sign-in link'}
        </button>
        {msg && <p className={msg.err ? 'err small' : 'small'}>{msg.text}</p>}
        <p className="small muted">
          {!emailLink ? (
            <>
              No password yet? Sign in on the <a href={APP_URL} target="_blank" rel="noopener">Shop Logger website</a>, then set one under
              Settings.
            </>
          ) : mode === 'password' ? (
            <>
              First time, or no password yet?{' '}
              <button type="button" className="link" onClick={() => setMode('link')}>
                Email me a sign-in link
              </button>
            </>
          ) : (
            <>
              Already set a password?{' '}
              <button type="button" className="link" onClick={() => setMode('password')}>
                Use password
              </button>
            </>
          )}
        </p>
      </form>
    </div>
  );
}
