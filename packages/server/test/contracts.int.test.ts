/** The other packages are loaded by name while CUT runs, so the compiler cannot notice a missing export. This does. */
import { expect, test } from 'vitest';
import { Services, type ServiceName } from '../src/services.ts';

const NEEDED: Record<ServiceName, string[]> = {
  website: ['studio', 'analyzeSite', 'recapture'],
  footage: ['studio', 'analyzeFootage'],
  combined: ['studio'],
  film: ['plan', 'thumbnails'],
  research: ['runResearch', 'importResearch', 'confirmScreenshot', 'applyToIdeas'],
  exporter: ['exportKit', 'renderStill', 'mixHash', 'cachedMix', 'encoderInfo'],
  media: ['tools', 'tooOld', 'ffmpeg', 'importAsset', 'buildDerived', 'fingerprintFile', 'frameAt'],
  speech: ['MODELS', 'modelStatus', 'ensureModel', 'importTranscript', 'transcribe', 'createNarrator', 'createWriter', 'writerOptions'],
  assist: ['propose', 'quietSpans'],
  insights: ['InsightsStore', 'previewImport', 'parseRetention', 'findDrops', 'proposeAlternate', 'planOutcome', 'settleOutcome', 'noteFrom', 'assertMayApply', 'creativeVersion', 'KIND_LABEL'],
  director: ['editNotes'],
  renderer: ['FONTS', 'RENDERER_VERSION'],
};
for (const [name, parts] of Object.entries(NEEDED)) test(`${name} has what the server calls`, async () => {
  const services = new Services({}, () => undefined);
  await expect(services.use(name as 'media', ...(parts as 'ffmpeg'[]))).resolves.toBeDefined();
});
