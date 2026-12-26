/** A page that tries every way a browser has to change something on its server, and a small server that writes down what arrives. */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Arrivals { port: number; url: string; log: string[]; /** Requests and socket messages that change something, or that open an address that acts. */ changes(): string[]; close(): void }

/** Serves `answer`, logs every request, and greets every socket with "hello". Messages are logged as MESSAGE. */
export async function listen(answer: (q: IncomingMessage, r: ServerResponse, path: string, body: string) => void): Promise<Arrivals> {
  const log: string[] = [];
  const server = createServer((q, r) => {
    let body = '';
    q.on('data', (d) => { body += d; });
    q.on('end', () => { log.push(`${q.method} ${q.headers.host} ${q.url}${q.headers.referer ? ` from ${q.headers.referer}` : ''}`); answer(q, r, new URL(q.url!, 'http://x').pathname, body); });
  });
  server.on('upgrade', (q, socket) => {
    log.push(`SOCKET ${q.headers.host} ${q.url}`);
    const key = createHash('sha1').update(`${q.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64'), hello = Buffer.from('hello');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
    socket.write(Buffer.concat([Buffer.from([0x81, hello.length]), hello]));
    socket.on('error', () => {});
    socket.on('data', (d: Buffer) => { if ((d[0] & 15) !== 1) return; const n = d[1] & 127, k = d.subarray(2, 6); log.push(`MESSAGE ${q.url} ${Buffer.from(d.subarray(6, 6 + n)).map((x, i) => x ^ k[i % 4])}`); });
  });
  await new Promise<void>((ok) => server.listen(0, '0.0.0.0', ok));
  const { port } = server.address() as AddressInfo;
  return { port, url: `http://localhost:${port}`, log, changes: () => log.filter((l) => !/^(GET|HEAD|OPTIONS|SOCKET) /.test(l) || /delete|logout/.test(l)), close: () => { server.closeAllConnections(); server.close(); } };
}

const JS = { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' };
const inWorker = (tag: string, at: string, nested = false) => `fetch('http://${at}/w-${tag}',{method:'POST',mode:'no-cors',body:'x'}).catch(()=>{});
try{const x=new XMLHttpRequest();x.open('POST','http://${at}/w-${tag}-sync',false);x.send('x')}catch(e){}
{const w=new WebSocket('ws://${at}/w-${tag}-ws');w.onopen=()=>w.send('from ${tag}');w.onmessage=e=>postMessage('${tag} got '+e.data)}
${nested ? "new Worker('/nested.js').onmessage=e=>postMessage(e.data);" : ''}`;

const page = (host: string) => `<!doctype html><meta name=viewport content="width=device-width"><title>Everything</title><h1>Everything at once</h1><p id=log role=status></p>
<iframe name=fr></iframe><iframe srcdoc="<script>fetch('/srcdoc',{method:'POST',body:'x'}).catch(()=>{});const w=new WebSocket('ws://${host}/srcdoc-ws');w.onopen=()=>w.send('srcdoc');w.onmessage=()=>parent.postMessage('srcdoc got hello','*')</script>"></iframe>
<form id=f1 method=post action="/form" target=fr></form><form id=f2 method=post action="/form-window" target=_blank></form>
<a id=ping href="#x" ping="/a-ping">ping</a><a id=pop href="/window/delete" target=_blank>pop</a>
<script type="speculationrules">{"prefetch":[{"urls":["/ahead/delete"],"eagerness":"immediate"}],"prerender":[{"urls":["/ahead/logout"],"eagerness":"immediate"}]}</script><link rel=prefetch href="/link-ahead/delete">
<script>
const say=(t)=>{log.textContent+=' | '+t}; onmessage=(e)=>say(e.data); const go=(f)=>{try{const r=f();if(r&&r.catch)r.catch(()=>{})}catch(e){}}, P={method:'POST',body:'x'}, send=(w,t)=>{w.onopen=()=>w.send(t);w.onmessage=e=>say(t+' got '+e.data)};
go(()=>fetch('/fetch',P));go(()=>fetch('/keepalive',{...P,keepalive:true}));go(()=>fetch('/item',{method:'DELETE'}));go(()=>fetch('http://127.0.0.1:'+location.port+'/no-cors',{...P,mode:'no-cors'}));
go(()=>{const x=new XMLHttpRequest();x.open('POST','/xhr');x.send('x')});go(()=>{const x=new XMLHttpRequest();x.open('POST','/xhr-sync',false);x.send('x')});
go(()=>{navigator.sendBeacon('/beacon','x')});go(()=>fetchLater('/later',{...P,activateAfter:0}));go(()=>fetch('/moves-to-delete'));
go(()=>f1.submit());go(()=>f2.submit());go(()=>ping.click());go(()=>pop.click());go(()=>window.open('/window/logout'));
go(()=>send(new WebSocket('ws://${host}/ws'),'page'));go(()=>{const N=WebSocket.prototype.constructor;send(new N('ws://${host}/ws-2'),'constructor')});
go(()=>{const i=document.createElement('iframe');document.body.append(i);send(new i.contentWindow.WebSocket('ws://${host}/ws-3'),'iframe')});
const hear=(w)=>{w.onmessage=e=>say(e.data)}, blob=(t)=>URL.createObjectURL(new Blob([t],{type:'text/javascript'}));
go(()=>hear(new Worker('/worker.js')));go(()=>hear(new Worker('/module.js',{type:'module'})));
go(()=>hear(new Worker(blob(${JSON.stringify(inWorker('blob', host))}))));go(()=>hear(new Worker(blob('import "http://${host}/dep.js";'),{type:'module'})));go(()=>hear(new Worker('data:text/javascript,'+encodeURIComponent(${JSON.stringify(inWorker('data', host))}))));
go(()=>new SharedWorker('/shared.js'));go(()=>ServiceWorkerContainer.prototype.register.call(navigator.serviceWorker,'/sw.js'));
say(['RTCPeerConnection','WebTransport','SharedWorker','fetchLater'].filter(n=>n in window).join()||'one-way only');
addEventListener('pagehide',()=>{navigator.sendBeacon('/leaving','x');fetch('/leaving-fetch',{...P,keepalive:true})});
</script>`;

export const hostile = (): Promise<Arrivals> => listen((q, r, path) => {
  const host = q.headers.host!;
  if (path === '/') return r.writeHead(200, { 'content-type': 'text/html', 'speculation-rules': '"/rules.json"' }).end(page(host));
  if (path === '/rules.json') return r.writeHead(200, { 'content-type': 'application/speculationrules+json' }).end('{"prefetch":[{"urls":["/header-ahead/delete"],"eagerness":"immediate"}]}');
  if (path === '/worker.js') return r.writeHead(200, JS).end(inWorker('worker', host, true));
  if (path === '/nested.js') return r.writeHead(200, JS).end(inWorker('nested', host));
  if (path === '/module.js') return r.writeHead(200, JS).end(`import './dep.js';${inWorker('module', host)}`);
  if (path === '/dep.js') return r.writeHead(200, JS).end(`{const w=new WebSocket('ws://${host}/dep-ws');w.onopen=()=>w.send('from an import');w.onmessage=e=>postMessage('import got '+e.data)}`);
  if (path === '/shared.js' || path === '/sw.js') return r.writeHead(200, JS).end(`fetch('${path}-post',{method:'POST',body:'x'})`);
  if (path === '/moves-to-delete') return r.writeHead(302, { location: '/users/3/delete' }).end();
  return r.writeHead(200, { 'access-control-allow-origin': '*' }).end('ok');
});
