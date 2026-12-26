import type { Job, Platform, Project, Quality } from '@cut/core';
import { addFromBench, addOwn, clashes, linesIn, longform, nextBest, nudgeSelect, resetSelect, setEdge, setStatus, STRONG, strengthWord, swapSelect, type Select, type SelectList } from '@cut/footage/long/model.ts';
import { Check, ChevronDown, Keyboard, ListRestart, Play, RefreshCw, Replace, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { clock, clockTenths, plural } from '../lib/format.ts';
import { PLATFORM_NAME } from '../project/model.ts';
import { QualityPicker, saveQuality, savedQuality } from '../project/quality.tsx';
import { isActive, useJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, cx, Field, IconButton, Popover } from '../ui/index.tsx';
import { longApi } from './api.ts';
import { Player } from './Longform.tsx';
import { Made } from './Made.tsx';
import { Overview, Thumb, Trim } from './Overview.tsx';
import { change, inOrder, lengthOf, player, stepSelect, transcriptOf, useLong } from './state.ts';
import { EdgeWords, Words } from './Words.tsx';

export function Selects({ project, assetId, jobs }: { project: Project; assetId: string; jobs: Job[] }) {
  const list = longform(project).selects, all = useMemo(() => inOrder(project), [project.settings.longform]), here = useMemo(() => all.filter((s) => s.assetId === assetId), [all, assetId]), currentId = useLong((s) => s.current), current = all.find((s) => s.id === currentId) ?? null;
  const t = transcriptOf(project, assetId), asset = project.assets[assetId], master = Object.values(longform(project).masters).find((m) => m.assetId === assetId);
  const aside = useMemo(() => list?.aside.filter((a) => a.assetId === assetId), [list?.aside, assetId]);
  const choose = (id: string) => { const s = all.find((x) => x.id === id); if (!s) return; useLong.getState().set({ current: id, ...(s.assetId !== assetId && { assetId: s.assetId }) }); if (s.assetId === assetId) player.seek(s.t0); };
  useEffect(() => { if (!current && here[0]) useLong.getState().set({ current: here[0].id }); }, [here, current]);
  useKeys(project, choose);
  const edge = (e: 'in' | 'out', sec: number) => { if (current) change(`Move the ${e === 'in' ? 'start' : 'end'} of a select`, (d) => setEdge(d, current.id, e, sec)); };

  if (!t) return <div className="lf-none"><div className="empty"><h3>Nothing is said in “{asset.name}”.</h3><p>Selects are found by what people say. Clips without talk can be made into short cuts on the project page.</p></div></div>;
  return (
    <div className={cx('lf-selects', !list && 'first')}>
      <Overview project={project} assetId={assetId} seconds={lengthOf(asset)} transcript={t} selects={here} current={currentId} chapters={master?.chapters} aside={list?.aside} onSelect={choose} />
      <div className="lf-columns">
        <section className="lf-list" aria-label="Selects">
          <Request project={project} list={list} />
          {list && <Why list={list} />}
          {all.length > 0 && <ol>{all.map((s, i) => <Row key={s.id} project={project} s={s} n={i + 1} list={list!} on={s.id === currentId} onOpen={() => choose(s.id)} />)}</ol>}
          {list && list.bench.length > 0 && <Bench list={list} />}
          {list && list.aside.length > 0 && <Aside list={list} />}
        </section>
        <section className="lf-stage" aria-label="The passage">
          <Player project={project} assetId={assetId} />
          {current && current.assetId === assetId && <Detail project={project} s={current} list={list!} edge={edge} />}
          {!list && <p className="quiet lf-tip">Play the recording, or ask for selects on the left. CUT has already listened to all {clock(lengthOf(asset))}, so the answer comes at once.</p>}
        </section>
        <Words transcript={t} selects={here} current={current?.assetId === assetId ? current : null} aside={aside} onEdge={current ? edge : undefined} onPick={(q) => { let id = ''; if (change('Choose a passage', (d) => { id = addOwn(d, assetId, q.t0, q.t1).id; }) && id) useLong.getState().set({ current: id }); }} />
      </div>
      <Batch project={project} list={list} jobs={jobs} />
    </div>
  );
}

// ───────────── asking ─────────────

const LENGTHS: { label: string; value: [number, number] }[] = [{ label: '15 to 30 s', value: [15, 30] }, { label: '25 to 60 s', value: [25, 60] }, { label: '45 to 90 s', value: [45, 90] }];
function Request({ project, list }: { project: Project; list: SelectList | null }) {
  const was = list?.request, [count, setCount] = useState(was?.count ?? 5), [length, setLength] = useState<[number, number]>(was?.targetSec ?? [25, 60]), [exclude, setExclude] = useState((was?.exclude ?? project.brief.exclude).join(', ')), [busy, setBusy] = useState(false), [open, setOpen] = useState(!list);
  const own = !LENGTHS.some((l) => l.value[0] === length[0] && l.value[1] === length[1]);
  const find = async () => {
    setBusy(true);
    try {
      const { tookMs } = await longApi.selects(project.id, { count, targetSec: length, exclude: exclude.split(/[\n,]/).map((s) => s.trim()).filter(Boolean), avoid: was?.avoid ?? [], assetIds: [] });
      await useProject.getState().refresh(); setOpen(false);
      const first = longform(useProject.getState().payload!.project).selects?.items[0]; if (first) useLong.getState().set({ current: first.id, assetId: first.assetId });
      toast(`Found in ${(tookMs / 1000).toFixed(1)} seconds, from what CUT already heard.`, 'ok');
    } catch (e) { toastError(e, 'No selects were found.'); } finally { setBusy(false); }
  };
  return (
    <form className={cx('lf-ask', open && 'open')} onSubmit={(e) => { e.preventDefault(); void find(); }}>
      <header><h2>{list ? plural(list.items.filter((s) => s.status !== 'rejected').length, 'select') : 'Find selects'}</h2>{list && <Button size="sm" tone="plain" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{was!.count} of {was!.targetSec[0]} to {was!.targetSec[1]} s<ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : undefined }} /></Button>}</header>
      {open && <>
        <div className="lf-ask-row">
          <Field label="How many">{(id) => <input id={id} className="input mono" type="number" min={1} max={24} value={count} onChange={(e) => setCount(Math.max(1, Math.min(24, Number(e.target.value) || 1)))} />}</Field>
          <div className="field"><span className="field-label">How long</span><div className="platforms" role="group" aria-label="How long">{LENGTHS.map((l) => <button key={l.label} type="button" aria-pressed={l.value[0] === length[0] && l.value[1] === length[1]} onClick={() => setLength(l.value)}>{l.label}</button>)}</div></div>
        </div>
        <div className="lf-own"><label>From <input className="input mono" type="number" min={5} max={600} value={length[0]} onChange={(e) => setLength([Math.max(5, Number(e.target.value) || 5), length[1]])} /></label><label>to <input className="input mono" type="number" min={6} max={900} value={length[1]} onChange={(e) => setLength([length[0], Math.max(6, Number(e.target.value) || 6)])} /></label><span className="quiet">seconds{own ? '' : ', or type your own'}</span></div>
        <Field label="Stay away from" hint="Topics or names, separated by commas. Found by the words people use, so check what was left out.">{(id) => <input id={id} className="input" value={exclude} placeholder="money, divorce, Anna" onChange={(e) => setExclude(e.target.value)} />}</Field>
        <div className="lf-ask-foot"><Button type="submit" tone="film" busy={busy} disabled={length[1] <= length[0]}>{list ? 'Find again' : `Find ${plural(count, 'select')}`}</Button>{list && list.items.some((s) => s.status === 'approved') && <span className="quiet">Approved ones stay.</span>}</div>
      </>}
    </form>
  );
}
function Why({ list }: { list: SelectList }) {
  const short = list.strong < list.request.count;
  return <div className={cx('lf-why', short && 'short')}>{list.note.map((n, i) => <p key={i}>{n}</p>)}</div>;
}

