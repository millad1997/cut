import type { Brief, Job, MakeRequest, Platform, Project, Quality } from '@cut/core';
import { ChevronDown } from 'lucide-react';
import { useRef, useState } from 'react';
import { api } from '../api.ts';
import { plural } from '../lib/format.ts';
import { FilmStarter } from '../films/FilmStarter.tsx';
import { LongformStarter } from '../films/LongformStarter.tsx';
import { isFilm } from '../films/model.ts';
import { LooksHost } from '../looks/index.tsx';
import { to } from '../router.ts';
import { useJobs } from '../state/jobs.ts';
import { useLongform } from '../state/longform.ts';
import { useProject } from '../state/project.ts';
import { sendsWords, useWriter } from '../state/writer.ts';
import { toastError } from '../state/ui.ts';
import { Button, Checkbox, cx, Field, Popover, Segmented } from '../ui/index.tsx';
import { Audience, Cleanup, Goal, Language, Length, Look, lookLabel, Market, setBrief, TextField, Topic, Voice } from './BriefFields.tsx';
import { countPicks, type Picks } from './Ideas.tsx';
import { QualityPicker, saveQuality, savedQuality } from './quality.tsx';
import { DOWNLOADS, researchOn, SENDS } from './ResearchPanel.tsx';
import { wordsSent, WhatIsSent } from './WhatIsSent.tsx';
import { ALL_PLATFORMS, chipValue, isIdeasJob, isUsable, PLATFORM_NAME, studios, type ChipField } from './model.ts';

export { QualityPicker, savedQuality };
const listOf = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

