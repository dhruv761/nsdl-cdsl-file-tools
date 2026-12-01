import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useAppState } from '../lib/appState';
import { Notice, Spinner } from '../components/ui';

export function LoginPage() {
  const { auth, refresh } = useAppState();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await api.postJson('/api/auth/login', { password }); setPassword(''); await refresh(); }
    catch (ex) { setErr(ex instanceof Error ? ex.message : 'Sign-in failed.'); }
    finally { setBusy(false); }
  };

  return (
    <main className="page" style={{ maxWidth: 440, paddingTop: 64 }}>
      <div className="card" style={{ padding: 28 }}>
        <img src="/prelisto-logo.png" alt="PreListo" style={{ height: 36, display: 'block', marginBottom: 18 }} />
        <h1 style={{ fontSize: 20, margin: '0 0 4px' }}>NSDL &amp; CDSL file tools</h1>
        <p className="muted small" style={{ marginTop: 0 }}>Sign in with the team password to continue.</p>
        {auth?.problem
          ? <Notice tone="warn" title="This deployment is not set up yet">{auth.problem}</Notice>
          : (
            <form onSubmit={submit}>
              <label className="field" style={{ marginTop: 16 }}>
                <span>Password</span>
                <input className="input" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              {err && <div style={{ marginTop: 12 }}><Notice tone="err" title={err} /></div>}
              <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: 18 }} disabled={!password || busy}>
                {busy ? <><Spinner /> Signing in…</> : 'Sign in'}
              </button>
            </form>
          )}
      </div>
    </main>
  );
}
