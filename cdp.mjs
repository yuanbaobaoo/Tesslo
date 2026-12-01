import WebSocket from 'ws';
const info = await (await fetch('http://127.0.0.1:9222/json/new?http://localhost:5173/', {method: 'PUT'})).json();
const ws = new WebSocket(info.webSocketDebuggerUrl);
let id = 0;
const send = (method, params = {}) => ws.send(JSON.stringify({id: ++id, method, params}));
ws.on('open', () => {
    send('Runtime.enable'); send('Log.enable'); send('Page.enable');
});
ws.on('message', raw => {
    const msg = JSON.parse(String(raw));
    if (msg.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', JSON.stringify(msg.params.exceptionDetails).slice(0, 800));
    if (msg.method === 'Runtime.consoleAPICalled') console.log('CONSOLE', msg.params.type, msg.params.args.map(a => a.value ?? a.description).join(' '));
    if (msg.method === 'Log.entryAdded') console.log('LOG', msg.params.entry.level, msg.params.entry.text);
});
setTimeout(() => { ws.close(); process.exit(0); }, 8000);
