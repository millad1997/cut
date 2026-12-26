import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { harness } from './helpers.ts';

/** Kills a busy server without warning, several times at different moments, and checks that nothing confirmed was lost. */
test('every confirmed change survives a kill, together with its undo step', async () => {
  const h = await harness();
  const { project } = (await h.call('POST', '/api/projects', { name: 'Start' })).body;
  await h.server.close();
  try {
    for (const lines of [3, 57, 140]) {
      const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('./crash-child.ts', import.meta.url)), h.home, project.id], { stdio: ['ignore', 'pipe', 'inherit'] });
      let out = '';
      await new Promise<void>((resolve) => {
        child.stdout.setEncoding('utf8').on('data', (s: string) => { out += s; if (out.split('\n').length > lines) child.kill('SIGKILL'); });
        child.on('close', () => resolve());
      });
      const confirmed = out.split('\n').slice(0, -1).map((l) => ({ rev: Number(l.split(' ')[0]), name: l.slice(l.indexOf(' ') + 1) }));
      const last = confirmed[confirmed.length - 1];

      await h.restart();
      const now = await h.project(project.id);
      expect(now.rev).toBeGreaterThanOrEqual(last.rev);
      expect(now.rev).toBeLessThanOrEqual(last.rev + 1); // one change may have reached the disk before it could be confirmed
      if (now.rev === last.rev) expect(now.project.name).toBe(last.name);
      expect(now.canUndo).toBe(true);
      const undone = (await h.call('POST', `/api/projects/${project.id}/undo`)).body;
      expect(undone.project.name).not.toBe(now.project.name);
      await h.server.close();
    }
    await h.restart();
  } finally { await h.dispose(); }
}, 60_000);
