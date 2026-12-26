import { studio } from '../src/index.ts';
import { openBench } from './bench.ts';
import { openProject } from '../../core/src/index.ts';
for (const n of ['repair','interview','marbles','founder']) {
  const b=await openBench(n), ctx={ project:b.project, projectDir:b.dir, writer:null, narrator:null, research:null, signal:new AbortController().signal, onProgress(){} };
  const ideas=(await studio.propose(ctx)).filter(i=>i.status!=='rejected');
  for (const i of ideas) for (const o of [{destination:'tiktok'},{destination:'reels'},{destination:'shorts'},{destination:'tiktok',variation:1},{destination:'reels',variation:2},{destination:'shorts',variation:1},{destination:'web',size:{width:1920,height:1080}},{destination:'shorts',targetSec:[45,90]},{destination:'tiktok',targetSec:[6,8]},{destination:'reels',look:'handmade'},{destination:'tiktok',look:'experimental'},{destination:'other',size:{width:1080,height:1080}}]) {
    try { const p=await studio.direct(ctx,i,o); const q={...b.project,sequences:Object.fromEntries(p.sequences.map(s=>[s.id,s])),cuts:[p.cut],evidence:{...b.project.evidence,...Object.fromEntries((p.evidence??[]).map(e=>[e.id,e]))}}; openProject(JSON.parse(JSON.stringify(q)));
      const w=p.cut.warnings.filter(x=>!/faster than|matched it by colour|no sound of their own/.test(x));
      console.log(n,i.archetype,JSON.stringify(o),(p.sequences[0].duration/30).toFixed(1)+'s',p.cut.look,'open',p.sequences.length-1, w.length?'\n    '+w.join('\n    '):''); }
    catch(e) { console.log(n,i.archetype,JSON.stringify(o),'FAILED',e.message.slice(0,260)); }
  }
}
process.exit(0);
