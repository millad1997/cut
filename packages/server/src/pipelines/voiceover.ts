/**
 * A person's own voice in place of the narration. The recording is listened to first; its words decide where each line goes and
 * what the subtitles say. Everything it changes in a cut is one undoable step.
 */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  captionClips, clipEnd, CUE_PRESETS, flattenCaptions, fpsNumber, makeTrack, newId, walk, type Asset, type AudioClip, type CaptionClip, type Project, type TimedWord, type Transcript,
} from '@cut/core';
import { alignText, matchWords } from '@cut/speech/listen/align.ts';
import { spokenWords } from '@cut/speech/speak/spoken.ts';
import { notFound, UserError } from '../errors.ts';
import { claimName, toRelative } from '../files.ts';
import type { TaskSpec } from '../jobs.ts';
import { errorText, plural, type Kit } from './shared.ts';

// ───────────────────────────── the script ─────────────────────────────

export interface ScriptLine { id: string; text: string; /** Frames of the cut. */ from: number; to: number; /** False for words that are only on screen. */ spoken: boolean }

const ENDS = /[.!?…]["'”’)]*$/;
/** What a cut says, in order: its narration or speech, or else the words on screen. */
export function scriptOf(p: Project, sequenceId: string): ScriptLine[] {
  const seq = p.sequences[sequenceId], all = flattenCaptions(p, sequenceId), lang = all.some((c) => (c.track.lang ?? 'en') === p.brief.language) ? p.brief.language : all[0]?.track.lang ?? 'en';
  const cues = all.filter((c) => (c.track.lang ?? 'en') === lang);
  if (cues.length) {
    const out: ScriptLine[] = [];
    for (const c of cues) {
      const last = out.at(-1), text = c.clip.text.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim(); // “[laughs]” describes a sound and is not read out
      if (!text) continue;
      // Captions burned into the picture come a few words at a time. To be read aloud they have to be sentences again.
      if (c.track.burnIn && last && !ENDS.test(last.text) && c.from - last.to < fpsNumber(seq.fps) * 0.6) { last.text += ` ${text}`; last.to = c.to; } else out.push({ id: c.clip.id, text, from: c.from, to: c.to, spoken: true });
    }
    return out;
  }
  const seen = new Set<string>(), out: ScriptLine[] = [];
  walk(p, sequenceId, (c, track, _s, _o, from, to) => {
    // What starts in lower case is the unit beside a number, and nobody reads that out by itself.
    if (c.kind !== 'text' || track.hidden || !/\p{L}{2}/u.test(c.text) || /^\s*\p{Ll}/u.test(c.text)) return;
    const text = c.text.replace(/\s+/g, ' ').trim(), key = text.toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push({ id: c.id, text, from, to, spoken: false }); }
  });
  return out.sort((a, b) => a.from - b.from);
}

// ───────────────────────────── fitting ─────────────────────────────

/** One stretch of the recording and the frame it starts on. */
export interface Piece { t0: number; t1: number; at: number; /** Words for the subtitles, in seconds of the recording. */ words: TimedWord[] }
export interface Fit { pieces: Piece[]; /** 0..1: how much of the script was really said. */ agreement: number; /** Lines that had to start later than planned, because the one before took longer. */ late: number }

