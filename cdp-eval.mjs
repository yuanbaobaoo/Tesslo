import WebSocket from 'ws';
const targets = await (await fetch('http://127.0.0.1:9222/json')).json();
const page = targets.find(t => t.type === 'page' && t.url.includes('localhost:5173'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise(r => { const i=++id; pending.set(i,r); ws.send(JSON.stringify({id:i,method,params})); });
ws.on('message', raw => { const m=JSON.parse(String(raw)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
ws.on('open', async () => {
  const ev = await send('Runtime.evaluate', {expression: `JSON.stringify({svg: document.querySelector('.block-canvas svg')?.outerHTML.length, blocks: document.querySelectorAll('.block-canvas svg rect').length, canvas: (()=>{const c=document.querySelector('.scratch-stage canvas'); return c?{w:c.width,h:c.height,css:getComputedStyle(c).width}:null})(), body: document.body.innerText.slice(0,100)})`, returnByValue: true});
  console.log(ev.result.result.value);
  process.exit(0);
});
