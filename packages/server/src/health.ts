import { access } from 'node:fs/promises';
import type { Capability, Health } from '@cut/core';
import type { App } from './app.ts';
import { hintOf, messageOf } from './errors.ts';

const FRESH_MS = 5000;
const cached = new WeakMap<App, { at: number; value: Promise<Capability[]> }>();

/** What works on this computer right now, and what to do about the rest. */
export async function healthOf(app: App): Promise<Health> {
  let c = cached.get(app);
  if (!c || Date.now() - c.at > FRESH_MS) { c = { at: Date.now(), value: capabilities(app) }; cached.set(app, c); }
  return { ok: true, version: app.version, platform: process.platform, arch: process.arch, dataDir: app.home, capabilities: [...await c.value, research(app)] };
}

async function capabilities(app: App): Promise<Capability[]> {
  const parts = await Promise.all([ffmpeg(app), encoder(app), browser(), models(app), writer(app)]);
  return parts.flat();
}

async function ffmpeg(app: App): Promise<Capability[]> {
  const base = { id: 'ffmpeg', label: 'Video tools (ffmpeg)', local: true };
  try {
    const { tools, ffmpeg, tooOld } = await app.services.use('media', 'tools', 'ffmpeg', 'tooOld');
    const version = /version (\S+)/.exec((await ffmpeg(['-version'], { capture: 'stdout' })).toString())?.[1] ?? '';
    if (tooOld(version)) return [{ ...base, status: 'missing', detail: `${tools.ffmpeg} is version ${version}. CUT needs 5.1 or newer, so recordings cannot be opened.`, fix: { label: 'Update ffmpeg', action: 'command', value: process.platform === 'darwin' ? 'brew upgrade ffmpeg' : './cut doctor' } }];
    return [{ ...base, status: 'ready', detail: `${tools.ffmpeg} and ${tools.ffprobe}` }];
  } catch (e) {
    return [{ ...base, status: 'missing', detail: [messageOf(e), hintOf(e)].filter(Boolean).join(' '), fix: { label: 'Install ffmpeg', action: 'command', value: process.platform === 'darwin' ? 'brew install ffmpeg' : 'sudo apt install ffmpeg' } }];
  }
}
async function encoder(app: App): Promise<Capability[]> {
  const base = { id: 'encoder', label: 'Hardware encoding', local: true };
  try {
    const info = await (await app.services.use('exporter', 'encoderInfo')).encoderInfo();
    return [{ ...base, status: info.hardware ? 'ready' : 'optional', detail: info.hardware ? `${info.hardware}. ${info.reason}` : `Not available, so videos are encoded in software, which is slower but looks the same. ${info.reason}` }];
  } catch (e) { return [{ ...base, status: 'missing', detail: [messageOf(e), hintOf(e)].filter(Boolean).join(' ') }]; }
}
async function browser(): Promise<Capability[]> {
  const base = { id: 'browser', label: 'Browser for filming websites', local: true };
  const fix = { label: 'Install the browser', action: 'command' as const, value: 'npx playwright install chromium' };
  try {
    const spec = 'playwright';
    const { chromium } = (await import(spec)) as { chromium: { executablePath(): string } };
    const path = process.env.CUT_CHROMIUM ?? chromium.executablePath();
    return [await access(path).then(() => ({ ...base, status: 'ready' as const, detail: path }), () => ({ ...base, status: 'missing' as const, detail: 'It has not been downloaded yet, so websites cannot be filmed.', fix }))];
  } catch (e) { return [{ ...base, status: 'missing', detail: messageOf(e), fix }]; }
}
async function models(app: App): Promise<Capability[]> {
  try {
    const { MODELS, modelStatus } = await app.services.use('speech', 'MODELS', 'modelStatus');
    return MODELS.map((m) => {
      const ready = modelStatus(m.id).state === 'ready';
      const core = m.tier === undefined || m.tier === 'core';
      return { id: `model:${m.id}`, label: m.label, local: true, status: ready ? 'ready' : core ? 'missing' : 'optional', detail: ready ? 'Installed' : (m.purpose ?? 'Not installed'), ...(!ready && { fix: { label: 'Download', action: 'download' as const, value: m.id, ...(m.bytes && { bytes: m.bytes }) } }) };
    });
  } catch (e) { return [{ id: 'models', label: 'Speech and writing', status: 'missing', local: true, detail: [messageOf(e), hintOf(e)].filter(Boolean).join(' ') }]; }
}
/** Who suggests wording, and whether project text goes to another computer for it. */
export async function writer(app: App): Promise<Capability> {
  const w = await app.services.writerSetUp();
  if (!w) return { id: 'writer', label: 'Writer', status: 'optional', local: true, detail: 'None is set up, so CUT uses its own wording.' };
  if (w.local) return { id: 'writer', label: w.label, status: 'ready', local: true, detail: 'Suggests wording. Nothing leaves this computer for it.' };
  const known = await app.services.use('speech', 'writerOptions').then((s) => s.writerOptions()).then((l) => l.find((o) => w.id.startsWith(`${o.id}:`))?.detail, () => undefined);
  return { id: 'writer', label: w.label, status: 'ready', local: false, detail: `${known ?? 'Sends facts and lines of your project to another computer.'} Confidential projects never use it.` };
}
/** Only what happens to new projects. Inside a project its own switch decides. */
export function research(app: App): Capability {
  const on = app.prefs.get<string>('research', 'off') === 'on';
  return { id: 'research', label: 'Trend research', status: on ? 'ready' : 'optional', local: false, detail: `${on ? 'On for new projects. When you make cuts, it sends' : 'Off for new projects. Where you turn it on, it sends'} everyday words from the topic to public sources. The project shows them first.` };
}