export function MakeBar({ project, jobs, picks, onClear }: { project: Project; jobs: Job[]; picks: Picks; onClear(): void }) {
  const [quality, setQuality] = useState<Quality>(savedQuality);
  const [busy, setBusy] = useState(false);
  const [refining, setRefining] = useState(false), [longer, setLonger] = useState<'film' | 'piece' | null>(null);
  const longform = useLongform((s) => s.ready);
  const { brief } = project, kinds = studios(project);
  const usable = isUsable(project), picked = countPicks(picks);
  const reading = jobs.some((j) => (j.kind === 'site' || j.kind === 'media') && !isIdeasJob(j));
  const making = jobs.some((j) => j.kind === 'make');
  // The button works as soon as one source is ready. What it would leave out has to be said before it is pressed.
  const late = [!kinds.web && jobs.some((j) => j.kind === 'site' && !isIdeasJob(j)) && 'the website', !kinds.film && jobs.some((j) => j.kind === 'media' && !isIdeasJob(j)) && 'your footage'].find(Boolean);
  const platforms = brief.platforms, hasCuts = project.cuts.some((cut) => { const sequence = project.sequences[cut.sequenceId]; return sequence && !isFilm({ cut, sequence }); });

  const send = async (request: MakeRequest) => {
    setBusy(true);
    try { useJobs.getState().put(await api.make(project.id, request)); onClear(); }
    catch (e) { toastError(e, 'CUT could not start.'); }
    finally { setBusy(false); }
  };
  // Every ticked pair of idea and platform is exactly what gets made, in one run, so the results stand side by side.
  const make = () => send(picked
    ? { platforms, quality, pairs: Object.entries(picks).flatMap(([ideaId, p]) => p.map((platform) => ({ ideaId, platform }))) }
    : { platforms, count: platforms.length, quality });
  const togglePlatform = (p: Platform) => {
    const next = platforms.includes(p) ? platforms.filter((x) => x !== p) : ALL_PLATFORMS.filter((x) => x === p || platforms.includes(x));
    if (next.length) setBrief('Change platforms', { platforms: next });
  };

  // Making without ticks takes a different story for each platform, so it cannot make more cuts than there are stories.
  const stories = project.ideas.filter((i) => i.status !== 'rejected').length, few = usable && stories > 0 && stories < platforms.length;
  const what = picked ? 'Exactly the ideas and platforms you ticked below.'
    : few ? `${stories === 1 ? 'One story' : `${stories} stories`} held up in your source, so this makes ${plural(stories, 'cut')}. Tick platforms on ${stories === 1 ? 'it' : 'them'} below to make more.`
    : !usable ? (reading ? 'Ready as soon as CUT has opened your source.' : 'Add a website or footage first.')
      : `${platforms.length === 1 ? `A ${PLATFORM_NAME[platforms[0]]}` : `A ${listOf(platforms.map((p) => PLATFORM_NAME[p]))}`}${platforms.length > 1 ? ', each from a different story' : ''}.`;
  return (
    <section className={cx('make', kinds.web && 'has-web', kinds.film && 'has-film')} aria-label="Make cuts">
      <div className="make-row">
        <button type="button" className="make-button" disabled={!usable || busy || !platforms.length} onClick={() => void make()} aria-describedby="make-what">
          {picked ? `Make ${plural(picked, 'cut')}` : hasCuts ? 'Make more cuts' : 'Make my cuts'}
        </button>
        <div className="make-what">
          <p id="make-what">{what}{making && usable && ' These join the queue.'}</p>
          {usable && !picked && late && <p className="make-late">CUT is still reading {late}. Cuts you make now use only {late === 'the website' ? 'your footage' : 'the website'}.</p>}
          {usable && <WhatLeaves project={project} />}
          <div className="make-options">
            {picked > 0 ? <Button onClick={onClear}>Clear the ticks</Button> : <div className="platforms" role="group" aria-label="Platforms">{ALL_PLATFORMS.map((p) => <button key={p} type="button" aria-pressed={platforms.includes(p)} disabled={platforms.length === 1 && platforms[0] === p} onClick={() => togglePlatform(p)}>{PLATFORM_NAME[p]}</button>)}</div>}
            <QualityPicker value={quality} onChange={(q) => { saveQuality(q); setQuality(q); }} />
          </div>
        </div>
        {(kinds.web || (kinds.film && longform)) && <div className="longer">
          {kinds.web && <button type="button" className="film-button" aria-expanded={longer === 'film'} onClick={() => setLonger((l) => (l === 'film' ? null : 'film'))}><strong>Make a film</strong><span>Launch film, teaser, loop or stills</span></button>}
          {kinds.film && longform && <button type="button" className="film-button" aria-expanded={longer === 'piece'} onClick={() => setLonger((l) => (l === 'piece' ? null : 'piece'))}><strong>Make a longer piece</strong><span>One story from your recordings</span></button>}
          {kinds.film && longform && <a className="film-button" href={to.long(project.id)} style={{ textDecoration: 'none' }}><strong>Long recordings</strong><span>Selects, full version, angles</span></a>}
        </div>}
      </div>
      {longer === 'film' && kinds.web && <FilmStarter project={project} onStarted={() => setLonger(null)} />}
      {longer === 'piece' && <LongformStarter project={project} onStarted={() => setLonger(null)} />}
      <Chips project={project} open={refining} onOpen={() => setRefining((o) => !o)} />
      {refining && <Refinements project={project} />}
      <LooksHost project={project} />
    </section>
  );
}

const CHIPS: { field: ChipField; label: string }[] = [
  { field: 'audience', label: 'For' }, { field: 'topic', label: 'About' }, { field: 'language', label: 'In' }, { field: 'market', label: 'Market' },
  { field: 'goal', label: 'Goal' }, { field: 'targetSec', label: 'Length' }, { field: 'voice', label: 'Voice' }, { field: 'look', label: 'Look' },
];
const TITLE: Record<ChipField, string> = { audience: 'Who is it for?', topic: 'What is it about?', language: 'Language', market: 'Country or market', goal: 'What should it do?', targetSec: 'How long?', voice: 'Who speaks?', look: 'Look' };

function editorFor(f: ChipField, b: Brief, id: string, autoFocus?: boolean) {
  switch (f) {
    case 'audience': return <Audience id={id} value={b.audience} autoFocus={autoFocus} />;
    case 'topic': return <Topic id={id} value={b.topic} autoFocus={autoFocus} />;
    case 'language': return <Language id={id} value={b.language} />;
    case 'market': return <Market id={id} value={b.market} autoFocus={autoFocus} />;
    case 'goal': return <Goal id={id} value={b.goal} />;
    case 'targetSec': return <Length value={b.targetSec} />;
    case 'voice': return <Voice id={id} value={b.voice} />;
    case 'look': return <Look value={b.look} />;
  }
}

