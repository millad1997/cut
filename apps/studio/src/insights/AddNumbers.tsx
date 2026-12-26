/** Bringing numbers in: a file, pasted text, or typed by hand. What CUT understood is shown before anything is kept. */
import type { Platform } from '@cut/core';
import { postKeys, previewImport, type Column, type ImportOptions, type ImportPreview, type ImportRow } from '@cut/insights/import.ts';
import { METRICS, metricDef, OTHER, type MetricDef } from '@cut/insights/metrics.ts';
import { reviewPoints } from '@cut/insights/plan.ts';
import type { PostRecord, Sponsorship } from '@cut/insights/types.ts';
import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import { plural } from '../lib/format.ts';
import { navigate, to } from '../router.ts';
import { Button, cx, Dialog, Field, Note, Segmented } from '../ui/index.tsx';
import { insightsApi, type CommitResult } from './api.ts';
import { FileDrop, isoOf, Problems, useProjectById, WhenField, type Moment } from './parts.tsx';
import { act, brandOf, useInsights, useRecord, type Sheet } from './state.ts';
import { amount, hoursOld, localInput, NOT_REPORTED, paidWord, PLATFORMS, platformName, pointName, postTitle, sentence, takenOver, when } from './words.ts';

type Mode = 'file' | 'paste' | 'type';
interface Answers { platform: Platform | ''; paid: Sponsorship; trial: '' | 'yes' | 'no'; read: Moment | null; brand: string; mapping: Record<string, string>; dateOrder?: 'dmy' | 'mdy'; decimal?: '.' | ','; percentAs?: 'percent' | 'fraction' }
const EXAMPLE = 'Paste rows copied from a spreadsheet, or the numbers from the app:\n\nViews 1,204\nAverage watch time 7.4s\nShares 31\nSaves 54';

