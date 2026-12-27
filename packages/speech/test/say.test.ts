import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { encodeWav } from '@cut/audio/wav.ts';
import { sayLine, sayVoices } from '../src/speak/say.ts';

/** A stand-in for /usr/bin/say with the same arguments, because the real one only exists on macOS. */
let dir: string, bin: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'cut-say-')); bin = join(dir, 'say');
  writeFileSync(join(dir, 'tone.wav'), encodeWav({ sampleRate: 24_000, channels: [new Float32Array(2400).fill(0.1)] }, 16));
  writeFileSync(bin, `#!/bin/sh
if [ "$2" = "?" ]; then printf 'Samantha            en_US    # Hello\\nGrandma (English (UK)) en_GB    # Hello\\nThomas              fr_FR    # Bonjour\\n'; exit 0; fi
for a in "$@"; do printf '%s\\n' "$a"; done > "${dir}/args"
[ "$2" = "Nobody" ] && { echo "Voice not found" >&2; exit 1; }
cp "\${10}" "${dir}/script"
cp "${dir}/tone.wav" "$6"
`);
  chmodSync(bin, 0o755);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('lists voices in the asked language', async () => { expect((await sayVoices('en', bin)).map((v) => v.id)).toEqual(['say:Samantha', 'say:Grandma (English (UK))']); });
it('hands the text over in a file, never as an option or a shell string', async () => {
  const out = join(dir, 'out.wav');
  await sayLine({ text: '-v $(touch x); "quoted"', voice: 'say:Samantha', speed: 1, out, bin });
  expect(readFileSync(join(dir, 'args'), 'utf8').trim().split('\n')).toEqual(['-v', 'Samantha', '-r', '178', '-o', out, '--file-format=WAVE', '--data-format=LEI16@24000', '-f', `${out}.txt`]);
  expect(readFileSync(join(dir, 'script'), 'utf8')).toBe('-v $(touch x); "quoted"');
  expect(readFileSync(out).length).toBeGreaterThan(4000);
});
it('reports what macOS said when it fails', async () => { await expect(sayLine({ text: 'x', voice: 'say:Nobody', speed: 1, out: join(dir, 'n.wav'), bin })).rejects.toThrow('Voice not found'); });
