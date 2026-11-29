import { useState } from 'react';
import type { DB } from '../db';
import { APP_URL } from '../config';

/**
 * First sign-in: an emailed sign-in link (website only). Afterwards: email + password everywhere.
 * The free Supabase email service can't send codes without custom SMTP, so links are used.
 */
export function Login({ db, onDone, emailLink }: { db: DB; onDone?: () => void; emailLink: boolean }) {
  const [email, setEmail] = useState(() => localStorage.getItem('sl-email') ?? '');
  const [mode, setMode] = useState<'password' | 'link' | 'create'>('password');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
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
            : /limited to approved|database error saving new user/i.test(t)
              ? 'This email address is not approved for Shop Logger. Ask Leo to add it.'
              : /already registered/i.test(t)
                ? 'An account with this email already exists. Sign in with your password instead.'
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
          else if (mode === 'create')
            run(async () => {
              if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
              if (password !== password2) throw new Error("The passwords don't match.");
              const { data, error } = await db.auth.signUp({ email: email.trim(), password });
              if (error) throw error;
              if (!data.session)
                throw new Error('Account created but email confirmation is switched on in Supabase, and confirmation emails cannot be delivered. Ask Leo to turn off "Confirm email".');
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
        {(mode === 'password' || mode === 'create') && (
          <label>
            Password
            <input
              type="password"
              autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        )}
        {mode === 'create' && (
          <label>
            Repeat password
            <input type="password" autoComplete="new-password" required value={password2} onChange={(e) => setPassword2(e.target.value)} />
          </label>
        )}
        <button className="primary" disabled={busy}>
          {busy ? <span className="spinner" /> : mode === 'password' ? 'Sign in' : mode === 'create' ? 'Create account' : 'Email me a sign-in link'}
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
              New here?{' '}
              <button type="button" className="link" onClick={() => setMode('create')}>
                Create an account
              </button>
              {' · '}Forgot password?{' '}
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
