import { useState } from 'react';
import type { DB } from '../db';

/** Email-code sign-in for the first device, email + password everywhere else. */
export function Login({ db, onDone }: { db: DB; onDone?: () => void }) {
  const [email, setEmail] = useState(() => localStorage.getItem('sl-email') ?? '');
  const [mode, setMode] = useState<'password' | 'code-send' | 'code-verify'>('password');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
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
            ? 'Wrong email or password. If you have not set a password yet, use "Email me a code".'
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
          else if (mode === 'code-send')
            run(async () => {
              const { error } = await db.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
              if (error) throw error;
              setMode('code-verify');
              setMsg({ text: 'Code sent. Check your email (and spam).' });
            });
          else
            run(async () => {
              const { error } = await db.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
              if (error) throw error;
              onDone?.();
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
        {mode === 'code-verify' && (
          <label>
            6-digit code from the email
            <input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
        )}
        <button className="primary" disabled={busy}>
          {busy ? <span className="spinner" /> : mode === 'password' ? 'Sign in' : mode === 'code-send' ? 'Email me a code' : 'Verify code'}
        </button>
        {msg && <p className={msg.err ? 'err small' : 'small'}>{msg.text}</p>}
        <p className="small muted">
          {mode === 'password' ? (
            <>
              First device, or no password yet?{' '}
              <button type="button" className="link" onClick={() => setMode('code-send')}>
                Email me a code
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
