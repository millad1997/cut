// mk.mjs <bench> <ideaIndex|archetype> <dest> [still-step sec] : directs and draws a contact sheet through the still renderer
import { studio } from '/home/user/cut/packages/footage/src/index.ts';
import { openBench } from '/home/user/cut/packages/footage/test/bench.ts';
import { StillRenderer } from '/home/user/cut/packages/export/src/index.ts';
import { Project, openProject } from '/home/user/cut/packages/core/src/index.ts';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
const [,, name, which, dest, step='1', W='180', what='all'] = process.argv, S='/tmp/claude-0/s/001482178140/scratchpad/';
const b = await openBench(name);
const ctx = { project: b.project, projectDir: b.dir, writer: null, narrator: null, research: null, signal: new AbortController().signal, onProgress: (p) => p.stage==='ideas'&&p.progress>0.9&&console.log(p.label) };
const ideas = await studio.propose(ctx);
b.project.ideas = ideas; b.save(b.project);
if (!which) { for (const i of ideas) console.log(i.status, i.score.total, i.archetype, '|', i.title, '|', i.hook, '|', i.payoff, '|', i.shareLine, '|', i.rejectedReason??''); console.log(studio.pick(ctx, ideas).map(p=>p.destination+': '+ideas.find(i=>i.id===p.ideaId).title+' — '+p.why).join('\n')); process.exit(0); }
const idea = ideas.find(i=>i.archetype===which && i.status!=='rejected') ?? ideas[Number(which)];
const plan = await studio.direct(ctx, idea, { destination: dest, ...(process.env.OPT ? JSON.parse(process.env.OPT) : {}) });
const q = { ...b.project, sequences: Object.fromEntries(plan.sequences.map(s=>[s.id,s])), cuts:[plan.cut], evidence:{...b.project.evidence, ...Object.fromEntries((plan.evidence??[]).map(e=>[e.id,e]))} };
openProject(JSON.parse(JSON.stringify(q)));
writeFileSync(S+`${name}-${which}-${dest}.json`, JSON.stringify(q));
console.log(plan.cut.name, plan.cut.look, 'sec', plan.sequences[0].duration/30, 'handoff', plan.sequences[0].openings?.handoff/30, plan.sequences[0].openings?.variants.map(v=>v.label).join(' / '));
console.log('WARN', plan.cut.warnings);
const seqs = what==='all'?[plan.sequences[0]]:plan.sequences;
for (const [k,seq] of seqs.entries()) {
 const st=Number(step)*30, n=Math.ceil(seq.duration/st), cols=Math.min(10,n), w=Number(W), h=Math.round(w*seq.height/seq.width), rows=Math.ceil(n/cols), c=createCanvas(cols*(w+4), rows*(h+18)), x=c.getContext('2d'); x.fillStyle='#888'; x.fillRect(0,0,c.width,c.height); x.font='12px sans-serif';
 const r=new StillRenderer({project:q, projectDir:b.dir, sequenceId:seq.id, width:w, fast:true});
 for (let i=0;i<n;i++){ const f=Math.min(seq.duration-1,Math.round(i*st)); x.drawImage(await loadImage(await r.draw(f,'jpeg')), (i%cols)*(w+4), Math.floor(i/cols)*(h+18)); x.fillStyle='#fff'; x.fillText((f/30).toFixed(2), (i%cols)*(w+4)+4, Math.floor(i/cols)*(h+18)+h+13); }
 await r.close(); writeFileSync(S+`${name}-${which}-${dest}${k?'-o'+k:''}.png`, c.toBuffer('image/png'));
}
process.exit(0);
