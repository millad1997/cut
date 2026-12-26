/** Films and longer pieces, played at the size they are made for, with their campaign stills. */
import type { Job, Project } from '@cut/core';
import { Download, Scissors } from 'lucide-react';
import { useRef, useState } from 'react';
import { url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { clock, dayTime } from '../lib/format.ts';
import { CutActions, revealFile } from '../project/CutActions.tsx';
import { ASPECTS, Checks, Direction, Files, type Aspect } from '../project/Facts.tsx';
import { cutSeconds, type Result } from '../project/model.ts';
import type { PhoneHandle } from '../project/Phone.tsx';
import { Post } from '../project/Post.tsx';
import { Screen } from '../project/Screen.tsx';
import { to } from '../router.ts';
import { cx, Segmented } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { groupStills, stillsOf } from './model.ts';
import './films.css';

export function Films({ project, films, jobs }: { project: Project; films: Result[]; jobs: Job[] }) {
  const [aspect, setAspect] = useState<Aspect>('direction'), stills = groupStills(stillsOf(project));
  if (!films.length && !stills.length) return null;
  const longer = films.some((f) => f.sequence.role === 'master');
  return (
    <section className="films" aria-labelledby="films-title">
      <header className="section-head">
        <h2 id="films-title">{longer ? 'Films and longer pieces' : 'Films'}</h2>
        {films.length > 0 && <Segmented size="sm" label="Show beside each film" value={aspect} onChange={setAspect} options={ASPECTS} />}
      </header>
      {films.length > 0 && <ul className="film-list">{films.toReversed().map((r) => <Film key={r.cut.id} project={project} r={r} aspect={aspect} jobs={jobs} />)}</ul>}
      {stills.length > 0 && (
        <section className="stills" aria-labelledby="stills-title">
          <h3 id="stills-title">Campaign stills</h3>
          <ul>{stills.map((g) => <li key={g.label}><h4>{g.label}</h4><ul>{g.shapes.map((s) => <Still key={s.sequence.id} project={project} {...s} />)}</ul></li>)}</ul>
        </section>
      )}
    </section>
  );
}

function Film({ project, r, aspect, jobs }: { project: Project; r: Result; aspect: Aspect; jobs: Job[] }) {
  const phone = useRef<PhoneHandle | null>(null), { cut, sequence, file } = r, shape = sequence.width / sequence.height;
  return (
    <li className={cx('film-row', shape < 1.05 && 'tall')} id={`cut-${cut.id}`} tabIndex={-1} style={{ '--shape': shape } as React.CSSProperties}>
      <Screen project={project} r={r} jobs={jobs} phone={phone} />
      <div className="film-side">
        <header className="film-head">
          <h3>{cut.name}</h3>
          <p><span className="mono">{clock(cutSeconds(sequence))}</span><span className="mono">{file ? `${file.width}×${file.height}` : `${sequence.width}×${sequence.height}`}</span><span>{dayTime(cut.createdAt)}</span></p>
        </header>
        <CutActions project={project} r={r} />
        <div className="cut-facts">
          {aspect === 'direction' && <Direction project={project} r={r} paid={cut.promise ? cut.promise.paidAtFrame * sequence.fps.den / sequence.fps.num : null} onPlay={(t) => { phone.current?.seek(t); phone.current?.play(); }} />}
          {aspect === 'post' && <Post project={project} cut={cut} />}
          {aspect === 'checks' && <Checks project={project} cut={cut} file={file} fps={sequence.fps.num / sequence.fps.den} onSeek={(t) => phone.current?.seek(t)} />}
          {aspect === 'files' && <Files project={project} r={r} onReveal={() => void revealFile(project.id, file!.id)} />}
        </div>
      </div>
    </li>
  );
}

/** Drawn from the project as it is now, so a still changed in the editor changes here and in the download. */
function Still({ project, sequence: s, frame, label }: { project: Project; sequence: Project['sequences'][string]; frame: number; label: string }) {
  const size = `${s.width}×${s.height}`, name = `${label}, ${size}`;
  return (
    <li className="still" style={{ '--shape': s.width / s.height } as React.CSSProperties}>
      <Picture src={url.still(project.id, s.id, frame, 540, contentHash(project, s.id))} alt={name} loading="lazy" fallback={<span className="still-none">This still could not be drawn.</span>} />
      <div>
        <span className="mono">{size}</span>
        <a className="btn plain icon sm" href={to.edit(project.id, s.id)} aria-label={`Open ${name} in the editor`} title="Open in editor"><Scissors size={13} /></a>
        <a className="btn plain icon sm" href={url.campaignStill(project.id, s.id)} download={`${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${s.width}x${s.height}.png`} aria-label={`Download ${name} as PNG`} title="Download PNG"><Download size={13} /></a>
      </div>
    </li>
  );
}