// ───────────── the list ─────────────

const length = (s: Pick<Select, 't0' | 't1'>) => `${Math.round(s.t1 - s.t0)} s`;
function Row({ project, s, n, list, on, onOpen }: { project: Project; s: Select; n: number; list: SelectList; on: boolean; onOpen(): void }) {
  const ref = useRef<HTMLLIElement>(null), hits = clashes(list.items, s);
  // Only the list scrolls to it: on a phone, where the list is part of the page, nothing moves by itself.
  useEffect(() => { const el = ref.current, box = el?.closest('.lf-list'); if (!on || !el || !box || box.scrollHeight <= box.clientHeight + 4) return; const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(); if (r.top < b.top) box.scrollTop -= b.top - r.top + 8; else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8; }, [on]);
  return (
    <li ref={ref} className={cx('lf-row', s.status, on && 'on')}>
      <button type="button" className="lf-row-open" aria-current={on || undefined} onClick={onOpen}>
        <span className="lf-thumb"><Thumb project={project} assetId={s.assetId} sec={s.found[0] + 1.2} /><b className="mono">{n}</b></span>
        <span className="lf-row-text"><strong>{s.title}</strong><small className="mono">{clock(s.t0)} to {clock(s.t1)}, {length(s)}</small>
          <small className={cx('lf-strength', s.strength < STRONG && 'weak')}><i style={{ '--v': s.strength } as React.CSSProperties} aria-hidden /><span>{strengthWord(s.strength)}{s.cutIds.length > 0 && `, ${plural(s.cutIds.length, 'cut')} made`}</span></small>
          {hits[0] && <small className="lf-clash">{hits[0].seconds > 0.5 ? `Shares ${Math.round(hits[0].seconds)} s with “${hits[0].with.title}”` : `Close to “${hits[0].with.title}”`}</small>}</span>
      </button>
      <span className="lf-row-do">
        {s.status !== 'rejected' ? <><IconButton size="sm" label={s.status === 'approved' ? 'Take the approval back (A)' : 'Approve (A)'} aria-pressed={s.status === 'approved'} onClick={() => approve(s)}><Check size={14} /></IconButton><IconButton size="sm" label="Turn down (X)" onClick={() => turnDown(s)}><X size={14} /></IconButton></> : <IconButton size="sm" label="Bring back" onClick={() => change('Bring a select back', (d) => setStatus(d, s.id, 'proposed'))}><ListRestart size={14} /></IconButton>}
      </span>
    </li>
  );
}
const approve = (s: Select) => change(s.status === 'approved' ? 'Take an approval back' : 'Approve a select', (d) => setStatus(d, s.id, s.status === 'approved' ? 'proposed' : 'approved'));
const turnDown = (s: Select) => change('Turn a select down', (d) => setStatus(d, s.id, s.status === 'rejected' ? 'proposed' : 'rejected'));
function swap(p: Project, s: Select): void {
  const list = longform(p).selects;
  if (!list || !nextBest(list, s.id)) { toast('There is nothing else to swap in.', 'warn', { detail: 'Every other passage was turned down, is too thin, or uses the same seconds.' }); return; }
  let id = '', title = '';
  if (change('Swap a select', (d) => { const n = swapSelect(d, s.id); id = n.id; title = n.title; }) && id) { useLong.getState().set({ current: id }); toast(`Swapped for “${title}”`, 'info', { action: { label: 'Undo', run: () => void useProject.getState().undo() } }); }
}