export function AddNumbers({ sheet, onClose }: { sheet: Extract<Sheet, { kind: 'numbers' }>; onClose(): void }) {
  const record = useRecord(sheet.postId), project = useProjectById(sheet.projectId), records = useInsights((s) => s.data?.records ?? []), draft = useInsights((s) => s.draft), setDraft = useInsights((s) => s.setDraft);
  const [mode, setMode] = useState<Mode>(sheet.mode ?? (draft?.text && !sheet.postId ? 'paste' : 'file')), [text, setText] = useState(sheet.postId ? '' : draft?.text ?? ''), [name, setName] = useState<string | null>(null), [made, setMade] = useState<Date | null>(null);
  const [a, setA] = useState<Answers>({ platform: record?.post.platform ?? '', paid: 'unknown', trial: '', read: null, brand: record?.post.brand ?? brandOf(project) ?? '', mapping: {} });
  const [busy, setBusy] = useState(false), [done, setDone] = useState<CommitResult | null>(null), change = (c: Partial<Answers>) => setA((old) => ({ ...old, ...c }));

  const options: ImportOptions | null = useMemo(() => (!text.trim() ? null : {
    text, name: name ?? 'Pasted text', mapping: a.mapping, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, dateOrder: a.dateOrder, decimal: a.decimal, percentAs: a.percentAs,
    defaults: { ...(a.platform && { platform: a.platform }), sponsorship: a.paid, ...(a.trial && { trial: a.trial === 'yes' }), ...(a.brand.trim() && { brand: a.brand.trim() }), ...(a.read?.value && { takenAt: a.read.precision === 'day' ? a.read.value.slice(0, 10) : a.read.value }), ...(sheet.postId && { postId: sheet.postId }) },
  }), [text, name, a, sheet.postId]);
  const read = useMemo((): { preview: ImportPreview } | { error: string } | null => { if (!options) return null; try { return { preview: previewImport(options) }; } catch (e) { return { error: (e as Error).message }; } }, [options]);
  const preview = read && 'preview' in read ? read.preview : null;
  const commit = async (o: ImportOptions) => { setBusy(true); const r = await act(() => insightsApi.import(o), 'Nothing was added.'); setBusy(false); if (r) { setDraft(null); if (sheet.postId) onClose(); else setDone(r); } };
  const type = (t: string) => { setText(t); if (!sheet.postId) setDraft({ text: t }); };

  if (done) return <Dialog title="Numbers added" width={680} onClose={onClose} foot={<Button tone="light" onClick={onClose}>Done</Button>}><Done r={done} projectId={sheet.projectId} onClose={onClose} /></Dialog>;
  const known = record && postTitle(record.post);
  const foot = mode === 'type' ? undefined : (
    <>
      <span className="export-sum">{preview?.canCommit ? summary(preview) : preview ? 'Nothing can be added yet. See the notes above.' : 'Nothing leaves this computer.'}</span>
      <Button onClick={onClose}>Cancel</Button>
      <Button tone="light" disabled={!preview?.canCommit} busy={busy} onClick={() => void commit(options!)}>{preview?.canCommit ? `Add ${plural(preview.rows.length, sheet.postId ? 'reading' : 'post')}` : 'Add'}</Button>
    </>
  );
  return (
    <Dialog title={known ? `Add numbers to “${known.length > 50 ? `${known.slice(0, 49)}…` : known}”` : 'Add numbers'} width={980} onClose={onClose} foot={foot}>
      <div className="ap-numbers-in">
        <div className="ap-numbers-mode"><Segmented label="Where the numbers are" value={mode} options={[{ value: 'file', label: 'File' }, { value: 'paste', label: 'Paste' }, { value: 'type', label: 'Type in' }]} onChange={setMode} /><p className="quiet">{mode === 'file' ? 'A CSV, TSV or JSON export from TikTok, Instagram or YouTube, or a sheet of your own.' : mode === 'paste' ? 'Rows from a sheet, or labels and numbers copied from an app.' : 'For numbers you can only read off a screen.'} CUT has no direct connection to any account.</p></div>
        {mode === 'type' ? <TypeIn record={record} projectId={sheet.projectId} brand={a.brand} busy={busy} onCommit={(o) => void commit(o)} onCancel={onClose} /> : <>
          {mode === 'file' ? <FileDrop name={name} what="a CSV, TSV or JSON file" accept=".csv,.tsv,.txt,.json,text/csv,text/plain,application/json" onText={(t, f) => { setText(t); setName(f.name); setMade(new Date(f.lastModified)); change({ mapping: {}, dateOrder: undefined, decimal: undefined, percentAs: undefined }); }} />
            : <textarea className="textarea mono ap-paste" aria-label="Pasted numbers" placeholder={EXAMPLE} value={text} rows={8} onChange={(e) => { type(e.target.value); setName(null); setMade(null); }} />}
          {read && 'error' in read && <Note tone="error">{read.error}</Note>}
          {preview && <Read preview={preview} a={a} change={change} made={made} record={record} records={records} onCurve={() => useInsights.getState().open({ kind: 'curve', postId: sheet.postId, projectId: sheet.projectId, text, name: name ?? 'Pasted text' })} />}
        </>}
      </div>
    </Dialog>
  );
}

function summary(p: ImportPreview): string {
  const all = p.rows.flatMap((r) => r.metrics), empty = all.filter((m) => m.value === null).length;
  return `${plural(all.length - empty, 'number')}${empty ? `, and ${empty} not reported` : ''}${p.skipped ? `, ${plural(p.skipped, 'line')} left out` : ''}`;
}

const POST_FIELDS: [string, string][] = [['post.title', 'Title or caption'], ['post.url', 'Link to the post'], ['post.externalId', 'Post ID'], ['post.uploadedAt', 'When it was posted'], ['snapshot.takenAt', 'When the numbers were read'], ['snapshot.hours', 'Hours since posting'], ['post.platform', 'Platform'], ['post.durationSec', 'Length of the video'], ['post.sponsorship', 'Organic or paid'], ['post.trial', 'Trial Reel or not'], ['post.audience', 'Audience'], ['post.brand', 'Brand']];
const ROLES: [MetricDef['role'], string][] = [['volume', 'How many saw it'], ['attention', 'Whether they kept watching'], ['response', 'What they did'], ['outcome', 'Results for you']];

