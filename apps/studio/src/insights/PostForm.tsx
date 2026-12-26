/** Telling CUT about a post: where it went, when, and which edit it was. */
import type { Platform } from '@cut/core';
import { platformOf, safeUrl } from '@cut/insights/import.ts';
import { parseDuration } from '@cut/insights/parse.ts';
import type { Sponsorship } from '@cut/insights/types.ts';
import { useState } from 'react';
import { navigate, to } from '../router.ts';
import { toast } from '../state/ui.ts';
import { Button, Dialog, Field, Note, Segmented } from '../ui/index.tsx';
import { insightsApi } from './api.ts';
import { CutPicker, isoOf, useProjectById, WhenField, type Moment, type PickedCut } from './parts.tsx';
import { act, brandOf, guessPlatform, useInsights, useRecord, type Sheet } from './state.ts';
import { localInput, PLATFORMS, platformName, postTitle } from './words.ts';

export function PostForm({ sheet, onClose }: { sheet: Extract<Sheet, { kind: 'post' }>; onClose(): void }) {
  const record = useRecord(sheet.postId), old = record?.post, project = useProjectById(sheet.projectId), cut = project?.cuts.find((c) => c.id === sheet.cutId);
  const [platform, setPlatform] = useState<Platform | ''>(old?.platform ?? ''), [link, setLink] = useState(old?.url ?? ''), [title, setTitle] = useState(old?.title ?? '');
  const [up, setUp] = useState<Moment | null>(old?.uploadedAt ? { value: localInput(new Date(old.uploadedAt)), precision: old.uploadedPrecision ?? 'time' } : null);
  const [paid, setPaid] = useState<Sponsorship>(old?.sponsorship ?? 'unknown'), [trial, setTrial] = useState<'yes' | 'no' | 'unknown'>(old?.trial === true ? 'yes' : old?.trial === false ? 'no' : 'unknown');
  const [audience, setAudience] = useState(old?.audience ?? ''), [length, setLength] = useState(old?.durationSec ? String(Math.round(old.durationSec * 10) / 10) : ''), [brand, setBrand] = useState(old?.brand ?? '');
  const [picked, setPicked] = useState<PickedCut | null>(null), [busy, setBusy] = useState(false);
  const where: Platform | '' = platform || guessPlatform(cut?.destination) || '', address = link.trim() ? safeUrl(link) : null, badLink = !!link.trim() && !address, seconds = length.trim() ? parseDuration(length) : null, badLength = !!length.trim() && !seconds;
  const elsewhere = address && platformOf(address) && where && platformOf(address) !== where;

  const save = async () => {
    if (!where) return;
    setBusy(true);
    const uploadedAt = isoOf(up), fields = { platform: where, url: address, title: title.trim() || null, audience: audience.trim() || null, brand: brand.trim() || (old ? null : brandOf(project)), sponsorship: paid, trial: where === 'reels' ? (trial === 'unknown' ? null : trial === 'yes') : false, durationSec: seconds, uploadedAt, uploadedPrecision: uploadedAt ? up!.precision : null };
    const post = await act(async () => {
      const p = old ? await insightsApi.editPost(old.id, fields) : await insightsApi.addPost(fields);
      return picked ? insightsApi.attach(p.id, picked) : p;
    }, old ? 'The post was not changed.' : 'The post was not added.');
    setBusy(false);
    if (!post) return;
    onClose();
    if (!old) { toast(`Added “${postTitle(post, cut?.name)}”.`, 'ok'); navigate(to.insights(sheet.projectId, { post: post.id })); }
  };
  return (
    <Dialog title={old ? 'Edit this post' : 'Add a post'} width={760} onClose={onClose} foot={<><span className="export-sum">CUT never posts anything. This only records what you did.</span><Button onClick={onClose}>Cancel</Button><Button tone="light" disabled={!where || badLink || badLength} busy={busy} onClick={() => void save()}>{old ? 'Save' : 'Add post'}</Button></>}>
      <div className="ap-postform">
        <Field label="Link to the post" hint={badLink ? <span className="ap-bad">This is not a web address.</span> : elsewhere ? <span className="ap-warn">That link is on {platformName(platformOf(address)!)}.</span> : 'Optional. It lets later imports find this post by itself.'}>{(id) => <input id={id} className="input" inputMode="url" autoFocus={!old} placeholder="https://" value={link} onChange={(e) => { setLink(e.target.value); const p = platformOf(safeUrl(e.target.value)); if (p) setPlatform(p); }} />}</Field>
        <Field label="Platform">{() => <Segmented label="Platform" value={where} options={PLATFORMS} onChange={setPlatform} />}</Field>
        <WhenField label="Posted" value={up} onChange={setUp} hint="The review points at 24 hours and seven days are counted from here." />
        <Field label="Organic or paid" hint="Paid and organic posts are never compared with each other.">{() => <Segmented label="Organic or paid" value={paid} options={[{ value: 'organic', label: 'Organic' }, { value: 'paid', label: 'Paid' }, { value: 'unknown', label: 'Not sure' }]} onChange={setPaid} />}</Field>
        {where === 'reels' && <Field label="Trial Reel" hint="A trial is shown to people who do not follow you first, so it is only compared with other trials.">{() => <Segmented label="Trial Reel" value={trial} options={[{ value: 'yes', label: 'Trial' }, { value: 'no', label: 'Normal' }, { value: 'unknown', label: 'Not sure' }]} onChange={setTrial} />}</Field>}
        <Field label="Title or first words of the caption">{(id) => <input id={id} className="input" maxLength={500} value={title} placeholder={cut?.name} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label="Audience" hint="Who it was meant for, in your words.">{(id) => <input id={id} className="input" maxLength={300} value={audience} placeholder={project?.brief.audience} onChange={(e) => setAudience(e.target.value)} />}</Field>
        <Field label="Brand" hint="Posts for different brands are never compared.">{(id) => <input id={id} className="input" maxLength={200} value={brand} placeholder={brandOf(project) ?? ''} onChange={(e) => setBrand(e.target.value)} />}</Field>
        {!picked && <Field label="Length" hint={badLength ? <span className="ap-bad">Write it as seconds, or like 0:21.</span> : 'Taken from the cut once one is attached.'}>{(id) => <input id={id} className="input mono" value={length} placeholder="0:21" onChange={(e) => setLength(e.target.value)} />}</Field>}
      </div>
      {!old?.cutId && <section className="ap-postform-cut"><h3>The cut you posted</h3><p className="quiet">Attach it to see which frame, line and sound people were on when they left.</p><CutPicker projectId={sheet.projectId} cutId={sheet.cutId} onPick={setPicked} /></section>}
    </Dialog>
  );
}

export function AttachSheet({ postId, onClose }: { postId: string; onClose(): void }) {
  const record = useRecord(postId), link = useInsights((s) => s.data?.links[postId]), [picked, setPicked] = useState<PickedCut | null>(null), [busy, setBusy] = useState(false);
  if (!record) return null;
  const { post } = record;
  const save = async () => { setBusy(true); const ok = await act(() => insightsApi.attach(postId, picked!), 'The post was not attached.'); setBusy(false); if (ok) onClose(); };
  return (
    <Dialog title="Attach to a cut" width={760} onClose={onClose} foot={<><Button onClick={onClose}>Cancel</Button><Button tone="light" disabled={!picked} busy={busy} onClick={() => void save()}>Attach</Button></>}>
      <p className="ap-dialog-lead">Which cut is “{postTitle(post, link?.cutName)}”{post.durationSec ? `, ${Math.round(post.durationSec * 10) / 10} s long` : ''}?</p>
      {link && !link.gone && <Note>It is attached to “{link.cutName}” now. Choosing again replaces that.</Note>}
      <CutPicker projectId={post.projectId && !link?.gone ? post.projectId : undefined} cutId={link?.gone ? null : post.cutId} onPick={setPicked} />
    </Dialog>
  );
}