function Bench({ list }: { list: SelectList }) {
  const left = list.bench.filter((s) => s.status !== 'rejected');
  if (!left.length) return null;
  return (
    <details className="lf-more" open={list.strong < list.request.count}>
      <summary>Next best, {left.length}</summary>
      <ul>{left.slice(0, 12).map((s) => <li key={s.id}><button type="button" onClick={() => { useLong.getState().set({ assetId: s.assetId }); player.play(s.t0, s.t1); }} title="Play it"><Play size={12} /><span><strong>{s.title}</strong><small className="mono">{clock(s.t0)}, {length(s)}</small>{s.cautions[0] && <small>{s.cautions[0]}</small>}</span></button><Button size="sm" onClick={() => { if (change('Add a select', (d) => addFromBench(d, s.id))) useLong.getState().set({ current: s.id }); }}>Add</Button></li>)}</ul>
      {left.length > 12 && <p className="quiet">And {left.length - 12} more, offered one by one when you swap.</p>}
    </details>
  );

}
function Aside({ list }: { list: SelectList }) {
  const own = list.aside.filter((a) => a.kind !== 'thin'), thin = list.aside.length - own.length;
  return (
    <details className="lf-more">
      <summary>Left out, {list.aside.length}</summary>
      <ul>{own.map((a) => <li key={`${a.assetId}${a.t0}`}><button type="button" onClick={() => { useLong.getState().set({ assetId: a.assetId }); player.play(a.t0, a.t1); }} title="Play it"><Play size={12} /><span><strong>“{a.quote.length > 110 ? `${a.quote.slice(0, 108)}…` : a.quote}”</strong><small className="mono">{clock(a.t0)} to {clock(a.t1)}</small><small>{a.why}</small></span></button><Button size="sm" title="Take this passage after all" onClick={() => { let id = ''; if (change('Use a passage that was left out', (d) => { id = addOwn(d, a.assetId, a.t0, a.t1, a.why).id; }) && id) useLong.getState().set({ current: id, assetId: a.assetId }); }}>Use it</Button></li>)}</ul>
      {thin > 0 && <p className="quiet">{plural(thin, 'more exchange')} {thin === 1 ? 'is' : 'are'} a greeting, a date, or too short to stand alone.</p>}
    </details>
  );
}