/** What CUT is assuming, one click from being changed. Nothing here has to be filled in. */
function Chips({ project, open, onOpen }: { project: Project; open: boolean; onOpen(): void }) {
  const b = project.brief;
  const guessed = CHIPS.some((c) => b.assumed.includes(c.field));
  return (
    <div className="chips">
      {CHIPS.map(({ field, label }) => <Chip key={field} field={field} label={label} brief={b} />)}
      <TrendsChip project={project} />
      <Button size="sm" tone="plain" aria-expanded={open} onClick={onOpen}>All settings<ChevronDown size={14} style={{ transform: open ? 'rotate(180deg)' : undefined }} /></Button>
      {guessed && <span className="chips-key"><i aria-hidden />CUT’s guess</span>}
    </div>
  );
}
function Chip({ field, label, brief }: { field: ChipField; label: string; brief: Brief }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const guess = brief.assumed.includes(field);
  return (
    <>
      <button ref={ref} type="button" className={cx('chip', guess && 'guess')} aria-haspopup="dialog" aria-expanded={open} title={guess ? 'CUT worked this out from your source. Click to change it.' : 'Click to change'} onClick={() => setOpen((o) => !o)}><span>{label}</span><b className="clamp-1">{chipValue(brief, field, lookLabel)}</b></button>
      {open && <Popover anchor={ref} label={TITLE[field]} onClose={() => setOpen(false)}><form className="chip-editor" onSubmit={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); setOpen(false); }}><label htmlFor={`chip-${field}`}>{TITLE[field]}</label>{editorFor(field, brief, `chip-${field}`, true)}</form></Popover>}
    </>
  );
}

/** Pressing Make may send something off this computer. What and where to stands beside the button, before it is pressed. */
function WhatLeaves({ project }: { project: Project }) {
  const writer = useWriter(), words = researchOn(project) ? wordsSent(project) : [], fresh = Date.now() - Date.parse(project.research?.retrievedAt ?? '') < 12 * 3600_000;
  const says = [words.length > 0 && !fresh && !project.research?.frozen && `Looks up ${listOf(words.map((w) => `“${w}”`))} in public sources first.`, writer && sendsWords(writer, project.brief.confidential) && `${writer.label} suggests the wording. It ${writer.detail.charAt(0).toLowerCase()}${writer.detail.slice(1)}`].filter(Boolean);
  return says.length ? <p className="make-leaves">{says.join(' ')}</p> : null;
}
/** Looking things up sends words off this computer, so it says which ones and waits for a yes. */
function TrendsChip({ project }: { project: Project }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false), [others, setOthers] = useState(false);
  const on = researchOn(project), b = project.brief;
  const start = async (action: 'now' | 'off') => { setOpen(false); try { useJobs.getState().put(await api.startResearch(project.id, action === 'now' && others ? { action, newProjects: true } : { action })); } catch (e) { toastError(e, 'That did not work.'); } };
  return (
    <>
      <button ref={ref} type="button" className="chip" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}><span>Trends</span><b>{on ? 'Checked first' : b.confidential ? 'Off, confidential' : 'Off'}</b></button>
      {open && (
        <Popover anchor={ref} label="Trends" onClose={() => setOpen(false)}>
          <div className="chip-editor trends">
            <h3>Check what is moving first?</h3>
            {b.confidential ? <p>This project is confidential, so nothing about it is looked up. Change that under All settings.</p>
              : <><p>CUT looks at public sources before it directs, and shows what each finding changed. {SENDS} {!project.research && DOWNLOADS}</p><WhatIsSent project={project} />
                {on ? <><Button onClick={() => void start('off')}>Turn off for this project</Button><p className="quiet">What new projects do is under Setup.</p></>
                  : <><Checkbox label="Also turn it on for projects I make from now on" checked={others} onChange={setOthers} /><Button tone="light" onClick={() => void start('now')}>Turn on and check now</Button></>}</>}
          </div>
        </Popover>
      )}
    </>
  );
}

