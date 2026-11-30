// OAuth consent page: an AI assistant (Claude, Gemini, ...) asks to use the Shop Logger connector.
// Supabase Auth sends the user here with ?authorization_id=...; we show who is asking and approve or deny.
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import '../../shared/ui/styles.css';
import './app.css';
import { db } from './db';
import { Login } from '../../shared/ui/Login';

const authorizationId = new URLSearchParams(location.search).get('authorization_id');

function Consent() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [details, setDetails] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session || !authorizationId) return;
    db.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error }) => {
      if (error) return setError(error.message);
      if (data && !('authorization_id' in data) && (data as any).redirect_url) {
        location.href = (data as any).redirect_url; // already approved earlier
        return;
      }
      setDetails(data);
    });
  }, [session?.user.id]);

  const decide = async (approve: boolean) => {
    if (!authorizationId) return;
    setBusy(true);
    const fn = approve ? db.auth.oauth.approveAuthorization : db.auth.oauth.denyAuthorization;
    const { data, error } = await fn.call(db.auth.oauth, authorizationId, { skipBrowserRedirect: true });
    if (error) {
      setError(error.message);
      setBusy(false);
      return;
    }
    location.href = (data as any).redirect_url;
  };

  if (!authorizationId) return <Box><p className="err">This page is opened by an AI assistant when you connect it to Shop Logger. The link is missing its request ID.</p></Box>;
  if (session === undefined) return <Box><span className="spinner" /></Box>;
  if (!session)
    return (
      <Box>
        <p>An AI assistant wants to connect to your Shop Logger. Sign in first.</p>
        <Login db={db} emailLink />
      </Box>
    );
  if (error) return <Box><p className="err">{error}</p></Box>;
  if (!details) return <Box><span className="spinner" /></Box>;

  const client = details.client?.name || 'An AI assistant';
  return (
    <Box>
      <h1>Connect {client} to Shop Logger?</h1>
      <p>
        <strong>{client}</strong> will be able to read your saved items, tags, notes, product details and images, and add
        suggestions to your Shop Logger. It acts as <strong>{session.user.email}</strong> and sees only your items.
      </p>
      <table className="simple small" style={{ margin: '8px 0 12px' }}>
        <tbody>
          <tr><td className="muted">Returns to</td><td style={{ wordBreak: 'break-all' }}>{details.redirect_uri}</td></tr>
          {details.scope && <tr><td className="muted">Permissions</td><td>{details.scope}</td></tr>}
        </tbody>
      </table>
      <p className="banner warn small">
        Signed in to Shop Logger as <strong>{session.user.email}</strong>.{' '}
        <button className="link" onClick={() => db.auth.signOut({ scope: 'local' })}>Not you? Switch account</button>
      </p>
      <div className="btnrow">
        <button className="primary" disabled={busy} onClick={() => decide(true)}>Approve as {session.user.email}</button>
        <button disabled={busy} onClick={() => decide(false)}>Deny</button>
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>Only approve if you just started connecting an assistant yourself.</p>
    </Box>
  );
}

const Box = ({ children }: { children: React.ReactNode }) => (
  <div className="page narrow"><div className="login">{children}</div></div>
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Consent />
  </StrictMode>,
);
