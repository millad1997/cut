/** A synchronised master from several angles: one sound all the way through, and a picture that follows whoever talks. */
import { makeSequence, makeTrack, newId, type AudioClip, type Project, type Transcript } from '@cut/core';
import type { FootageAnalysis } from '../../types.ts';
import { rateOf, sizeOf, subtitlesFor, subtitleTrack, type MasterPlan } from '../master.ts';
import { covers, longform, type AngleGroup, type Chapter } from '../model.ts';

/** Seconds of the event in which somebody laughs, claps or gasps, for showing the reaction. */
export const reactionsOf = (a: FootageAnalysis | undefined): number[] => (a?.sound?.events ?? []).filter((e) => ['laughter', 'applause', 'cheering', 'gasp'].includes(e.label)).map((e) => e.t0);

/** The sound and the subtitles of the event. `replan` then lays the pictures onto it. */
export function planAngles(p: Project, g: AngleGroup, chapters: Chapter[]): MasterPlan {
  const a = p.assets[g.soundId], t: Transcript | null = a?.transcriptId ? p.transcripts[a.transcriptId] ?? null : null, seen = g.angles.filter((x) => p.assets[x.assetId]?.video);
  if (!a?.audio) throw new Error('The recording that carries the sound is no longer in the project.');
  if (!seen.length) throw new Error('None of these recordings has a picture.');
  const lead = p.assets[(seen.find((x) => x.wide) ?? seen[0]).assetId], fps = rateOf(lead), size = sizeOf(lead);
  // As long as the chosen sound runs and at least one camera is recording.
  const from = Math.max(0, Math.min(...seen.map((x) => covers(p, x)[0]))), to = Math.min(a.audio.durationSec, Math.max(...seen.map((x) => covers(p, x)[1]))), duration = Math.max(1, Math.floor(((to - from) * fps.num) / fps.den));
  const sound: AudioClip = { id: newId('clip'), kind: 'audio', name: a.name, start: 0, duration, locked: false, enabled: true, assetId: a.id, sourceIn: from, speed: 1, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'voice', fx: [], clean: false, channel: 'both' };
  const words = (t?.words ?? []).filter((w) => w.t0 >= from && w.t1 <= to).map((w) => ({ ...w, t0: w.t0 - from, t1: w.t1 - from })), pics = makeTrack('visual', 'Picture'), snd = makeTrack('audio', 'Sound', [sound]), caps = subtitleTrack(size, t ? subtitlesFor(words, fps, t) : [], t?.lang ?? 'en');
  const sequence = makeSequence({ name: `${Object.keys(longform(p).groups).length === 1 && p.name.trim() ? p.name.trim() : g.name}, ${seen.length} angles`, ...size, fps, duration, role: 'master', tracks: [pics, caps, snd] });
  return { sequence, info: { assetId: a.id, groupId: g.id, pictureTrack: pics.id, soundTrack: snd.id, captionTrack: caps.id, level: 'none', removals: [], chapters } };
}