function Read({ preview: p, a, change, made, record, records, onCurve }: { preview: ImportPreview; a: Answers; change(c: Partial<Answers>): void; made: Date | null; record: PostRecord | null; records: PostRecord[]; onCurve(): void }) {
  const has = (t: string) => p.columns.some((c) => c.target === t), platforms = [...new Set(p.rows.map((r) => r.post.platform))], undated = p.rows.some((r) => r.snapshot.hoursSincePosting === null);
  const fractions = p.problems.some((x) => /is 1 or less/.test(x.message)) || a.percentAs, order = p.needs.includes('dateOrder') || a.dateOrder;
  if (p.looksLikeRetention) return <><Note tone="warn" action={<Button size="sm" onClick={onCurve}>Use it as a graph</Button>}>This is a retention graph for one post, not a list of posts.</Note></>;
  return (
    <>
      <Problems list={p.problems} />
      {p.columns.length > 0 && <section className="ap-answers">
        {!record && (p.needs.includes('platform') || a.platform || !(has('post.platform') || has('post.url'))) && <Field label={has('post.platform') || has('post.url') ? 'Platform, where the file does not say' : 'Platform'}>{() => <Segmented size="sm" label="Platform" value={a.platform} options={PLATFORMS} onChange={(platform) => change({ platform })} />}</Field>}
        {!has('snapshot.takenAt') && !has('snapshot.hours') && <div><WhenField label="When these numbers were read" hint={undated && !a.read ? 'Needed to compare posts at the same age.' : undefined} value={a.read} onChange={(read) => change({ read })} />{made && !a.read && <button type="button" className="link" onClick={() => change({ read: { value: localInput(made), precision: 'time' } })}>The file is from {when(made.toISOString(), 'time')}. Use that.</button>}</div>}
        {!record && !has('post.sponsorship') && <Field label="Organic or paid">{() => <Segmented size="sm" label="Organic or paid" value={a.paid} options={[{ value: 'organic', label: 'Organic' }, { value: 'paid', label: 'Paid' }, { value: 'unknown', label: 'Not sure' }]} onChange={(paid) => change({ paid })} />}</Field>}
        {!record && platforms.includes('reels') && !has('post.trial') && <Field label="Trial Reels">{() => <Segmented size="sm" label="Trial Reels" value={a.trial || 'unknown'} options={[{ value: 'yes', label: 'Trials' }, { value: 'no', label: 'Normal' }, { value: 'unknown', label: 'Not sure' }]} onChange={(v) => change({ trial: v === 'unknown' ? '' : v as 'yes' | 'no' })} />}</Field>}
        {order && <Field label="Dates like 03/04/2026 mean">{() => <Segmented size="sm" label="Date order" value={a.dateOrder ?? ''} options={[{ value: 'dmy', label: '3 April' }, { value: 'mdy', label: 'March 4' }]} onChange={(v) => change({ dateOrder: v as 'dmy' | 'mdy' })} />}</Field>}
        {fractions && <Field label="A percentage written as 0.62 means">{() => <Segmented size="sm" label="Percentages" value={a.percentAs ?? ''} options={[{ value: 'fraction', label: '62%' }, { value: 'percent', label: '0.62%' }]} onChange={(v) => change({ percentAs: v as 'percent' | 'fraction' })} />}</Field>}
        {p.format !== 'json' && <Field label="Decimal mark">{() => <Segmented size="sm" label="Decimal mark" value={p.decimal} options={[{ value: '.', label: '1,234.5' }, { value: ',', label: '1.234,5' }]} onChange={(decimal) => change({ decimal })} />}</Field>}
        {!record && !has('post.brand') && <Field label="Brand">{(id) => <input id={id} className="input sm" value={a.brand} placeholder="Optional" maxLength={200} onChange={(e) => change({ brand: e.target.value })} />}</Field>}
      </section>}
      {p.columns.length > 0 && <Columns p={p} platform={a.platform || platforms[0] || null} mapping={a.mapping} onMap={(header, target) => change({ mapping: { ...a.mapping, [header]: target } })} />}
      {p.rows.length > 0 && <Rows rows={p.rows} record={record} records={records} />}
    </>
  );
}

