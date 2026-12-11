// ArkWeb CDP 输入事件派发工具（只读探测用）：
// 与 tests/cdp-arkweb.mjs 同风格：零依赖，用 Node 内置 fetch + WebSocket 连 CDP。
// 用法：
//   node tests/cdp-arkweb-input.mjs <cdp-base> --targets
//   node tests/cdp-arkweb-input.mjs <cdp-base> --eval '<js 表达式>'
//   node tests/cdp-arkweb-input.mjs <cdp-base> --input '<json>'
//   node tests/cdp-arkweb-input.mjs <cdp-base> --screenshot <out.png> [viewportWidth]
// 退出码沿用既有约定：0 成功 / 2 参数错误 / 3 无 page target / 4 WebSocket 失败
//                / 5 CDP 返回 error / 6 输入 JSON 解析失败。
import {writeFileSync} from 'node:fs';

const [base, mode, payload, extra] = process.argv.slice(2);
if (!base || !mode) {
    console.error(
        'usage: node cdp-arkweb-input.mjs <cdp-base> ' +
            '<--targets|--eval|--input|--screenshot> [arg]'
    );
    process.exit(2);
}

// 单次 CDP 调用的超时上限：ArkWeb 的 devtools socket 在应用挂起时不会回包，
// 没有超时会让脚本永久挂住，这里统一按 15 秒放弃。
const CALL_TIMEOUT_MS = 15000;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// CDP 调用失败（方法不存在、页面会话断开等）统一走这里：打印原始错误并以 5 退出。
const fail = err => {
    console.error('cdp error:', err.message);
    process.exit(5);
};

const list = await fetch(`${base}/json`)
    .then(r => r.json())
    .catch(err => {
        console.error('cannot fetch targets:', err.message);
        process.exit(4);
    });

// --targets 只读列举，不要求存在 page target（可能是 worker/其它类型）。
if (mode === '--targets') {
    console.log(JSON.stringify(list, null, 2));
    process.exit(0);
}

const page = list.find(t => t.type === 'page');
if (!page) {
    console.error('no page target; targets:', JSON.stringify(list).slice(0, 300));
    process.exit(3);
}
console.error('target:', page.title, page.url.slice(0, 80));

const ws = new WebSocket(page.webSocketDebuggerUrl);
let messageId = 0;
const pending = new Map();
const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
        const id = ++messageId;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`cdp timeout after ${CALL_TIMEOUT_MS}ms: ${method}`));
        }, CALL_TIMEOUT_MS);
        pending.set(id, {resolve, reject, timer});
        ws.send(JSON.stringify({id, method, params}));
    });

ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
        const {resolve, reject, timer} = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) {
            reject(new Error(JSON.stringify(msg.error)));
        } else {
            resolve(msg.result);
        }
    }
};
await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('ws error'));
}).catch(() => {
    console.error('ws connect failed');
    process.exit(4);
});

if (mode === '--eval') {
    if (!payload) {
        console.error('missing js expression for --eval');
        process.exit(2);
    }
    await send('Runtime.enable').catch(fail);
    const result = await send('Runtime.evaluate', {
        expression: payload,
        returnByValue: true,
        awaitPromise: true
    }).catch(fail);
    // 页面里表达式抛错不是 CDP 错误，但要单独提示，否则打印出来的是空结果。
    if (result.exceptionDetails) {
        console.error(
            'page exception:',
            result.exceptionDetails.text,
            result.exceptionDetails.exception?.description ?? ''
        );
    }
    console.log(JSON.stringify(result.result?.value ?? result, null, 2).slice(0, 20000));
} else if (mode === '--input') {
    if (!payload) {
        console.error('missing json payload for --input');
        process.exit(2);
    }
    // 输入描述是一个对象或数组：
    //   {delayMs, events:[{method, params}|{sleep}]} 或裸数组 [{method, params}|{sleep}]
    // delayMs 是「每个事件前」的默认停顿；{sleep} 是显式停顿。
    let spec;
    try {
        spec = JSON.parse(payload);
    } catch (err) {
        console.error('invalid json payload:', err.message);
        process.exit(6);
    }
    const steps = Array.isArray(spec) ? spec : (spec.events ?? []);
    const delayMs = Array.isArray(spec) ? 0 : (spec.delayMs ?? 0);
    for (const step of steps) {
        if (typeof step.sleep === 'number') {
            // 停顿用 setTimeout 实现，不忙等：ArkWeb 需要真实时间流逝才派发事件。
            await sleep(step.sleep);
            continue;
        }
        if (delayMs > 0) {
            await sleep(delayMs);
        }
        try {
            const result = await send(step.method, step.params ?? {});
            console.error('ok  ', step.method, JSON.stringify(result ?? {}).slice(0, 300));
        } catch (err) {
            // 单个方法失败不终止整串派发：能力矩阵需要「每种方法的原始报错」。
            console.error('fail', step.method, err.message);
        }
    }
} else if (mode === '--screenshot') {
    await send('Page.enable').catch(fail);
    if (extra) {
        // 与 tests/cdp-arkweb.mjs 一致：可选限定视口宽度（高度按 16:10 估算）。
        const width = Number(extra);
        await send('Emulation.setDeviceMetricsOverride', {
            width,
            height: Math.round(width * 0.625),
            deviceScaleFactor: 1,
            mobile: false
        }).catch(fail);
        console.error('emulated viewport width:', width);
    }
    const result = await send('Page.captureScreenshot', {format: 'png'}).catch(fail);
    const out = payload ?? 'cdp-shot.png';
    writeFileSync(out, Buffer.from(result.data, 'base64'));
    console.error('screenshot saved:', out);
} else {
    console.error('unknown mode:', mode);
    process.exit(2);
}

ws.close();
process.exit(0);
