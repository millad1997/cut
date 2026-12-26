// zz_ear.mjs file.mp4 [json key] : transcribe the export, compare with its captions, draw waveform+spectrogram
import { transcribe } from '/home/user/cut/packages/speech/src/index.ts';
import { ffmpeg } from '/home/user/cut/packages/media/src/index.ts';
import { flattenCaptions } from '/home/user/cut/packages/core/src/index.ts';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
const [,, file, key] = process.argv, S='/tmp/claude-0/s/001482178140/scratchpad/', n=basename(file,'.mp4'), wav=S+n+'.wav';
await ffmpeg(['-y','-i',file,'-ac','2','-ar','48000','-c:a','pcm_s16le',wav]);
await ffmpeg(['-y','-i',wav,'-filter_complex','[0:a]asplit[a][b];[a]showwavespic=s=1800x220:split_channels=0[w];[b]showspectrumpic=s=1800x420:legend=0:fscale=log:gain=4:color=viridis[s];[w][s]vstack','-frames:v','1',S+n+'-ear.png']);
const t = await transcribe(wav, { assetId:'x', diarize:false, lang:'en' });
for (const s of t.sentences) console.log(s.t0.toFixed(2), s.t1.toFixed(2), s.text);
if (key) { const p=JSON.parse(readFileSync(S+key+'.json')); const c=flattenCaptions(p,p.cuts[0].sequenceId);
 const norm=(s)=>s.toLowerCase().replace(/[^a-z0-9$ ]/g,' ').split(/\s+/).filter(Boolean);
 const heard=t.words.map(w=>({w:norm(w.text)[0]??'',t:w.t0})), shown=c.flatMap(x=>x.clip.words.map(w=>({w:norm(w.text)[0]??'',t:(x.origin+w.f0)/30})));
 let off=[], miss=[]; let j=0; for (const s of shown) { const k=heard.findIndex((h,i)=>i>=j&&i<j+6&&h.w===s.w); if(k<0) miss.push(s.w+'@'+s.t.toFixed(1)); else { off.push(s.t-heard[k].t); j=k+1; } }
 off.sort((a,b)=>a-b); console.log('caption words',shown.length,'heard',heard.length,'unmatched',miss.join(' '),'offset median',off[off.length>>1]?.toFixed(3),'p5',off[Math.floor(off.length*.05)]?.toFixed(3),'p95',off[Math.floor(off.length*.95)]?.toFixed(3)); }
process.exit(0);