const lines = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
function Refinements({ project }: { project: Project }) {
  const b = project.brief, brand = project.brand, kinds = studios(project);
  const siteColors = project.sites[0]?.colors ?? [];
  const setBrand = (label: string, change: Partial<Project['brand']>) => useProject.getState().edit(label, (d) => { Object.assign(d.brand, change); });
  return (
    <div className="refine">
      <div className="refine-grid">
        <Field label={TITLE.audience}>{(id) => <Audience id={id} value={b.audience} />}</Field>
        <Field label={TITLE.topic}>{(id) => <Topic id={id} value={b.topic} />}</Field>
        <Field label={TITLE.language}>{(id) => <Language id={id} value={b.language} />}</Field>
        <Field label={TITLE.market} hint="Left empty, the market is broad.">{(id) => <Market id={id} value={b.market} />}</Field>
        <Field label={TITLE.goal}>{(id) => <Goal id={id} value={b.goal} />}</Field>
        <Field label={TITLE.voice}>{(id) => <Voice id={id} value={b.voice} />}</Field>
        <Field label="Tone">{(id) => <TextField id={id} value={b.tone} label="Tone" placeholder="Dry, warm, matter-of-fact" onSave={(v) => setBrief('Change tone', { tone: v })} />}</Field>
        {kinds.film && <Field label="Clean up speech">{(id) => <Cleanup id={id} value={b.cleanup} />}</Field>}
        {kinds.film && <Field label="Leave out" hint="Topics or names, separated by commas.">{(id) => <TextField id={id} value={b.exclude.join(', ')} label="Leave out" placeholder="Salaries, Anna’s surname" onSave={(v) => setBrief('Change what to leave out', { exclude: lines(v) })} />}</Field>}
      </div>
      <Field label={TITLE.targetSec}>{() => <Length value={b.targetSec} />}</Field>
      <Field label="Look">{() => <Look value={b.look} />}</Field>
      <Field label="Anything else CUT should know">{(id) => <TextField id={id} multiline value={b.notes} label="Notes" placeholder="The calendar view is the part people love." onSave={(v) => setBrief('Change notes', { notes: v })} />}</Field>
      <h3>Brand</h3>
      <div className="refine-grid">
        <Field label="Brand name">{(id) => <TextField id={id} value={brand.name} label="Brand name" placeholder={project.sites[0]?.productName || 'Your brand'} onSave={(v) => setBrand('Change brand name', { name: v })} />}</Field>
        <Field label="Colours" hint={siteColors.length > 0 && !brand.colors.length ? <button type="button" className="link" onClick={() => setBrand('Use the site’s colours', { colors: siteColors.slice(0, 5) })}>Use the website’s colours</button> : <Swatches colors={brand.colors} />}>{(id) => <TextField id={id} value={brand.colors.join(', ')} label="Brand colours" placeholder="#1f3bff, #f4f1ea" onSave={(v) => setBrand('Change brand colours', { colors: lines(v).filter((c) => CSS.supports('color', c)) })} />}</Field>
        <Field label="Fonts">{(id) => <TextField id={id} value={brand.fonts.join(', ')} label="Brand fonts" placeholder="Geist, Fraunces" onSave={(v) => setBrand('Change brand fonts', { fonts: lines(v) })} />}</Field>
        <Field label="Never say or show">{(id) => <TextField id={id} value={brand.avoid.join(', ')} label="Never say or show" placeholder="Cheap, exclamation marks" onSave={(v) => setBrand('Change what the brand avoids', { avoid: lines(v) })} />}</Field>
      </div>
      <Checkbox label="This project is confidential. Do not look anything up online for it." checked={b.confidential} onChange={(v) => setBrief(v ? 'Mark as confidential' : 'Allow research', { confidential: v })} />
    </div>
  );
}
const Swatches = ({ colors }: { colors: string[] }) => <span className="swatches">{colors.map((c, i) => <i key={i} style={{ background: c }} title={c} />)}</span>;
