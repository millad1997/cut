/** Recording from the microphone, with the moment the film started so both can be laid on top of each other. */
export interface Take { blob: Blob; name: string; url: string; /** Second of the recording at which the film began to play. */ startsAt: number; recorded: boolean; seconds: number }
export interface Recording { /** 0..1, how loud it is right now. */ level(): number; /** Say when the film starts to play. */ filmStarts(): void; stop(): Promise<Take>; cancel(): void }

/** Why there is no recording, in words that say what to do. */
export function microphoneProblem(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'The browser did not allow CUT to use the microphone. Allow it for this page in the address bar, then press Record again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found. Connect one, or add a recording as a file.';
  if (name === 'NotReadableError') return 'Another program is using the microphone. Close it, then press Record again.';
  return `Recording did not start. ${e instanceof Error ? e.message : String(e)}`;
}
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];

export async function record(): Promise<Recording> {
  // The browser's call processing makes a voice thin and pumps between words, so it stays off.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t)), recorder = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 192_000 }), parts: Blob[] = [];
  const context = new AudioContext(), meter = context.createAnalyser(), samples = new Float32Array(1024);
  meter.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(meter);
  const close = () => { for (const t of stream.getTracks()) t.stop(); void context.close(); };
  recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  await new Promise<void>((ok, no) => { recorder.onstart = () => ok(); recorder.onerror = () => no(new Error('The recorder stopped.')); recorder.start(500); }).catch((e) => { close(); throw e; });
  const began = performance.now();
  let film = began;
  return {
    level() { meter.getFloatTimeDomainData(samples); let peak = 0; for (const x of samples) peak = Math.max(peak, Math.abs(x)); return Math.min(1, Math.max(0, 1 + (20 * Math.log10(peak + 1e-6)) / 54)); },
    filmStarts() { film = performance.now(); },
    stop: () => new Promise((ok) => {
      recorder.onstop = () => { close(); const blob = new Blob(parts, { type: recorder.mimeType }); ok({ blob, name: `My voice.${/mp4/.test(blob.type) ? 'm4a' : /ogg/.test(blob.type) ? 'ogg' : 'webm'}`, url: URL.createObjectURL(blob), startsAt: (film - began) / 1000, recorded: true, seconds: (performance.now() - began) / 1000 }); };
      recorder.stop();
    }),
    cancel() { recorder.onstop = null; if (recorder.state !== 'inactive') recorder.stop(); close(); },
  };
}
export const fromFile = (file: File): Take => ({ blob: file, name: file.name, url: URL.createObjectURL(file), startsAt: 0, recorded: false, seconds: 0 });