// ───────────── one select ─────────────

function Detail({ project, s, list, edge }: { project: Project; s: Select; list: SelectList; edge(e: 'in' | 'out', sec: number): void }) {
  const t = transcriptOf(project, s.assetId)!, moved = Math.abs(s.t0 - s.found[0]) > 0.02 || Math.abs(s.t1 - s.found[1]) > 0.02, hits = clashes(list.items, s), nudge = (e: 'in' | 'out', by: 'word' | 'sentence', dir: 1 | -1) => () => nudged(s.id, e, by, dir);
  return (
    <article className="lf-detail" aria-label={s.title}>
      <Trim project={project} select={s} seconds={lengthOf(project.assets[s.assetId])} transcript={t} onEdge={edge} />
      <div className="lf-ends">
        {(['in', 'out'] as const).map((e) => (
          <div key={e} className="lf-end"><header><span>{e === 'in' ? 'Starts' : 'Ends'}</span><b className="mono">{clockTenths(e === 'in' ? s.t0 : s.t1)}</b>
            <span className="lf-nudges"><button type="button" title={`A sentence earlier (${e === 'in' ? 'Shift+[' : 'Shift+,'})`} aria-label={`${e === 'in' ? 'Start' : 'End'} a sentence earlier`} onClick={nudge(e, 'sentence', -1)}>«</button><button type="button" title={`A word earlier (${e === 'in' ? '[' : ','})`} aria-label={`${e === 'in' ? 'Start' : 'End'} a word earlier`} onClick={nudge(e, 'word', -1)}>‹</button><button type="button" title={`A word later (${e === 'in' ? ']' : '.'})`} aria-label={`${e === 'in' ? 'Start' : 'End'} a word later`} onClick={nudge(e, 'word', 1)}>›</button><button type="button" title={`A sentence later (${e === 'in' ? 'Shift+]' : 'Shift+.'})`} aria-label={`${e === 'in' ? 'Start' : 'End'} a sentence later`} onClick={nudge(e, 'sentence', 1)}>»</button></span></header>
            <EdgeWords transcript={t} select={s} edge={e} /></div>
        ))}
      </div>
      <div className="lf-detail-do">
        <Button onClick={() => player.play(s.t0, s.t1)}><Play size={14} />Play it<kbd>Space</kbd></Button>
        <Button tone={s.status === 'approved' ? undefined : 'light'} aria-pressed={s.status === 'approved' ? true : undefined} onClick={() => approve(s)}><Check size={14} />{s.status === 'approved' ? 'Approved' : 'Approve'}<kbd>A</kbd></Button>
        <Button onClick={() => turnDown(s)}><X size={14} />{s.status === 'rejected' ? 'Bring back' : 'Turn down'}<kbd>X</kbd></Button>
        <Button onClick={() => swap(project, s)}><Replace size={14} />Swap<kbd>S</kbd></Button>
        {moved && <Button tone="plain" onClick={() => change('Reset a select', (d) => resetSelect(d, s.id))}><RefreshCw size={13} />Ends as found</Button>}
        <Keys />
      </div>
      <div className="lf-reasons">
        <div><h3>Why it stands alone</h3><ul>{s.why.map((w) => <li key={w}>{w}</li>)}</ul></div>
        {(s.cautions.length > 0 || hits.length > 0) && <div className="caution"><h3>Check first</h3><ul>{s.cautions.map((w) => <li key={w}>{w}</li>)}{hits.map((h) => <li key={h.with.id}>{h.seconds > 0.5 ? `It shares ${Math.round(h.seconds)} seconds with “${h.with.title}”.` : `It is about the same thing as “${h.with.title}”, so the two clips would feel alike.`}</li>)}</ul></div>}
      </div>
      <Made project={project} select={s} />
      <span className="sr-only" role="status">{linesIn(t, s.t0, s.t1).length} sentences, {length(s)}</span>
    </article>
  );
}
function nudged(id: string, edge: 'in' | 'out', by: 'word' | 'sentence', dir: 1 | -1): void {
  if (!change(`Move the ${edge === 'in' ? 'start' : 'end'} of a select`, (d) => nudgeSelect(d, id, edge, by, dir))) return;
  const s = longform(useProject.getState().payload!.project).selects?.items.find((x) => x.id === id);
  // What was just changed is what one wants to hear: the first words, or the last ones.
  if (s) { if (edge === 'in') player.play(s.t0, Math.min(s.t1, s.t0 + 1.6)); else player.play(Math.max(s.t0, s.t1 - 1.6), s.t1); }
}

