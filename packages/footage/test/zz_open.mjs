// first frames of every opening, for several cuts, at phone size
import { studio } from '/home/user/cut/packages/footage/src/index.ts';
import { openBench } from '/home/user/cut/packages/footage/test/bench.ts';
import { StillRenderer } from '/home/user/cut/packages/export/src/index.ts';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
const jobs = process.argv.slice(3).map(s=>s.split(':')), W=200, cells=[];
for (const [name, which, dest] of jobs) { const b=await openBench(name), ctx={project:b.project,projectDir:b.dir,writer:null,narrator:null,research:null,signal:new AbortController().signal,onProgress(){}}; const ideas=await studio.propose(ctx), idea=ideas.find(i=>i.archetype===which);
 const plan=await studio.direct(ctx,idea,{destination:dest}); const q={...b.project,sequences:Object.fromEntries(plan.sequences.map(s=>[s.id,s])),cuts:[plan.cut],evidence:{...b.project.evidence,...Object.fromEntries((plan.evidence??[]).map(e=>[e.id,e]))}};
 for (const v of plan.sequences[0].openings.variants) { const r=new StillRenderer({project:q,projectDir:b.dir,sequenceId:v.sequenceId,width:W,fast:true}), n=plan.sequences[0].openings.handoff; for (const f of [0,Math.round(n/2),n-1]) cells.push([await loadImage(await r.draw(f,'jpeg')), `${which.slice(0,8)} ${dest} ${v.label.slice(0,14)}`]); await r.close(); } }
const cols=9,h=Math.round(W*1920/1080),c=createCanvas(cols*(W+4),Math.ceil(cells.length/cols)*(h+16)),x=c.getContext('2d'); x.fillStyle='#888';x.fillRect(0,0,c.width,c.height);x.font='11px sans-serif';
cells.forEach(([im,t],i)=>{x.drawImage(im,(i%cols)*(W+4),Math.floor(i/cols)*(h+16));x.fillStyle='#fff';x.fillText(t,(i%cols)*(W+4)+2,Math.floor(i/cols)*(h+16)+h+12);}); writeFileSync(`${process.argv[2]}`,c.toBuffer('image/png')); process.exit(0);
