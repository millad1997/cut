import { useCallback, useEffect, useState } from 'react';
import { ReplayIcon, Mark } from './icons.tsx';
import { loadManifest, loadSession } from './load.ts';
import { Player } from './player.ts';
import { Theatre } from './Theatre.tsx';

export function App() {
  const [player, setPlayer] = useState<Player | null>(null), [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(() => {
    let left = false;
    setFailed(null); setPlayer(null);
    void (async () => {
      try {
        const m = await loadManifest(), s = await loadSession(m);
        if (left) return;
        document.title = `${m.title} · CUT Live`;
        setPlayer(new Player(m, s));
      } catch (e) { if (!left) setFailed(e instanceof Error ? e.message : String(e)); }
    })();
    return () => { left = true; };
  }, []);
  useEffect(load, [load]);

  if (failed) return <Message title="This film cannot be shown" text={failed} action={<button type="button" className="btn light" onClick={load}><ReplayIcon />Try again</button>} />;
  if (!player) return <Message loading title="Loading the film" />;
  return <Theatre player={player} onReload={load} />;
}

export function Message({ title, text, action, loading = false }: { title: string; text?: string; action?: React.ReactNode; loading?: boolean }) {
  return (
    <main className="message" role={loading ? 'status' : 'alert'}>
      <Mark size={28} />
      <h1>{title}</h1>
      {loading && <span className="pass" aria-hidden><i /></span>}
      {text && <p>{text}</p>}
      {action}
    </main>
  );
}
