import type { Asset, Job, Project, SiteSummary } from '@cut/core';
import { ArrowRight, AudioLines, BookOpen, Camera, Captions, Ellipsis, ExternalLink, FileSearch, FolderOpen, Image as ImageIcon, Play, SquarePen, Trash2, X } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { api, ApiFailure, url } from '../api.ts';
import { BrowseDialog } from '../browse/BrowseDialog.tsx';
import { checkAddress } from '../lib/address.ts';
import { sortPicked } from '../lib/files.ts';
import { bytes, clock, day, hostOf, plural } from '../lib/format.ts';
import { addMaterial, useUploads } from '../state/intake.ts';
import { useJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, cx, IconButton, Menu, ProgressBar } from '../ui/index.tsx';
import { canBeDemo, isDemoSite, setDemo, useDemoSites } from './demo.tsx';
import { assetFacts, importedAssets, isIdeasJob } from './model.ts';
import { Picture } from '../ui/Picture.tsx';
import { SplitName } from '../ui/SplitName.tsx';
import { removeAsset, removeSite, whyKeepAsset, whyKeepSite } from './remove.ts';
import { SourceViewer } from './SourceViewer.tsx';

export function SourcePanel({ project, jobs }: { project: Project; jobs: Job[] }) {
  const assets = importedAssets(project).sort((a, b) => Number(b.offline) - Number(a.offline));
  const uploads = useUploads((s) => s.uploads).filter((u) => u.projectId === project.id);
  const opening = jobs.filter((j) => j.kind === 'site' && !isIdeasJob(j));
  // Files that were handed over but are not listed yet, so the panel never looks empty while they are on their way.
  const adding = assets.length ? [] : jobs.filter((j) => j.kind === 'media' && !j.input.only);
  const preparing = jobs.some((j) => (j.kind === 'media' || j.kind === 'proxy') && !isIdeasJob(j));
  const [viewing, setViewing] = useState<{ asset: Asset; at: number } | null>(null);
  const missing = assets.filter((a) => a.offline).length, replaced = assets.filter((a) => a.changed && !a.offline).length;

  return (
    <aside className="rail" aria-label="Source">
      <section className="source web">
        <h2>Website</h2>
        {project.sites.map((s) => <Site key={s.url} project={project} site={s} busy={jobs.some((j) => j.kind === 'recapture' || j.kind === 'site')} />)}
        {opening.map((j) => <div key={j.id} className="source-busy"><span className="clamp-1">{j.title}</span><ProgressBar value={j.progress} label={j.title} color="var(--web)" /></div>)}
        <AddSite project={project} first={!project.sites.length && !opening.length} />
      </section>
      <section className="source film">
        <h2>Footage{assets.length > 0 && <span className="mono">{assets.length}</span>}</h2>
        {missing > 0 && <p className="source-missing">{plural(missing, 'file')} moved or renamed. Finished videos still play; new ones need {missing === 1 ? 'it' : 'them'} back.</p>}
        {replaced > 0 && <p className="source-missing">{replaced === 1 ? 'A file was' : `${replaced} files were`} replaced by another version under the same name. Your cuts still show the old one. Choose which to use before you export.</p>}
        {assets.length > 0 && <ul className="clips">{assets.map((a) => <ClipRow key={a.id} project={project} asset={a} preparing={preparing} onView={() => setViewing({ asset: a, at: 0 })} />)}</ul>}
        {uploads.map((u) => (
          <div key={u.id} className="source-busy">
            <span className="clamp-1">Copying {u.label}</span><span className="mono quiet">{bytes(u.sent)} of {bytes(u.total)}</span><IconButton label={`Stop copying ${u.label}`} size="sm" onClick={u.cancel}><X size={14} /></IconButton>
            <ProgressBar value={u.total ? u.sent / u.total : null} label={`Copying ${u.label}`} color="var(--film)" />
          </div>
        ))}
        {adding.map((j) => <div key={j.id} className="source-busy"><span className="clamp-1">{j.title}</span><ProgressBar value={j.state === 'queued' ? 0 : j.progress} label={j.title} color="var(--film)" /></div>)}
        <AddFootage project={project} first={!assets.length && !uploads.length && !adding.length} />
      </section>
      {viewing && <SourceViewer project={project} asset={viewing.asset} at={viewing.at} onClose={() => setViewing(null)} />}
    </aside>
  );
}