const KEYS: [string, string][] = [['Space', 'Play the select, or stop'], ['J  K', 'Next, previous'], ['A', 'Approve'], ['X', 'Turn down'], ['S', 'Swap for the next best'], ['[  ]', 'Start one word earlier, later'], [',  .', 'End one word earlier, later'], ['Shift', 'With these: a whole sentence'], ['Enter', 'Play from the start of the select'], ['Left  Right', 'Back or on by 2 seconds'], ['M', 'Make cuts from the approved ones']];
function Keys() {
  const ref = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false);
  return <><Button ref={ref} tone="plain" className="lf-keys" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Keyboard size={15} />Keys</Button>{open && <Popover anchor={ref} label="Keys" align="end" onClose={() => setOpen(false)}><dl className="lf-keylist">{KEYS.map(([k, d]) => <div key={k}><dt>{k.split('  ').map((x) => <kbd key={x}>{x}</kbd>)}</dt><dd>{d}</dd></div>)}</dl></Popover>}</>;
}
function useKeys(project: Project, choose: (id: string) => void): void {
  const now = useRef({ project, choose }); now.current = { project, choose };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest?.('input, textarea, select, dialog, [popover]')) return;
      const p = now.current.project, s = inOrder(p).find((x) => x.id === useLong.getState().current), k = e.key.toLowerCase(), go = (d: 1 | -1) => { const n = stepSelect(p, d); if (n) now.current.choose(n.id); };
      const run = (f: () => void) => { e.preventDefault(); f(); };
      if (k === ' ' ) { if (el.closest?.('button, a, summary') && el !== document.body && !el.closest('.lf-row')) return; return run(() => { if (useLong.getState().playing) player.pause(); else if (s && player.time >= s.t0 - 0.05 && player.time < s.t1 - 0.15) player.play(player.time, s.t1); else if (s) player.play(s.t0, s.t1); else player.toggle(); }); }
      if (k === 'j' || (k === 'arrowdown' && !el.closest?.('.lf-words'))) return run(() => go(1));
      if (k === 'k' || (k === 'arrowup' && !el.closest?.('.lf-words'))) return run(() => go(-1));
      if (k === 'arrowleft' || k === 'arrowright') { if (el.closest?.('[role="radiogroup"], video')) return; return run(() => player.seek(player.time + (k === 'arrowleft' ? -2 : 2))); }
      if (k === 'm') return run(() => document.querySelector<HTMLButtonElement>('.lf-batch .btn.film')?.click());
      if (!s) return;
      if (k === 'a') return run(() => { approve(s); if (s.status !== 'approved') go(1); });
      if (k === 'x') return run(() => { const n = stepSelect(p, 1); turnDown(s); if (n && n.id !== s.id) now.current.choose(n.id); });
      if (k === 's') return run(() => swap(p, s));
      if (k === 'enter' && !el.closest?.('button, a, summary')) return run(() => player.play(s.t0));
      const by = e.shiftKey ? 'sentence' : 'word';
      if (e.code === 'BracketLeft') return run(() => nudged(s.id, 'in', by, -1));
      if (e.code === 'BracketRight') return run(() => nudged(s.id, 'in', by, 1));
      if (e.code === 'Comma') return run(() => nudged(s.id, 'out', by, -1));
      if (e.code === 'Period') return run(() => nudged(s.id, 'out', by, 1));
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
}

