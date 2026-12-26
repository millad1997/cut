import type { Pcm } from './pcm.ts';
import { clamp, frameCount } from './pcm.ts';

export type WavBits = 16 | 24 | 32;

/** Header for a WAV whose samples follow separately, so a long mix can be written to disk block by block. 32 means float. */
export function wavHeader(frames: number, channels: number, sampleRate: number, bits: WavBits = 24): Uint8Array {
  const align = (channels * bits) / 8, size = frames * align;
  if (size > 0xffff_ff00) throw new Error('This recording is too long for one WAV file (the format stops at 4 GB). Export a shorter range or 16-bit audio.');
  const b = new Uint8Array(44), v = new DataView(b.buffer);
  const tag = (at: number, s: string) => { for (let i = 0; i < 4; i++) b[at + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + size + (size & 1), true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, bits === 32 ? 3 : 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * align, true); v.setUint16(32, align, true); v.setUint16(34, bits, true);
  tag(36, 'data'); v.setUint32(40, size, true);
  return b;
}

/** Interleaved little-endian samples. Values outside -1..1 are clamped, except in float files. */
export function encodeSamples(pcm: Pcm, bits: WavBits = 24): Uint8Array {
  const n = frameCount(pcm), nc = pcm.channels.length, out = new Uint8Array((n * nc * bits) / 8);
  if (bits === 32) {
    const v = new DataView(out.buffer);
    for (let c = 0; c < nc; c++) { const x = pcm.channels[c]; for (let i = 0; i < n; i++) v.setFloat32((i * nc + c) * 4, x[i], true); }
  } else if (bits === 16) {
    for (let c = 0; c < nc; c++) {
      const x = pcm.channels[c];
      for (let i = 0, o = c * 2; i < n; i++, o += nc * 2) { const s = Math.round(clamp(x[i], -1, 1) * 32767); out[o] = s; out[o + 1] = s >> 8; }
    }
  } else {
    for (let c = 0; c < nc; c++) {
      const x = pcm.channels[c];
      for (let i = 0, o = c * 3; i < n; i++, o += nc * 3) { const s = Math.round(clamp(x[i], -1, 1) * 8388607); out[o] = s; out[o + 1] = s >> 8; out[o + 2] = s >> 16; }
    }
  }
  return out;
}

/** A complete WAV file, 24-bit unless asked otherwise. */
export function encodeWav(pcm: Pcm, bits: WavBits = 24): Uint8Array {
  const head = wavHeader(frameCount(pcm), pcm.channels.length, pcm.sampleRate, bits), body = encodeSamples(pcm, bits);
  const out = new Uint8Array(head.length + body.length + (body.length & 1));
  out.set(head); out.set(body, head.length);
  return out;
}

/** Reads 8/16/24/32-bit PCM and 32/64-bit float WAV, including files streamed with an unknown length. */
export function decodeWav(b: Uint8Array): Pcm {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (at: number) => (at + 4 <= b.length ? String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]) : '');
  if ((tag(0) !== 'RIFF' && tag(0) !== 'RF64') || tag(8) !== 'WAVE') throw new Error('This is not a WAV file.');
  let format = 0, nc = 0, sampleRate = 0, bits = 0, at = 12;
  while (at + 8 <= b.length) {
    const id = tag(at), size = v.getUint32(at + 4, true), body = at + 8;
    if (id === 'fmt ') {
      if (body + 16 > b.length) break;
      format = v.getUint16(body, true); nc = v.getUint16(body + 2, true); sampleRate = v.getUint32(body + 4, true); bits = v.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 26 && body + 26 <= b.length) format = v.getUint16(body + 24, true);
    } else if (id === 'data') {
      if (!nc || !sampleRate) throw new Error('This WAV file has no format description before its sound.');
      const reader = sampleReader(v, format, bits);
      // Streamed files carry 0 or 0xffffffff here; the sound then runs to the end of the file.
      const bytes = Math.min(size === 0 || size === 0xffff_ffff ? Infinity : size, b.length - body), step = bits / 8;
      const n = Math.floor(bytes / (step * nc));
      const channels = Array.from({ length: nc }, (_, c) => { const x = new Float32Array(n); for (let i = 0, o = body + c * step; i < n; i++, o += step * nc) x[i] = reader(o); return x; });
      return { sampleRate, channels };
    }
    at = body + size + (size & 1);
  }
  throw new Error('This WAV file has no sound in it, or it was cut off before the sound began.');
}

function sampleReader(v: DataView, format: number, bits: number): (at: number) => number {
  if (format === 1 && bits === 8) return (o) => (v.getUint8(o) - 128) / 128;
  if (format === 1 && bits === 16) return (o) => v.getInt16(o, true) / 32768;
  if (format === 1 && bits === 24) return (o) => (v.getUint16(o, true) | (v.getInt8(o + 2) << 16)) / 8388608;
  if (format === 1 && bits === 32) return (o) => v.getInt32(o, true) / 2147483648;
  if (format === 3 && bits === 32) return (o) => v.getFloat32(o, true);
  if (format === 3 && bits === 64) return (o) => v.getFloat64(o, true);
  throw new Error(`CUT cannot read this kind of WAV (format ${format}, ${bits}-bit). Convert it to 16-bit or 24-bit PCM.`);
}
