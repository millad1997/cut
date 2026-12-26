import { DEFAULT_RENDER } from '@cut/core';
import { importAsset } from '@cut/media';
import { renderSequence } from '../src/index.ts';
import { caption, project, text, video } from './builders.ts';
const dir = '/home/user/cut/.cut-test/export/big';
const a = await importAsset('/home/user/cut/.cut-test/export/media/phone.mp4');
const [W, H] = [1080, 1920];
const p = project({ width: W, height: H, duration: 90, assets: [a], visual: [[video(a.id, 0, 120, W, H)], [text('Can we even go?', 0, 70, W, H)]], captions: [caption('It hummed for a whole week', 20, 60)] });
await renderSequence({ project: p, projectDir: dir, sequenceId: 'main', settings: { ...DEFAULT_RENDER }, outFile: dir + '/t.mp4' });
