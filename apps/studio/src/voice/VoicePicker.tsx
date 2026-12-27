/** Who speaks in the next cuts, and which of the narrators it is. Every voice can be heard before it is chosen. */
import type { Brief } from '@cut/core';
import { LoaderCircle, Play, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, url, type VoiceList } from '../api.ts';
import { setBrief } from '../project/brief.ts';
import { VOICES } from '../project/model.ts';
import { toastError, useUi } from '../state/ui.ts';
import { Button, cx } from '../ui/index.tsx';
import './voice.css';

const NOTE: Record<Brief['voice'], string> = {
  auto: 'A narrator where it helps the story, and only words on screen where the picture says it.', narration: 'A computer voice reads the script in every cut that has no voice of its own.', captions: 'No narrator. The words are on screen.',
  source: 'Only what people say in your footage.', voiceover: 'Your own recording.',
};
let known: Promise<VoiceList> | null = null;
/** Asked again after a failure, or once voices may have been installed. */
const voices = () => (known ??= api.voices().then((v) => { if (!v.engine) known = null; return v; }, (e) => { known = null; throw e; }));

export function VoicePicker({ id, value, narrator }: { id: string; value: Brief['voice']; narrator?: string }) {
  // A recording belongs to a cut, so it is made under that cut and cannot be promised for ones that do not exist yet.
  const options = (Object.keys(VOICES) as Brief['voice'][]).filter((v) => v !== 'voiceover' || value === 'voiceover');
  return (
    <div className="voice-picker">
      <select id={id} className="select" value={value} onChange={(e) => setBrief('Change voice', { voice: e.target.value as Brief['voice'] })}>{options.map((v) => <option key={v} value={v}>{VOICES[v]}</option>)}</select>
      <p className="quiet">{NOTE[value]}</p>
      {(value === 'auto' || value === 'narration') && <Narrators chosen={narrator} />}
      <p className="quiet">To speak yourself, make the cut first. Then press “Use your voice” under it.</p>
    </div>
  );
}

function Narrators({ chosen }: { chosen?: string }) {
  const [list, setList] = useState<VoiceList | null>(null), [failed, setFailed] = useState(false), [sound, setSound] = useState<{ id: string; ready: boolean } | null>(null), audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => { voices().then(setList, () => setFailed(true)); return () => { audio.current?.pause(); audio.current = null; }; }, []);
  const stop = () => { audio.current?.pause(); audio.current = null; setSound(null); };
  const hear = (id: string) => {
    if (sound?.id === id) { stop(); return; }
    audio.current?.pause();
    const a = new Audio(url.voiceSample(id)), mine = () => audio.current === a;
    audio.current = a;
    setSound({ id, ready: false });
    a.onplaying = () => { if (mine()) setSound({ id, ready: true }); };
    a.onended = () => { if (mine()) stop(); };
    a.play().catch(async (e) => {
      if (!mine()) return;
      stop();
      // The player only says that it failed. The server knows why.
      const why = await fetch(url.voiceSample(id)).then((r) => (r.ok ? null : r.json()), () => null) as { error?: string } | null;
      toastError(new Error(why?.error ?? (e instanceof Error ? e.message : String(e))), 'This voice could not be played.');
    });
  };
  if (failed) return <p className="quiet">The narrators could not be listed right now.</p>;
  if (!list) return <div className="skeleton" style={{ height: 120 }} aria-busy />;
  if (!list.engine) return <div className="voice-none"><p>No narrator is installed, so cuts are led by words on screen.</p><Button size="sm" onClick={() => useUi.getState().setSetupOpen(true)}>Get the voices in Setup</Button></div>;
  const on = list.voices.some((v) => v.id === chosen) ? chosen : list.voices[0]?.id;
  return (
    <div className="narrators" role="radiogroup" aria-label="Narrator">
      {list.voices.map((v) => {
        const here = sound?.id === v.id, Icon = !here ? Play : sound.ready ? Square : LoaderCircle;
        return (
          <div key={v.id} className={cx('narrator', on === v.id && 'on')}>
            <button type="button" className="narrator-play" aria-label={here ? `Stop ${v.label}` : `Hear ${v.label}`} title={here ? 'Stop' : 'Hear this voice'} onClick={() => hear(v.id)}><Icon size={13} className={cx(here && !sound.ready && 'spin')} fill={here && !sound.ready ? 'none' : 'currentColor'} /></button>
            <button type="button" role="radio" aria-checked={on === v.id} onClick={() => setBrief('Change narrator', { narrator: v.id })}><b>{v.label}</b><span>{v.style ?? v.lang}</span></button>
          </div>
        );
      })}
    </div>
  );
}