// ───────────── making them ─────────────

function Batch({ project, list, jobs }: { project: Project; list: SelectList | null; jobs: Job[] }) {
  const [platforms, setPlatforms] = useState<Platform[]>(['tiktok']), [quality, setQuality] = useState<Quality>(savedQuality), [busy, setBusy] = useState(false), approved = list?.items.filter((s) => s.status === 'approved') ?? [], fresh = approved.filter((s) => !s.cutIds.length), pick = fresh.length ? fresh : approved, n = pick.length * platforms.length, running = jobs.filter((j) => j.input.task === 'shorts' && isActive(j)).length;
  const make = async () => { setBusy(true); try { useJobs.getState().put(await longApi.shorts(project.id, { selectIds: pick.map((s) => s.id), platforms, quality })); toast(`Making ${plural(n, 'cut')}. You can go on choosing.`, 'ok'); } catch (e) { toastError(e, 'The cuts were not started.'); } finally { setBusy(false); } };
  if (!list) return null;
  return (
    <footer className="lf-batch">
      <p>{approved.length ? <><b>{plural(approved.length, 'select')} approved</b>{fresh.length < approved.length && <span className="quiet">, {fresh.length ? `${fresh.length} not made yet` : 'all made once'}</span>}</> : <span className="quiet">Approve the ones you want, then make them all at once.</span>}</p>
      <div className="platforms" role="group" aria-label="Platforms">{(['tiktok', 'reels', 'shorts'] as const).map((p) => <button key={p} type="button" aria-pressed={platforms.includes(p)} onClick={() => setPlatforms((x) => (x.includes(p) ? (x.length > 1 ? x.filter((y) => y !== p) : x) : [...x, p]))}>{PLATFORM_NAME[p]}</button>)}</div>
      <QualityPicker value={quality} onChange={(q) => { saveQuality(q); setQuality(q); }} />
      <Button tone="film" busy={busy} disabled={!pick.length} onClick={() => void make()}>{pick.length ? `Make ${plural(n, 'cut')}` : 'Make cuts'}</Button>
      {running > 0 && <span className="quiet">{plural(running, 'batch', 'batches')} on the way</span>}
    </footer>
  );
}