function Columns({ p, platform, mapping, onMap }: { p: ImportPreview; platform: Platform | null; mapping: Record<string, string>; onMap(header: string, target: string): void }) {
  const shown = (c: Column): string[] => {
    if (!p.rows.length) return c.samples; // nothing could be read yet, so this is the file's own text
    if (c.target.startsWith('metric.')) return p.rows.slice(0, 3).map((r) => { const m = r.metrics.find((x) => x.asReportedName === c.header); return !m || m.value === null ? NOT_REPORTED : amount(m.value, m.unit); });
    if (c.target === 'ignore') return c.samples;
    return p.rows.slice(0, 3).map((r) => fieldValue(r, c.target));
  };
  return (
    <section>
      <h3>How each {p.format === 'pairs' ? 'line' : 'column'} was read</h3>
      <table className="ap-columns">
        <thead><tr><th>In your {p.format === 'pairs' ? 'text' : 'file'}</th><th>What it is</th><th>{p.rows.length ? 'Values as CUT read them' : 'What the file says'}</th></tr></thead>
        <tbody>{p.columns.map((c) => {
          const own = `metric.${OTHER}${c.header.toLowerCase().slice(0, 60)}`, def = c.target.startsWith('metric.') ? (platform && metricDef(platform, c.target.slice(7))) || null : null, over = def && takenOver(platform!, def.denominator);
          return (
            <tr key={c.header} className={cx(c.target === 'ignore' && 'off')}>
              <th scope="row">{c.header}</th>
              <td>
                <select className="select sm" aria-label={`What “${c.header}” is`} value={c.target.startsWith(`metric.${OTHER}`) ? 'own' : c.target} onChange={(e) => onMap(c.header, e.target.value === 'own' ? own : e.target.value)}>
                  <option value="ignore">Not used</option>
                  <optgroup label="About the post">{POST_FIELDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>
                  {ROLES.map(([role, label]) => <optgroup key={role} label={label}>{metricsFor(platform).filter((m) => m.role === role).map((m) => <option key={m.name} value={`metric.${m.name}`}>{m.label}</option>)}</optgroup>)}
                  <option value="own">Another number, kept as it is</option>
                </select>
                {c.target.startsWith('metric.') && <small>{def ? def.definition : sentence(c.meaning)}{over ? ` Taken over ${over}.` : ''}</small>}
                {c.target === 'ignore' && c.how === 'unknown' && !(c.header in mapping) && <small>CUT does not know this heading.</small>}
              </td>
              <td className="mono">{shown(c).map((v, i) => <span key={i} className={cx(v === NOT_REPORTED && 'ap-none')}>{v}</span>)}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </section>
  );
}
/** Every platform's numbers when the file covers several, without repeats. */
const metricsFor = (p: Platform | null): MetricDef[] => (p ? METRICS[p] : [...new Map((['shorts', 'reels', 'tiktok'] as const).flatMap((x) => METRICS[x]).map((m) => [m.name, m])).values()]);
function fieldValue({ post, snapshot }: ImportRow, target: string): string {
  switch (target) {
    case 'post.title': return post.title ?? 'None'; case 'post.url': return post.url?.replace(/^https?:\/\/(www\.)?/, '') ?? 'None'; case 'post.externalId': return post.externalId ?? 'None';
    case 'post.uploadedAt': return when(post.uploadedAt, post.uploadedPrecision); case 'snapshot.takenAt': return when(snapshot.takenAt, snapshot.takenPrecision); case 'snapshot.hours': return hoursOld(snapshot.hoursSincePosting);
    case 'post.platform': return platformName(post.platform); case 'post.durationSec': return post.durationSec ? amount(post.durationSec, 'seconds') : 'Not known'; case 'post.sponsorship': return paidWord[post.sponsorship]; case 'post.trial': return post.trial === null ? 'Not known' : post.trial ? 'Trial' : 'Normal';
    case 'post.audience': return post.audience ?? 'None'; case 'post.brand': return post.brand ?? 'None'; default: return '';
  }
}

function Rows({ rows, record, records }: { rows: ImportRow[]; record: PostRecord | null; records: PostRecord[] }) {
  const byKey = useMemo(() => new Map(records.flatMap((r) => postKeys(r.post).map((k) => [k, r] as const))), [records]);
  const [all, setAll] = useState(false);
  return (
    <section>
      <h3>What will be added</h3>
      <table className="ap-rows-in">
        <thead><tr><th>Post</th><th>Platform</th><th>Posted</th><th>Numbers read</th><th>Review point</th><th className="n">Numbers</th></tr></thead>
        <tbody>{rows.slice(0, all ? undefined : 6).map((r) => {
          const old = record ?? postKeys(r.post).map((k) => byKey.get(k)).find(Boolean), title = r.post.title ?? r.post.externalId ?? r.post.url ?? (record ? postTitle(record.post) : 'Untitled'), have = r.metrics.filter((m) => m.value !== null).length;
          return <tr key={r.row}><td><span className="clamp-1">{title}</span><small>{old ? 'Already in your posts' : 'New post'}</small></td><td>{platformName(r.post.platform)}{r.post.trial && <small>Trial Reel</small>}</td><td>{when(record?.post.uploadedAt ?? r.post.uploadedAt, record?.post.uploadedPrecision ?? r.post.uploadedPrecision)}</td><td>{r.snapshot.takenAt ? when(r.snapshot.takenAt, r.snapshot.takenPrecision) : <span className="ap-none">Not known</span>}</td><td>{point(r, record)}</td><td className="n mono">{have}<small>{r.metrics.length - have ? `${r.metrics.length - have} not reported` : ''}</small></td></tr>;
        })}</tbody>
      </table>
      {rows.length > 6 && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </section>
  );
}
function point(r: ImportRow, record: PostRecord | null): React.ReactNode {
  if (r.snapshot.hoursSincePosting !== null) return <>{pointName[r.snapshot.bucket]}<small>{hoursOld(r.snapshot.hoursSincePosting)}</small></>;
  return record?.post.uploadedAt && r.snapshot.takenAt ? <small>Worked out when it is added</small> : <span className="ap-none">Age not known</span>;
}

function Done({ r, projectId, onClose }: { r: CommitResult; projectId?: string; onClose(): void }) {
  const data = useInsights((s) => s.data), open = useInsights((s) => s.open), touched = r.postIds.map((id) => data?.records.find((x) => x.post.id === id)).filter((x) => !!x);
  const line = [r.postsAdded && `${plural(r.postsAdded, 'post')} added`, r.postsUpdated && `${plural(r.postsUpdated, 'post')} filled in`, r.readingsAdded && `${plural(r.readingsAdded, 'reading')} added`, r.readingsUpdated && `${plural(r.readingsUpdated, 'reading')} corrected`, r.unchanged && `${plural(r.unchanged, 'line')} already known`].filter(Boolean).join(', ');
  return (
    <div className="ap-imported">
      <p className="ap-imported-line"><Check size={16} aria-hidden />{sentence(line || 'nothing was new')}.</p>
      {r.alreadyImported && <Note>You imported exactly this before. Nothing was counted twice.</Note>}
      <h3>Which of these were made with CUT?</h3>
      <p className="quiet">Attach a post to its cut to see what was on screen when people left. The others still count as your own history.</p>
      <ul className="ap-imported-list">{touched.slice(0, 12).map(({ post }) => (
        <li key={post.id}><button type="button" className="link clamp-1" onClick={() => { onClose(); navigate(to.insights(projectId, { post: post.id })); }}>{postTitle(post)}</button><span className="quiet">{platformName(post.platform)}, {when(post.uploadedAt, 'day')}</span>{data?.links[post.id] ? <span className="quiet">Attached to “{data.links[post.id].cutName}”</span> : <Button size="sm" onClick={() => open({ kind: 'attach', postId: post.id })}>Attach</Button>}</li>
      ))}</ul>
      {touched.length > 12 && <p className="quiet">And {touched.length - 12} more in your list of posts.</p>}
    </div>
  );
}

// ── by hand ──

function TypeIn({ record, projectId, brand, busy, onCommit, onCancel }: { record: PostRecord | null; projectId?: string; brand: string; busy: boolean; onCommit(o: ImportOptions): void; onCancel(): void }) {
  const records = useInsights((s) => s.data?.records ?? []), links = useInsights((s) => s.data?.links ?? {}), [pid, setPid] = useState(record?.post.id ?? records[0]?.post.id ?? ''), [platform, setPlatform] = useState<Platform>(record?.post.platform ?? 'tiktok');
  const [title, setTitle] = useState(''), [posted, setPosted] = useState<Moment | null>(null), [read, setRead] = useState<Moment | null>({ value: localInput(new Date()), precision: 'time' }), [v, setV] = useState<Record<string, string>>({});
  const target = records.find((r) => r.post.id === pid) ?? null, on = target?.post.platform ?? platform, defs = METRICS[on];
  const expected = useMemo(() => { const r = target ?? { post: { platform: on, uploadedAt: null }, snapshots: [], curves: [] } as unknown as PostRecord; return new Set(reviewPoints(r, 'reach')[1].record.map((x) => x.name)); }, [target, on]);
  const typed = Object.values(v).some((x) => x.trim()), fresh = !target, ready = typed && !!isoOf(read) && (!fresh || (!!title.trim() && !!isoOf(posted)));
  const options: ImportOptions = useMemo(() => {
    const named = defs.filter((d) => expected.has(d.name) || v[d.name]?.trim()), row = Object.fromEntries(named.map((d) => [d.label, v[d.name]?.trim() ?? '']));
    return { text: JSON.stringify([row]), name: 'Typed in', format: 'json', mapping: Object.fromEntries(named.map((d) => [d.label, `metric.${d.name}`])), percentAs: 'percent',
      defaults: { platform: on, ...(read && { takenAt: read.precision === 'day' ? read.value.slice(0, 10) : read.value }), ...(target ? { postId: target.post.id } : { title: title.trim(), brand: brand.trim() || null, ...(posted && { uploadedAt: posted.precision === 'day' ? posted.value.slice(0, 10) : posted.value }) }) } };
  }, [defs, expected, v, on, read, target, title, posted, brand]);
  const problems = useMemo(() => (typed ? previewImport(options).problems.filter((p) => p.level !== 'info') : []), [options, typed]);
  const bad = new Set(problems.map((p) => p.column).filter(Boolean));
  const field = (d: MetricDef) => (
    <label key={d.name} className={cx('ap-typed', bad.has(d.label) && 'ap-bad')}><span>{d.label}</span><input className="input mono" inputMode="decimal" value={v[d.name] ?? ''} placeholder={NOT_REPORTED} onChange={(e) => setV({ ...v, [d.name]: e.target.value })} /><small>{d.unit === 'seconds' ? 'Seconds, or 0:07. ' : d.unit === 'percent' ? 'Percent. ' : ''}{d.definition}</small></label>
  );
  return (
    <div className="ap-typein">
      <div className="ap-answers">
        {!record && <Field label="Post">{(id) => <select id={id} className="select" value={pid} onChange={(e) => setPid(e.target.value)}><option value="">A post CUT does not know yet</option>{records.map((r) => <option key={r.post.id} value={r.post.id}>{platformName(r.post.platform)}, {postTitle(r.post, links[r.post.id]?.cutName)}</option>)}</select>}</Field>}
        {fresh && <><Field label="Platform">{() => <Segmented size="sm" label="Platform" value={platform} options={PLATFORMS} onChange={setPlatform} />}</Field><Field label="Title or first words of the caption">{(id) => <input id={id} className="input" value={title} onChange={(e) => setTitle(e.target.value)} />}</Field><WhenField label="Posted" value={posted} onChange={setPosted} /></>}
        <WhenField label="Read on" value={read} onChange={setRead} />
      </div>
      <p className="quiet">Leave a box empty when the app does not show that number. It is kept as not reported, never as zero.</p>
      <div className="ap-typed-grid">{defs.filter((d) => expected.has(d.name)).map(field)}</div>
      <details className="export-more"><summary>More numbers {platformName(on)} may show</summary><div className="ap-typed-grid">{defs.filter((d) => !expected.has(d.name)).map(field)}</div></details>
      <Problems list={problems} />
      <div className="ap-typein-foot"><span className="quiet">{!typed ? 'Type at least one number.' : fresh && !title.trim() ? 'A new post needs a title.' : fresh && !posted ? 'Say when it was posted.' : ''}</span><Button onClick={onCancel}>Cancel</Button><Button tone="light" disabled={!ready} busy={busy} onClick={() => onCommit(options)}>Add reading</Button></div>
    </div>
  );
}