const CAPTURE_STATE = { ok: '', stale: 'The page changed', 'missing-anchor': 'Something filmed here is gone', 'claim-changed': 'The wording changed', failed: 'Could not be filmed' } as const;

function Site({ project, site, busy }: { project: Project; site: SiteSummary; busy: boolean }) {
  const shots = Object.values(project.captures).filter((c) => hostOf(c.url) === hostOf(site.url));
  const changed = shots.filter((c) => c.status !== 'ok');
  const unseen = site.claims.filter((c) => !c.verified), demo = isDemoSite(useDemoSites(project.id), site.url);
  const remove = async () => {
    const keep = whyKeepSite(project, site.url), name = site.productName || hostOf(site.url);
    if (keep) { toast(`${name} was not removed.`, 'warn', { detail: keep }); return; }
    // Undo brings the site back, and not the permission to change it.
    if (demo && !(await setDemo(project.id, site.url, false, false))) return;
    if (useProject.getState().edit(`Remove ${name}`, (d) => removeSite(d, site.url))) toast(`Removed ${name}.`, 'info', { action: { label: 'Undo', run: () => void useProject.getState().undo() } });
  };
  const again = async () => { try { useJobs.getState().put(await api.recapture(project.id)); } catch (e) { toastError(e, 'The site was not filmed again.'); } };
  return (
    <article className="site">
      <header>
        <div><h3>{site.productName || site.title || hostOf(site.url)}</h3><a href={site.url} target="_blank" rel="noreferrer noopener" className="quiet">{hostOf(site.url)}<ExternalLink size={11} aria-label="opens in a new tab" /></a></div>
        <Menu label="More for this website" size="sm" className="icon" trigger={<Ellipsis size={16} />} items={[{ label: 'Film it again', icon: <Camera size={14} />, disabled: busy, run: () => void again() },
          ...(canBeDemo(site.url) ? [demo ? { label: 'Only read this site', icon: <BookOpen size={14} />, run: () => void setDemo(project.id, site.url, false) } : { label: 'This is a demo CUT may change', icon: <SquarePen size={14} />, run: () => void setDemo(project.id, site.url, true) }] : []),
          { label: 'Remove from project', icon: <Trash2 size={14} />, danger: true, rule: true, disabled: busy, run: () => void remove() }]} />
      </header>
      {(site.promise || site.description) && <p className="site-promise">{site.promise || site.description}</p>}
      {shots.length > 0 && (
        <ul className="shots">
          {shots.slice(0, 8).map((c) => (
            <li key={c.id} className={cx(c.status !== 'ok' && 'changed')} title={[c.name, CAPTURE_STATE[c.status], ...c.issues].filter(Boolean).join('. ')}>
              {c.frames[0] ? <Picture src={url.file(project.id, c.frames.at(-1)!.file)} alt={c.name} loading="lazy" /> : <span className="shot-none" />}
              <span className="mono">{clock(c.durationSec)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="site-facts">{[plural(shots.length, 'shot'), plural(site.pages.length, 'page'), !site.interactive && 'nothing to click, so CUT works from its words and layout', `opened ${day(site.capturedAt)}`].filter(Boolean).join(', ')}</p>
      {demo && <p className="site-facts">A demo CUT may change. Its buttons save for real.</p>}
      {changed.length > 0 && <p className="source-missing">{plural(changed.length, 'shot')} no longer {changed.length === 1 ? 'matches' : 'match'} the site. <button type="button" className="link" disabled={busy} onClick={() => void again()}>Film again</button></p>}
      {unseen.length > 0 && (
        <details className="claims"><summary>{plural(unseen.length, 'claim')} CUT has not seen happen</summary><ul>{unseen.map((c) => <li key={c.text}>“{c.text}”</li>)}</ul><p>Cuts only repeat these as the site’s own words.</p></details>
      )}
    </article>
  );
}

function ClipRow({ project, asset, preparing, onView }: { project: Project; asset: Asset; preparing: boolean; onView(): void }) {
  const [finding, setFinding] = useState(false);
  const subtitles = useRef<HTMLInputElement>(null);
  const transcript = asset.transcriptId ? project.transcripts[asset.transcriptId] : undefined;
  const ready = asset.kind === 'image' || !!(asset.derived.proxy ?? asset.derived.waveform);
  const replaced = !!asset.changed && !asset.offline;
  const state = asset.offline ? 'Missing' : replaced ? 'Replaced on disk' : !ready ? (preparing ? 'Getting ready' : 'Not prepared yet') : transcript ? plural(transcript.words.length, 'word') : asset.meta.unheard ? 'Not listened to' : '';
  const left = (asset.meta.skipped as string[] | undefined) ?? [];
  const picture = !asset.offline && (asset.kind === 'video' ? url.assetFrame(project.id, asset.id, Math.min(1, (asset.video?.durationSec ?? 0) / 4), 160) : asset.kind === 'image' ? url.original(project.id, asset.id) : null);
  const blank = asset.kind === 'audio' ? <AudioLines size={16} aria-hidden /> : <ImageIcon size={16} aria-hidden />;
  const importWords = async (file: File) => {
    const format = file.name.split('.').pop()?.toLowerCase();
    if (format !== 'srt' && format !== 'vtt' && format !== 'txt' && format !== 'json') { toast('CUT reads SRT, VTT, TXT and JSON transcripts.', 'warn'); return; }
    try {
      const { problems } = await api.transcript(project.id, asset.transcriptId ?? asset.id, { import: { format, text: await file.text() } });
      await useProject.getState().refresh();
      toast(`Added the transcript to ${asset.name}.`, problems?.length ? 'warn' : 'ok', { detail: problems?.join(' ') || undefined, ms: problems?.length ? 12_000 : undefined });
    } catch (e) { toastError(e, 'The transcript was not added.'); }
  };
  const listen = async () => { try { useJobs.getState().put(await api.listen(project.id, asset.id)); } catch (e) { toastError(e, 'CUT did not listen to it again.'); } };
  const remove = () => {
    const keep = whyKeepAsset(project, asset.id);
    if (keep) { toast(`${asset.name} was not removed.`, 'warn', { detail: keep }); return; }
    if (useProject.getState().edit(`Remove ${asset.name}`, (d) => removeAsset(d, asset.id))) toast(`Removed ${asset.name}.`, 'info', { detail: 'The file itself is untouched.', action: { label: 'Undo', run: () => void useProject.getState().undo() } });
  };
  const relink = async (path: string, accept = false) => {
    setFinding(false);
    try { await api.relink(project.id, asset.id, path, accept); await useProject.getState().refresh(); toast(`${asset.name} is linked again.`, 'ok'); }
    catch (e) {
      if (e instanceof ApiFailure && e.data.canAccept) toast(e.message, 'warn', { detail: e.hint, ms: 0, action: { label: 'Use it anyway', run: () => void relink(path, true) } });
      else toastError(e, 'The file was not linked.');
    }
  };
  return (
    <li className={cx('clip', asset.offline && 'missing', replaced && 'replaced')}>
      <button type="button" className="clip-main" onClick={onView} disabled={asset.offline} aria-label={`Play ${asset.name}`}>
        <span className="clip-thumb">{picture ? <Picture src={picture} alt="" loading="lazy" fallback={blank} /> : blank}{asset.kind !== 'image' && !asset.offline && <Play className="clip-play" size={14} fill="currentColor" aria-hidden />}</span>
        <span className="clip-text"><SplitName name={asset.name} title={`${asset.name}\n${asset.file.path}`} /><span className="mono">{assetFacts(asset)}</span>{(state || asset.testAsset) && <span className="clip-state">{[state, asset.testAsset && 'generated test clip'].filter(Boolean).join(', ')}</span>}</span>
      </button>
      {asset.offline && <Button size="sm" onClick={() => setFinding(true)}><FileSearch size={13} />Find it</Button>}
      {replaced && <Button size="sm" title="Cuts keep their times, so check that they still line up" onClick={() => void relink(asset.file.path, true)}>Use new version</Button>}
      {left.length > 0 && !asset.offline && !replaced && <Button size="sm" disabled={preparing} title={left.join('\n')} onClick={() => void listen()}>{asset.meta.unheard ? 'Listen again' : 'Study again'}</Button>}
      <Menu label={`More for ${asset.name}`} size="sm" className="icon clip-more" trigger={<Ellipsis size={16} />} items={[
        ...(asset.kind !== 'image' ? [{ label: transcript ? 'Replace transcript…' : 'Add a transcript…', icon: <Captions size={14} />, note: 'SRT, VTT', run: () => subtitles.current?.click() }] : []),
        { label: replaced ? 'Find the old version…' : 'Use another file…', icon: <FileSearch size={14} />, run: () => setFinding(true) },
        { label: 'Remove from project', icon: <Trash2 size={14} />, danger: true, rule: true, run: remove },
      ]} />
      <input ref={subtitles} type="file" hidden accept=".srt,.vtt,.txt,.json" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importWords(f); }} />
      {finding && <BrowseDialog single title={`Find ${asset.name}`} hint={asset.offline ? `It was at ${asset.file.path}` : replaced ? 'Choose the file as it was before it was replaced.' : 'Choose the same recording in another place.'} onClose={() => setFinding(false)} onChoose={([p]) => void relink(p)} />}
    </li>
  );
}

function AddSite({ project, first }: { project: Project; first: boolean }) {
  const [open, setOpen] = useState(first), [text, setText] = useState(''), [problem, setProblem] = useState('');
  const id = useId();
  if (!open && !first) return <Button tone="plain" size="sm" className="source-add" onClick={() => setOpen(true)}>Add another page or site</Button>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const a = checkAddress(text);
    if (!a.ok) { setProblem(a.problem); return; }
    setText(''); setOpen(false);
    void addMaterial(project.id, { url: a.url });
  };
  return (
    <form className="add-site" onSubmit={submit} noValidate>
      <label className="sr-only" htmlFor={id}>Website address</label>
      <input id={id} className="input" type="text" inputMode="url" spellCheck={false} autoCapitalize="none" placeholder="Paste an address" autoFocus={!first} value={text} aria-invalid={!!problem || undefined} onChange={(e) => { setText(e.target.value); setProblem(''); }} />
      <IconButton label="Open this website" type="submit" tone="web"><ArrowRight size={16} /></IconButton>
      {problem && <p role="alert">{problem}</p>}
    </form>
  );
}

function AddFootage({ project, first }: { project: Project; first: boolean }) {
  const files = useRef<HTMLInputElement>(null);
  const [browsing, setBrowsing] = useState(false);
  return (
    <div className={cx('add-footage', first && 'first')}>
      {first && <p>Drop files anywhere on this page.</p>}
      <Button size="sm" onClick={() => setBrowsing(true)}><FolderOpen size={14} />Browse</Button>
      <Button size="sm" tone="plain" onClick={() => files.current?.click()}>Copy files in</Button>
      <input ref={files} type="file" hidden multiple accept="video/*,audio/*,image/*,.mkv,.mts,.m2ts,.mxf" onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (list.length) void addMaterial(project.id, { picked: sortPicked(list) }); }} />
      {browsing && <BrowseDialog title="Choose footage on this computer" onClose={() => setBrowsing(false)} onChoose={(paths) => { setBrowsing(false); void addMaterial(project.id, { paths }); }} />}
    </div>
  );
}
