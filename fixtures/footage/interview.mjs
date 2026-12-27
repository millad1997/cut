// A two-person interview with several separate stories, a disagreement, a corrected date, a useful tip and a passage the guest asks to leave out.
import { join } from 'node:path';
import { blob, envelope, fade, film, OUT, person, scaleTo, seeded, speak, SR, Track } from './lib.mjs';

const A = 6, B = 7; // host, guest
const SCRIPT = [
  [A, "Today I'm with Ines, who runs a bakery the size of a parking space."], [B, 'It is actually smaller than a parking space. We measured.', 0.9],
  [A, 'Why do you open at four in the morning?', 0.5], [B, "Because of the nurses. The hospital changes shift at five. For the first year I opened at seven, like a normal person, and I threw away half my bread."], [B, 'Then one nurse knocked on the window at four thirty and asked if anything was ready.', 0.5], [B, 'By the end of that month I had sold out every single day. I never opened at seven again.', 1.1],
  [A, 'So when did you start? Twenty twelve?', 0.3], [B, 'Twenty twelve. No, sorry, twenty fourteen. Twenty twelve was the food truck, and that one failed.', 1.0],
  [A, 'I have always heard that an old sourdough starter makes better bread. Hundred year old starter, better loaf.', 0.4], [B, 'No. I really disagree with that.'], [A, 'Really? People guard those things with their lives.', 0.3], [B, 'The yeast in the jar is days old, not a hundred years old. What matters is when you fed it, not when your grandmother did.'], [A, 'Okay, so the age is a nice story.', 0.3], [B, 'It is a lovely story. Feed it at the right time and a two week old starter wins.', 1.2],
  [A, 'What is the worst thing that ever happened here?', 0.7], [B, 'The wedding cake. I delivered a wedding cake to the wrong wedding.'], [A, 'No.', 0.5], [B, 'Two weddings, same street, same afternoon. I set it up, everybody clapped, and I went home.', 0.6], [B, 'Then the phone rang. The other bride.', 0.8], [A, 'What did you do?', 0.4], [B, 'I ran back in, and they had already cut it.', 1.3], [B, 'So I sent forty croissants and a very long apology. They still come in every anniversary.', 1.2],
  [A, 'You had a business partner back then, right?', 0.4], [B, "I did. He still owes me money, but please don't use that part. Leave that out.", 1.0],
  [A, 'Give me one thing people get wrong at home.', 0.4], [B, 'They cut the bread too early. It is still cooking inside when it comes out of the oven.'], [B, 'Turn it over and knock on the bottom. If it sounds hollow, it is baked. Then wait one hour. One full hour before you cut it.', 0.6], [A, 'An hour? Nobody waits an hour.', 0.4], [B, 'That is why nobody likes their own bread.', 1.4],
  [A, 'Ines, thank you.'], [B, 'Thank you. Take a loaf. Wait an hour.', 1.5],
];

export async function interview(dir = join(OUT, 'interview'), { repeat = 1 } = {}) {
  const v = { [A]: new Track(), [B]: new Track() }, cues = [];
  let t = 1;
  for (let k = 0; k < repeat; k++) for (const [who, text, after = 0.25] of SCRIPT) { const x = scaleTo(speak(text, who, who === A ? 1.02 : 0.98), who === A ? 0.07 : 0.055); v[who].add(fade(x), t); cues.push([who === A ? 'host' : 'guest', t, t + x.length / SR, text]); t += x.length / SR + after; }
  const total = t, all = new Float32Array(Math.floor(total * SR)), r = seeded(9);
  let lp = 0;
  for (let i = 0; i < all.length; i++) { lp += (r() - 0.5 - lp) * 0.05; all[i] = (v[A].data[i] ?? 0) + (v[B].data[i] ?? 0) + lp * 0.02; }
  const ea = envelope(v[A].data, 25), eb = envelope(v[B].data, 25);
  const file = await film({ file: join(dir, 'interview_wide.mp4'), width: 1920, height: 1080, fps: 25, seconds: total, audio: all, draw: (x, s, f) => {
    x.fillStyle = '#3d4a55'; x.fillRect(0, 0, 1920, 1080); blob(x, '#33404a', (p) => p.rect(0, 0, 960, 1080));
    for (let i = 0; i < 5; i++) { blob(x, '#8a5a3a', (p) => p.rect(700, 130 + i * 110, 520, 12)); for (let j = 0; j < 5; j++) blob(x, ['#d9a05b', '#c5854a', '#b87440'][(i + j) % 3], (p) => p.ellipse(750 + j * 104, 106 + i * 110, 42, 25, 0, 0, 7)); }
    const ma = Math.min(1, (ea[f] ?? 0) * 12), mb = Math.min(1, (eb[f] ?? 0) * 14), blink = (n) => ((s * 0.27 + n) % 1 > 0.965 ? 1 : 0);
    person(x, { at: [430, 500 + Math.sin(s) * 3], skin: { base: '#e6b48f', dark: '#c48f6b' }, hair: '#5b4130', top: '#2f6f73', left: [-150, 380], right: [170 + ma * 30, 360 - ma * 70], mouth: ma, mood: 0.3, look: [9, 0], blink: blink(0.2), lean: 0.03 + Math.sin(s * 0.6) * 0.012, bun: false, beard: true, glasses: true });
    person(x, { at: [1490, 500 + Math.cos(s) * 3], skin: { base: '#8f5a3c', dark: '#6f432b' }, hair: '#1c1413', top: '#e8dfcf', left: [-190 - mb * 40, 360 - mb * 120], right: [170, 370 - mb * 40], mouth: mb, mood: 0.4, look: [-9, 0], blink: blink(0.6), lean: -0.03 + Math.cos(s * 0.7) * 0.014 });
    blob(x, '#6b4a33', (p) => p.rect(0, 900, 1920, 200)); blob(x, '#7d583d', (p) => p.rect(0, 892, 1920, 14));
    for (const mx of [610, 1300]) { x.strokeStyle = '#15181b'; x.lineWidth = 12; x.beginPath(); x.moveTo(mx, 900); x.lineTo(mx + (mx < 960 ? -50 : 50), 700); x.stroke(); blob(x, '#15181b', (p) => p.ellipse(mx + (mx < 960 ? -60 : 60), 676, 28, 42, mx < 960 ? -0.4 : 0.4, 0, 7)); }
  } });
  return { files: [file], cues, total };
}
if (process.argv[1]?.endsWith('interview.mjs')) { const r = await interview(); console.log(r.total, r.files); }
