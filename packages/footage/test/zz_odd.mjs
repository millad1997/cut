import { analyzeFootage, studio } from '../src/index.ts';
import { importAsset, buildDerived } from '../../media/src/index.ts';
import { createProject, openProject } from '../../core/src/index.ts';
import { mkdirSync } from 'node:fs';
const sets = process.argv.slice(2).map((s) => s.split(','));
for (const [k, files] of sets.entries()) {
  const dir = `/home/user/cut/.cut-test/footage-studio/odd/${process.pid}-${k}`; mkdirSync(dir, { recursive: true });
  const p = createProject('Odd'); console.log('\n##', files.map(f=>f.split('/').pop()).join(', '));
  for (const f of files) { const a = await importAsset(f); a.derived = await buildDerived(a, dir, {}); p.assets[a.id] = a; }
  const t=Date.now(), r = await analyzeFootage({ assets: Object.values(p.assets), project: p, projectDir: dir, signal: new AbortController().signal, onProgress() {} });
  for (const x of r.transcripts) { p.transcripts[x.id]=x; p.assets[x.assetId].transcriptId=x.id; } p.evidence=Object.fromEntries(r.evidence.map(e=>[e.id,e]));
  console.log('analysed in', ((Date.now()-t)/1000).toFixed(0)+'s', 'evidence', r.evidence.length, Object.values(r.analyses).map(a=>a.skipped.join(' ')).join('|').slice(0,200));
  const ctx={project:p,projectDir:dir,writer:null,narrator:null,research:null,signal:new AbortController().signal,onProgress:(x)=>x.progress===0.95&&console.log(x.label)};
  const ideas=await studio.propose(ctx); for (const i of ideas) console.log(' ', i.status, i.score.total, i.archetype, '|', i.title, '|', i.hook, '|', i.rejectedReason??'');
  for (const x of studio.pick(ctx, ideas)) { const i=ideas.find(y=>y.id===x.ideaId); try { const c=await studio.direct(ctx,i,{destination:x.destination}); openProject(JSON.parse(JSON.stringify({...p,sequences:Object.fromEntries(c.sequences.map(s=>[s.id,s])),cuts:[c.cut]}))); console.log('  >>', x.destination, i.archetype, (c.sequences[0].duration/30).toFixed(1)+'s', c.cut.warnings); } catch(e) { console.log('  !!', x.destination, e.message.slice(0,300)); } }
}
process.exit(0);