const said = (text: string): string[] => spokenWords(text).flatMap((w) => w.said.toLowerCase().split(/[\s-]+/)).map((w) => w.replace(/[^\p{L}\p{N}']/gu, '')).filter(Boolean);

/** Gives every recorded word to a line of the script. Words nobody expected go with the line they were said next to. */
export function wordsByLine(lines: string[], words: TimedWord[]): { owner: number[]; agreement: number } {
  const a = lines.flatMap((l, line) => said(l).map((p) => ({ line, p }))), b = words.flatMap((w, word) => said(w.text).map((p) => ({ word, p })));
  const match = matchWords(a.map((x) => x.p), b.map((x) => x.p)), owner = new Array<number>(words.length).fill(-1);
  a.forEach((x, i) => { if (match[i] >= 0 && owner[b[match[i]].word] < 0) owner[b[match[i]].word] = x.line; });
  for (let i = 1, top = -1; i <= words.length; i++) { const o = owner[i - 1]; if (o >= 0) { if (o < top) owner[i - 1] = -1; else top = o; } }
  const telling = a.map((_, i) => i).filter((i) => a[i].p.length >= 3), agreement = telling.filter((i) => match[i] >= 0).length / Math.max(1, telling.length);

  const has = new Set(owner.filter((o) => o >= 0));
  for (let i = 0; i < words.length; i++) {
    if (owner[i] >= 0) continue;
    let end = i;
    while (end < words.length && owner[end] < 0) end++;
    const before = i ? owner[i - 1] : -1, after = end < words.length ? owner[end] : lines.length;
    // Lines in between that were not recognised at all, plus the neighbours: they share this stretch, divided at its longest pauses.
    const silent = Array.from({ length: Math.max(0, after - before - 1) }, (_, k) => before + 1 + k).filter((l) => !has.has(l));
    const takers = [...(before >= 0 ? [before] : []), ...silent, ...(after < lines.length ? [after] : [])], gaps: { at: number; size: number }[] = [];
    for (let k = i; k <= end; k++) if (k > 0 && k < words.length && (k > i || before >= 0) && (k < end || after < lines.length)) gaps.push({ at: k, size: words[k].t0 - words[k - 1].t1 });
    const cuts = gaps.sort((x, y) => y.size - x.size).slice(0, takers.length - 1).map((g) => g.at).sort((x, y) => x - y);
    for (let k = i; k < end; k++) owner[k] = takers[cuts.filter((c) => c <= k).length] ?? takers.at(-1) ?? 0;
    i = end;
  }
  return { owner, agreement };
}

const LEAD = 0.08, TAIL = 0.2;
/** The words as the script spells them when they were said as written, and as they were heard otherwise. */
function captionWords(line: string | null, heard: TimedWord[]): TimedWord[] {
  if (line) {
    const script = said(line), hits = matchWords(script, heard.flatMap((w) => said(w.text))).reduce((n, j) => n + (j >= 0 ? 1 : 0), 0);
    if (hits / Math.max(1, script.length) >= 0.6) return alignText(line, heard, heard[0].t0, heard.at(-1)!.t1).words.filter((w) => w.t1 > w.t0);
  }
  // What was heard is one stretch out of running speech; on screen it stands by itself.
  return heard.map((w, i) => ({ ...w, text: (i ? w.text : w.text.charAt(0).toUpperCase() + w.text.slice(1)).replace(i === heard.length - 1 ? /[,;:]$/ : /$^/, '.') }));
}

/** Each line at the moment the script had it. A line that runs long pushes the next one back rather than talking over it. */
export function fitLines(script: ScriptLine[], words: TimedWord[], fps: number): Fit {
  const { owner, agreement } = wordsByLine(script.map((l) => l.text), words), pieces: Piece[] = [];
  let free = 0, late = 0;
  script.forEach((line, n) => {
    const mine = words.map((w, i) => ({ w, i })).filter(({ i }) => owner[i] === n);
    if (!mine.length) return;
    const first = mine[0], last = mine.at(-1)!, prev = words[first.i - 1], next = words[last.i + 1];
    const t0 = Math.max(prev ? (prev.t1 + first.w.t0) / 2 : 0, first.w.t0 - LEAD), t1 = next ? Math.min((last.w.t1 + next.t0) / 2, last.w.t1 + TAIL) : last.w.t1 + TAIL;
    const at = Math.max(line.from, free);
    if (at > line.from + 3) late++;
    pieces.push({ t0, t1, at, words: captionWords(line.text, mine.map((x) => x.w)) });
    free = at + Math.round((t1 - t0) * fps) + 2;
  });
  return { pieces, agreement, late };
}

/** The whole recording as one piece, for a voice recorded while watching. `startsAt` is the second at which the film began. */
export function inOnePiece(script: ScriptLine[], words: TimedWord[], length: number, startsAt: number, fps: number): Fit {
  const from = Math.max(startsAt, words.length ? words[0].t0 - 0.15 : startsAt), to = words.length ? Math.min(length, words.at(-1)!.t1 + 0.35) : length, heard = words.filter((w) => w.t1 > from);
  const { owner, agreement } = script.length && heard.length ? wordsByLine(script.map((l) => l.text), heard) : { owner: [], agreement: 0 };
  // Free speech is not cut up along a script it does not follow.
  const text = heard.length && agreement >= 0.6 ? script.flatMap((l, n) => { const mine = heard.filter((_, i) => owner[i] === n); return mine.length ? captionWords(l.text, mine) : []; }) : [];
  return { pieces: to > from ? [{ t0: from, t1: to, at: Math.round((from - startsAt) * fps), words: text.length ? text : heard }] : [], agreement, late: 0 };
}

// ───────────────────────────── placing ─────────────────────────────

export type Original = 'keep' | 'lower' | 'off';
export interface Placing { cutId: string; asset: Asset; transcript: Transcript | null; pieces: Piece[]; gain: number; original: Original }
export interface Placed { /** Seconds of speech that did not fit before the end of the cut. */ spill: number; removed: number; /** Whether the subtitles now say what was recorded: everywhere, only where it is heard, or not at all. */ subtitles: 'all' | 'there' | 'none'; notes: string[] }

const TRACK = 'Your voice';
/** Puts the pieces into the cut: the part before the handoff into the opening that is switched on, the rest into the body. */
export function placeVoice(d: Project, o: Placing): Placed {
  const cut = d.cuts.find((c) => c.id === o.cutId), main = cut && d.sequences[cut.sequenceId];
  if (!cut || !main) throw notFound('That cut');
  const fps = fpsNumber(main.fps), open = main.openings, opening = open ? d.sequences[open.variants.find((v) => v.id === open.active)?.sequenceId ?? ''] : undefined, handoff = opening ? open!.handoff : 0;
  const homes = [{ seq: main, from: handoff, to: main.duration }, ...(opening ? [{ seq: opening, from: 0, to: handoff }] : [])], notes: string[] = [];
  let removed = 0, spill = 0, translated = false, subtitles = 'none' as Placed['subtitles'];

  for (const { seq, from, to } of homes) {
    let speech = 0;
    for (const t of seq.tracks) if (t.kind === 'audio') {
      const stays = t.clips.filter((c) => !(c.kind === 'audio' && ['narration', 'voiceover'].includes(d.assets[c.assetId]?.origin)));
      removed += t.clips.length - stays.length; speech += t.clips.length - stays.length;
      t.clips = stays;
      if (o.original !== 'keep') for (const c of t.clips) if (c.kind === 'audio' && d.assets[c.assetId]?.origin === 'import') {
        if (o.original === 'off') c.enabled = false; else c.gain = typeof c.gain === 'number' ? c.gain - 14 : 'keys' in c.gain ? { keys: c.gain.keys.map((k) => ({ ...k, v: k.v - 14 })) } : { expr: `(${c.gain.expr}) - 14`, ...(c.gain.base !== undefined && { base: c.gain.base - 14 }) };
      }
    }
    seq.tracks = seq.tracks.filter((t) => t.name !== TRACK && (t.kind !== 'audio' || t.clips.length > 0));

    // Frames here are those of the finished cut. An opening starts at zero too, so both sequences share them.
    const clips: AudioClip[] = [], cues: CaptionClip[] = [], held = main.tracks.concat(opening?.tracks ?? []).find((t) => t.kind === 'caption' && t.burnIn && t.clips.length);
    for (const p of o.pieces) {
      const end = p.at + Math.max(1, Math.round((p.t1 - p.t0) * fps)), a = Math.max(p.at, from), b = Math.min(end, to);
      if (seq === main && end > main.duration) spill += (end - Math.max(p.at, main.duration)) / fps;
      if (b > a) clips.push({ id: newId('clip'), kind: 'audio', name: 'Your voice', start: a, duration: b - a, locked: false, enabled: true, assetId: o.asset.id, sourceIn: p.t0 + (a - p.at) / fps, speed: 1, clean: false, channel: 'both', gain: o.gain, pan: 0, fadeIn: a === p.at ? 2 : 0, fadeOut: b === end ? 3 : 0, bus: 'voice', fx: [] });
      const here = p.words.map((w) => ({ ...w, t0: p.at / fps + w.t0 - p.t0, t1: p.at / fps + w.t1 - p.t0 })).filter((w) => { const f = Math.round(w.t0 * fps); return f >= from && f < to; });
      cues.push(...captionClips(here, main.fps, held ? CUE_PRESETS.standard : CUE_PRESETS.subtitle));
    }
    cues.sort((x, y) => x.start - y.start).forEach((c, i) => { const stop = Math.min(to, cues[i + 1]?.start ?? Infinity); if (clipEnd(c) > stop) c.duration = Math.max(1, stop - c.start); });
    if (clips.length) seq.tracks.push(makeTrack('audio', TRACK, clips));

    // Subtitles follow whatever leads. Speech that was turned down keeps its own wherever the new voice is silent.
    const old = seq.tracks.filter((t) => t.kind === 'caption'), alone = speech > 0 || o.original === 'off' || !old.some((t) => t.clips.length);
    if (!o.pieces.some((p) => p.words.length) || (!alone && o.original === 'keep')) continue;
    const lang = o.transcript?.lang.slice(0, 2) ?? 'en', target = old.find((t) => (t.lang ?? 'en') === lang) ?? old[0], over = (c: CaptionClip) => clips.some((v) => c.start < clipEnd(v) && clipEnd(c) > v.start);
    if (alone) { if (old.some((t) => t !== target && t.clips.length)) translated = true; for (const t of old) if (t !== target) t.clips = []; }
    if (target) { target.clips = [...(alone ? [] : target.clips.filter((c) => !over(c as CaptionClip))), ...cues].sort((a, b) => a.start - b.start); if (alone) target.lang = lang; } else if (cues.length) seq.tracks.push(makeTrack('caption', 'Subtitle file only', cues, { lang, burnIn: false }));
    if (cues.length) subtitles = alone && subtitles !== 'there' ? 'all' : 'there';
  }

  d.assets[o.asset.id] = o.asset;
  if (o.transcript) d.transcripts[o.transcript.id] = o.transcript;
  cut.direction.voice = 'voiceover';
  cut.direction.sound = ['Your own voice.', ...cut.direction.sound.split(/(?<=[.!?”])\s+/).filter((s) => !/narrat|spoken explanation|premise in the first second|your own voice|while the screen shows it/i.test(s))].join(' ');
  // The narrator is gone from what is heard, and so is the reason to say that a computer spoke.
  const label = /[^.]*\b(computer-generated voice|synthetic voice|AI voice)\b[^.]*\.\s*([^.]*\bAI label\b[^.]*\.)?\s*/i, disclosed = !!cut.post.disclosure && label.test(cut.post.disclosure);
  if (removed && disclosed) cut.post.disclosure = cut.post.disclosure!.replace(label, '').trim() || undefined;
  if (translated) notes.push('Translated subtitles belonged to the narration, so they were taken out.');
  if (open && open.variants.length > 1 && o.pieces.some((p) => p.at < handoff)) notes.push(`Your voice is in the opening that is switched on. ${open.variants.length === 2 ? 'The other opening still sounds' : `The other ${open.variants.length - 1} openings still sound`} as before.${removed && disclosed ? ' The note about a computer voice was taken out of the post text, so add it again if you switch.' : ''}`);
  return { spill, removed, subtitles, notes };
}

// ───────────────────────────── the job ─────────────────────────────

export interface VoiceoverInput { cutId: string; /** The uploaded recording, inside the project folder. */ file: string; name: string; recorded: boolean; place: 'lines' | 'whole'; /** Second of the recording at which the film began to play. */ startsAt: number; original: Original }
const WANTED_LUFS = -19, PEAK_DB = -1.5;

export const voiceoverTask = (kit: Kit): TaskSpec => ({
  lane: 'light', resumable: true,
  async run(t) {
    const input = t.input as unknown as VoiceoverInput, { dir } = await kit.store.read(t.projectId);
    t.stages([{ id: 'read', label: 'Reading your recording', weight: 1 }, { id: 'listen', label: 'Listening for the words', weight: 4 }, { id: 'place', label: 'Placing it in the cut', weight: 1 }]);
    const known = t.memo.asset as Asset | undefined;
    const { asset, gain } = known ? { asset: known, gain: t.memo.gain as number } : await t.step('read', async () => {
      const { ffmpeg, importAsset, buildDerived } = await kit.services.use('media', 'ffmpeg', 'importAsset', 'buildDerived');
      const wav = await claimName(join(dir, 'media', 'voiceover'), `${input.name.replace(/\.[^.]+$/, '') || 'voice'}.wav`);
      // A browser recording carries no length and an odd rate; as a plain WAV it behaves like every other sound in the project.
      await ffmpeg(['-y', '-i', input.file, '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', wav], { signal: t.signal }).catch(async (e) => { await rm(wav, { force: true }); if (t.signal.aborted) throw e; await rm(input.file, { force: true }); throw new UserError('This file has no sound that CUT can read.', { hint: errorText(e), retryable: false }); });
      const { decodeWav } = await import('@cut/audio'), { loudness } = await import('@cut/audio/loudness.ts'), level = loudness(decodeWav(new Uint8Array(await readFile(wav))));
      if (!(level.integrated > -58)) { await Promise.all([wav, input.file].map((f) => rm(f, { force: true }))); throw new UserError('Nothing can be heard in this recording.', { hint: input.recorded ? 'Check that the right microphone is chosen and allowed for this page, then record again.' : 'Choose another file.', retryable: false }); }
      const made = await importAsset(wav, { origin: 'voiceover', name: input.name.replace(/\.[^.]+$/, '') || 'My voice', projectDir: dir });
      made.file = { ...made.file, scope: 'project', path: toRelative(dir, wav) };
      made.rights = { provenance: input.recorded ? 'Recorded by you in CUT' : `Your own recording, added from ${input.name}`, allowed: {} };
      made.derived = await buildDerived(made, dir, { signal: t.signal, onProgress: () => undefined });
      await rm(input.file, { force: true });
      const lift = Math.max(-18, Math.min(24, WANTED_LUFS - level.integrated, PEAK_DB - level.truePeak)), out = { asset: made, gain: Math.round(lift * 10) / 10 };
      t.remember(out);
      return out;
    });
    if (known) t.update('read', { state: 'done' });

    const { project } = await kit.store.read(t.projectId), cut = project.cuts.find((c) => c.id === input.cutId), seq = cut && project.sequences[cut.sequenceId];
    if (!cut || !seq) throw new UserError('This cut was removed in the meantime.', { retryable: false });
    let transcript: Transcript | null = null;
    try {
      transcript = await t.step('listen', async (onProgress) => {
        const { transcribe } = await kit.services.use('speech', 'transcribe');
        return transcribe(join(dir, asset.derived.audio ?? asset.file.path), { assetId: asset.id, lang: project.brief.language, diarize: false, signal: t.signal, onProgress });
      });
    } catch (e) {
      if (t.signal.aborted) throw e;
      t.warn(`CUT could not listen to the recording, so it was placed as one piece and the subtitles are unchanged. ${errorText(e)}`);
    }

    await t.step('place', async () => {
      const words = (transcript?.words ?? []).filter((w) => w.t1 > input.startsAt).map(({ t0, t1, text }) => ({ t0, t1, text })), script = scriptOf(project, cut.sequenceId), fps = fpsNumber(seq.fps), length = asset.audio?.durationSec ?? 0;
      let fit = input.place === 'lines' && words.length && script.length ? fitLines(script, words, fps) : null;
      // When the words are not the script's, there is no line to put them on, and guessing would scatter the sentence.
      if (fit && fit.agreement < 0.4) { fit = null; t.warn('You said something other than the script, so your recording was placed as one piece from the start.'); }
      const how = fit ? 'lines' : 'whole', used = fit ?? inOnePiece(script, words, length, input.startsAt, fps);
      if (transcript && !transcript.words.length) t.warn('No words were recognised in this recording, so the subtitles are unchanged.');
      const own = { ...asset, ...(transcript && { transcriptId: transcript.id }) };
      let placed: Placed | undefined;
      await kit.store.change(t.projectId, `Use your voice in “${cut.name}”`, (d) => { placed = placeVoice(d, { cutId: cut.id, asset: own, transcript, pieces: used.pieces, gain, original: input.original }); }, { origin: 'user' });
      for (const n of placed!.notes) t.warn(n);
      if (used.late) t.warn(`${plural(used.late, 'line')} ${used.late === 1 ? 'starts' : 'start'} later than the narration did, because you took longer over the one before.`);
      if (placed!.spill > 0.15) t.warn(`Your recording is ${placed!.spill.toFixed(1)} seconds longer than the cut, so its end is not heard. Record it faster, or make the cut longer in the editor.`);
      if (words.length && used.agreement < 0.6 && script.some((l) => !l.spoken)) t.warn('The words on screen still follow the original script.');
      t.result({ cutId: cut.id, sequenceId: cut.sequenceId, assetId: asset.id, placed: how, pieces: used.pieces.length, words: words.length, agreement: Math.round(used.agreement * 100) / 100, replaced: placed!.removed, subtitles: placed!.subtitles });
    });
  },
});
