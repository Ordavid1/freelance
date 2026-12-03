'use client';
import { useEffect, useState } from 'react';
import { useViewer } from './viewer-context';
import styles from './connected-apps.module.css';

type App = { id: string; name: string; connectedAt: number; lastUsedAt: number };
const day = (time: number) => new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(time));

// The AI assistants this account has connected to the MCP server (src/lib/oauth). Nothing is shown while the feature is off:
// the list endpoint then answers 404, and a signed-out visitor never calls it.
export function ConnectedApps() {
  const viewer = useViewer();
  const [apps, setApps] = useState<App[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (viewer.status !== 'signed-in') return;
    let active = true;
    fetch('/api/oauth/grants', { cache: 'no-store' })
      .then(async response => (response.ok ? response.json() : null))
      .then(data => { if (active && data && Array.isArray(data.apps)) setApps(data.apps); })
      .catch(() => {});
    return () => { active = false; };
  }, [viewer.status]);

  async function disconnect(app: App) {
    setBusy(app.id); setError('');
    try {
      const response = await fetch(`/api/oauth/grants/${encodeURIComponent(app.id)}`, { method: 'DELETE' });
      if (!response.ok) throw new Error();
      setApps(current => (current ?? []).filter(item => item.id !== app.id));
    } catch { setError('לא הצלחנו לנתק את האפליקציה. נסו שוב.'); }
    finally { setBusy(''); }
  }

  if (apps === null) return null;
  return <section className={styles.panel} aria-labelledby="connected-apps-title">
    <h2 id="connected-apps-title">אפליקציות מחוברות</h2>
    <p>עוזרים שחיברתם לחשבון לקריאת מידע מ־Freelance Place. ניתוק עוצר את הגישה מיד.</p>
    {apps.length === 0 ? <p>אין כרגע אפליקציות מחוברות.</p> : <ul className={styles.list}>
      {apps.map(app => <li key={app.id} className={styles.item}>
        <span className={styles.name}>{app.name || 'אפליקציה ללא שם'}<small className={styles.meta}>חובר ב־{day(app.connectedAt)} · פעילות אחרונה {day(app.lastUsedAt)}</small></span>
        <button type="button" className={styles.disconnect} disabled={busy === app.id} aria-label={`ניתוק ${app.name || 'האפליקציה'}`} onClick={() => void disconnect(app)}>{busy === app.id ? 'מנתקים…' : 'ניתוק'}</button>
      </li>)}
    </ul>}
    {error && <p className={styles.error} role="alert">{error}</p>}
  </section>;
}
