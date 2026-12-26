// zz_render.mjs <json name> <quality> [variantIndex] : exportKit into the bench dir
import { exportKit } from '/home/user/cut/packages/export/src/index.ts';
import { DEFAULT_RENDER } from '/home/user/cut/packages/core/src/index.ts';
import { readFileSync, copyFileSync, mkdirSync } from 'node:fs';
const [,, key, quality='draft', variant='0', outName] = process.argv, S='/tmp/claude-0/s/001482178140/scratchpad/', bench=key.split('-')[0], dir=`/home/user/cut/.cut-test/footage-studio/${bench}`;
const p=JSON.parse(readFileSync(S+key+'.json')), cut=p.cuts[0], main=p.sequences[cut.sequenceId];
if (Number(variant)) { const v=main.openings.variants[Number(variant)]; main.openings.active=v.id; for (const t of main.tracks) for (const c of t.clips) if (c.id===main.openings.clipId) c.sequenceId=v.sequenceId; }
const t=Date.now(), r=await exportKit({ project:p, projectDir:dir, sequenceId:cut.sequenceId, cutId:cut.id, settings:{...DEFAULT_RENDER, quality} });
const file=`${dir}/${r.file}`, out=`/home/user/cut/.cut-test/footage-studio/${quality==='draft'?'draft':'final'}`; mkdirSync(out,{recursive:true});
const dst=`${out}/${outName??key+(Number(variant)?'-opening'+(Number(variant)+1):'')}.mp4`; copyFileSync(file,dst);
console.log(dst, (Date.now()-t)/1000+'s', r.width+'x'+r.height, r.durationSec, JSON.stringify(r.loudness), r.qa.filter(q=>q.status!=='pass').map(q=>q.label+': '+q.detail).join(' | '), r.qa.length+' checks');
process.exit(0);
