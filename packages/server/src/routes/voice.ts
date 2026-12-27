/** Voices: hearing the narrators, reading a cut's script, and putting a person's own recording in a cut. */
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { framesToSec } from '@cut/core';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { limiter } from '../cache.ts';
import { notFound, UserError } from '../errors.ts';
import { claimName, safeName, sendFile } from '../files.ts';
import { scriptOf, type VoiceoverInput } from '../pipelines/voiceover.ts';

/** Says nothing about any product, so the same sample serves every project. */
export const SAMPLE = 'This is how I sound. One short line, and then another one after a pause.';
const Fields = z.object({
  place: z.enum(['lines', 'whole']).default('lines'), startsAt: z.coerce.number().min(0).max(120).default(0), original: z.enum(['keep', 'lower', 'off']).default('keep'), recorded: z.enum(['yes', 'no']).default('no'),
});

export function voiceRoutes(app: App): void {
  const { http, store, jobs, services } = app, speaking = limiter(1);

  http.get('/api/voices', async () => {
    const n = await services.narrator();
    return n ? { engine: n.label, local: n.local, voices: n.voices, sample: SAMPLE } : { engine: null, local: true, voices: [], sample: SAMPLE };
  });
  /** Spoken once per voice and kept, so listening again costs nothing. */
  http.get<Params<'v'>>('/api/voices/:v/sample', async (req, reply) => {
    const n = await services.narrator();
    if (!n) throw new UserError('No narrator is installed.', { status: 409, hint: 'Download the voices under Setup.' });
    if (!n.voices.some((v) => v.id === req.params.v)) throw notFound('That voice');
    const folder = join(app.home, 'voices'), r = await speaking(() => n.speak({ projectDir: folder, lines: [{ id: 'sample', text: SAMPLE }], voice: req.params.v }));
    return sendFile(req, reply, join(folder, r.asset.file.path), { cache: 'private, max-age=86400', type: 'audio/wav' });
  });

  http.get<Params<'id' | 'c'>>('/api/projects/:id/cuts/:c/script', async (req) => {
    const { project } = await store.read(req.params.id), cut = project.cuts.find((c) => c.id === req.params.c), seq = cut && project.sequences[cut.sequenceId];
    if (!cut || !seq) throw notFound('That cut');
    return { lines: scriptOf(project, cut.sequenceId).map((l) => ({ id: l.id, text: l.text, spoken: l.spoken, from: framesToSec(l.from, seq.fps), to: framesToSec(l.to, seq.fps) })), seconds: framesToSec(seq.duration, seq.fps) };
  });

  http.post<Params<'id' | 'c'>>('/api/projects/:id/cuts/:c/voiceover', async (req) => {
    const { project, dir } = await store.read(req.params.id), cut = project.cuts.find((c) => c.id === req.params.c);
    if (!cut || !project.sequences[cut.sequenceId]) throw notFound('That cut');
    if (!req.isMultipart()) throw new UserError('Send the recording as a file.');
    const fields: Record<string, unknown> = {};
    let file: string | null = null, name = 'My voice';
    try {
      for await (const part of req.parts({ limits: { files: 1, fileSize: 2 * 1024 ** 3 } })) {
        if (part.type !== 'file') { fields[part.fieldname] = part.value; continue; }
        name = safeName(part.filename, 'voice.webm');
        file = await claimName(join(dir, 'media', 'voiceover'), `incoming-${name}`);
        await pipeline(part.file, createWriteStream(file));
        if (part.file.truncated) throw new UserError('This recording is larger than 2 GB.', { status: 413, retryable: false });
      }
      if (!file) throw new UserError('No recording was received.');
      const f = read(Fields, fields), input: VoiceoverInput = { cutId: cut.id, file, name, recorded: f.recorded === 'yes', place: f.place, startsAt: f.startsAt, original: f.original };
      return jobs.add({ task: 'voiceover', kind: 'media', projectId: project.id, title: `Putting your voice in ${cut.name}`, input: { ...input, only: 'voiceover' } });
    } catch (e) { if (file) await rm(file, { force: true }); throw e; }
  });
}
