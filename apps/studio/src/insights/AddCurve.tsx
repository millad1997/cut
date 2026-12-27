/** Adding a measured retention graph to a post. Averages are refused, with the reason, because no curve can be read back out of one. */
import type { Platform } from '@cut/core';
import { parseRetention, type XUnit } from '@cut/insights/retention.ts';
import { valueOf, type RetentionCurve } from '@cut/insights/types.ts';
import { useMemo, useState } from 'react';
import { cutSeconds } from '../project/model.ts';
import { Button, Dialog, Field, Note, Segmented } from '../ui/index.tsx';
import { insightsApi } from './api.ts';
import { RetentionChart } from './Chart.tsx';
import { FileDrop, isoOf, Problems, useProjectById, WhenField, type Moment } from './parts.tsx';
import { act, brandOf, guessPlatform, recordsOfCut, useInsights, type Sheet } from './state.ts';
import { localInput, PLATFORMS, platformName, postTitle, shortDay, when } from './words.ts';

const EXAMPLE = 'Time, still watching\n0:00, 100%\n0:01, 84%\n0:02, 71%\n0:03, 66%\n0:04, 61%';

export function AddCurve({ sheet, onClose }: { sheet: Extract<Sheet, { kind: 'curve' }>; onClose(): void }) {
  const data = useInsights((s) => s.data), project = useProjectById(sheet.projectId), cut = project?.cuts.find((c) => c.id === sheet.cutId), seq = cut && project!.sequences[cut.sequenceId];
  const own = recordsOfCut(data, cut?.id, project?.id), choices = cut ? own : data?.records ?? [];
  const [pid, setPid] = useState(sheet.postId ?? (own.length === 1 ? own[0].post.id : cut ? 'new' : '')), record = data?.records.find((r) => r.post.id === pid) ?? null, fresh = pid === 'new';
  const [mode, setMode] = useState<'file' | 'paste'>(sheet.text ? 'paste' : 'file'), [text, setText] = useState(sheet.text ?? ''), [name, setName] = useState<string | null>(sheet.name ?? null);
  const [platform, setPlatform] = useState<Platform | ''>(guessPlatform(cut?.destination) ?? ''), [posted, setPosted] = useState<Moment | null>(null), [read, setRead] = useState<Moment | null>(null), [xUnit, setXUnit] = useState<XUnit | undefined>();
  const [length, setLength] = useState<string | null>(null), [views, setViews] = useState<string | null>(null), [busy, setBusy] = useState(false);

  const latest = [...(record?.snapshots ?? [])].filter((s) => valueOf(s, 'views') !== null).sort((a, b) => (b.takenAt ?? '').localeCompare(a.takenAt ?? ''))[0];
  const knownLength = record?.post.durationSec ?? (seq ? cutSeconds(seq) : null), durationText = length ?? (knownLength ? String(Math.round(knownLength * 100) / 100) : ''), durationSec = Number(durationText) > 0 ? Number(durationText) : null;
  const knownViews = latest ? valueOf(latest, 'views') : null, viewsText = views ?? (knownViews !== null ? String(knownViews) : ''), viewCount = viewsText.trim() && Number.isFinite(Number(viewsText.replace(/[, ]/g, ''))) ? Number(viewsText.replace(/[, ]/g, '')) : null;
  const request = { text, name: name ?? 'Pasted text', durationSec, views: viewCount, takenAt: isoOf(read), ...(xUnit && { xUnit }) };
  const result = useMemo(() => { if (!text.trim()) return null; try { return parseRetention(request); } catch (e) { return { ok: false as const, code: 'not-a-curve' as const, reason: (e as Error).message, problems: [] }; } }, [text, name, durationSec, viewCount, xUnit, read]);
  const ready = result?.ok && (record || (fresh && platform));
  const save = async () => {
    setBusy(true);
    const ok = await act(async () => {
      const when = isoOf(posted);
      const id = record?.post.id ?? (await insightsApi.addPost({ platform: platform as Platform, title: cut?.name ?? null, brand: brandOf(project), uploadedAt: when, uploadedPrecision: when ? posted!.precision : null })).id;
      if (!record && cut) await insightsApi.attach(id, { projectId: project!.id, cutId: cut.id, posted: { from: 'now' } });
      return insightsApi.addCurve(id, request);
    }, 'The graph was not added.');
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog title="Add a retention graph" width={860} onClose={onClose} foot={<><span className="export-sum">{result?.ok ? `${result.curve.points.length} measured points` : 'Export it from the platform, or type a few points from it.'}</span><Button onClick={onClose}>Cancel</Button><Button tone="light" disabled={!ready} busy={busy} onClick={() => void save()}>Add graph</Button></>}>
      <div className="ap-numbers-in">
        {!sheet.postId && <div className="ap-answers">
          <Field label="Post">{(id) => <select id={id} className="select" value={pid} onChange={(e) => setPid(e.target.value)}>{!cut && <option value="">Choose the post this graph belongs to</option>}{choices.map((r) => <option key={r.post.id} value={r.post.id}>{platformName(r.post.platform)}, {postTitle(r.post, data?.links[r.post.id]?.cutName)}{r.post.uploadedAt ? `, ${shortDay(r.post.uploadedAt)}` : ''}</option>)}{cut && <option value="new">A new post of “{cut.name}” as it is now</option>}</select>}</Field>
          {fresh && <><Field label="Platform">{() => <Segmented size="sm" label="Platform" value={platform} options={PLATFORMS} onChange={setPlatform} />}</Field><WhenField label="Posted" value={posted} onChange={setPosted} /></>}
        </div>}
        <Segmented label="Where the graph is" value={mode} options={[{ value: 'file', label: 'File' }, { value: 'paste', label: 'Paste or type' }]} onChange={setMode} />
        {mode === 'file' ? <FileDrop name={name} what="a CSV or JSON export of one graph" accept=".csv,.tsv,.txt,.json,text/csv,text/plain,application/json" onText={(t, f) => { setText(t); setName(f.name); setRead({ value: localInput(new Date(f.lastModified)), precision: 'day' }); setXUnit(undefined); }} />
          : <textarea className="textarea mono ap-paste" aria-label="Points of the graph" placeholder={EXAMPLE} rows={7} value={text} onChange={(e) => { setText(e.target.value); setName(null); setXUnit(undefined); }} />}
        {result && !result.ok && <Note tone={result.code.startsWith('needs') ? undefined : 'error'}>{result.reason}</Note>}
        {result && !result.ok && result.code === 'needs-unit' && <Field label="The first column is">{() => <Segmented label="Unit of the first column" value={xUnit ?? ''} options={[{ value: 'seconds', label: 'Seconds' }, { value: 'percent', label: 'Percent of the video' }]} onChange={(v) => setXUnit(v as XUnit)} />}</Field>}
        {result && <Problems list={result.problems} />}
        <div className="ap-answers">
          <Field label="Length of the posted video" hint={length === null && knownLength ? (record?.post.durationSec ? 'From the post.' : 'From the cut.') : 'In seconds.'}>{(id) => <input id={id} className="input mono" inputMode="decimal" value={durationText} onChange={(e) => setLength(e.target.value)} />}</Field>
          <Field label="Views behind it" hint={views === null && latest?.takenAt ? `From the reading of ${when(latest.takenAt, 'day')}.` : 'Leave empty if you do not know. CUT needs it to judge what is chance.'}>{(id) => <input id={id} className="input mono" inputMode="numeric" value={viewsText} placeholder="Not recorded" onChange={(e) => setViews(e.target.value)} />}</Field>
          <WhenField label="Graph read on" value={read} onChange={setRead} />
        </div>
        {result?.ok && <Preview curve={result.curve} />}
      </div>
    </Dialog>
  );
}
function Preview({ curve }: { curve: RetentionCurve }) {
  return <section><h3>What will be kept</h3><RetentionChart curve={curve} report={null} issues={[]} edit={null} selected={null} onDrop={() => {}} onIssue={() => {}} />{curve.notes.map((n) => <p key={n} className="quiet">{n}</p>)}</section>;
}
