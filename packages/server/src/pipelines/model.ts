import type { TaskSpec } from '../jobs.ts';
import type { Kit } from './shared.ts';

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
/** Resumable because the downloader keeps the part it already has. */
export const modelTask = (kit: Kit): TaskSpec => ({
  lane: 'light', resumable: true,
  async run(t) {
    t.stages([{ id: 'download', label: 'Downloading' }]);
    const { ensureModel } = await kit.services.use('speech', 'ensureModel');
    await t.step('download', () => ensureModel(String(t.input.modelId), { signal: t.signal, onProgress: (p) => {
      const unpacking = p.stage === 'unpacking', checking = p.stage === 'checking';
      t.update('download', { state: 'running', label: unpacking ? 'Unpacking' : checking ? 'Checking the download' : 'Downloading', progress: !unpacking && p.total ? p.bytes / p.total : null, detail: unpacking ? undefined : `${mb(p.bytes)}${p.total ? ` of ${mb(p.total)}` : ''}` });
    } }));
    kit.services.forgetVoices();
  },
});
