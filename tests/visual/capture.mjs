// Tesslo dev:ui 视觉回归截图（CDP，无第三方依赖，Node 24 内置 WebSocket）。
//
// 用法：
//   pnpm dev:ui                       # 另开终端，先起 Vite
//   node tests/visual/capture.mjs     # 全部 171 个状态 → /tmp/visual-shots
//   node tests/visual/capture.mjs --only 9 --out /tmp/visual-shots
//   node tests/visual/capture.mjs --group paint --port 9472
//
// 脚本会复用 `--port`（默认 9333）上运行的 Chrome；没有时自己拉起
// `--headless=new --remote-debugging-port=<端口> --user-data-dir=<临时目录>`，
// 结束时只关闭自己启动的 Chrome 与临时 profile，不杀用户已有浏览器。
//
// 仅测试与截图用：页面里的宿主是 tests/support/mock-tauri-host.mjs 的内存 mock，
// 不代表真机行为。
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

import {installMockTauriHost} from '../support/mock-tauri-host.mjs';

const DEFAULT_URL = 'http://localhost:5173/';
const DEFAULT_OUT = '/tmp/visual-shots';
const DEFAULT_VIEWPORT = {width: 1560, height: 907};
const NARROW_VIEWPORT = {width: 1000, height: 700};
// 代码侧栏覆盖模式：编辑列宽度低于 720px 时切换（N3-C2）。
const CODE_OVERLAY_VIEWPORT = {width: 700, height: 800};
// 画板「更多」断点：master MediaQuery 1274px（≥1274 平铺最前/最后）。
const PAINT_MORE_BREAKPOINT = 1274;
const PAINT_MORE_NARROW_VIEWPORT = {width: 1200, height: 800};
const DEFAULT_CDP_PORT = 9333;
// 冷编译（Vite 首次依赖预构建 + 引擎 wasm 装载）约 88–120s；首屏等待阈值放到 180s。
const FIRST_PAINT_TIMEOUT_MS = 180000;
const CHROME_START_TIMEOUT_MS = 20000;
const STATE_TIMEOUT_MS = 30000;
// 触屏目标下限：master `--t-touch-target: 2.5rem`（1rem = 16px → 40px）。
// master 的作品库顶栏按钮（.tesslo-launcher-button）、dialog.css 各按钮、
// workbench-nav.css 各按钮都取该令牌；矩阵早期写的 48px / 2.75rem 是过期口径，
// 断言以 master 源码的 2.5rem 为准，不得再放宽到更低阈值。
const TOUCH_TARGET_MIN_PX = 40;
// 几何断言的像素容差（监视器错位、中心一致性等）。
const PIXEL_TOLERANCE = 1.5;
// 当前调试端口（`--port` 可覆盖；默认 9333 保持旧行为）。
let cdpPort = DEFAULT_CDP_PORT;
let cdpEndpoint = `http://127.0.0.1:${cdpPort}`;
// 视觉测试素材目录（导入链路用的最小 .sb3）。
const FIXTURE_DIR = resolve(import.meta.dirname, 'fixtures');
const ASK_SB3 = join(FIXTURE_DIR, 'ask.sb3');
const CUSTOM_BLOCKS_SB3 = join(FIXTURE_DIR, 'custom-blocks.sb3');
// 语言存储键（与 apps/ui/src/editor/preferences.ts 的 LOCALE_STORAGE_KEY 同值）。
const LOCALE_STORAGE_KEY = 'tesslo.locale';
// 设备面板记住「权限被拒」的偏好键（与 device-panel-model.ts 的同名常量同值）。
const DEVICE_PERMISSION_DENIED_KEY = 'tesslo.link.permission-denied';
// 录制弹窗记住「麦克风权限被拒」的偏好键（与 record-model.ts 的同名常量同值）。
const MIC_PERMISSION_DENIED_KEY = 'tesslo.mic.permission-denied';
const LOCALE_ZH = 'zh-cn';
const LOCALE_EN = 'en';
const CHROME_CANDIDATES = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
];

/**
 * 等一会儿。
 *
 * @param {number} ms - 毫秒。
 * @returns {Promise<void>} 到点后完成。
 */
function sleep(ms) {
    return new Promise(done => setTimeout(done, ms));
}

/**
 * 打印帮助。
 */
function printHelp() {
    console.log(`用法: node tests/visual/capture.mjs [选项]

选项:
  --url <地址>          dev:ui 地址，默认 ${DEFAULT_URL}
  --out <目录>          截图输出目录，默认 ${DEFAULT_OUT}
  --viewport <WxH>      默认视口，默认 1560x907
  --only <状态>         只跑一个状态：序号、slug 或标题片段
  --group <分组>        只跑一个分组：library / editor / workspace / extensions /
                        paint / sound / monitors / fields / shell-new / paint-new /
                        uifix / l10n-shell / l10n-editor / browser / git / host /
                        codeview / touch
  --port <端口>         CDP 调试端口，默认 ${DEFAULT_CDP_PORT}；自建 Chrome 建议 9472
  --chrome <路径>       覆盖本机 Chrome；也可用 REA_CHROME / CHROME_PATH
  -h, --help            显示本帮助

状态清单见 tests/visual/README.md。`);
}

/**
 * 解析命令行。
 *
 * @param {string[]} argv - Process.argv.slice(2)。
 * @returns {{
 *     url: string;
 *     out: string;
 *     viewport: {width: number; height: number};
 *     only: string;
 *     group: string;
 *     port: number;
 *     chrome: string;
 * }} 选项。
 */
function parseArgs(argv) {
    const options = {
        url: DEFAULT_URL,
        out: DEFAULT_OUT,
        viewport: DEFAULT_VIEWPORT,
        only: '',
        group: '',
        port: DEFAULT_CDP_PORT,
        chrome: ''
    };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        const value = argv[index + 1];
        if (arg === '--help' || arg === '-h') {
            printHelp();
            process.exit(0);
        }
        if (
            arg === '--url' ||
            arg === '--out' ||
            arg === '--viewport' ||
            arg === '--only' ||
            arg === '--group' ||
            arg === '--port' ||
            arg === '--chrome'
        ) {
            if (value === undefined || value.startsWith('--')) {
                throw new Error(`参数 ${arg} 缺少值`);
            }
            if (arg === '--url') {
                options.url = value;
            } else if (arg === '--out') {
                options.out = resolve(value);
            } else if (arg === '--viewport') {
                options.viewport = parseViewport(value);
            } else if (arg === '--only') {
                options.only = value;
            } else if (arg === '--group') {
                options.group = value;
            } else if (arg === '--port') {
                options.port = parsePort(value);
            } else {
                options.chrome = value;
            }
            index += 1;
            continue;
        }
        throw new Error(`未知参数：${arg}（--help 查看用法）`);
    }
    return options;
}

/**
 * 解析 CDP 端口（1–65535）。
 *
 * @param {string} text - 端口文本。
 * @returns {number} 端口号。
 */
function parsePort(text) {
    const port = Number(text);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
        throw new Error(`--port 需要 1–65535 的整数，收到：${text}`);
    }
    return port;
}

/**
 * 解析 `WxH` 视口。
 *
 * @param {string} text - 形如 `1560x907`。
 * @returns {{width: number; height: number}} 视口。
 */
function parseViewport(text) {
    const match = /^(\d+)x(\d+)$/i.exec(text);
    if (match === null) {
        throw new Error(`--viewport 需要 WxH，例如 1560x907，收到：${text}`);
    }
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width <= 0 || height <= 0) {
        throw new Error(`--viewport 尺寸必须为正数：${text}`);
    }
    return {width, height};
}

/**
 * 找本机 Chrome。
 *
 * @param {string} override - `--chrome` 值。
 * @returns {string} 可执行文件路径。
 */
function resolveChromeBinary(override) {
    const configured = override || process.env.REA_CHROME || process.env.CHROME_PATH || '';
    if (configured !== '') {
        if (!existsSync(configured)) {
            throw new Error(`Chrome 路径不存在：${configured}`);
        }
        return configured;
    }
    const found = CHROME_CANDIDATES.find(candidate => existsSync(candidate));
    if (found === undefined) {
        throw new Error(
            '找不到本机 Chrome；可用 --chrome 或环境变量 REA_CHROME / CHROME_PATH 指定'
        );
    }
    return found;
}

/**
 * 判断 9333 端口上是否已有可用的 CDP。
 *
 * @returns {Promise<boolean>} 可用时为 true。
 */
async function isCdpAlive() {
    try {
        const response = await fetch(`${cdpEndpoint}/json/version`, {
            signal: AbortSignal.timeout(1000)
        });
        return response.ok;
    } catch {
        return false;
    }
}

/**
 * 启动 headless Chrome。
 *
 * @param {string} binary - Chrome 路径。
 * @returns {Promise<{child: import('node:child_process').ChildProcess; profile: string}>} 进程与临时
 *   profile。
 */
async function launchChrome(binary) {
    const profile = await mkdtemp(join(tmpdir(), 'tesslo-visual-'));
    const args = [
        '--headless=new',
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-sync',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        // 录制状态需要假麦克（getUserMedia/MediaRecorder），其余状态不受影响。
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        'about:blank'
    ];
    const child = spawn(binary, args, {stdio: 'ignore'});
    child.on('error', () => {
        // 由下面的轮询统一报超时；这里只避免未处理的 error 事件。
    });
    const deadline = Date.now() + CHROME_START_TIMEOUT_MS;
    while (!(await isCdpAlive())) {
        if (child.exitCode !== null) {
            await rm(profile, {recursive: true, force: true});
            throw new Error(`Chrome 启动后退出（exit=${child.exitCode}）：${binary}`);
        }
        if (Date.now() > deadline) {
            child.kill('SIGKILL');
            await rm(profile, {recursive: true, force: true});
            throw new Error(`等待 Chrome CDP 超时（${CHROME_START_TIMEOUT_MS} ms）`);
        }
        await sleep(250);
    }
    return {child, profile};
}

/**
 * 关掉自己启动的 Chrome 并删临时 profile。
 *
 * @param {{child: import('node:child_process').ChildProcess; profile: string}} launched -
 *   LaunchChrome 结果。
 * @returns {Promise<void>} 清理完成。
 */
async function stopChrome(launched) {
    const child = launched.child;
    if (child.exitCode === null) {
        child.kill('SIGTERM');
        await sleep(1200);
    }
    if (child.exitCode === null) {
        child.kill('SIGKILL');
        await sleep(300);
    }
    await rm(launched.profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}

/**
 * 新建一个空白 page target。
 *
 * @returns {Promise<{id: string; webSocketDebuggerUrl: string}>} Target 信息。
 */
async function createTarget() {
    const response = await fetch(`${cdpEndpoint}/json/new?${encodeURIComponent('about:blank')}`, {
        method: 'PUT'
    });
    if (!response.ok) {
        throw new Error(`创建 CDP page 失败：HTTP ${response.status}`);
    }
    return await response.json();
}

/**
 * 关闭 page target（只关自己创建的）。
 *
 * @param {string} targetId - Target ID。
 * @returns {Promise<void>} 关闭完成。
 */
async function closeTarget(targetId) {
    try {
        await fetch(`${cdpEndpoint}/json/close/${targetId}`);
    } catch {
        // 浏览器可能已经退出；忽略。
    }
}

/**
 * 连接 page target 的 WebSocket。
 *
 * @param {string} webSocketUrl - CDP WebSocket 地址。
 * @returns {Promise<{send: Function; evalJs: Function; consoleLines: string[]; close: Function}>}
 *   客户端。
 */
async function connectCdp(webSocketUrl) {
    const socket = new WebSocket(webSocketUrl);
    await new Promise((done, fail) => {
        socket.onopen = done;
        socket.onerror = () => fail(new Error('CDP WebSocket 连接失败'));
    });
    let nextId = 0;
    const pending = new Map();
    const consoleLines = [];
    // evalJs 超时计时器集合：race 结束后统一清掉，避免拖延进程退出。
    const evalTimeouts = new Set();
    socket.onmessage = event => {
        const message = JSON.parse(event.data);
        if (message.id !== undefined && pending.has(message.id)) {
            const {done, fail} = pending.get(message.id);
            pending.delete(message.id);
            if (message.error) {
                fail(new Error(message.error.message));
            } else {
                done(message.result);
            }
            return;
        }
        if (message.method === 'Runtime.consoleAPICalled') {
            const text = message.params.args
                .map(arg => arg.value ?? arg.description ?? arg.type ?? '')
                .join(' ')
                .slice(0, 400);
            consoleLines.push(`[console.${message.params.type}] ${text}`);
        } else if (message.method === 'Runtime.exceptionThrown') {
            const details = message.params.exceptionDetails;
            consoleLines.push(
                `[exception] ${details.exception?.description ?? details.text ?? ''}`.slice(0, 400)
            );
        } else if (message.method === 'Log.entryAdded') {
            consoleLines.push(
                `[log.${message.params.entry.level}] ${message.params.entry.text}`.slice(0, 400)
            );
        }
    };
    // 页面崩溃/导航边缘部分 CDP 命令（如 Page.captureScreenshot）可能永不返回；统一 60s 超时。
    const send = (method, params = {}) =>
        new Promise((done, fail) => {
            const id = ++nextId;
            const timer = setTimeout(() => {
                if (pending.has(id)) {
                    pending.delete(id);
                    fail(new Error(`CDP ${method} 超时（60s）`));
                }
            }, 60000);
            pending.set(id, {
                done: value => {
                    clearTimeout(timer);
                    done(value);
                },
                fail: reason => {
                    clearTimeout(timer);
                    fail(reason);
                }
            });
            socket.send(JSON.stringify({id, method, params}));
        });
    const evalJs = async expression => {
        // 页面导航/重载边缘 Runtime.evaluate 可能永不返回；race 超时让上层 waitFor 重试。
        const result = await Promise.race([
            send('Runtime.evaluate', {
                expression,
                returnByValue: true,
                awaitPromise: true
            }),
            new Promise((_, fail) => {
                evalTimeouts.add(
                    setTimeout(() => fail(new Error('Runtime.evaluate 超时（30s）')), 30000)
                );
            })
        ]);
        if (result.exceptionDetails) {
            throw new Error(
                result.exceptionDetails.exception?.description ??
                    result.exceptionDetails.text ??
                    'Runtime.evaluate 失败'
            );
        }
        return result.result.value;
    };
    socket.onclose = () => {
        for (const {fail} of pending.values()) {
            fail(new Error('CDP 连接已关闭'));
        }
        pending.clear();
        for (const timer of evalTimeouts) {
            clearTimeout(timer);
        }
        evalTimeouts.clear();
    };
    return {
        send,
        evalJs,
        consoleLines,
        close() {
            socket.close();
        }
    };
}

/**
 * 标记“当前 HEAD 没有该状态”，让 manifest 记为 N/A 而不是失败。
 *
 * @param {string} message - 原因。
 * @returns {Error} 带标记的错误。
 */
function unavailable(message) {
    const error = new Error(message);
    error.name = 'VisualStateUnavailable';
    return error;
}

/**
 * 生成截图辅助（等待、点击、截图与步骤记录）。
 *
 * @param {{send: Function; evalJs: Function}} connection - CDP 客户端。
 * @param {{out: string; viewport: {width: number; height: number}}} options - 运行选项。
 * @returns {Record<string, Function | unknown[]>} 上下文。
 */
function createContext(connection, options) {
    const steps = [];
    const shots = [];
    let silent = false;

    /**
     * 记录一个步骤。
     *
     * @param {string} text - 步骤描述。
     */
    function note(text) {
        steps.push(text);
    }

    /**
     * 轮询页面表达式直到为真。
     *
     * @param {string} expression - 返回布尔值的表达式。
     * @param {string} description - 超时提示。
     * @param {number} timeoutMs - 超时毫秒。
     * @returns {Promise<unknown>} 表达式真值。
     */
    async function waitFor(expression, description, timeoutMs = 15000) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            try {
                const value = await connection.evalJs(expression);
                if (value) {
                    return value;
                }
            } catch {
                // 导航/重载期间页面上下文会短暂不可用，继续轮询。
            }
            await sleep(120);
        }
        throw new Error(`等待超时：${description}`);
    }

    /**
     * DOM 点击。
     *
     * @param {string} selector - CSS 选择器。
     * @returns {Promise<void>} 点击完成。
     */
    async function click(selector) {
        const ok = await connection.evalJs(`(() => {
            const element = document.querySelector(${JSON.stringify(selector)});
            if (element === null) return false;
            element.click();
            return true;
        })()`);
        if (!ok) {
            throw new Error(`找不到元素：${selector}`);
        }
    }

    /**
     * 在根节点内按可见文本点击。
     *
     * @param {string | null} rootSelector - 根选择器；null 表示 document。
     * @param {string} text - 文本片段。
     * @returns {Promise<void>} 点击完成。
     */
    async function clickText(rootSelector, text) {
        const ok = await connection.evalJs(`(() => {
            const root = ${rootSelector === null ? 'document' : `document.querySelector(${JSON.stringify(rootSelector)})`};
            if (root === null) return false;
            const elements = [...root.querySelectorAll('button, [role="button"], a, .editor-nav__item, .menu__item')];
            const element = elements.find(item => (item.textContent || '').trim().includes(${JSON.stringify(text)}));
            if (element === undefined) return false;
            element.click();
            return true;
        })()`);
        if (!ok) {
            throw new Error(`找不到文本“${text}”（${rootSelector ?? 'document'}）`);
        }
    }

    /**
     * 派发一次 contextmenu（右键）。
     *
     * @param {string} selector - CSS 选择器。
     * @returns {Promise<void>} 派发完成。
     */
    async function rightClick(selector) {
        const ok = await connection.evalJs(`(() => {
            const element = document.querySelector(${JSON.stringify(selector)});
            if (element === null) return false;
            const rect = element.getBoundingClientRect();
            element.dispatchEvent(new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: rect.x + rect.width / 2,
                clientY: rect.y + rect.height / 2
            }));
            return true;
        })()`);
        if (!ok) {
            throw new Error(`找不到元素：${selector}`);
        }
    }

    /**
     * 通用断言：失败即抛错，让状态记为 ERR（禁止为变绿放宽阈值）。
     *
     * @param {unknown} condition - 真值条件。
     * @param {string} message - 失败提示。
     */
    function assert(condition, message) {
        if (!condition) {
            throw new Error(`断言失败：${message}`);
        }
    }

    /**
     * 读取元素矩形（屏幕坐标）。
     *
     * @param {string} selector - CSS 选择器。
     * @returns {Promise<{
     *     x: number;
     *     y: number;
     *     width: number;
     *     height: number;
     *     centerX: number;
     *     centerY: number;
     * }>} 矩形。
     */
    async function rect(selector) {
        const value = await connection.evalJs(`(() => {
            const element = document.querySelector(${JSON.stringify(selector)});
            if (element === null) return null;
            const box = element.getBoundingClientRect();
            return {
                x: box.x, y: box.y, width: box.width, height: box.height,
                centerX: box.x + box.width / 2, centerY: box.y + box.height / 2
            };
        })()`);
        if (value === null) {
            throw new Error(`找不到元素：${selector}`);
        }
        return value;
    }

    /**
     * 读取计算样式属性。
     *
     * @param {string} selector - CSS 选择器。
     * @param {string} property - CSS 属性名（如 backgroundColor）。
     * @returns {Promise<string>} 计算值。
     */
    async function styleOf(selector, property) {
        return await connection.evalJs(`(() => {
            const element = document.querySelector(${JSON.stringify(selector)});
            if (element === null) return '';
            return getComputedStyle(element)[${JSON.stringify(property)}] ?? '';
        })()`);
    }

    /**
     * 读取元素文本（trim 后）。
     *
     * @param {string} selector - CSS 选择器。
     * @returns {Promise<string>} 文本；元素不存在返回空串。
     */
    async function textOf(selector) {
        return await connection.evalJs(`(() => {
            const element = document.querySelector(${JSON.stringify(selector)});
            return element === null ? '' : (element.textContent || '').trim();
        })()`);
    }

    /**
     * 读取匹配元素文本数组。
     *
     * @param {string} selector - CSS 选择器。
     * @returns {Promise<string[]>} 文本数组。
     */
    async function textsOf(selector) {
        return await connection.evalJs(
            `[...document.querySelectorAll(${JSON.stringify(selector)})]
                .map(item => (item.textContent || '').trim())`
        );
    }

    /**
     * 设置输入框值并派发 input/change（Vue v-model 兼容）。
     *
     * @param {string} selector - 输入框选择器。
     * @param {string} value - 新值。
     * @param {boolean} [enter=false] - 是否再派发 Enter。. Default is `false`
     * @returns {Promise<void>} 完成。
     */
    async function fillInput(selector, value, enter = false) {
        const ok = await connection.evalJs(`(() => {
            const input = document.querySelector(${JSON.stringify(selector)});
            if (input === null) return false;
            const setter = Object.getOwnPropertyDescriptor(
                window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, ${JSON.stringify(value)});
            input.dispatchEvent(new Event('input', {bubbles: true}));
            input.dispatchEvent(new Event('change', {bubbles: true}));
            if (${enter}) {
                input.dispatchEvent(new KeyboardEvent('keydown', {
                    key: 'Enter', bubbles: true, cancelable: true
                }));
            }
            return true;
        })()`);
        if (!ok) {
            throw new Error(`找不到输入框：${selector}`);
        }
    }

    /**
     * 通过 CDP 给 file input 设置本地文件（触发 change，交给应用导入）。
     *
     * @param {string} selector - File input 选择器。
     * @param {string} filePath - 本地绝对路径。
     * @returns {Promise<void>} 完成。
     */
    async function setFileInput(selector, filePath) {
        await connection.send('DOM.enable');
        const {root} = await connection.send('DOM.getDocument', {depth: -1, pierce: true});
        const {nodeId} = await connection.send('DOM.querySelector', {
            nodeId: root.nodeId,
            selector
        });
        if (nodeId === 0) {
            throw new Error(`找不到 file input：${selector}`);
        }
        await connection.send('DOM.setFileInputFiles', {nodeId, files: [filePath]});
    }

    /**
     * 截图并读取 PNG 尺寸；前置步骤（silent）只记步骤不落盘。
     *
     * @param {string} file - 输出文件名。
     * @returns {Promise<{file: string; width: number; height: number; bytes: number} | null>} 截图信息。
     */
    async function capture(file) {
        if (silent) {
            note(`前置步骤，跳过截图 ${file}`);
            return null;
        }
        const {data} = await connection.send('Page.captureScreenshot', {format: 'png'});
        const buffer = Buffer.from(data, 'base64');
        await writeFile(join(options.out, file), buffer);
        const shot = {
            file,
            width: buffer.readUInt32BE(16),
            height: buffer.readUInt32BE(20),
            bytes: buffer.length
        };
        shots.push(shot);
        note(`截图 ${file}（${shot.width}×${shot.height}）`);
        return shot;
    }

    return {
        send: connection.send,
        evalJs: connection.evalJs,
        sleep,
        note,
        waitFor,
        click,
        clickText,
        rightClick,
        assert,
        rect,
        styleOf,
        textOf,
        textsOf,
        fillInput,
        setFileInput,
        capture,
        url: options.url,
        steps,
        shots,
        setSilent(value) {
            silent = value;
        }
    };
}

/**
 * 状态 1：作品库空态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLibraryEmpty(ctx) {
    ctx.note('清空 mock 宿主的内存作品库');
    await ctx.evalJs(`(() => {
        if (window.__TESSLO_MOCK__ === undefined) {
            throw new Error('mock 宿主未注入');
        }
        window.__TESSLO_MOCK__.clear();
        return true;
    })()`);
    ctx.note('点击顶栏品牌，触发作品库刷新');
    await ctx.click('.library__brand');
    await ctx.waitFor(
        `document.querySelector('.library__empty-title') !== null &&
         document.querySelector('.library__empty-title').textContent.includes('还没有作品')`,
        '作品库空态提示'
    );
    await ctx.sleep(300);
    await ctx.capture('01-library-empty.png');
}

/**
 * 状态 2：作品库卡片（重载后 mock 重新初始化，首次启动自动创建示例作品）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLibraryCards(ctx) {
    ctx.note('重新加载页面（mock 重新初始化，应用自动创建一个示例作品）');
    await ctx.send('Page.reload', {ignoreCache: false});
    await ctx.waitFor(
        `[...document.querySelectorAll('.project-card__name')].some(item =>
            item.textContent.includes('示例作品'))`,
        '示例作品卡片',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(1500);
    await ctx.capture('02-library-cards.png');
}

/**
 * 状态 3：作品卡片更多菜单。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCardMenu(ctx) {
    ctx.note('点击第一张作品卡片的“更多”');
    const opened = await ctx.evalJs(`(() => {
        const card = document.querySelector('.project-card');
        if (card === null) return false;
        const button = [...card.querySelectorAll('.project-card__tool')]
            .find(item => (item.textContent || '').includes('更多'));
        if (button === undefined) return false;
        button.click();
        return true;
    })()`);
    if (!opened) {
        throw unavailable('作品卡片没有“更多”按钮');
    }
    await ctx.waitFor(`document.querySelector('.project-card__menu') !== null`, '作品卡片菜单');
    await ctx.sleep(300);
    await ctx.capture('03-card-menu.png');
    ctx.note('点击遮罩关闭菜单');
    await ctx.click('.project-card__menu-backdrop');
    await ctx.waitFor(`document.querySelector('.project-card__menu') === null`, '菜单关闭');
}

/**
 * 状态 4：编辑器全貌。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditor(ctx) {
    ctx.note('点击示例作品卡片，直接进入编辑器');
    await ctx.click('.project-card__open');
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '编辑器积木画布',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(1500);
    await ctx.capture('04-editor.png');
}

/**
 * 状态 5：编辑器导航条设置菜单（M1-B 替换原文件菜单）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSettingsMenu(ctx) {
    ctx.note('点击导航条“设置”打开下拉菜单');
    await ctx.clickText('.editor-nav__actions', '设置');
    await ctx.waitFor(`document.querySelector('.editor-nav__menu') !== null`, '设置菜单');
    await ctx.sleep(300);
    await ctx.capture('05-settings-menu.png');
    ctx.note('按 Esc 关闭设置菜单');
    await ctx.evalJs(`window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.editor-nav__menu') === null`, '设置菜单关闭');
}

/**
 * 状态 6：编辑器导航条“关于”弹层（导航条最右入口）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureAbout(ctx) {
    ctx.note('点击导航条“关于”');
    await ctx.clickText('.editor-nav__actions', '关于');
    await ctx.waitFor(`document.querySelector('.about-dialog') !== null`, '关于弹层');
    await ctx.sleep(400);
    await ctx.capture('06-about.png');
    ctx.note('关闭关于弹层');
    await ctx.click('.dialog__close');
    await ctx.waitFor(`document.querySelector('.about-dialog') === null`, '关于弹层关闭');
}

/**
 * 状态 7：导出对话框（导航条「导出项目」单按钮直开三格式对话框）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureExport(ctx) {
    ctx.note('点导航条「导出项目」单按钮（master workbench-nav 形态），打开导出对话框');
    await ctx.clickText('.editor-nav__actions', '导出项目');
    await ctx.waitFor(
        `document.querySelector('.export-dialog__options') !== null`,
        '导出对话框',
        STATE_TIMEOUT_MS
    );
    const options = await ctx.textsOf('.export-dialog__option-name');
    ctx.assert(options.length === 3, `导出对话框应有 3 个格式项，实际 ${options.length}`);
    ctx.note(`导出格式项：${JSON.stringify(options)}`);
    await ctx.sleep(500);
    await ctx.capture('07-export-dialog.png');
    ctx.note('点「取消」关闭导出对话框');
    await ctx.clickText('.lib-dialog__actions', '取消');
    await ctx.waitFor(
        `document.querySelector('.export-dialog__options') === null`,
        '导出对话框关闭'
    );
    await ctx.sleep(300);
}

/**
 * 状态 8：调色板默认（运动分类）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePalette(ctx) {
    ctx.note('切回代码页');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(400);
    ctx.note('选中“运动”分类');
    await ctx.clickText('.scratch-categories', '运动');
    await ctx.waitFor(
        `document.querySelector('.scratch-palette__group[data-group="motion"]') !== null`,
        '运动分类'
    );
    await ctx.sleep(600);
    await ctx.capture('08-palette.png');
}

/**
 * 状态 9：调色板高对比主题。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaletteHighContrast(ctx) {
    ctx.note("设置 document.documentElement.dataset.theme = 'high-contrast'");
    await ctx.evalJs(`document.documentElement.dataset.theme = 'high-contrast'`);
    await ctx.sleep(500);
    await ctx.capture('09-palette-high-contrast.png');
    ctx.note('恢复默认主题');
    await ctx.evalJs(`delete document.documentElement.dataset.theme`);
    await ctx.sleep(400);
}

/**
 * 状态 10：角色区与角色右键菜单。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSpriteMenu(ctx) {
    ctx.note('右键角色卡“Sprite1”');
    await ctx.rightClick('.scratch-sprite-list li:nth-child(1) .scratch-sprite-card');
    await ctx.waitFor(`document.querySelector('.scratch-context-menu.menu') !== null`, '角色菜单');
    await ctx.sleep(300);
    await ctx.capture('10-sprite-pane-menu.png');
    ctx.note('点击遮罩关闭角色菜单');
    await ctx.evalJs(`document.querySelector('.scratch-context-backdrop')
        ?.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.scratch-context-menu') === null`, '角色菜单关闭');
}

/**
 * 状态 11：槽位编辑弹层（“移动 10 步”的数值槽）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSlotPopover(ctx) {
    ctx.note('先添加「移动 10 步」再点它的数值槽位');
    await ensurePaletteBlock(ctx, 'motion', '移动');
    const clicked = await ctx.evalJs(`(() => {
        const slots = [...document.querySelectorAll('.block-canvas g[data-kind="slot"]')];
        const slot = slots.find(element => (element.textContent || '').trim() === '10') ?? slots[0];
        if (slot === undefined) return false;
        const rect = slot.getBoundingClientRect();
        const options = {
            bubbles: true,
            cancelable: true,
            clientX: rect.x + rect.width / 2,
            clientY: rect.y + rect.height / 2,
            pointerId: 1,
            button: 0,
            buttons: 1
        };
        slot.dispatchEvent(new PointerEvent('pointerdown', options));
        slot.dispatchEvent(new PointerEvent('pointerup', {...options, buttons: 0}));
        return true;
    })()`);
    if (!clicked) {
        throw unavailable('工作区没有可编辑的数值槽位');
    }
    await ctx.waitFor(`document.querySelector('.field-number') !== null`, '数字字段编辑器');
    await ctx.sleep(300);
    await ctx.capture('11-slot-popover.png');
    ctx.note('Esc 关闭编辑器');
    await ctx.evalJs(`window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.field-number') === null`, '字段编辑器关闭');
}

/**
 * 状态 12：造型页。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCostumePage(ctx) {
    ctx.note('切换到“造型”页');
    await ctx.clickText('.scratch-tabs', '造型');
    await ctx.waitFor(`document.querySelector('.paint-editor-root') !== null`, '造型页');
    await ctx.sleep(1500);
    await ctx.capture('12-costume-page.png');
}

/**
 * 状态 13：声音页。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundPage(ctx) {
    ctx.note('切换到“声音”页');
    await ctx.clickText('.scratch-tabs', '声音');
    await ctx.waitFor(`document.querySelector('.sound-editor-root') !== null`, '声音页');
    await ctx.sleep(1200);
    await ctx.capture('13-sound-page.png');
}

/**
 * 状态 14：教程库与步骤卡（M1-B 随顶栏改版移除了教程入口，组件保留）。
 *
 * @returns {Promise<void>} 永远不会正常完成。
 */
async function captureTutorials() {
    // 教程库/步骤卡组件仍在仓库里，但当前界面没有入口；截图状态记为 N/A。
    throw unavailable('M1-B 已移除教程入口（组件保留）');
}

/**
 * 状态 15：窄窗口 1000×700（临时改 viewport）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureNarrow(ctx) {
    ctx.note('切回代码页');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(500);
    ctx.note(`临时把视口改为 ${NARROW_VIEWPORT.width}×${NARROW_VIEWPORT.height}`);
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: NARROW_VIEWPORT.width,
        height: NARROW_VIEWPORT.height,
        deviceScaleFactor: 1,
        mobile: false
    });
    await ctx.sleep(1000);
    await ctx.capture('15-narrow-1000x700.png');
    ctx.note('恢复默认视口');
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: DEFAULT_VIEWPORT.width,
        height: DEFAULT_VIEWPORT.height,
        deviceScaleFactor: 1,
        mobile: false
    });
    await ctx.sleep(500);
}

/**
 * 在对话框唯一文本输入里填值并触发 Vue 的 v-model。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} value - 要填入的文本。
 * @returns {Promise<boolean>} 是否找到输入框。
 */
async function fillDialogInput(ctx, value) {
    return await ctx.evalJs(`(() => {
        const input = document.querySelector('.dialog--prompt input[type="text"]');
        if (input === null) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event('input', {bubbles: true}));
        return true;
    })()`);
}

/**
 * 点击指定数据胶囊（按监视器 aria-label 过滤）的数据管理 ▾。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} name - 变量/列表名。
 * @returns {Promise<boolean>} 是否找到胶囊。
 */
async function openDataCaret(ctx, name) {
    return await ctx.evalJs(`(() => {
        const entries = [...document.querySelectorAll('.scratch-palette__entry')];
        const entry = entries.find(item =>
            item.querySelector('.scratch-palette__monitor')?.getAttribute('aria-label')?.includes(${JSON.stringify(name)}));
        const caret = entry?.querySelector('.scratch-palette__pill-caret');
        if (caret === undefined || caret === null) return false;
        caret.click();
        return true;
    })()`);
}

/**
 * 状态 16：保存失败告警条（宿主保存失败 → AlertBar，非阻塞弹层）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureAlertDialog(ctx) {
    ctx.note('用 mock 钩子 setSaveFailure() 让下一次 project_save 失败');
    const armed = await ctx.evalJs(`(() => {
        if (window.__TESSLO_MOCK__ === undefined) return false;
        window.__TESSLO_MOCK__.setSaveFailure();
        return true;
    })()`);
    ctx.assert(armed === true, 'mock 宿主没有 setSaveFailure()');
    ctx.note('点击导航条「保存项目」');
    await ctx.clickText('.editor-nav__actions', '保存项目');
    await ctx.waitFor(
        `document.querySelector('.alert-bar--save-failed') !== null`,
        '保存失败告警条',
        STATE_TIMEOUT_MS
    );
    const message = await ctx.textOf('.alert-bar__message');
    ctx.assert(
        message.includes('作品未能保存'),
        `告警条文案应为「作品未能保存。」，实际「${message}」`
    );
    const border = await ctx.styleOf('.alert-bar--save-failed', 'borderTopColor');
    ctx.note(`告警条文案「${message}」；描边 ${border}`);
    await ctx.sleep(400);
    await ctx.capture('16-alert-dialog.png');
    ctx.note('点「重试」（钩子一次有效，重试应成功并收起告警条）');
    await ctx.clickText('.alert-bar--save-failed', '重试');
    await ctx.waitFor(`document.querySelector('.alert-bar--save-failed') === null`, '告警条收起');
    await ctx.sleep(600);
}

/**
 * 状态 17：新建变量对话框（master 13 基线）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureVariableDialog(ctx) {
    ctx.note('点击「建立一个变量」');
    await ctx.clickText('.scratch-palette', '建立一个变量');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '新建变量对话框');
    await ctx.sleep(300);
    await ctx.capture('17-variable-dialog.png');
    await ctx.clickText('.dialog--prompt', '取消');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '变量对话框关闭');
}

/**
 * 状态 18：新建列表对话框。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureListDialog(ctx) {
    ctx.note('点击「建立一个列表」');
    await ctx.clickText('.scratch-palette', '建立一个列表');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '新建列表对话框');
    await ctx.sleep(300);
    await ctx.capture('18-list-dialog.png');
    await ctx.clickText('.dialog--prompt', '取消');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '列表对话框关闭');
}

/**
 * 状态 19：新建列表后进入重命名对话框。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureListRename(ctx) {
    ctx.note('新建列表「清单」');
    await ctx.clickText('.scratch-palette', '建立一个列表');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '新建列表对话框');
    await fillDialogInput(ctx, '清单');
    await ctx.clickText('.dialog--prompt', '确定');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '列表已创建');
    ctx.note('点列表胶囊 ▾ 打开数据菜单');
    if (!(await openDataCaret(ctx, '清单'))) {
        throw unavailable('调色板没有「清单」胶囊');
    }
    await ctx.waitFor(`document.querySelector('.scratch-context-menu') !== null`, '数据菜单');
    ctx.note('点「修改列表名…」');
    await ctx.clickText('.scratch-context-menu', '修改列表名…');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '重命名对话框');
    await ctx.sleep(300);
    await ctx.capture('19-list-rename.png');
    await ctx.clickText('.dialog--prompt', '取消');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '重命名对话框关闭');
}

/**
 * 状态 20：删除变量确认弹层（双按钮 AlertDialog）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureDeleteConfirm(ctx) {
    ctx.note('新建变量「临时变量」');
    await ctx.clickText('.scratch-palette', '建立一个变量');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '新建变量对话框');
    await fillDialogInput(ctx, '临时变量');
    await ctx.clickText('.dialog--prompt', '确定');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '变量已创建');
    ctx.note('点胶囊 ▾ → 删除变量…');
    if (!(await openDataCaret(ctx, '临时变量'))) {
        throw unavailable('调色板没有「临时变量」胶囊');
    }
    await ctx.waitFor(`document.querySelector('.scratch-context-menu') !== null`, '数据菜单');
    await ctx.clickText('.scratch-context-menu', '删除变量…');
    await ctx.waitFor(
        `document.querySelector('.dialog-overlay--alert') !== null &&
         document.querySelector('.dialog-overlay--alert').textContent.includes('删除')`,
        '删除确认弹层'
    );
    await ctx.sleep(300);
    await ctx.capture('20-delete-confirm.png');
    ctx.note('确认删除，保持工程干净');
    await ctx.clickText('.dialog-overlay--alert', '删除');
    await ctx.waitFor(`document.querySelector('.dialog-overlay--alert') === null`, '删除确认关闭');
}

/**
 * 状态 21：制作新的积木对话框（空）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureProcedureEmpty(ctx) {
    ctx.note('点击「制作新的积木」');
    await ctx.clickText('.scratch-palette', '制作新的积木');
    await ctx.waitFor(`document.querySelector('.dialog--procedure') !== null`, '制作积木对话框');
    await ctx.sleep(300);
    await ctx.capture('21-procedure-empty.png');
    await ctx.clickText('.dialog--procedure', '取消');
    await ctx.waitFor(
        `document.querySelector('.dialog--procedure') === null`,
        '制作积木对话框关闭'
    );
}

/**
 * 状态 22：制作新的积木对话框（数字 + 布尔 + 标签 + warp）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureProcedureFilled(ctx) {
    ctx.note('打开对话框并填入名称与片段');
    await ctx.clickText('.scratch-palette', '制作新的积木');
    await ctx.waitFor(`document.querySelector('.dialog--procedure') !== null`, '制作积木对话框');
    await ctx.evalJs(`(() => {
        const input = document.querySelector('.dialog--procedure input[aria-label="积木名称"]');
        if (input === null) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, '跳跃');
        input.dispatchEvent(new Event('input', {bubbles: true}));
        return true;
    })()`);
    await ctx.evalJs(`(() => {
        const cards = [...document.querySelectorAll('.dialog--procedure .procedure-dialog__option')];
        if (cards.length !== 3) return false;
        cards[0].click();
        cards[1].click();
        cards[2].click();
        return true;
    })()`);
    await ctx.sleep(200);
    for (const [label, value] of [
        ['参数 1 名称', '步数'],
        ['参数 2 名称', '条件'],
        ['标签 3 文字', '标签文字']
    ]) {
        await ctx.evalJs(`(() => {
            const input = document.querySelector('.dialog--procedure input[aria-label=${JSON.stringify(label)}]');
            if (input === null) return false;
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, ${JSON.stringify(value)});
            input.dispatchEvent(new Event('input', {bubbles: true}));
            return true;
        })()`);
    }
    await ctx.evalJs(`(() => {
        const warp = document.querySelector('.dialog--procedure input[type="checkbox"]');
        if (warp === null || warp.checked) return false;
        warp.click();
        return true;
    })()`);
    await ctx.sleep(300);
    await ctx.capture('22-procedure-filled.png');
    await ctx.clickText('.dialog--procedure', '取消');
    await ctx.waitFor(
        `document.querySelector('.dialog--procedure') === null`,
        '制作积木对话框关闭'
    );
}

/**
 * 状态 23：编辑已有自制积木对话框。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureProcedureEdit(ctx) {
    ctx.note('静默创建一个自制积木「旋转」');
    await ctx.clickText('.scratch-palette', '制作新的积木');
    await ctx.waitFor(`document.querySelector('.dialog--procedure') !== null`, '制作积木对话框');
    await ctx.evalJs(`(() => {
        const input = document.querySelector('.dialog--procedure input[aria-label="积木名称"]');
        if (input === null) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, '旋转');
        input.dispatchEvent(new Event('input', {bubbles: true}));
        return true;
    })()`);
    await ctx.evalJs(`(() => {
        const cards = [...document.querySelectorAll('.dialog--procedure .procedure-dialog__option')];
        if (cards.length === 0) return false;
        cards[0].click();
        return true;
    })()`);
    await ctx.clickText('.dialog--procedure', '完成');
    await ctx.waitFor(`document.querySelector('.dialog--procedure') === null`, '积木已创建');
    ctx.note('点调色板定义块进入编辑');
    await ctx.evalJs(`(() => {
        const entries = [
            ...document.querySelectorAll(
                '.scratch-palette__group[data-group="my-blocks"] .scratch-palette__entry')
        ];
        const button = entries[0]?.querySelector('button.scratch-block');
        if (button === undefined || button === null) return false;
        button.click();
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.dialog--procedure') !== null`, '编辑积木对话框');
    await ctx.sleep(300);
    await ctx.capture('23-procedure-edit.png');
    await ctx.clickText('.dialog--procedure', '取消');
    await ctx.waitFor(
        `document.querySelector('.dialog--procedure') === null`,
        '编辑积木对话框关闭'
    );
}

/**
 * 状态 24：变量分类调色板（复选框 + 胶囊 + 列表组，master 13 顺序）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureVariablesPalette(ctx) {
    ctx.note('选中「变量」分类');
    await ctx.clickText('.scratch-categories', '变量');
    await ctx.waitFor(
        `document.querySelector('.scratch-palette__group[data-group="variables"]') !== null`,
        '变量分类'
    );
    await ctx.sleep(600);
    await ctx.capture('24-variables-palette.png');
}

/* —— M3-A 工作区手感（25–44）：空白菜单/积木菜单/缩放/整理/注释 —— */

/**
 * 在指定元素上派发一次带坐标的 contextmenu（右键）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} selector - CSS 选择器。
 * @param {number} [offsetX] - 水平位置比例（0–1，默认中点）。
 * @param {number} [offsetY] - 垂直位置比例。
 * @returns {Promise<boolean>} 是否派发成功。
 */
async function contextMenuAt(ctx, selector, offsetX = 0.5, offsetY = 0.5) {
    return await ctx.evalJs(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (element === null) return false;
        const rect = element.getBoundingClientRect();
        element.dispatchEvent(new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: rect.x + rect.width * ${offsetX},
            clientY: rect.y + rect.height * ${offsetY}
        }));
        return true;
    })()`);
}

/**
 * 用 Ctrl+滚轮（触控板捏合同型事件）缩放一次；±190px 恰好到 200% / 50%。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {number} deltaY - 滚轮增量（负数放大、正数缩小）。
 * @returns {Promise<boolean>} 是否派发成功。
 */
async function wheelZoom(ctx, deltaY) {
    const dispatched = await ctx.evalJs(`(() => {
        const element = document.querySelector('.block-canvas__viewport');
        if (element === null) return false;
        element.dispatchEvent(new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            deltaY: ${deltaY},
            deltaMode: 0,
            ctrlKey: true
        }));
        return true;
    })()`);
    await ctx.sleep(400); // 等 nextTick 后的滚动修正
    return dispatched;
}

/**
 * 点缩放重置钮并等待回落到 100%（重置钮随之禁用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function clickZoomReset(ctx) {
    await ctx.click('.block-canvas__zoom-btn--reset');
    await ctx.waitFor(
        `document.querySelector('.block-canvas__zoom-btn--reset')?.disabled === true`,
        '缩放重置（回 100% 后禁用）'
    );
    await ctx.sleep(300);
}

/**
 * 确保调色板「运动」分类可见并点一次第一个积木（向工作区加一段脚本）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {number} times - 连续点几次。
 * @returns {Promise<void>} 完成。
 */
async function addMotionBlocks(ctx, times) {
    for (let index = 0; index < times; index += 1) {
        const added = await ctx.evalJs(`(() => {
            const button = document.querySelector(
                '.scratch-palette__group[data-group="motion"] .scratch-palette__entry button.scratch-block'
            );
            if (button === null) return false;
            button.click();
            return true;
        })()`);
        if (!added) {
            throw unavailable('调色板没有「运动」积木可点');
        }
        await ctx.sleep(250);
    }
    await ctx.sleep(400);
}

/**
 * 点第一个积木的右键菜单项（先右键呼出再点文本）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} item - 菜单文本片段。
 * @returns {Promise<void>} 完成。
 */
async function blockMenuPick(ctx, item) {
    const opened = await contextMenuAt(ctx, '.block-canvas g[data-kind="block"]');
    if (!opened) {
        throw unavailable('工作区没有积木可右键');
    }
    await ctx.waitFor(`document.querySelector('.menu--compact') !== null`, '积木菜单');
    await ctx.sleep(200);
    await ctx.clickText('.menu--compact', item);
    await ctx.sleep(400);
}

/**
 * 状态 25/36：空白菜单（无可撤销：撤销/重做/整理积木灰，无「删除」项）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureBlankMenuNoUndo(ctx, file) {
    ctx.note('右键画布空白处（无历史：撤销/重做/整理积木禁用）');
    const opened = await contextMenuAt(ctx, '.block-canvas__viewport', 0.72, 0.45);
    if (!opened) {
        throw unavailable('找不到积木画布');
    }
    await ctx.waitFor(`document.querySelector('.menu--compact') !== null`, '空白菜单');
    await ctx.sleep(300);
    await ctx.capture(file);
    ctx.note('点击遮罩关闭菜单');
    await ctx.evalJs(`document.querySelector('.scratch-context-backdrop')
        ?.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.menu--compact') === null`, '空白菜单关闭');
}

/**
 * 状态 26/37：加一段积木后的空白菜单（撤销可用、出现「删除 1 积木」）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureBlankMenuCanUndo(ctx, file) {
    ctx.note('点调色板「运动」第一个积木，向工作区加一段脚本');
    await addMotionBlocks(ctx, 1);
    await ctx.waitFor(
        `document.querySelectorAll('.block-canvas g[data-kind="block"]').length >= 1`,
        '工作区出现积木'
    );
    ctx.note('右键画布空白处（撤销可用，出现「删除 1 积木」）');
    const opened = await contextMenuAt(ctx, '.block-canvas__viewport', 0.72, 0.45);
    if (!opened) {
        throw unavailable('找不到积木画布');
    }
    await ctx.waitFor(`document.querySelector('.menu--compact') !== null`, '空白菜单');
    await ctx.sleep(300);
    await ctx.capture(file);
    ctx.note('点击遮罩关闭菜单');
    await ctx.evalJs(`document.querySelector('.scratch-context-backdrop')
        ?.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.menu--compact') === null`, '空白菜单关闭');
}

/**
 * 状态 27/38：积木右键菜单（复制/添加注释/删除 + 选中框）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureBlockMenu(ctx, file) {
    ctx.note('右键工作区第一个积木');
    const opened = await contextMenuAt(ctx, '.block-canvas g[data-kind="block"]');
    if (!opened) {
        throw unavailable('工作区没有积木可右键');
    }
    await ctx.waitFor(`document.querySelector('.menu--compact') !== null`, '积木菜单');
    await ctx.sleep(300);
    await ctx.capture(file);
    ctx.note('点击遮罩关闭菜单');
    await ctx.evalJs(`document.querySelector('.scratch-context-backdrop')
        ?.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.menu--compact') === null`, '积木菜单关闭');
}

/**
 * 状态 28–30/39–41：Ctrl+滚轮缩放到 ~50% / 重置 100% / ~200%。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @param {number} mode - 0 缩小（50%）、1 重置（100%）、2 放大（200%）。
 * @returns {Promise<void>} 完成。
 */
async function captureZoom(ctx, file, mode) {
    if (mode === 0) {
        ctx.note('Ctrl+滚轮 +190px → 缩放 ≈50%（点阵随缩放缩小）');
        if (!(await wheelZoom(ctx, 190))) {
            throw unavailable('找不到积木画布');
        }
    } else if (mode === 1) {
        ctx.note('点「重置缩放」→ 回 100%，重置钮禁用');
        await clickZoomReset(ctx);
    } else {
        ctx.note('Ctrl+滚轮 −190px → 缩放 ≈200%（点阵随缩放放大）');
        if (!(await wheelZoom(ctx, -190))) {
            throw unavailable('找不到积木画布');
        }
    }
    await ctx.sleep(200);
    await ctx.capture(file);
}

/**
 * 状态 31/42：整理积木前（散落：3 段脚本 + 复制一份错开）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureCleanUpBefore(ctx, file) {
    ctx.note('先把缩放回 100%（保持整理前后的可比性）');
    const needReset = await ctx.evalJs(
        `document.querySelector('.block-canvas__zoom-btn--reset')?.disabled === false`
    );
    if (needReset) {
        await clickZoomReset(ctx);
    }
    ctx.note('再加 2 段脚本，并复制第一段错开（共 4 段散落）');
    await addMotionBlocks(ctx, 2);
    await blockMenuPick(ctx, '复制');
    await ctx.sleep(400);
    await ctx.capture(file);
}

/**
 * 状态 32/43：整理积木后（空白菜单点「整理积木」排成单列）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureCleanUpAfter(ctx, file) {
    ctx.note('右键空白 → 点「整理积木」');
    const opened = await contextMenuAt(ctx, '.block-canvas__viewport', 0.72, 0.45);
    if (!opened) {
        throw unavailable('找不到积木画布');
    }
    await ctx.waitFor(`document.querySelector('.menu--compact') !== null`, '空白菜单');
    await ctx.sleep(200);
    await ctx.clickText('.menu--compact', '整理积木');
    await ctx.sleep(500);
    await ctx.capture(file);
}

/**
 * 状态 33/44：空白处「添加注释」（黄色便签落在点击处）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureWorkspaceComment(ctx, file) {
    ctx.note('右键空白 → 点「添加注释」');
    const opened = await contextMenuAt(ctx, '.block-canvas__viewport', 0.66, 0.5);
    if (!opened) {
        throw unavailable('找不到积木画布');
    }
    await ctx.waitFor(`document.querySelector('.menu--compact') !== null`, '空白菜单');
    await ctx.sleep(200);
    await ctx.clickText('.menu--compact', '添加注释');
    await ctx.waitFor(
        `document.querySelector('.block-canvas__comment') !== null`,
        '工作区注释便签'
    );
    await ctx.sleep(300);
    await ctx.capture(file);
}

/**
 * 状态 34/45：积木「添加注释」（便签挂到积木右侧并选中该积木）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureBlockComment(ctx, file) {
    ctx.note('右键第一个积木 → 点「添加注释」');
    await blockMenuPick(ctx, '添加注释');
    await ctx.waitFor(`document.querySelector('.block-canvas__comment') !== null`, '积木注释便签');
    await ctx.sleep(300);
    await ctx.capture(file);
}

/* —— 拖拽吸附与拆开（179–180） —— */

/**
 * 取画布上所有积木块的 id（显示列表顺序 = 布局顺序）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<string[]>} 积木 id 列表。
 */
async function listBlockIds(ctx) {
    return await ctx.evalJs(`(() => {
        return [...document.querySelectorAll('.block-canvas g[data-kind="block"]')]
            .map(node => node.getAttribute('data-block'));
    })()`);
}

/**
 * 从调色板加 N 块运动积木，返回新加积木的 id（显示列表顺序）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {number} count - 加几块。
 * @returns {Promise<string[]>} 新加积木的 id。
 */
async function addMotionBlockIds(ctx, count) {
    const known = new Set(await listBlockIds(ctx));
    await addMotionBlocks(ctx, count);
    const after = await listBlockIds(ctx);
    return after.filter(id => !known.has(id));
}

/**
 * 在画布上做一次指针拖拽（pointerdown → pointermove → 可选 pointerup）。
 *
 * 抓取点取块左侧中部：槽位按下会变成「拖出子块」而不是拖整块。 落点给目标块 id 时落在它的左下角（= 该块的底部连接点）；不给则用视口坐标。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {{
 *     sourceId: string;
 *     targetId?: string;
 *     endX?: number;
 *     endY?: number;
 *     release?: boolean;
 * }} plan
 *   - 拖拽计划。
 * @returns {Promise<{ok: boolean; reason?: string}>} 是否派发成功。
 */
async function dragOnCanvas(ctx, plan) {
    const release = plan.release === true;
    const targetId = plan.targetId ?? '';
    const corner = plan.corner ?? 'bottom';
    const endX = plan.endX ?? 0;
    const endY = plan.endY ?? 0;
    return await ctx.evalJs(`(() => {
        const viewport = document.querySelector('.block-canvas__viewport');
        if (viewport === null) {
            return {ok: false, reason: 'no-viewport'};
        }
        const pick = selector => document.querySelector(selector);
        const source = pick('.block-canvas g[data-kind="block"][data-block="' + ${JSON.stringify(
            plan.sourceId
        )} + '"]');
        if (source === null) {
            return {ok: false, reason: 'no-source'};
        }
        const rect = source.getBoundingClientRect();
        const startX = rect.x + 6;
        const startY = rect.y + rect.height / 2;
        let endX = ${endX};
        let endY = ${endY};
        const targetId = ${JSON.stringify(targetId)};
        const corner = ${JSON.stringify(corner)};
        if (targetId !== '') {
            const target = pick('.block-canvas g[data-kind="block"][data-block="' + targetId + '"]');
            if (target === null) {
                return {ok: false, reason: 'no-target'};
            }
            const targetRect = target.getBoundingClientRect();
            // 抓取点在块左侧中部，落点按连接点折算：
            // bottom = 头块左上角落在目标底部连接点；top = 尾块左下角落在目标顶部连接点。
            if (corner === 'top') {
                endX = targetRect.x + 6;
                endY = targetRect.y - rect.height / 2;
            } else {
                endX = targetRect.x + 6;
                endY = targetRect.y + targetRect.height + rect.height / 2;
            }
        }
        const make = (type, x, y) =>
            new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                composed: true,
                clientX: x,
                clientY: y,
                pointerId: 991,
                pointerType: 'mouse',
                isPrimary: true,
                button: 0,
                buttons: type === 'pointerup' ? 0 : 1
            });
        viewport.dispatchEvent(make('pointerdown', startX, startY));
        viewport.dispatchEvent(make('pointermove', endX, endY));
        ${release ? "viewport.dispatchEvent(make('pointerup', endX, endY));" : ''}
        return {ok: true, startX, startY, endX, endY};
    })()`);
}

/**
 * 画布上一处没有积木的空位（视口坐标）：拖到空白处才会拆成独立脚本。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<{x: number; y: number} | null>} 空位坐标；找不到为 null。
 */
async function freeCanvasPoint(ctx) {
    return await ctx.evalJs(`(() => {
        const viewport = document.querySelector('.block-canvas__viewport');
        if (viewport === null) {
            return null;
        }
        const box = viewport.getBoundingClientRect();
        for (let dy = 0.85; dy >= 0.25; dy -= 0.1) {
            for (let dx = 0.15; dx <= 0.9; dx += 0.1) {
                const x = box.x + box.width * dx;
                const y = box.y + box.height * dy;
                const hit = document.elementFromPoint(x, y);
                if (hit !== null && hit.closest('.block-canvas g[data-kind="block"]') === null) {
                    return {x, y};
                }
            }
        }
        return null;
    })()`);
}

/**
 * 从调色板某分类加 N 块积木，返回新加积木的 id（显示列表顺序）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} groupId - 分类 id（motion / events …）。
 * @param {number} count - 加几块。
 * @returns {Promise<string[]>} 新加积木的 id。
 */
async function addPaletteBlockIds(ctx, groupId, count) {
    const known = new Set(await listBlockIds(ctx));
    for (let index = 0; index < count; index += 1) {
        const added = await ctx.evalJs(`(() => {
            const button = document.querySelector(
                '.scratch-palette__group[data-group="${groupId}"] .scratch-palette__entry button.scratch-block'
            );
            if (button === null) return false;
            button.click();
            return true;
        })()`);
        if (!added) {
            throw unavailable(`调色板没有「${groupId}」分类的可点积木`);
        }
        await ctx.sleep(250);
    }
    await ctx.sleep(400);
    const after = await listBlockIds(ctx);
    return after.filter(id => !known.has(id));
}

/**
 * 状态 179：拖拽吸附中（中间插入 + 下方让位 + 发光/插入标记/连接点高亮）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureSnapIndicator(ctx, file) {
    // 前一个状态可能停在「声音」页签：画布视口尺寸为 0，拖拽没有落点。
    ctx.note('切回代码页');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(400);
    ctx.note('加四块运动积木');
    const ids = await addMotionBlockIds(ctx, 4);
    if (ids.length < 4) {
        throw unavailable('工作区没有可拖的积木');
    }
    ctx.note('把第二块拼到第一块下面、第三块拼到第二块下面（两段堆叠）');
    const joined = await dragOnCanvas(ctx, {sourceId: ids[1], targetId: ids[0], release: true});
    if (!joined.ok) {
        throw unavailable('积木拖拽派发失败');
    }
    await ctx.sleep(400);
    const joined2 = await dragOnCanvas(ctx, {sourceId: ids[2], targetId: ids[1], release: true});
    if (!joined2.ok) {
        throw unavailable('积木拖拽派发失败');
    }
    await ctx.sleep(400);
    ctx.note('再拖第四块到第一块底部停住：中间插入，下方两块整体让位');
    const held = await dragOnCanvas(ctx, {sourceId: ids[3], targetId: ids[0], release: false});
    if (!held.ok) {
        throw unavailable('积木拖拽派发失败');
    }
    await ctx.waitFor(
        `document.querySelector('.block-canvas__glow') !== null &&
         document.querySelector('.block-canvas__insertion') !== null`,
        '吸附发光与插入标记'
    );
    await ctx.sleep(200);
    await ctx.capture(file);
}

/**
 * 状态 181：帽子块吸到散落堆叠的顶上（Scratch 的「帽子带一串」）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureHatSnap(ctx, file) {
    // 前一个状态可能停在「声音」页签：画布视口尺寸为 0，拖拽没有落点。
    ctx.note('切回代码页');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(400);
    ctx.note('加一块运动积木（散落堆叠）');
    const motionIds = await addMotionBlockIds(ctx, 1);
    if (motionIds.length < 1) {
        throw unavailable('工作区没有可拖的积木');
    }
    ctx.note('切到「事件」分类，加一个帽子块（当绿旗被点击）');
    await ctx.clickText('.scratch-categories', '事件');
    await ctx.sleep(500);
    const hatIds = await addPaletteBlockIds(ctx, 'events', 1);
    if (hatIds.length < 1) {
        throw unavailable('调色板没有帽子块');
    }
    ctx.note('把帽子块拖到散落堆叠的顶上方停住：吸到脚本头上');
    const held = await dragOnCanvas(ctx, {
        sourceId: hatIds[0],
        targetId: motionIds[0],
        corner: 'top',
        release: false
    });
    if (!held.ok) {
        throw unavailable('积木拖拽派发失败');
    }
    await ctx.waitFor(
        `document.querySelector('.block-canvas__glow') !== null &&
         document.querySelector('.block-canvas__insertion') !== null`,
        '吸附发光与插入标记'
    );
    await ctx.sleep(200);
    await ctx.capture(file);
}

/**
 * 状态 180：堆叠中段拖出拆开（只有该块跟走，上方那段原地保留）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureSplitStack(ctx, file) {
    // 前一个状态可能停在「声音」页签：画布视口尺寸为 0，拖拽没有落点。
    ctx.note('切回代码页');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(400);
    ctx.note('加两块运动积木，并拼成一段');
    const ids = await addMotionBlockIds(ctx, 2);
    if (ids.length < 2) {
        throw unavailable('工作区没有可拖的积木');
    }
    const joined = await dragOnCanvas(ctx, {sourceId: ids[1], targetId: ids[0], release: true});
    if (!joined.ok) {
        throw unavailable('积木拖拽派发失败');
    }
    await ctx.sleep(400);
    const free = await freeCanvasPoint(ctx);
    if (free === null) {
        throw unavailable('画布上找不到空白位置');
    }
    ctx.note('把下面那块拖到空白处松手：只有它跟走，上方那段原地保留');
    const dropped = await dragOnCanvas(ctx, {
        sourceId: ids[1],
        endX: free.x,
        endY: free.y,
        release: true
    });
    if (!dropped.ok) {
        throw unavailable('积木拖拽派发失败');
    }
    await ctx.sleep(500);
    await ctx.capture(file);
}

/* —— M2-C4 扩展库与音乐扩展状态（46-58） —— */

/**
 * 把视口切到指定尺寸（35 的窄屏覆盖会跨状态残留，扩展状态各自显式声明）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {{width: number; height: number}} viewport - 目标视口。
 * @returns {Promise<void>} 切换完成。
 */
async function setViewport(ctx, viewport) {
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false
    });
    await ctx.sleep(600);
}

/**
 * 在代码页打开扩展库页。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 打开完成。
 */
async function openExtensionLibrary(ctx) {
    ctx.note('切回代码页');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(400);
    ctx.note('点击分类栏左下「添加扩展」按钮');
    await ctx.click('.scratch-add-extension');
    await ctx.waitFor(`document.querySelector('.extension-library') !== null`, '扩展库页');
    await ctx.sleep(500);
}

/**
 * 加入音乐扩展并等分类与调色板出现。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 添加完成。
 */
async function addMusicExtension(ctx) {
    ctx.note('点击「音乐」卡片');
    const clicked = await ctx.evalJs(`(() => {
        const card = [...document.querySelectorAll('.extension-card')]
            .find(item => (item.textContent || '').includes('音乐'));
        if (card === undefined) return false;
        card.click();
        return true;
    })()`);
    if (!clicked) {
        throw unavailable('扩展库没有音乐卡片');
    }
    await ctx.waitFor(`document.querySelector('.extension-library') === null`, '扩展库关闭');
    await ctx.waitFor(
        `document.querySelector('.scratch-palette__group[data-group="music"]') !== null`,
        '音乐分类与调色板',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(800);
}

/**
 * 点击音乐调色板里含指定文本的积木（加入工作区）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} text - 积木文本片段。
 * @returns {Promise<void>} 点击完成。
 */
async function addMusicPaletteBlock(ctx, text) {
    // `--only` 直跑时音乐扩展可能还没加：先补齐（与 captureMusicAdded 同前置）。
    if (
        (await ctx.evalJs(
            `document.querySelector('.scratch-palette__group[data-group="music"]') !== null`
        )) !== true
    ) {
        await openExtensionLibrary(ctx);
        await addMusicExtension(ctx);
    }
    const clicked = await ctx.evalJs(`(() => {
        const block = [...document.querySelectorAll(
            '.scratch-palette__group[data-group="music"] .scratch-block')]
            .find(item => (item.textContent || '').includes(${JSON.stringify(text)}));
        if (block === undefined) return false;
        block.click();
        return true;
    })()`);
    if (!clicked) {
        throw unavailable(`音乐调色板没有「${text}」积木`);
    }
    await ctx.sleep(700);
}

/**
 * 按输入名/文本点击画布上的槽位（pointerdown+pointerup）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {{input?: string; text?: string}} match - 输入名或文本匹配。
 * @returns {Promise<void>} 点击完成。
 */
async function clickCanvasSlot(ctx, match) {
    const ok = await ctx.evalJs(`(() => {
        const slots = [...document.querySelectorAll('.block-canvas g[data-kind="slot"]')];
        const slot = slots.find(element =>
            ${match.input !== undefined ? `element.getAttribute('data-input') === ${JSON.stringify(match.input)}` : 'false'} ||
            ${match.text !== undefined ? `(element.textContent || '').trim() === ${JSON.stringify(match.text)}` : 'false'} ||
            ${match.includes !== undefined ? `(element.textContent || '').includes(${JSON.stringify(match.includes)})` : 'false'}
        );
        if (slot === undefined) return false;
        const rect = slot.getBoundingClientRect();
        const options = {
            bubbles: true,
            cancelable: true,
            clientX: rect.x + rect.width / 2,
            clientY: rect.y + rect.height / 2,
            pointerId: 1,
            button: 0,
            buttons: 1
        };
        slot.dispatchEvent(new PointerEvent('pointerdown', options));
        slot.dispatchEvent(new PointerEvent('pointerup', {...options, buttons: 0}));
        return true;
    })()`);
    if (!ok) {
        throw unavailable('画布上没有匹配的槽位');
    }
}

/**
 * 收起工作区所有弹层（hideChaff：Esc 由编辑器逐层关闭）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 关闭完成。
 */
async function dismissPopovers(ctx) {
    await ctx.evalJs(`window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    await ctx.sleep(300);
}

/**
 * 扩展库页（1560 与窄屏共用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureExtLibrary(ctx, file, viewport) {
    await setViewport(ctx, viewport ?? DEFAULT_VIEWPORT);
    await openExtensionLibrary(ctx);
    ctx.note('校验两张卡片：音乐 / 画笔');
    const cards = await ctx.evalJs(
        `[...document.querySelectorAll('.extension-card__name')]
            .map(item => (item.textContent || '').trim()).join(',')`
    );
    if (!cards.includes('音乐') || !cards.includes('画笔')) {
        throw unavailable(`扩展库卡片缺失：${cards}`);
    }
    await ctx.capture(file);
}

/**
 * 添加音乐后的分类栏与调色板（对照真机 16 图）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureMusicAdded(ctx, file, viewport) {
    await setViewport(ctx, viewport ?? DEFAULT_VIEWPORT);
    if (await ctx.evalJs(`document.querySelector('.extension-library') !== null`)) {
        ctx.note('点「音乐」卡片加入扩展');
        await addMusicExtension(ctx);
    } else if (
        (await ctx.evalJs(
            `document.querySelector('.scratch-palette__group[data-group="music"]') !== null`
        )) !== true
    ) {
        ctx.note('扩展库未打开：先打开并加入音乐');
        await openExtensionLibrary(ctx);
        await addMusicExtension(ctx);
    }
    ctx.note('选中「音乐」分类');
    await ctx.clickText('.scratch-categories', '音乐');
    await ctx.sleep(600);
    await ctx.capture(file);
}

/**
 * 鼓下拉展开（18 项 zh-cn 选项，选择不播放预览）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureDrumMenu(ctx, file, viewport) {
    await setViewport(ctx, viewport ?? DEFAULT_VIEWPORT);
    await dismissPopovers(ctx);
    ctx.note('加入「击打 … 拍」并点鼓槽');
    await addMusicPaletteBlock(ctx, '击打');
    await clickCanvasSlot(ctx, {includes: '小军鼓'});
    await ctx.waitFor(`document.querySelector('.field-dropdown') !== null`, '鼓下拉');
    const count = await ctx.evalJs(`document.querySelectorAll('.field-dropdown__item').length`);
    if (count !== 18) {
        throw unavailable(`鼓下拉应有 18 项，实际 ${count}`);
    }
    await ctx.sleep(300);
    await ctx.capture(file);
    ctx.note('选第 5 项关闭下拉');
    await ctx.evalJs(`[...document.querySelectorAll('.field-dropdown__item')]
        .find(item => (item.textContent || '').includes('(5)'))?.click()`);
    await ctx.sleep(300);
}

/**
 * 乐器下拉展开（21 项 zh-cn 选项，选择不播放预览）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureInstrumentMenu(ctx, file, viewport) {
    await setViewport(ctx, viewport ?? DEFAULT_VIEWPORT);
    await dismissPopovers(ctx);
    ctx.note('加入「将乐器设为 …」并点乐器槽');
    await addMusicPaletteBlock(ctx, '将乐器设为');
    await clickCanvasSlot(ctx, {includes: '钢琴'});
    await ctx.waitFor(`document.querySelector('.field-dropdown') !== null`, '乐器下拉');
    const count = await ctx.evalJs(`document.querySelectorAll('.field-dropdown__item').length`);
    if (count !== 21) {
        throw unavailable(`乐器下拉应有 21 项，实际 ${count}`);
    }
    await ctx.sleep(300);
    await ctx.capture(file);
    ctx.note('选第 1 项关闭下拉');
    await ctx.evalJs(`[...document.querySelectorAll('.field-dropdown__item')]
        .find(item => (item.textContent || '').includes('(1) 钢琴'))?.click()`);
    await ctx.sleep(300);
}

/**
 * 音符钢琴弹层（数值输入 + 八度 + 8 白 5 黑键盘）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureNotePicker(ctx, file, viewport) {
    await setViewport(ctx, viewport ?? DEFAULT_VIEWPORT);
    await dismissPopovers(ctx);
    // `--only` 直跑时音乐扩展可能还没加：先补齐（与 captureMusicAdded 同前置）。
    if (
        (await ctx.evalJs(
            `document.querySelector('.scratch-palette__group[data-group="music"]') !== null`
        )) !== true
    ) {
        await openExtensionLibrary(ctx);
        await addMusicExtension(ctx);
    }
    ctx.note('加入「演奏音符 … 拍」并点音符槽');
    await addMusicPaletteBlock(ctx, '演奏音符');
    await clickCanvasSlot(ctx, {text: '60'});
    await ctx.waitFor(`document.querySelector('.note-picker') !== null`, '钢琴弹层');
    const keys = await ctx.evalJs(
        `document.querySelectorAll('.note-picker__key:not(.note-picker__key--black)').length +
         '-' + document.querySelectorAll('.note-picker__key--black').length`
    );
    if (keys !== '8-5') {
        throw unavailable(`钢琴键应为 8 白 5 黑，实际 ${keys}`);
    }
    await ctx.sleep(300);
    await ctx.capture(file);
    ctx.note('点高音 C 键（写值 72）后关闭弹层');
    await ctx.evalJs(`(() => {
        const whites = [...document.querySelectorAll('.note-picker__key')]
            .filter(item => !item.classList.contains('note-picker__key--black'));
        whites[7]?.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
        return true;
    })()`);
    await ctx.sleep(300);
    // 弹层经遮罩关闭（无独立关闭钮；遮罩监听 pointerdown，需派发 Pointer 事件）。
    await ctx.evalJs(`(() => {
        document.querySelector('.scratch-context-backdrop')
            ?.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
        return true;
    })()`);
    await ctx.sleep(300);
    await ctx.waitFor(`document.querySelector('.note-picker') === null`, '钢琴弹层关闭');
}

/**
 * 勾选「演奏速度」监视器（opcode 报告器通用路径）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} file - 输出文件名。
 * @returns {Promise<void>} 完成。
 */
async function captureTempoMonitor(ctx, file, viewport) {
    await setViewport(ctx, viewport ?? DEFAULT_VIEWPORT);
    await dismissPopovers(ctx);
    ctx.note('勾选音乐调色板「演奏速度」复选框');
    const checked = await ctx.evalJs(`(() => {
        const box = [...document.querySelectorAll(
            '.scratch-palette__group[data-group="music"] input[type="checkbox"]')][0];
        if (box === undefined) return false;
        if (!box.checked) box.click();
        return true;
    })()`);
    if (!checked) {
        throw unavailable('音乐调色板没有「演奏速度」复选框');
    }
    await ctx.waitFor(`document.querySelector('.scratch-monitor') !== null`, '演奏速度监视器');
    const label = await ctx.evalJs(
        `document.querySelector('.scratch-monitor span')?.textContent.trim() ?? ''`
    );
    if (label !== '演奏速度') {
        throw unavailable(`监视器文案应为「演奏速度」，实际「${label}」`);
    }
    await ctx.sleep(300);
    await ctx.capture(file);
}

/**
 * 状态 35：窄屏前置——切视口 1000×700、刷新回作品库并重新进编辑器。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureNarrowPrep(ctx) {
    ctx.note(`切换视口到 ${NARROW_VIEWPORT.width}×${NARROW_VIEWPORT.height} 并刷新页面`);
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: NARROW_VIEWPORT.width,
        height: NARROW_VIEWPORT.height,
        deviceScaleFactor: 1,
        mobile: false
    });
    await ctx.send('Page.reload', {ignoreCache: false});
    await ctx.waitFor(
        `document.querySelector('.project-card') !== null`,
        '刷新后作品库',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(1200);
    ctx.note('重新打开示例作品');
    await ctx.click('.project-card__open');
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '积木画布',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(1500);
    ctx.note('窄屏前置完成（不截图）');
}

/* —— M5-1 造型画板位图（59–67）：布局/颜色面板/字体/缩放/复制粘贴/卡片菜单 —— */

/**
 * 回到默认宽屏视口并确保已打开示例作品的造型画板。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function enterPaintEditor(ctx) {
    ctx.note(`恢复视口 ${DEFAULT_VIEWPORT.width}×${DEFAULT_VIEWPORT.height}`);
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: DEFAULT_VIEWPORT.width,
        height: DEFAULT_VIEWPORT.height,
        deviceScaleFactor: 1,
        mobile: false
    });
    await ctx.sleep(400);
    const inEditor = await ctx.evalJs(
        `document.querySelector('.paint-editor-root') !== null ||
         document.querySelector('.scratch-editor') !== null`
    );
    if (!inEditor) {
        const inLibrary = await ctx.evalJs(`document.querySelector('.project-card') !== null`);
        if (!inLibrary) {
            throw unavailable('既不在作品库也不在编辑器');
        }
        ctx.note('打开示例作品');
        await ctx.click('.project-card__open');
        await ctx.waitFor(
            `document.querySelector('.block-canvas svg') !== null`,
            '编辑器积木画布',
            STATE_TIMEOUT_MS
        );
        await ctx.sleep(1200);
    }
    ctx.note('切换到“造型”页');
    await ctx.clickText('.scratch-tabs', '造型');
    await ctx.waitFor(`document.querySelector('.paint-editor-root') !== null`, '造型画板');
    await ctx.sleep(600);
}

/**
 * 画板状态出图：默认视口一张 + 1000×700 窄屏一张（每状态各一份）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} base - 文件名前缀（不含扩展名）。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintDual(ctx, base) {
    await ctx.sleep(400);
    await ctx.capture(`${base}.png`);
    ctx.note(`临时切到 ${NARROW_VIEWPORT.width}×${NARROW_VIEWPORT.height}`);
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: NARROW_VIEWPORT.width,
        height: NARROW_VIEWPORT.height,
        deviceScaleFactor: 1,
        mobile: false
    });
    await ctx.sleep(700);
    await ctx.capture(`${base}-narrow.png`);
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: DEFAULT_VIEWPORT.width,
        height: DEFAULT_VIEWPORT.height,
        deviceScaleFactor: 1,
        mobile: false
    });
    await ctx.sleep(400);
}

/**
 * 点画板工具条上的某个工具（按 title 匹配）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} title - 工具 title（如「文本」「选择」）。
 * @returns {Promise<boolean>} 是否点到。
 */
async function clickPaintTool(ctx, title) {
    return await ctx.evalJs(`(() => {
        const button = [...document.querySelectorAll('.paint-mode-selector .paint-tool')]
            .find(item => item.getAttribute('title') === ${JSON.stringify(title)});
        if (button === undefined) return false;
        button.click();
        return true;
    })()`);
}

/**
 * 向画板舞台派发一个按键（画板快捷键归 .paint-stage 的 keydown）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} key - 键名。
 * @param {{ctrl?: boolean; shift?: boolean}} [modifiers] - 修饰键。
 * @returns {Promise<boolean>} 是否派发成功。
 */
async function paintKey(ctx, key, modifiers = {}) {
    return await ctx.evalJs(`(() => {
        const stage = document.querySelector('.paint-stage');
        if (stage === null) return false;
        stage.dispatchEvent(new KeyboardEvent('keydown', {
            key: ${JSON.stringify(key)},
            ctrlKey: ${modifiers.ctrl === true},
            shiftKey: ${modifiers.shift === true},
            bubbles: true,
            cancelable: true
        }));
        return true;
    })()`);
}

/**
 * 在画板画布上按位图坐标派发一次按下-拖动-抬起序列。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {{x: number; y: number}} from - 起点位图坐标。
 * @param {{x: number; y: number}} to - 终点位图坐标。
 * @returns {Promise<boolean>} 是否派发成功。
 */
async function paintCanvasDrag(ctx, from, to) {
    return await ctx.evalJs(`(() => {
        const stack = document.querySelector('.paint-canvas-stack');
        if (stack === null) return false;
        const rect = stack.getBoundingClientRect();
        const toClient = point => ({
            x: rect.left + (point.x * rect.width) / 480,
            y: rect.top + (point.y * rect.height) / 360
        });
        const start = toClient(${JSON.stringify(from)});
        const middle = toClient({
            x: (${JSON.stringify(from)}.x + ${JSON.stringify(to)}.x) / 2,
            y: (${JSON.stringify(from)}.y + ${JSON.stringify(to)}.y) / 2
        });
        const end = toClient(${JSON.stringify(to)});
        const options = point => ({
            bubbles: true,
            cancelable: true,
            pointerId: 7,
            isPrimary: true,
            pointerType: 'mouse',
            button: 0,
            clientX: point.x,
            clientY: point.y
        });
        stack.dispatchEvent(new PointerEvent('pointerdown', options(start)));
        stack.dispatchEvent(new PointerEvent('pointermove', options(middle)));
        stack.dispatchEvent(new PointerEvent('pointermove', options(end)));
        stack.dispatchEvent(new PointerEvent('pointerup', options(end)));
        return true;
    })()`);
}

/**
 * 状态 59：造型页（位图，默认）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintDefault(ctx) {
    await enterPaintEditor(ctx);
    await capturePaintDual(ctx, '59-costume-bitmap');
}

/**
 * 状态 60：颜色面板展开（填充色块 → HSV 三滑杆 + 透明/吸管）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintColorPanel(ctx) {
    await enterPaintEditor(ctx);
    ctx.note('点「填充」色块打开颜色面板');
    await ctx.click('.paint-color-button');
    await ctx.waitFor(`document.querySelector('.paint-color-popover') !== null`, '颜色面板');
    await ctx.sleep(300);
    await capturePaintDual(ctx, '60-paint-color-panel');
    ctx.note('点画布空白关闭面板');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(`document.querySelector('.paint-color-popover') === null`, '颜色面板关闭');
}

/**
 * 确保画板处于位图模式（默认造型是 SVG，会以矢量模式打开）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 位图模式就绪。
 */
async function ensureBitmapPaintMode(ctx) {
    const label = await ctx.textOf('.paint-bitmap-button__text');
    if (!label.includes('转换为位图')) {
        return;
    }
    ctx.note('矢量模式：转成位图后继续');
    await ctx.click('.paint-bitmap-button');
    await ctx.waitFor(`document.querySelector('.dialog-overlay--alert') !== null`, '转换确认弹层');
    await ctx.clickText('.dialog-overlay--alert', '转换');
    await ctx.waitFor(`document.querySelector('.dialog-overlay--alert') === null`, '转换完成');
    await ctx.sleep(1200);
}

/**
 * 状态 61：文本工具 + 字体下拉（官方 font-loader 清单）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintTextFont(ctx) {
    await enterPaintEditor(ctx);
    await ensureBitmapPaintMode(ctx);
    ctx.note('选「文本」工具');
    if (!(await clickPaintTool(ctx, '文本'))) {
        throw unavailable('画板没有文本工具');
    }
    await ctx.sleep(300);
    ctx.note('打开字体下拉');
    await ctx.click('.paint-font-dropdown__button');
    await ctx.waitFor(`document.querySelector('.paint-font-dropdown__menu') !== null`, '字体下拉');
    await ctx.sleep(300);
    await capturePaintDual(ctx, '61-paint-text-font');
    ctx.note('关下拉并切回画笔');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(
        `document.querySelector('.paint-font-dropdown__menu') === null`,
        '字体下拉关闭'
    );
    await clickPaintTool(ctx, '画笔');
}

/**
 * 状态 62：画布放大（放大一档）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintZoomIn(ctx) {
    await enterPaintEditor(ctx);
    ctx.note('点右下「放大」一档');
    await ctx.click('.paint-canvas-controls .paint-group-button[title="放大"]');
    await ctx.sleep(500);
    await capturePaintDual(ctx, '62-paint-zoom-in');
    await ctx.click('.paint-canvas-controls .paint-group-button[title="重置"]');
    await ctx.sleep(400);
}

/**
 * 状态 63：画布缩小。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintZoomOut(ctx) {
    await enterPaintEditor(ctx);
    ctx.note('点右下「缩小」一档');
    await ctx.click('.paint-canvas-controls .paint-group-button[title="缩小"]');
    await ctx.sleep(500);
    await capturePaintDual(ctx, '63-paint-zoom-out');
    await ctx.click('.paint-canvas-controls .paint-group-button[title="重置"]');
    await ctx.sleep(400);
}

/**
 * 状态 64：选区复制/粘贴（框选 → Ctrl+C → Ctrl+V 浮动副本）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintCopyPaste(ctx) {
    await enterPaintEditor(ctx);
    ctx.note('切「选择」工具并框选大象');
    if (!(await clickPaintTool(ctx, '选择'))) {
        throw unavailable('画板没有选择工具');
    }
    await ctx.sleep(300);
    if (!(await paintCanvasDrag(ctx, {x: 150, y: 130}, {x: 340, y: 310}))) {
        throw unavailable('找不到画板画布');
    }
    await ctx.sleep(400);
    ctx.note('Ctrl+C 复制 → Ctrl+V 粘贴浮动副本');
    await paintKey(ctx, 'c', {ctrl: true});
    await ctx.sleep(200);
    await paintKey(ctx, 'v', {ctrl: true});
    await ctx.sleep(500);
    await capturePaintDual(ctx, '64-paint-copy-paste');
    ctx.note('Delete 丢弃浮动副本，恢复原状');
    await paintKey(ctx, 'Delete');
    await ctx.sleep(1200);
    await clickPaintTool(ctx, '画笔');
}

/**
 * 状态 65：造型卡右键菜单（复制/导出/删除）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCostumeCardMenu(ctx) {
    await enterPaintEditor(ctx);
    ctx.note('右键第二张造型卡');
    const opened = await ctx.evalJs(`(() => {
        const cards = [...document.querySelectorAll('.asset-selector__card')];
        const card = cards[1];
        if (card === undefined) return false;
        const rect = card.getBoundingClientRect();
        card.dispatchEvent(new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: rect.x + rect.width / 2,
            clientY: rect.y + rect.height / 2
        }));
        return true;
    })()`);
    if (!opened) {
        throw unavailable('造型卡不足两张');
    }
    await ctx.waitFor(`document.querySelector('.scratch-context-menu') !== null`, '造型卡菜单');
    await ctx.sleep(300);
    await capturePaintDual(ctx, '65-costume-card-menu');
    ctx.note('点击遮罩关闭菜单');
    await ctx.evalJs(
        `document.querySelector('.scratch-context-backdrop')
            ?.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(`document.querySelector('.scratch-context-menu') === null`, '造型卡菜单关闭');
}

/**
 * 状态 66：添加造型菜单（绘制/上传造型/随机/选择一个造型）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCostumeAddMenu(ctx) {
    await enterPaintEditor(ctx);
    ctx.note('点左下紫圆（选择一个造型）弹出添加菜单');
    await ctx.click('.asset-selector__add-main');
    await ctx.waitFor(
        `document.querySelector('.asset-selector__add-menu') !== null`,
        '添加造型菜单'
    );
    await ctx.sleep(300);
    await capturePaintDual(ctx, '66-costume-add-menu');
    ctx.note('点画布空白关闭菜单');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(
        `document.querySelector('.asset-selector__add-menu') === null`,
        '添加造型菜单关闭'
    );
}

/**
 * 状态 67：背景 tab（舞台目标的背景画板）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureBackdropTab(ctx) {
    await enterPaintEditor(ctx);
    ctx.note('切到舞台目标（背景 tab）');
    const switched = await ctx.evalJs(`(() => {
        document.querySelector('.scratch-stage-selector')?.dispatchEvent(
            new MouseEvent('click', {bubbles: true})
        );
        return document.querySelector('.scratch-stage-selector') !== null;
    })()`);
    if (!switched) {
        throw unavailable('找不到舞台选择器');
    }
    await ctx.sleep(1500);
    await ctx.waitFor(
        `document.querySelector('.paint-editor-root') !== null &&
         [...document.querySelectorAll('.paint-header__label')]
             .some(item => item.textContent.includes('背景'))`,
        '背景画板'
    );
    await capturePaintDual(ctx, '67-backdrop-tab');
    ctx.note('切回 Sprite1，保持状态干净');
    await ctx.evalJs(`(() => {
        document
            .querySelector('.scratch-sprite-list .scratch-sprite-card')
            ?.dispatchEvent(new MouseEvent('click', {bubbles: true}));
        return true;
    })()`);
    await ctx.sleep(800);
}

/**
 * 切到声音页（已在声音页时幂等）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 就绪。
 */
async function enterSoundEditor(ctx) {
    await ctx.clickText('.scratch-tabs', '声音');
    await ctx.waitFor(`document.querySelector('.sound-editor-root') !== null`, '声音页');
    await ctx.sleep(900);
}

/**
 * 在元素中心做一次真实的鼠标拖拽（可信事件，保证 PointerEvent 可用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} selector - CSS 选择器。
 * @param {number} fromRatio - 起点（元素宽度比例）。
 * @param {number} toRatio - 终点（元素宽度比例）。
 * @returns {Promise<void>} 拖拽完成。
 */
async function dragAcross(ctx, selector, fromRatio, toRatio) {
    const box = await ctx.evalJs(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (element === null) return null;
        const rect = element.getBoundingClientRect();
        return {x: rect.x, y: rect.y, width: rect.width, height: rect.height};
    })()`);
    if (box === null) {
        throw unavailable(`找不到元素：${selector}`);
    }
    const y = box.y + box.height / 2;
    const pressX = box.x + box.width * fromRatio;
    const releaseX = box.x + box.width * toRatio;
    await ctx.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: pressX,
        y,
        button: 'left',
        buttons: 1,
        clickCount: 1
    });
    for (let step = 1; step <= 5; step += 1) {
        await ctx.send('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: pressX + ((releaseX - pressX) * step) / 5,
            y,
            button: 'left',
            buttons: 1
        });
        await ctx.sleep(60);
    }
    await ctx.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: releaseX,
        y,
        button: 'left',
        buttons: 0,
        clickCount: 1
    });
    await ctx.sleep(200);
}

/**
 * 打开录制弹窗并等待假麦克监听态（幂等：弹窗已开则直接复用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 弹窗就绪。
 */
async function enterRecordDialog(ctx) {
    await enterSoundEditor(ctx);
    // 复用上一状态遗留的弹窗：试听/录制中直接返回（75 需要 review 相位保存）。
    const phase = await ctx.evalJs(
        `document.querySelector('.record-dialog')?.getAttribute('data-record-phase') ?? ''`
    );
    if (phase === 'ready' || phase === 'review' || phase === 'recording') {
        await ctx.sleep(300);
        return;
    }
    if (phase === '') {
        await ctx.click('.asset-selector__add-main');
        await ctx.waitFor(
            `document.querySelector('.asset-selector__add-menu') !== null`,
            '添加声音菜单',
            6000
        );
        await ctx.clickText('.asset-selector__add-menu', '录制');
        await ctx.waitFor(
            `document.querySelector('.record-dialog') !== null`,
            '录制弹窗',
            STATE_TIMEOUT_MS
        );
    }
    // 当前 Chrome 的 --use-fake-device-for-media-stream 原生假麦克约 1–2s 到 ready。
    await ctx.waitFor(
        `document.querySelector('.record-dialog')?.getAttribute('data-record-phase') === 'ready'`,
        '麦克风就绪态',
        15000
    );
    await ctx.sleep(400);
}

/**
 * 状态 68：声音页默认。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundPageDefault(ctx) {
    await enterSoundEditor(ctx);
    await capturePaintDual(ctx, '68-sound-page');
}

/**
 * 状态 69：新拷贝（无选区=整段复制为新声音），列表出现第二个声音并被选中。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundCopyToNew(ctx) {
    await enterSoundEditor(ctx);
    await ctx.clickText('.scratch-sound-editor', '新拷贝');
    await ctx.waitFor(
        `document.querySelectorAll('.asset-selector__card').length >= 2`,
        '新拷贝后的第二个声音',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(1200);
    const listNames = await ctx.evalJs(
        `[...document.querySelectorAll('.asset-selector__name')].map(item => item.textContent)`
    );
    ctx.note(`新拷贝后列表：${JSON.stringify(listNames)}`);
    await capturePaintDual(ctx, '69-sound-copy-to-new');
}

/**
 * 状态 70：波形拖出选区后复制 → 头部 删除/粘贴 可用。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundHeaderButtons(ctx) {
    await enterSoundEditor(ctx);
    await dragAcross(ctx, '.scratch-waveform', 0.2, 0.6);
    await ctx.waitFor(
        `document.querySelector('.scratch-waveform__selection') !== null`,
        '波形选区'
    );
    await ctx.clickText('.scratch-sound-editor', '复制');
    await ctx.sleep(400);
    const headerStates = await ctx.evalJs(`(() => {
        const states = {};
        for (const button of document.querySelectorAll('.scratch-sound-editor .sound-tool')) {
            states[(button.textContent || '').trim()] = button.disabled;
        }
        return states;
    })()`);
    ctx.note(`头部按钮禁用态（有选区+剪贴板）：${JSON.stringify(headerStates)}`);
    await capturePaintDual(ctx, '70-sound-header-buttons');
}

/**
 * 状态 71：声音卡右键菜单。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundCardMenu(ctx) {
    await enterSoundEditor(ctx);
    await ctx.rightClick('.asset-selector__card');
    await ctx.waitFor(`document.querySelector('.scratch-context-menu') !== null`, '声音卡菜单');
    await ctx.sleep(250);
    await capturePaintDual(ctx, '71-sound-card-menu');
    await ctx.evalJs(
        `(() => { const backdrop = document.querySelector('.scratch-context-backdrop'); if (backdrop !== null) backdrop.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true})); return true; })()`
    );
    await ctx.sleep(200);
}

/**
 * 状态 72：添加声音菜单。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundAddMenu(ctx) {
    await enterSoundEditor(ctx);
    await ctx.click('.asset-selector__add-main');
    await ctx.waitFor(
        `document.querySelector('.asset-selector__add-menu') !== null`,
        '添加声音菜单',
        6000
    );
    const addItems = await ctx.evalJs(
        `[...document.querySelectorAll('.sound-add-menu .menu__item')].map(item => (item.textContent || '').trim())`
    );
    ctx.note(`添加菜单项：${JSON.stringify(addItems)}`);
    await capturePaintDual(ctx, '72-sound-add-menu');
    await ctx.evalJs(
        `(() => { const backdrop = document.querySelector('.scratch-context-backdrop'); if (backdrop !== null) backdrop.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true})); return true; })()`
    );
    await ctx.sleep(200);
}

/**
 * 状态 73：录制弹窗（录制步；假麦克注入）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundRecordModal(ctx) {
    await enterRecordDialog(ctx);
    const micState = await ctx.evalJs(
        `document.querySelector('.record-dialog')?.getAttribute('data-record-phase') ?? 'unknown'`
    );
    ctx.note(`录制弹窗相位（原生假麦克）：${micState}`);
    await capturePaintDual(ctx, '73-sound-record-modal');
}

/**
 * 状态 74：录制一段 → 试听步。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundRecordReview(ctx) {
    await enterRecordDialog(ctx);
    await ctx.clickText('.record-dialog', '录制');
    await ctx.sleep(1800);
    await ctx.clickText('.record-dialog', '停止录制');
    await ctx.waitFor(
        `(() => { const buttons = [...document.querySelectorAll('.record-dialog button')]; return buttons.some(item => (item.textContent || '').includes('保存')); })()`,
        '录制试听步'
    );
    await ctx.sleep(400);
    const wave = await ctx.evalJs(`(() => {
        const path = document.querySelector('.record-dialog .record-wave__path path');
        if (path === null) return null;
        return {length: (path.getAttribute('d') ?? '').length};
    })()`);
    ctx.assert(
        wave !== null && wave.length > 20,
        `试听步应渲染录制波形，实际 ${JSON.stringify(wave)}`
    );
    ctx.note(`试听波形路径长度：${wave.length}`);
    await capturePaintDual(ctx, '74-sound-record-review');
}

/**
 * 状态 75：保存 → 新声音入列。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundRecordSaved(ctx) {
    await enterRecordDialog(ctx);
    // 弹窗可能停在上一状态的试听步：有「保存」直接用，否则先录一段。
    const hasSave = await ctx.evalJs(
        `(() => { const buttons = [...document.querySelectorAll('.record-dialog button')]; return buttons.some(item => (item.textContent || '').includes('保存')); })()`
    );
    if (!hasSave) {
        await ctx.clickText('.record-dialog', '录制');
        await ctx.sleep(1800);
        await ctx.clickText('.record-dialog', '停止录制');
        await ctx.waitFor(
            `(() => { const buttons = [...document.querySelectorAll('.record-dialog button')]; return buttons.some(item => (item.textContent || '').includes('保存')); })()`,
            '录制试听步'
        );
    }
    await ctx.clickText('.record-dialog', '保存');
    await ctx.waitFor(`document.querySelector('.record-dialog') === null`, '录制弹窗关闭');
    await ctx.sleep(1500);
    const listAfterRecord = await ctx.evalJs(
        `[...document.querySelectorAll('.asset-selector__name')].map(item => item.textContent)`
    );
    ctx.note(`录制保存后列表：${JSON.stringify(listAfterRecord)}`);
    await capturePaintDual(ctx, '75-sound-record-saved');
}

/**
 * 清掉录制弹窗记住的「麦克风权限被拒」偏好（拒绝态会写它，否则污染下一个状态）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function resetMicPrefs(ctx) {
    await ctx.evalJs(`(() => {
        localStorage.removeItem(${JSON.stringify(MIC_PERMISSION_DENIED_KEY)});
        const mock = window.__TESSLO_MOCK__;
        if (mock !== undefined && typeof mock.setPrefs === 'function') {
            mock.setPrefs(null);
        }
        return true;
    })()`);
}

/**
 * 统计宿主收到的 device_permission_request 次数（麦克风授权次数断言用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<number>} 申请次数。
 */
async function permissionRequestCount(ctx) {
    return await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return -1;
        return mock.calls().filter(item => item.command === 'device_permission_request').length;
    })()`);
}

/**
 * 统计页面调 getUserMedia 的次数（未授权不得开流：避免把权限态钉成 denied）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<number>} 调用次数。
 */
async function getUserMediaCount(ctx) {
    return await ctx.evalJs(`(() => {
        const counter = window.__TESSLO_MIC_CALLS__;
        return typeof counter === 'number' ? counter : -1;
    })()`);
}

/**
 * 给页面的 getUserMedia 装计数（不改行为，只统计调用次数）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function instrumentGetUserMedia(ctx) {
    const ok = await ctx.evalJs(`(() => {
        const media = navigator.mediaDevices;
        if (media === undefined || typeof media.getUserMedia !== 'function') return false;
        window.__TESSLO_MIC_CALLS__ = 0;
        const original = media.getUserMedia.bind(media);
        media.getUserMedia = (...args) => {
            window.__TESSLO_MIC_CALLS__ += 1;
            return original(...args);
        };
        return true;
    })()`);
    if (ok !== true) {
        throw new Error('无法给 getUserMedia 装计数（页面没有 mediaDevices）');
    }
}

/**
 * 打开录制弹窗（不等待就绪：失败态也要能打开）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 弹窗已开。
 */
async function openRecordDialog(ctx) {
    const phase = await ctx.evalJs(
        `document.querySelector('.record-dialog')?.getAttribute('data-record-phase') ?? ''`
    );
    if (phase !== '') {
        return;
    }
    await ctx.click('.asset-selector__add-main');
    await ctx.waitFor(
        `document.querySelector('.asset-selector__add-menu') !== null`,
        '添加声音菜单',
        6000
    );
    await ctx.clickText('.asset-selector__add-menu', '录制');
    await ctx.waitFor(
        `document.querySelector('.record-dialog') !== null`,
        '录制弹窗',
        STATE_TIMEOUT_MS
    );
}

/**
 * 关闭录制弹窗。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 弹窗关闭。
 */
async function closeRecordDialog(ctx) {
    await ctx.click('.record-dialog .dialog__close');
    await ctx.waitFor(`document.querySelector('.record-dialog') === null`, '录制弹窗关闭');
    await ctx.sleep(200);
}

/**
 * 状态 176：录制弹窗权限拒绝态（未授权不碰 getUserMedia，重开不再自动申请）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundRecordDenied(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    // 拒绝态会写「麦克风权限被拒」偏好：先清掉，避免污染本状态的申请行为。
    await resetMicPrefs(ctx);
    await resetMockLibrary(ctx);
    await openSampleFromLibrary(ctx);
    await enterSoundEditor(ctx);
    await instrumentGetUserMedia(ctx);
    ctx.note('mock 钩子：setPermissionError(E_NO_AUTH) 模拟系统权限被拒');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setPermissionError('E_NO_AUTH');
        return true;
    })()`);
    await openRecordDialog(ctx);
    await ctx.waitFor(
        `document.querySelector('.record-dialog')?.getAttribute('data-record-phase') === 'denied'`,
        '麦克风权限拒绝态',
        STATE_TIMEOUT_MS
    );
    const hint = await ctx.textOf('.record-wave__hint');
    ctx.assert(hint.includes('未获得麦克风权限'), `拒绝态提示应说明权限原因，实际「${hint}」`);
    ctx.assert(hint.includes('系统设置'), `拒绝态提示应给出可操作指引，实际「${hint}」`);
    const retry = await ctx.textOf('[data-testid="record-retry"]');
    ctx.assert(retry.trim() === '重试', `失败态应有「重试」入口，实际「${retry}」`);
    const requests = await permissionRequestCount(ctx);
    ctx.assert(requests === 1, `应只申请一次系统权限，实际 ${requests} 次`);
    // 未授权不得调用 getUserMedia：否则 Chromium 权限态会被永久钉成 denied。
    const mediaCalls = await getUserMediaCount(ctx);
    ctx.assert(mediaCalls === 0, `未授权不应调用 getUserMedia，实际 ${mediaCalls} 次`);
    await capturePaintDual(ctx, '176-sound-record-denied');
    await closeRecordDialog(ctx);
    ctx.note('重开弹窗：记住的权限拒绝不应再次触发系统授权申请');
    await openRecordDialog(ctx);
    const requestsAfter = await permissionRequestCount(ctx);
    ctx.assert(requestsAfter === requests, `重开不应再次申请权限，实际 ${requestsAfter} 次`);
    const phaseAgain = await ctx.evalJs(
        `document.querySelector('.record-dialog')?.getAttribute('data-record-phase') ?? ''`
    );
    ctx.assert(phaseAgain === 'denied', `重开应仍是拒绝态，实际「${phaseAgain}」`);
    await closeRecordDialog(ctx);
    await resetMicPrefs(ctx);
}

/**
 * 状态 177：录制弹窗宿主通信异常态（可重试的失败）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundRecordError(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    // 拒绝态会写「麦克风权限被拒」偏好：先清掉，避免污染本状态的申请行为。
    await resetMicPrefs(ctx);
    await resetMockLibrary(ctx);
    await openSampleFromLibrary(ctx);
    await enterSoundEditor(ctx);
    await instrumentGetUserMedia(ctx);
    ctx.note('mock 钩子：setPermissionError(E_IO) 模拟宿主通道故障');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setPermissionError('E_IO');
        return true;
    })()`);
    await openRecordDialog(ctx);
    await ctx.waitFor(
        `document.querySelector('.record-dialog')?.getAttribute('data-record-phase') === 'error'`,
        '宿主通信异常态',
        STATE_TIMEOUT_MS
    );
    const hint = await ctx.textOf('.record-wave__hint');
    ctx.assert(hint.includes('权限服务'), `异常态提示应说明是系统通信问题，实际「${hint}」`);
    const retry = await ctx.textOf('[data-testid="record-retry"]');
    ctx.assert(retry.trim() === '重试', `失败态应有「重试」入口，实际「${retry}」`);
    const mediaCalls = await getUserMediaCount(ctx);
    ctx.assert(mediaCalls === 0, `宿主失败时不应调用 getUserMedia，实际 ${mediaCalls} 次`);
    await capturePaintDual(ctx, '177-sound-record-error');
    await closeRecordDialog(ctx);
    await resetMicPrefs(ctx);
}

/**
 * 状态 178：录制弹窗环境不支持态（重试时发现没有采集 API）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundRecordUnsupported(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    // 拒绝态会写「麦克风权限被拒」偏好：先清掉，避免污染本状态的申请行为。
    await resetMicPrefs(ctx);
    await resetMockLibrary(ctx);
    await openSampleFromLibrary(ctx);
    await enterSoundEditor(ctx);
    ctx.note('mock 钩子：setPermissionError(E_NO_AUTH) 先进拒绝态，再屏蔽采集 API 重试');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setPermissionError('E_NO_AUTH');
        return true;
    })()`);
    await openRecordDialog(ctx);
    await ctx.waitFor(
        `document.querySelector('.record-dialog')?.getAttribute('data-record-phase') === 'denied'`,
        '麦克风权限拒绝态',
        STATE_TIMEOUT_MS
    );
    // 屏蔽采集 API（模拟设备没有可用麦克风接口）：重试时进不支持态。
    await ctx.evalJs(`(() => {
        const media = navigator.mediaDevices;
        if (media === undefined) return false;
        media.getUserMedia = undefined;
        return true;
    })()`);
    await ctx.click('[data-testid="record-retry"]');
    await ctx.waitFor(
        `document.querySelector('.record-dialog')?.getAttribute('data-record-phase') === 'unsupported'`,
        '环境不支持态',
        STATE_TIMEOUT_MS
    );
    const hint = await ctx.textOf('.record-wave__hint');
    ctx.assert(hint.includes('不支持'), `不支持态提示应说明环境不支持，实际「${hint}」`);
    const retry = await ctx.textOf('[data-testid="record-retry"]');
    ctx.assert(retry.trim() === '重试', `失败态应有「重试」入口，实际「${retry}」`);
    await capturePaintDual(ctx, '178-sound-record-unsupported');
    await closeRecordDialog(ctx);
    await resetMicPrefs(ctx);
}

/**
 * 确保调色板某分类下有指定文案的积木，并点击添加进工作区（master 点击即添加）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} group - 分类名。
 * @param {string} label - 积木文案（包含匹配）。
 * @returns {Promise<void>} 添加完成。
 */
async function ensurePaletteBlock(ctx, group, label) {
    await dismissPopovers(ctx);
    const added = await ctx.evalJs(`(() => {
        const block = [...document.querySelectorAll(
            '.scratch-palette__group[data-group="' + ${JSON.stringify(group)} + '"] .scratch-block')]
            .find(item => (item.textContent || '').includes(${JSON.stringify(label)}));
        if (block === undefined) return false;
        block.click();
        return true;
    })()`);
    if (!added) {
        throw unavailable(`调色板 ${group} 没有「${label}」积木`);
    }
    await ctx.sleep(700);
}

/**
 * 拖动调色板积木/胶囊到工作区指定视口坐标（Pointer 序列走编辑器真实监听）。 hold 为 true 时 停在拖影态不松手（落点存 window.__m3bcDrop，供后续松手）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} findExpr - 在 evalJs 里求值为目标元素的 JS 表达式。
 * @param {number} endX - 落点视口 X。
 * @param {number} endY - 落点视口 Y。
 * @param {{hold?: boolean}} [dragOptions] - Hold 时挂起不松手。
 * @returns {Promise<boolean>} 找到并开始拖动返回 true。
 */
async function dragPaletteTo(ctx, findExpr, endX, endY, dragOptions = {}) {
    const started = await ctx.evalJs(`(() => {
        const el = ${findExpr};
        if (el === undefined || el === null) return false;
        const rect = el.getBoundingClientRect();
        const startX = rect.x + rect.width / 2;
        const startY = rect.y + rect.height / 2;
        const base = {
            bubbles: true, cancelable: true, pointerId: 7, button: 0, buttons: 1, isPrimary: true
        };
        el.dispatchEvent(new PointerEvent('pointerdown', {...base, clientX: startX, clientY: startY}));
        const steps = 10;
        for (let i = 1; i <= steps; i += 1) {
            window.dispatchEvent(new PointerEvent('pointermove', {
                ...base,
                clientX: startX + (${endX} - startX) * i / steps,
                clientY: startY + (${endY} - startY) * i / steps
            }));
        }
        window.__m3bcDrop = {x: ${endX}, y: ${endY}};
        return true;
    })()`);
    if (!started) {
        return false;
    }
    if (dragOptions.hold === true) {
        return true;
    }
    await ctx.evalJs(`(() => {
        const drop = window.__m3bcDrop ?? {x: ${endX}, y: ${endY}};
        window.dispatchEvent(new PointerEvent('pointerup', {
            bubbles: true, cancelable: true, pointerId: 7, button: 0, buttons: 0,
            isPrimary: true, clientX: drop.x, clientY: drop.y
        }));
        delete window.__m3bcDrop;
        return true;
    })()`);
    await ctx.sleep(700);
    return true;
}

/**
 * 状态 90：数字槽字段编辑器（移动 (10) 步）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureFieldNumber(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await ensurePaletteBlock(ctx, 'motion', '移动');
    await clickCanvasSlot(ctx, {text: '10'});
    await ctx.waitFor(`document.querySelector('.field-number') !== null`, '数字编辑器');
    await ctx.sleep(300);
    await ctx.capture('90-field-number.png');
    await dismissPopovers(ctx);
}

/**
 * 状态 91：角度槽拨盘编辑器（面向 (90) 方向）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureFieldAngle(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await ensurePaletteBlock(ctx, 'motion', '面向');
    await clickCanvasSlot(ctx, {text: '90'});
    await ctx.waitFor(`document.querySelector('.field-angle') !== null`, '角度拨盘');
    await ctx.sleep(300);
    await ctx.capture('91-field-angle.png');
    await dismissPopovers(ctx);
}

/**
 * 状态 92：颜色槽取色器（碰到颜色 ?）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureFieldColour(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await ensurePaletteBlock(ctx, 'sensing', '碰到颜色');
    const clicked = await ctx.evalJs(`(() => {
        // 颜色槽不渲染文字（文字由槽底色承担）：先从任意 g（文字元素也带 data-block） 锁定「碰到颜色」宿主，再取它名下的槽。
        const owner = [...document.querySelectorAll('.block-canvas g[data-block]')]
            .find(element => (element.textContent || '').includes('碰到颜色'));
        if (owner === undefined) return false;
        const slot = [...document.querySelectorAll('.block-canvas g[data-kind="slot"]')]
            .find(element => element.getAttribute('data-block') === owner.getAttribute('data-block') &&
                /#[0-9a-f]{6}/i.test(element.querySelector('rect')?.getAttribute('fill') ?? ''));
        if (slot === undefined) return false;
        const rect = slot.getBoundingClientRect();
        const options = {
            bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons: 1,
            clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2
        };
        slot.dispatchEvent(new PointerEvent('pointerdown', options));
        slot.dispatchEvent(new PointerEvent('pointerup', {...options, buttons: 0}));
        return true;
    })()`);
    if (!clicked) {
        throw unavailable('画布上没有颜色槽');
    }
    await ctx.waitFor(`document.querySelector('.field-colour') !== null`, '取色器');
    await ctx.sleep(300);
    await ctx.capture('92-field-colour.png');
    await dismissPopovers(ctx);
}

/**
 * 状态 93：文本槽编辑器（说 (你好!) 2 秒）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureFieldText(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await ensurePaletteBlock(ctx, 'looks', '说');
    // 文案是全角「你好！」，用包含匹配。
    await clickCanvasSlot(ctx, {includes: '你好'});
    await ctx.waitFor(`document.querySelector('.field-text-input') !== null`, '文本编辑器');
    await ctx.sleep(300);
    await ctx.capture('93-field-text.png');
    await dismissPopovers(ctx);
}

/**
 * 状态 94：下拉菜单槽（将旋转方式设为 → 分类色面板 + 白字选项）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureFieldDropdown(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await ensurePaletteBlock(ctx, 'motion', '将旋转方式设为');
    await clickCanvasSlot(ctx, {includes: '翻转'});
    await ctx.waitFor(`document.querySelector('.field-dropdown') !== null`, '下拉列表');
    const items = await ctx.evalJs(`document.querySelectorAll('.field-dropdown__item').length`);
    if (items !== 3) {
        throw unavailable(`旋转方式下拉应 3 项，实际 ${items}`);
    }
    await ctx.sleep(300);
    await ctx.capture('94-field-dropdown.png');
    await dismissPopovers(ctx);
}

/**
 * 状态 95：调色板拖出中的拖影（按下移动后悬停在拖拽态）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaletteDragGhost(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await dismissPopovers(ctx);
    const btnExpr = `[...document.querySelectorAll(
        '.scratch-palette__group[data-group="motion"] .scratch-block')]
        .find(item => (item.textContent || '').includes('移动'))`;
    const viewport = await ctx.evalJs(
        `(() => { const box = document.querySelector('.block-canvas__viewport')
            .getBoundingClientRect();
            return JSON.stringify({x: box.x, y: box.y, w: box.width, h: box.height}); })()`
    );
    const box = JSON.parse(viewport);
    const ok = await dragPaletteTo(ctx, btnExpr, box.x + 300, box.y + 140, {hold: true});
    if (!ok) {
        throw unavailable('调色板没有「移动」积木');
    }
    await ctx.waitFor(`document.querySelector('.palette-drag-ghost') !== null`, '调色板拖影');
    await ctx.sleep(200);
    await ctx.capture('95-palette-drag-ghost.png');
    // 松手落进工作区（作为状态 98 的脚本来源）。
    await ctx.evalJs(`(() => {
        const drop = window.__m3bcDrop;
        window.dispatchEvent(new PointerEvent('pointerup', {
            bubbles: true, cancelable: true, pointerId: 7, button: 0, buttons: 0,
            isPrimary: true, clientX: drop.x, clientY: drop.y
        }));
        delete window.__m3bcDrop;
        return true;
    })()`);
    await ctx.sleep(700);
}

/**
 * 状态 96：注释完整态（右键空白添加注释并输入文本）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCommentFull(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await dismissPopovers(ctx);
    await ctx.evalJs(`(() => {
        const box = document.querySelector('.block-canvas__viewport').getBoundingClientRect();
        const options = {
            bubbles: true, cancelable: true, button: 2, buttons: 2,
            clientX: box.x + 480, clientY: box.y + 300
        };
        document.querySelector('.block-canvas__viewport')
            .dispatchEvent(new MouseEvent('contextmenu', options));
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.menu--compact') !== null`, '空白菜单');
    await ctx.clickText('.menu--compact', '添加注释');
    await ctx.waitFor(`document.querySelector('.block-canvas__comment') !== null`, '注释便签');
    await ctx.evalJs(`(() => {
        const area = document.querySelector('.block-canvas__comment-text');
        area.value = '这是一条注释';
        area.dispatchEvent(new Event('input', {bubbles: true}));
        area.dispatchEvent(new Event('change', {bubbles: true}));
        return true;
    })()`);
    await ctx.sleep(300);
    await ctx.capture('96-comment-full.png');
}

/**
 * 状态 97：注释折叠态（点顶栏折叠钮，只留顶栏小气泡）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCommentMinimized(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await dismissPopovers(ctx);
    if ((await ctx.evalJs(`document.querySelector('.block-canvas__comment') !== null`)) !== true) {
        await captureCommentFull(ctx);
        await dismissPopovers(ctx);
    }
    await ctx.evalJs(`(() => {
        document.querySelector('.block-canvas__comment-fold').click();
        return true;
    })()`);
    await ctx.waitFor(
        `document.querySelector('.block-canvas__comment--min') !== null`,
        '注释折叠态'
    );
    await ctx.sleep(300);
    await ctx.capture('97-comment-minimized.png');
    await ctx.evalJs(`(() => {
        document.querySelector('.block-canvas__comment-fold').click();
        return true;
    })()`);
    await ctx.sleep(300);
}

/**
 * 状态 98：调色板拖出落位（拖「移动 10 步」到工作区，脚本落在指针处）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaletteDropLanded(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await dismissPopovers(ctx);
    const before = await ctx.evalJs(
        `document.querySelectorAll('.block-canvas g[data-kind="block"]').length`
    );
    const btnExpr = `[...document.querySelectorAll(
        '.scratch-palette__group[data-group="motion"] .scratch-block')]
        .find(item => (item.textContent || '').includes('移动'))`;
    const viewport = await ctx.evalJs(
        `(() => { const box = document.querySelector('.block-canvas__viewport')
            .getBoundingClientRect();
            return JSON.stringify({x: box.x, y: box.y}); })()`
    );
    const box = JSON.parse(viewport);
    const ok = await dragPaletteTo(ctx, btnExpr, box.x + 200, box.y + 150);
    if (!ok) {
        throw unavailable('调色板没有「移动」积木');
    }
    const after = await ctx.evalJs(
        `document.querySelectorAll('.block-canvas g[data-kind="block"]').length`
    );
    if (after <= before) {
        throw unavailable(`拖出落位后积木数未增加（${before} → ${after}）`);
    }
    // 落点核对：所有头部块外接框中心里离落点最近者应贴近落点（容差 80px）。
    const landed = await ctx.evalJs(`(() => {
        const boxes = [...document.querySelectorAll('.block-canvas g[data-kind="block"]')]
            .map(element => {
                const rect = element.getBoundingClientRect();
                return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
            });
        return JSON.stringify(boxes);
    })()`);
    const dropX = box.x + 200;
    const dropY = box.y + 150;
    const nearest = Math.min(
        ...JSON.parse(landed).map(item => Math.hypot(item.x - dropX, item.y - dropY))
    );
    if (nearest > 80) {
        throw unavailable(`落点偏离 ${Math.round(nearest)}px（应贴近 ${dropX},${dropY}）`);
    }
    ctx.note(`落位核对：距落点 ${Math.round(nearest)}px`);
    await ctx.sleep(300);
    await ctx.capture('98-palette-drop-landed.png');
}

/**
 * 状态 99：报告器拖进槽位（my variable 拖进「移动」的数字槽并嵌入）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureReporterInSlot(ctx) {
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await dismissPopovers(ctx);
    // 独立直跑时工作区可能没有宿主块：先点入一块「移动 (10) 步」。
    await ensurePaletteBlock(ctx, 'motion', '移动');
    const slotRect = await ctx.evalJs(`(() => {
        const slots = [...document.querySelectorAll('.block-canvas g[data-kind="slot"]')];
        const slot = slots.find(element => (element.textContent || '').trim() === '10');
        if (slot === undefined) return 'null';
        const rect = slot.getBoundingClientRect();
        return JSON.stringify({x: rect.x + rect.width / 2, y: rect.y + rect.height / 2});
    })()`);
    if (slotRect === 'null') {
        throw unavailable('画布上没有「10」数字槽（需先有移动积木）');
    }
    const target = JSON.parse(slotRect);
    const pillExpr = `[...document.querySelectorAll(
        '.scratch-palette__group[data-group="variables"] .scratch-palette__pill-main')][0]`;
    const ok = await dragPaletteTo(ctx, pillExpr, target.x, target.y);
    if (!ok) {
        throw unavailable('变量分类没有胶囊');
    }
    await ctx.waitFor(
        `[...document.querySelectorAll('.block-canvas g[data-kind="slot"]')]
            .some(element => (element.textContent || '').trim() === 'my variable')`,
        '报告器嵌入槽位'
    );
    await ctx.sleep(300);
    await ctx.capture('99-reporter-in-slot.png');
    await dismissPopovers(ctx);
}

/**
 * 清掉工作区布局偏好（键 tesslo.workspace-layout）。
 *
 * 偏好层在内存里缓存，只清 localStorage 不够：还要重载页面，缓存才会空。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function clearWorkspaceLayoutPref(ctx) {
    await ctx.evalJs(`(() => {
        localStorage.removeItem('tesslo.workspace-layout');
        return true;
    })()`);
}

/**
 * 打开示例作品的编辑器（工作区布局状态用）：先清布局偏好再重载，状态之间不互相污染。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 编辑器就绪。
 */
async function prepareLayoutEditor(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await clearWorkspaceLayoutPref(ctx);
    await resetMockLibrary(ctx);
    await openSampleFromLibrary(ctx);
    await ctx.waitFor(
        `document.querySelector('.scratch-editor__main') !== null`,
        '编辑器工作区',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(900);
}

/**
 * 在分隔条上做一次真实鼠标拖拽（可信事件，PointerEvent 才可用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} selector - 分隔条选择器。
 * @param {number} dx - 水平位移（px，正数向右）。
 * @returns {Promise<void>} 拖拽完成。
 */
async function dragSeparatorBy(ctx, selector, dx) {
    const box = await ctx.rect(selector);
    const y = box.y + box.height / 2;
    const startX = box.x + box.width / 2;
    await ctx.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: startX,
        y,
        button: 'left',
        buttons: 1,
        clickCount: 1
    });
    for (let step = 1; step <= 8; step += 1) {
        await ctx.send('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: startX + (dx * step) / 8,
            y,
            button: 'left',
            buttons: 1
        });
        await ctx.sleep(50);
    }
    await ctx.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: startX + dx,
        y,
        button: 'left',
        buttons: 0,
        clickCount: 1
    });
    await ctx.sleep(400);
}

/**
 * 量三列宽度（调色板 / 画布 / 代码面板）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<{palette: number; workspace: number; code: number}>} 宽度（px）。
 */
async function measureLayoutColumns(ctx) {
    return ctx.evalJs(`(() => {
        const width = selector => {
            const element = document.querySelector(selector);
            if (element === null) {
                return 0;
            }
            const rect = element.getBoundingClientRect();
            return Math.round(rect.width);
        };
        return {
            palette: width('.scratch-palette'),
            workspace: width('.scratch-workspace'),
            code: width('.code-panel')
        };
    })()`);
}

/**
 * 读某个元素的 display（隐藏判定用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} selector - CSS 选择器。
 * @returns {Promise<string>} Display 值；元素不存在时为 'missing'。
 */
async function readDisplay(ctx, selector) {
    return ctx.evalJs(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (element === null) {
            return 'missing';
        }
        return getComputedStyle(element).display;
    })()`);
}

/**
 * 从导航栏「布局」下拉里点一项。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} label - 菜单项文案。
 * @returns {Promise<void>} 点击完成。
 */
async function clickLayoutMenuItem(ctx, label) {
    await ctx.clickText('.editor-nav__actions', '布局');
    await ctx.waitFor(`document.querySelector('.editor-nav__menu') !== null`, '布局下拉');
    await ctx.sleep(200);
    await ctx.clickText('.editor-nav__menu', label);
    await ctx.sleep(500);
}

/**
 * 状态 182：调色板分隔条拖宽（调色板变宽、画布变窄）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLayoutPaletteWide(ctx) {
    await prepareLayoutEditor(ctx);
    const before = await measureLayoutColumns(ctx);
    ctx.note(`拖前：调色板 ${before.palette}px，画布 ${before.workspace}px`);
    await dragSeparatorBy(ctx, '.workspace-separator--palette', 80);
    const after = await measureLayoutColumns(ctx);
    ctx.assert(
        after.palette >= before.palette + 60,
        `调色板应变宽：${before.palette} → ${after.palette}`
    );
    ctx.assert(
        after.workspace <= before.workspace - 60,
        `画布应变窄：${before.workspace} → ${after.workspace}`
    );
    ctx.note(`拖后：调色板 ${after.palette}px，画布 ${after.workspace}px`);
    await ctx.capture('182-layout-palette-wide.png');
}

/**
 * 状态 183：代码分隔条左拖（代码面板变宽）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLayoutCodeNarrow(ctx) {
    await prepareLayoutEditor(ctx);
    await ctx.click('.scratch-code-toggle');
    await ctx.waitFor(`document.querySelector('.code-panel') !== null`, '代码侧栏');
    await ctx.sleep(600);
    const before = await measureLayoutColumns(ctx);
    ctx.note(`拖前：代码面板 ${before.code}px`);
    await dragSeparatorBy(ctx, '.workspace-separator--code', -80);
    const after = await measureLayoutColumns(ctx);
    ctx.assert(after.code >= before.code + 60, `代码面板应变宽：${before.code} → ${after.code}`);
    ctx.note(`拖后：代码面板 ${after.code}px`);
    await ctx.capture('183-layout-code-wide.png');
}

/**
 * 状态 184：收起调色板列（整列隐藏、画布左移让位）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLayoutPaletteCollapsed(ctx) {
    await prepareLayoutEditor(ctx);
    const before = await measureLayoutColumns(ctx);
    await clickLayoutMenuItem(ctx, '调色板');
    const display = await readDisplay(ctx, '.scratch-palette');
    ctx.assert(display === 'none', `调色板列应为 display:none，实际 ${display}`);
    const after = await measureLayoutColumns(ctx);
    ctx.assert(after.palette === 0, `调色板列宽度应为 0，实际 ${after.palette}`);
    ctx.assert(
        after.workspace >= before.workspace + 60,
        `画布应变宽让位：${before.workspace} → ${after.workspace}`
    );
    ctx.note(`收起后：画布 ${before.workspace}px → ${after.workspace}px`);
    await ctx.capture('184-layout-palette-collapsed.png');
}

/**
 * 状态 185：展开调色板列（恢复原宽）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLayoutPaletteRestored(ctx) {
    await prepareLayoutEditor(ctx);
    const before = await measureLayoutColumns(ctx);
    await clickLayoutMenuItem(ctx, '调色板');
    await clickLayoutMenuItem(ctx, '调色板');
    const display = await readDisplay(ctx, '.scratch-palette');
    ctx.assert(display !== 'none', `调色板列应恢复显示，实际 display=${display}`);
    const after = await measureLayoutColumns(ctx);
    ctx.assert(
        Math.abs(after.palette - before.palette) <= 2,
        `调色板列应恢复原宽：${before.palette} → ${after.palette}`
    );
    ctx.note(`恢复后：调色板 ${after.palette}px（收起前 ${before.palette}px）`);
    await ctx.capture('185-layout-palette-restored.png');
}

/**
 * 状态 186：收起舞台列（整列隐藏、编辑列变宽）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLayoutStageCollapsed(ctx) {
    await prepareLayoutEditor(ctx);
    const before = await ctx.evalJs(`(() => {
        const element = document.querySelector('.scratch-editor');
        return element === null ? 0 : Math.round(element.getBoundingClientRect().width);
    })()`);
    await clickLayoutMenuItem(ctx, '舞台');
    const display = await readDisplay(ctx, '.scratch-stage-column');
    ctx.assert(display === 'none', `舞台列应为 display:none，实际 ${display}`);
    const after = await ctx.evalJs(`(() => {
        const element = document.querySelector('.scratch-editor');
        return element === null ? 0 : Math.round(element.getBoundingClientRect().width);
    })()`);
    ctx.assert(after >= before + 60, `编辑列应变宽：${before} → ${after}`);
    ctx.note(`编辑列 ${before}px → ${after}px`);
    await ctx.capture('186-layout-stage-collapsed.png');
}

/**
 * 状态 187：展开舞台列（恢复原宽）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLayoutStageRestored(ctx) {
    await prepareLayoutEditor(ctx);
    const before = await ctx.evalJs(`(() => {
        const element = document.querySelector('.scratch-editor');
        return element === null ? 0 : Math.round(element.getBoundingClientRect().width);
    })()`);
    await clickLayoutMenuItem(ctx, '舞台');
    await clickLayoutMenuItem(ctx, '舞台');
    const display = await readDisplay(ctx, '.scratch-stage-column');
    ctx.assert(display !== 'none', `舞台列应恢复显示，实际 display=${display}`);
    const after = await ctx.evalJs(`(() => {
        const element = document.querySelector('.scratch-editor');
        return element === null ? 0 : Math.round(element.getBoundingClientRect().width);
    })()`);
    ctx.assert(Math.abs(after - before) <= 2, `编辑列应恢复原宽：${before} → ${after}`);
    ctx.note(`恢复后：编辑列 ${after}px（收起前 ${before}px）`);
    await ctx.capture('187-layout-stage-restored.png');
}

/**
 * 状态 188：导航栏「布局」下拉展开态（三个列开关）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLayoutMenu(ctx) {
    await prepareLayoutEditor(ctx);
    await ctx.clickText('.editor-nav__actions', '布局');
    await ctx.waitFor(`document.querySelector('.editor-nav__menu') !== null`, '布局下拉');
    await ctx.sleep(400);
    const items = await ctx.textsOf('.editor-nav__menu .menu__item');
    ctx.assert(items.length === 3, `布局下拉应有 3 项，实际 ${items.length}`);
    // 默认态：调色板与舞台展开，代码面板默认关闭（codeViewOpen 初值 false）。
    const states = await ctx.evalJs(
        `Array.from(document.querySelectorAll('.editor-nav__menu .menu__item')).map(
            item => item.getAttribute('aria-checked')
        )`
    );
    ctx.assert(
        states.join(',') === 'true,false,true',
        `默认态勾选应为 调色板开/代码关/舞台开，实际 ${states.join(',')}`
    );
    ctx.note(`菜单项：${JSON.stringify(items)}，勾选：${states.join(',')}`);
    await ctx.capture('188-layout-menu.png');
}

/**
 * 状态 189：触屏模式下分隔条命中区（总宽 48px、调色板侧画布只占 2px、共享边界居中）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSeparatorTouchHit(ctx) {
    await enterTouchEditor(ctx, DEFAULT_VIEWPORT);
    const palette = await ctx.evalJs(`(() => {
        const separator = document.querySelector('.workspace-separator--palette');
        const column = document.querySelector('.scratch-palette');
        if (separator === null || column === null) {
            return null;
        }
        const hit = separator.getBoundingClientRect();
        const edge = column.getBoundingClientRect();
        return {
            hitWidth: Math.round(hit.width),
            canvasSide: Math.round(hit.right - edge.right)
        };
    })()`);
    ctx.assert(palette !== null, '找不到调色板分隔条');
    ctx.assert(palette.hitWidth === 48, `触屏命中区总宽应为 48px，实际 ${palette.hitWidth}px`);
    ctx.assert(
        palette.canvasSide === 2,
        `调色板分隔条的画布侧应只占 2px，实际 ${palette.canvasSide}px`
    );
    ctx.note(`触屏命中区：总宽 ${palette.hitWidth}px，画布侧 ${palette.canvasSide}px`);
    // 窄视口进覆盖态：面板左缘与调色板右缘同一条边界，代码分隔条居中。
    await setViewport(ctx, CODE_OVERLAY_VIEWPORT);
    await ctx.sleep(900);
    await ctx.click('.scratch-code-toggle');
    await ctx.waitFor(
        `document.querySelector('.code-panel--overlay') !== null`,
        '覆盖态代码面板',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(600);
    const shared = await ctx.evalJs(`(() => {
        const separator = document.querySelector('.workspace-separator--code');
        const panel = document.querySelector('.code-panel');
        const paletteSeparator = document.querySelector('.workspace-separator--palette');
        if (separator === null || panel === null) {
            return null;
        }
        const hit = separator.getBoundingClientRect();
        const edge = panel.getBoundingClientRect();
        return {
            hitWidth: Math.round(hit.width),
            centerOffset: Math.round(hit.left + hit.width / 2 - edge.left),
            paletteHidden: paletteSeparator === null
        };
    })()`);
    ctx.assert(shared !== null, '找不到覆盖态代码分隔条');
    ctx.assert(shared.hitWidth === 48, `共享边界命中区总宽应为 48px，实际 ${shared.hitWidth}px`);
    ctx.assert(
        Math.abs(shared.centerOffset) <= 1,
        `共享边界的命中区应居中，实际偏移 ${shared.centerOffset}px`
    );
    ctx.assert(shared.paletteHidden, '共享边界时调色板分隔条应隐藏');
    ctx.note(`共享边界：命中区 ${shared.hitWidth}px，中心偏移 ${shared.centerOffset}px`);
    await ctx.capture('189-separator-touch-hit.png');
    await leaveTouchMode(ctx);
}

/**
 * 状态清单（序号与文件名固定，供逐期对比）。
 */
const STATES = [
    {index: 1, slug: 'library-empty', title: '作品库空态', run: captureLibraryEmpty},
    {index: 2, slug: 'library-cards', title: '作品库卡片', run: captureLibraryCards},
    {index: 3, slug: 'card-menu', title: '作品卡片更多菜单', run: captureCardMenu},
    {index: 4, slug: 'editor', title: '编辑器全貌', run: captureEditor},
    {index: 5, slug: 'settings-menu', title: '设置菜单', run: captureSettingsMenu},
    {index: 6, slug: 'about', title: '关于弹层', run: captureAbout},
    {index: 7, slug: 'export', title: '导出菜单项/产物提示', run: captureExport},
    {index: 8, slug: 'palette', title: '调色板默认', run: capturePalette},
    {
        index: 9,
        slug: 'palette-high-contrast',
        title: '调色板高对比',
        run: capturePaletteHighContrast
    },
    {index: 10, slug: 'sprite-menu', title: '角色区与角色菜单', run: captureSpriteMenu},
    {index: 11, slug: 'slot-popover', title: '槽位弹层', run: captureSlotPopover},
    {index: 12, slug: 'costume', title: '造型页', run: captureCostumePage},
    {index: 13, slug: 'sound', title: '声音页', run: captureSoundPage},
    {index: 14, slug: 'tutorials', title: '教程库/步骤卡（入口已移除）', run: captureTutorials},
    {index: 15, slug: 'narrow', title: '窄窗口 1000×700', run: captureNarrow},
    {index: 16, slug: 'alert-dialog', title: '保存失败警告弹层', run: captureAlertDialog},
    {index: 17, slug: 'variable-dialog', title: '新建变量对话框', run: captureVariableDialog},
    {index: 18, slug: 'list-dialog', title: '新建列表对话框', run: captureListDialog},
    {index: 19, slug: 'list-rename', title: '重命名列表对话框', run: captureListRename},
    {index: 20, slug: 'delete-confirm', title: '删除变量确认弹层', run: captureDeleteConfirm},
    {index: 21, slug: 'procedure-empty', title: '制作新的积木（空）', run: captureProcedureEmpty},
    {
        index: 22,
        slug: 'procedure-filled',
        title: '制作新的积木（填充）',
        run: captureProcedureFilled
    },
    {index: 23, slug: 'procedure-edit', title: '编辑自制积木', run: captureProcedureEdit},
    {index: 24, slug: 'variables-palette', title: '变量分类调色板', run: captureVariablesPalette},
    {
        index: 25,
        slug: 'blank-menu-no-undo',
        title: '空白菜单（无可撤销）',
        run: ctx => captureBlankMenuNoUndo(ctx, '25-blank-menu-no-undo.png')
    },
    {
        index: 26,
        slug: 'blank-menu-can-undo',
        title: '空白菜单（有可撤销 + 删除 1 积木）',
        run: ctx => captureBlankMenuCanUndo(ctx, '26-blank-menu-can-undo.png')
    },
    {
        index: 27,
        slug: 'block-menu',
        title: '积木右键菜单',
        run: ctx => captureBlockMenu(ctx, '27-block-menu.png')
    },
    {
        index: 28,
        slug: 'zoom-50',
        title: '缩放 ≈50%',
        run: ctx => captureZoom(ctx, '28-zoom-50.png', 0)
    },
    {
        index: 29,
        slug: 'zoom-100',
        title: '缩放重置 100%',
        run: ctx => captureZoom(ctx, '29-zoom-100.png', 1)
    },
    {
        index: 30,
        slug: 'zoom-200',
        title: '缩放 ≈200%',
        run: ctx => captureZoom(ctx, '30-zoom-200.png', 2)
    },
    {
        index: 31,
        slug: 'clean-up-before',
        title: '整理积木前（散落）',
        run: ctx => captureCleanUpBefore(ctx, '31-clean-up-before.png')
    },
    {
        index: 32,
        slug: 'clean-up-after',
        title: '整理积木后（单列）',
        run: ctx => captureCleanUpAfter(ctx, '32-clean-up-after.png')
    },
    {
        index: 33,
        slug: 'workspace-comment',
        title: '工作区注释',
        run: ctx => captureWorkspaceComment(ctx, '33-workspace-comment.png')
    },
    {
        index: 34,
        slug: 'block-comment',
        title: '积木注释',
        run: ctx => captureBlockComment(ctx, '34-block-comment.png')
    },
    {index: 35, slug: 'narrow-prep', title: '窄屏前置（刷新进编辑器）', run: captureNarrowPrep},
    {
        index: 36,
        slug: 'blank-menu-no-undo-narrow',
        title: '空白菜单·窄屏（无可撤销）',
        run: ctx => captureBlankMenuNoUndo(ctx, '36-blank-menu-no-undo-narrow.png')
    },
    {
        index: 37,
        slug: 'blank-menu-can-undo-narrow',
        title: '空白菜单·窄屏（有可撤销）',
        run: ctx => captureBlankMenuCanUndo(ctx, '37-blank-menu-can-undo-narrow.png')
    },
    {
        index: 38,
        slug: 'block-menu-narrow',
        title: '积木右键菜单·窄屏',
        run: ctx => captureBlockMenu(ctx, '38-block-menu-narrow.png')
    },
    {
        index: 39,
        slug: 'zoom-50-narrow',
        title: '缩放 ≈50%·窄屏',
        run: ctx => captureZoom(ctx, '39-zoom-50-narrow.png', 0)
    },
    {
        index: 40,
        slug: 'zoom-100-narrow',
        title: '缩放重置 100%·窄屏',
        run: ctx => captureZoom(ctx, '40-zoom-100-narrow.png', 1)
    },
    {
        index: 41,
        slug: 'zoom-200-narrow',
        title: '缩放 ≈200%·窄屏',
        run: ctx => captureZoom(ctx, '41-zoom-200-narrow.png', 2)
    },
    {
        index: 42,
        slug: 'clean-up-before-narrow',
        title: '整理积木前·窄屏',
        run: ctx => captureCleanUpBefore(ctx, '42-clean-up-before-narrow.png')
    },
    {
        index: 43,
        slug: 'clean-up-after-narrow',
        title: '整理积木后·窄屏',
        run: ctx => captureCleanUpAfter(ctx, '43-clean-up-after-narrow.png')
    },
    {
        index: 44,
        slug: 'workspace-comment-narrow',
        title: '工作区注释·窄屏',
        run: ctx => captureWorkspaceComment(ctx, '44-workspace-comment-narrow.png')
    },
    {
        index: 45,
        slug: 'block-comment-narrow',
        title: '积木注释·窄屏',
        run: ctx => captureBlockComment(ctx, '45-block-comment-narrow.png')
    },
    {
        index: 46,
        slug: 'ext-library',
        title: '扩展库页（音乐/画笔两卡）',
        run: ctx => captureExtLibrary(ctx, '46-ext-library.png')
    },
    {
        index: 47,
        slug: 'music-added-palette',
        title: '添加音乐后的分类栏与调色板（16 图）',
        run: ctx => captureMusicAdded(ctx, '47-music-added-palette.png')
    },
    {
        index: 48,
        slug: 'drum-menu',
        title: '鼓下拉展开（18 项）',
        run: ctx => captureDrumMenu(ctx, '48-drum-menu.png')
    },
    {
        index: 49,
        slug: 'instrument-menu',
        title: '乐器下拉展开（21 项）',
        run: ctx => captureInstrumentMenu(ctx, '49-instrument-menu.png')
    },
    {
        index: 50,
        slug: 'note-picker',
        title: '音符钢琴弹层（FieldNote）',
        run: ctx => captureNotePicker(ctx, '50-note-picker.png')
    },
    {
        index: 51,
        slug: 'tempo-monitor',
        title: '勾选「演奏速度」监视器',
        run: ctx => captureTempoMonitor(ctx, '51-tempo-monitor.png')
    },
    {
        index: 52,
        slug: 'ext-narrow-prep',
        title: '窄屏前置（刷新进编辑器）',
        run: captureNarrowPrep
    },
    {
        index: 53,
        slug: 'ext-library-narrow',
        title: '扩展库页·窄屏',
        run: async ctx => {
            await setViewport(ctx, NARROW_VIEWPORT);
            await captureExtLibrary(ctx, '53-ext-library-narrow.png', NARROW_VIEWPORT);
        }
    },
    {
        index: 54,
        slug: 'music-added-palette-narrow',
        title: '添加音乐后的调色板·窄屏',
        run: async ctx => {
            await setViewport(ctx, NARROW_VIEWPORT);
            await captureMusicAdded(ctx, '54-music-added-palette-narrow.png', NARROW_VIEWPORT);
        }
    },
    {
        index: 55,
        slug: 'drum-menu-narrow',
        title: '鼓下拉展开·窄屏',
        run: async ctx => {
            await setViewport(ctx, NARROW_VIEWPORT);
            await captureDrumMenu(ctx, '55-drum-menu-narrow.png', NARROW_VIEWPORT);
        }
    },
    {
        index: 56,
        slug: 'instrument-menu-narrow',
        title: '乐器下拉展开·窄屏',
        run: async ctx => {
            await setViewport(ctx, NARROW_VIEWPORT);
            await captureInstrumentMenu(ctx, '56-instrument-menu-narrow.png', NARROW_VIEWPORT);
        }
    },
    {
        index: 57,
        slug: 'note-picker-narrow',
        title: '音符钢琴弹层·窄屏',
        run: async ctx => {
            await setViewport(ctx, NARROW_VIEWPORT);
            await captureNotePicker(ctx, '57-note-picker-narrow.png', NARROW_VIEWPORT);
        }
    },
    {
        index: 58,
        slug: 'tempo-monitor-narrow',
        title: '勾选「演奏速度」监视器·窄屏',
        run: async ctx => {
            await setViewport(ctx, NARROW_VIEWPORT);
            await captureTempoMonitor(ctx, '58-tempo-monitor-narrow.png', NARROW_VIEWPORT);
        }
    },
    {
        index: 59,
        slug: 'costume-bitmap',
        title: '造型页（位图，默认）',
        run: capturePaintDefault
    },
    {
        index: 60,
        slug: 'paint-color-panel',
        title: '画板颜色面板展开',
        run: capturePaintColorPanel
    },
    {
        index: 61,
        slug: 'paint-text-font',
        title: '文本工具字体下拉',
        run: capturePaintTextFont
    },
    {
        index: 62,
        slug: 'paint-zoom-in',
        title: '画布放大一档',
        run: capturePaintZoomIn
    },
    {
        index: 63,
        slug: 'paint-zoom-out',
        title: '画布缩小一档',
        run: capturePaintZoomOut
    },
    {
        index: 64,
        slug: 'paint-copy-paste',
        title: '选区复制/粘贴',
        run: capturePaintCopyPaste
    },
    {
        index: 65,
        slug: 'costume-card-menu',
        title: '造型卡右键菜单',
        run: captureCostumeCardMenu
    },
    {
        index: 66,
        slug: 'costume-add-menu',
        title: '添加造型菜单',
        run: captureCostumeAddMenu
    },
    {
        index: 67,
        slug: 'backdrop-tab',
        title: '背景 tab',
        run: captureBackdropTab
    },
    {
        index: 68,
        slug: 'sound-page-m53a',
        title: '声音页默认（M5-3a 波形轮廓）',
        run: captureSoundPageDefault
    },
    {
        index: 69,
        slug: 'sound-copy-to-new',
        title: '新拷贝后的声音列表',
        run: captureSoundCopyToNew
    },
    {
        index: 70,
        slug: 'sound-header-buttons',
        title: '头部按钮可用（有选区+剪贴板）',
        run: captureSoundHeaderButtons
    },
    {
        index: 71,
        slug: 'sound-card-menu',
        title: '声音卡右键菜单',
        run: captureSoundCardMenu
    },
    {
        index: 72,
        slug: 'sound-add-menu',
        title: '添加声音菜单',
        run: captureSoundAddMenu
    },
    {
        index: 73,
        slug: 'sound-record-modal',
        title: '录制弹窗（假麦克注入）',
        run: captureSoundRecordModal
    },
    {
        index: 74,
        slug: 'sound-record-review',
        title: '录制完成试听',
        run: captureSoundRecordReview
    },
    {
        index: 75,
        slug: 'sound-record-saved',
        title: '录制保存后列表',
        run: captureSoundRecordSaved
    },
    {
        index: 76,
        slug: 'list-monitor',
        title: '列表监视器（含条目）',
        run: captureListMonitor
    },
    {
        index: 77,
        slug: 'list-monitor-empty',
        title: '列表监视器（空表）',
        run: captureListMonitorEmpty
    },
    {
        index: 78,
        slug: 'slider-range-dialog',
        title: '改变滑块范围对话框',
        run: captureSliderRange
    },
    {
        index: 79,
        slug: 'monitor-menu-slider',
        title: '监视器菜单（滑杆项）',
        run: captureSliderRange
    },
    {
        index: 80,
        slug: 'sprite-delete-confirm',
        title: '角色删除确认气泡',
        run: captureSpriteDeleteConfirm
    },
    {
        index: 81,
        slug: 'sprite-context-menu',
        title: '角色卡右键菜单（复制/导出/删除）',
        run: captureSpriteContextMenu
    },
    {
        index: 82,
        slug: 'sprite-library',
        title: '角色库弹层（编辑器入口）',
        run: captureSpriteLibrary
    },
    {
        index: 83,
        slug: 'costume-library',
        title: '造型库弹层（编辑器入口）',
        run: captureCostumeLibrary
    },
    {
        index: 84,
        slug: 'backdrop-library',
        title: '背景库弹层（编辑器入口）',
        run: captureBackdropLibrary
    },
    {
        index: 85,
        slug: 'sound-library',
        title: '声音库弹层（编辑器入口）',
        run: captureSoundLibrary
    },
    {
        index: 86,
        slug: 'stage-small',
        title: '小舞台',
        run: captureSmallStage
    },
    {
        index: 87,
        slug: 'stage-fullscreen',
        title: '舞台全屏',
        run: captureStageFullscreen
    },
    {
        index: 88,
        slug: 'turbo-badge',
        title: '加速徽标',
        run: captureTurboBadge
    },
    {
        index: 89,
        slug: 'stage-selected-info',
        title: '舞台选中态信息面板',
        run: captureStageSelected
    },
    {
        index: 90,
        slug: 'field-number',
        title: '数字槽字段编辑器',
        run: captureFieldNumber
    },
    {
        index: 91,
        slug: 'field-angle',
        title: '角度槽拨盘编辑器',
        run: captureFieldAngle
    },
    {
        index: 92,
        slug: 'field-colour',
        title: '颜色槽取色器',
        run: captureFieldColour
    },
    {
        index: 93,
        slug: 'field-text',
        title: '文本槽编辑器',
        run: captureFieldText
    },
    {
        index: 94,
        slug: 'field-dropdown',
        title: '下拉菜单槽（分类色面板）',
        run: captureFieldDropdown
    },
    {
        index: 95,
        slug: 'palette-drag-ghost',
        title: '调色板拖出中的拖影',
        run: capturePaletteDragGhost
    },
    {
        index: 96,
        slug: 'comment-full',
        title: '注释完整态（文本输入后）',
        run: captureCommentFull
    },
    {
        index: 97,
        slug: 'comment-minimized',
        title: '注释折叠态',
        run: captureCommentMinimized
    },
    {
        index: 98,
        slug: 'palette-drop-landed',
        title: '调色板拖出落位（200,150）',
        run: capturePaletteDropLanded
    },
    {
        index: 99,
        slug: 'reporter-in-slot',
        title: '报告器拖进槽位',
        run: captureReporterInSlot
    },
    {
        index: 100,
        slug: 'new-dialog-storage',
        title: '新建作品对话框（存储位置）',
        run: captureNewDialogStorage
    },
    {index: 101, slug: 'loading-open', title: '加载画面·载入作品', run: captureLoadingOpen},
    {index: 102, slug: 'loading-creating', title: '加载画面·新建作品', run: captureLoadingCreating},
    {index: 103, slug: 'export-toast', title: '导出成功 Toast', run: captureExportToast},
    {index: 104, slug: 'export-failure', title: '导出失败弹层', run: captureExportFailure},
    {
        index: 105,
        slug: 'export-html-dev-error',
        title: 'dev 导出 HTML 报错',
        run: captureExportHtmlDevError
    },
    {
        index: 106,
        slug: 'library-missing-card',
        title: '作品库目录缺失卡',
        run: captureLibraryMissingCard
    },
    {
        index: 107,
        slug: 'relink-missing-card',
        title: '缺失卡重新关联（pickDir 可用）',
        run: captureRelinkMissingCard
    },
    {index: 108, slug: 'add-popup-costume', title: '造型新建弹层展开', run: captureAddPopupCostume},
    {
        index: 109,
        slug: 'add-popup-backdrop',
        title: '背景新建弹层展开',
        run: captureAddPopupBackdrop
    },
    {index: 110, slug: 'add-popup-sound', title: '声音新建弹层展开', run: captureAddPopupSound},
    {
        index: 111,
        slug: 'paint-convert-confirm',
        title: '位图↔矢量转换确认',
        run: capturePaintConvertConfirm
    },
    {index: 112, slug: 'paint-white', title: '画板白底', run: capturePaintWhite},
    {index: 113, slug: 'ask-bar', title: '问答输入条', run: captureAskBar},
    {index: 114, slug: 'monitor-menu-names', title: '监视器菜单文案', run: captureMonitorMenuNames},
    {
        index: 115,
        slug: 'delete-bubble-costume',
        title: '造型删除气泡',
        run: captureDeleteBubbleCostume
    },
    {index: 116, slug: 'delete-bubble-sound', title: '声音删除气泡', run: captureDeleteBubbleSound},
    {index: 117, slug: 'angle-field-width', title: '角度槽三字符宽度', run: captureAngleFieldWidth},
    {
        index: 118,
        slug: 'workspace-grid-panned',
        title: '工作区点阵随平移',
        run: captureWorkspaceGridPanned
    },
    {index: 119, slug: 'responsive-520', title: '响应式 520', run: captureResponsive520},
    {index: 120, slug: 'responsive-640', title: '响应式 640', run: captureResponsive640},
    {index: 121, slug: 'responsive-720', title: '响应式 720', run: captureResponsive720},
    {index: 122, slug: 'responsive-1024', title: '响应式 1024', run: captureResponsive1024},
    {
        index: 123,
        slug: 'player-monitors-question',
        title: '播放器监视器与问答条',
        run: capturePlayerMonitorsQuestion
    },
    {index: 124, slug: 'library-locale-en', title: '作品库英文态', run: captureLibraryLocaleEn},
    {
        index: 125,
        slug: 'new-project-dialog-en',
        title: '新建作品对话框英文态',
        run: captureNewProjectDialogEn
    },
    {
        index: 126,
        slug: 'delete-dialog-en',
        title: '删除作品对话框英文态',
        run: captureDeleteDialogEn
    },
    {index: 127, slug: 'export-dialog-en', title: '导出对话框英文态', run: captureExportDialogEn},
    {index: 128, slug: 'about-dialog-en', title: '关于弹层英文态', run: captureAboutDialogEn},
    {
        index: 129,
        slug: 'save-failed-alert-en',
        title: '保存失败告警条英文态',
        run: captureSaveFailedAlertEn
    },
    {index: 130, slug: 'loading-screen-en', title: '加载画面英文态', run: captureLoadingScreenEn},
    {
        index: 131,
        slug: 'library-zh-regression',
        title: '作品库中文回归',
        run: captureLibraryZhRegression
    },
    {index: 132, slug: 'editor-zh-base', title: '编辑器中文全貌', run: captureEditorZhBase},
    {index: 133, slug: 'editor-zh-palette', title: '编辑器中文调色板', run: captureEditorZhPalette},
    {
        index: 134,
        slug: 'editor-zh-delete-prompt',
        title: '中文角色删除气泡',
        run: captureEditorZhDeletePrompt
    },
    {
        index: 135,
        slug: 'editor-zh-monitor-menu',
        title: '中文监视器菜单',
        run: captureEditorZhMonitorMenu
    },
    {index: 136, slug: 'editor-en-base', title: '编辑器英文全貌（切换）', run: captureEditorEnBase},
    {index: 137, slug: 'editor-en-palette', title: '编辑器英文调色板', run: captureEditorEnPalette},
    {
        index: 138,
        slug: 'editor-en-delete-prompt',
        title: '英文角色删除气泡',
        run: captureEditorEnDeletePrompt
    },
    {
        index: 139,
        slug: 'editor-en-monitor-menu',
        title: '英文监视器菜单',
        run: captureEditorEnMonitorMenu
    },
    {
        index: 140,
        slug: 'editor-en-variable-dialog',
        title: '英文新建变量对话框',
        run: captureEditorEnVariableDialog
    },
    {
        index: 141,
        slug: 'editor-en-key-dropdown',
        title: '英文按键下拉',
        run: captureEditorEnKeyDropdown
    },
    {
        index: 142,
        slug: 'editor-en-music-dropdown',
        title: '英文音乐鼓下拉',
        run: captureEditorEnMusicDropdown
    },
    {index: 143, slug: 'editor-zh-restored', title: '切回中文还原态', run: captureEditorZhRestored},
    {
        index: 144,
        slug: 'touch-action-panel',
        title: '触屏底部动作面板',
        run: captureTouchActionPanel
    },
    {
        index: 145,
        slug: 'pm-w13-import-custom-block',
        title: 'PM-W13 导入自定义积木显示',
        run: captureImportCustomBlock
    },
    {
        index: 146,
        slug: 'pm-w13-custom-block-run',
        title: 'PM-W13 自定义积木执行',
        run: captureCustomBlockRun
    },
    {
        index: 147,
        slug: 'pm-w14-monitor-stagger',
        title: 'PM-W14 多监视器错开',
        run: captureMonitorStagger
    },
    {
        index: 148,
        slug: 'pm-k05-vector-center',
        title: 'PM-K05 矢量中心与 bbox',
        run: captureVectorCenter
    },
    {
        index: 149,
        slug: 'pm-v09-overlay-audit',
        title: 'PM-V09 遮罩值审计',
        run: captureOverlayAudit
    },
    {
        index: 150,
        slug: 'pm-v03-touch-targets',
        title: 'PM-V03 触屏目标尺寸',
        run: captureTouchTargets
    },
    {
        index: 151,
        slug: 'git-panel-available',
        title: '版本面板（仓库/状态/历史/差异）',
        run: captureGitPanelAvailable
    },
    {
        index: 152,
        slug: 'git-panel-diverged',
        title: '版本面板分叉提示',
        run: captureGitPanelDiverged
    },
    {
        index: 153,
        slug: 'git-merge-resolver',
        title: '合并裁决对话框',
        run: captureGitMergeResolver
    },
    {
        index: 154,
        slug: 'git-folder-mark',
        title: '非仓库作品文件夹标记',
        run: captureGitFolderMark
    },
    {
        index: 155,
        slug: 'git-panel-en',
        title: '版本面板英文态',
        run: captureGitPanelEn
    },
    {
        index: 156,
        slug: 'library-open-folder',
        title: '作品库打开文件夹（620 窄屏）',
        run: captureLibraryOpenFolder
    },
    {
        index: 157,
        slug: 'library-import-duplicate',
        title: '导入重复作品弹窗',
        run: captureLibraryImportDuplicate
    },
    {
        index: 158,
        slug: 'export-save-dialog-busy',
        title: '导出等待保存框',
        run: captureExportSaveDialogBusy
    },
    {
        index: 159,
        slug: 'export-save-success-path',
        title: '导出成功 Toast（保存路径）',
        run: captureExportSaveSuccessPath
    },
    {
        index: 160,
        slug: 'codeview-panel-open',
        title: '代码侧栏打开（横幅+import+脚本）',
        run: captureCodeviewPanelOpen
    },
    {
        index: 161,
        slug: 'codeview-hints-off',
        title: '代码侧栏关闭行内提示',
        run: captureCodeviewHintsOff
    },
    {
        index: 162,
        slug: 'codeview-narrow-overlay',
        title: '代码侧栏窄屏覆盖',
        run: captureCodeviewNarrowOverlay
    },
    {
        index: 163,
        slug: 'codeview-en',
        title: '代码侧栏英文态',
        run: captureCodeviewEn
    },
    {
        index: 164,
        slug: 'touch-keypad-open',
        title: '触屏数字软键盘',
        run: captureTouchKeypadOpen
    },
    {
        index: 165,
        slug: 'touch-angle-keypad',
        title: '触屏角度拨盘切键盘（-90）',
        run: captureTouchAngleKeypad
    },
    {
        index: 166,
        slug: 'touch-colour-panel',
        title: '触屏取色器（滑杆+色块）',
        run: captureTouchColourPanel
    },
    {
        index: 167,
        slug: 'touch-delete-zone',
        title: '触屏拖积木删除区',
        run: captureTouchDeleteZone
    },
    {
        index: 168,
        slug: 'paint-gradient-vector',
        title: '矢量矩形水平渐变',
        run: capturePaintGradientVector
    },
    {
        index: 169,
        slug: 'paint-gradient-bitmap',
        title: '位图油漆桶径向渐变',
        run: capturePaintGradientBitmap
    },
    {
        index: 170,
        slug: 'paint-more-wide',
        title: '画板宽视口六个平铺按钮',
        run: capturePaintMoreWide
    },
    {
        index: 171,
        slug: 'paint-more-narrow',
        title: '画板窄视口「更多」菜单',
        run: capturePaintMoreNarrow
    },
    {
        index: 172,
        slug: 'device-panel',
        title: '设备面板（扫描结果）',
        run: captureDevicePanel
    },
    {
        index: 173,
        slug: 'device-panel-empty',
        title: '设备面板空态',
        run: captureDevicePanelEmpty
    },
    {
        index: 174,
        slug: 'device-panel-denied',
        title: '设备面板权限拒绝态',
        run: captureDevicePanelDenied
    },
    {
        index: 175,
        slug: 'device-panel-connected',
        title: '设备面板已连接态',
        run: captureDevicePanelConnected
    },
    {
        index: 176,
        slug: 'sound-record-denied',
        title: '录制弹窗权限拒绝态',
        run: captureSoundRecordDenied
    },
    {
        index: 177,
        slug: 'sound-record-error',
        title: '录制弹窗宿主通信异常态',
        run: captureSoundRecordError
    },
    {
        index: 178,
        slug: 'sound-record-unsupported',
        title: '录制弹窗环境不支持态',
        run: captureSoundRecordUnsupported
    },
    {
        index: 179,
        slug: 'snap-indicator',
        title: '拖拽吸附中（黄色发光 + 插入标记）',
        run: ctx => captureSnapIndicator(ctx, '179-snap-indicator.png')
    },
    {
        index: 180,
        slug: 'split-stack',
        title: '堆叠中段拖出拆开',
        run: ctx => captureSplitStack(ctx, '180-split-stack.png')
    },
    {
        index: 181,
        slug: 'hat-snap',
        title: '帽子块吸到散落堆叠顶上',
        run: ctx => captureHatSnap(ctx, '181-hat-snap.png')
    },
    {
        index: 182,
        slug: 'layout-palette-wide',
        title: '调色板分隔条拖宽',
        run: captureLayoutPaletteWide
    },
    {
        index: 183,
        slug: 'layout-code-wide',
        title: '代码分隔条拖宽',
        run: captureLayoutCodeNarrow
    },
    {
        index: 184,
        slug: 'layout-palette-collapsed',
        title: '调色板列收起',
        run: captureLayoutPaletteCollapsed
    },
    {
        index: 185,
        slug: 'layout-palette-restored',
        title: '调色板列展开',
        run: captureLayoutPaletteRestored
    },
    {
        index: 186,
        slug: 'layout-stage-collapsed',
        title: '舞台列收起',
        run: captureLayoutStageCollapsed
    },
    {
        index: 187,
        slug: 'layout-stage-restored',
        title: '舞台列展开',
        run: captureLayoutStageRestored
    },
    {
        index: 188,
        slug: 'layout-menu',
        title: '导航栏「布局」下拉',
        run: captureLayoutMenu
    },
    {
        index: 189,
        slug: 'separator-touch-hit',
        title: '触屏分隔条命中区',
        run: captureSeparatorTouchHit
    }
];

/**
 * 通过「建立一个列表」对话框新建列表（对话框提交后走 createData 管线）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} name - 列表名。
 * @returns {Promise<void>} 完成。
 */
async function createListViaDialog(ctx, name) {
    await ctx.clickText('.scratch-palette', '建立一个列表');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '新建列表对话框');
    await ctx.evalJs(`(() => {
        const input = document.querySelector('.dialog--prompt input[type="text"]');
        if (input === null) return false;
        input.value = ${JSON.stringify(name)};
        input.dispatchEvent(new Event('input', {bubbles: true}));
        return true;
    })()`);
    await ctx.clickText('.dialog--prompt', '确定');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '列表对话框关闭');
    await ctx.sleep(600);
}

/**
 * 勾选调色板里指定名字条目的监视器复选框。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} name - 变量/列表名。
 * @returns {Promise<void>} 完成。
 */
async function checkPaletteMonitor(ctx, name) {
    // 幂等：已勾选（新建变量默认显示监视器）时不再点击，避免反被取消。
    const ok = await ctx.evalJs(`(() => {
        const entries = [...document.querySelectorAll('.scratch-palette__entry')];
        const entry = entries.find(item => (item.textContent || '').includes(${JSON.stringify(name)}));
        const box = entry?.querySelector('.scratch-palette__monitor');
        if (box === null || box === undefined) return false;
        if (box.checked) return true;
        box.click();
        return true;
    })()`);
    if (!ok) {
        throw unavailable(`找不到 ${name} 的复选框`);
    }
    await ctx.sleep(500);
}

/**
 * 右键舞台上的一个变量监视器并打开菜单。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} name - 变量名（监视器文字含它）。
 * @returns {Promise<void>} 菜单已打开。
 */
async function openVariableMonitorMenu(ctx, name) {
    const ok = await ctx.evalJs(`(() => {
        const monitor = [...document.querySelectorAll('.scratch-monitor')]
            .find(item => (item.textContent || '').includes(${JSON.stringify(name)}));
        if (monitor === undefined) return false;
        monitor.dispatchEvent(
            new MouseEvent('contextmenu', {bubbles: true, cancelable: true})
        );
        return true;
    })()`);
    if (!ok) {
        throw unavailable(`找不到 ${name} 的监视器`);
    }
    await ctx.waitFor(`document.querySelector('.scratch-monitor-menu') !== null`, '监视器菜单');
    await ctx.sleep(300);
}

/**
 * 状态 76：列表监视器（有内容：追加两条并把第一条改成文本）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureListMonitor(ctx) {
    await resetEditor(ctx);
    await createListViaDialog(ctx, '成绩单');
    await checkPaletteMonitor(ctx, '成绩单');
    await ctx.waitFor(`document.querySelector('.list-monitor') !== null`, '列表监视器');
    ctx.note('点两次「+」追加条目，第一条填「苹果」');
    await ctx.click('.list-monitor__add');
    await ctx.click('.list-monitor__add');
    await ctx.sleep(400);
    await ctx.evalJs(`(() => {
        const row = document.querySelector('.list-monitor__value');
        if (row === null) return false;
        row.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
        return true;
    })()`);
    await ctx.sleep(300);
    await ctx.evalJs(`(() => {
        const input = document.querySelector('.list-monitor__input');
        if (input === null) return false;
        input.value = '苹果';
        input.dispatchEvent(new Event('input', {bubbles: true}));
        input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
        return true;
    })()`);
    await ctx.sleep(900);
    await ctx.capture('76-list-monitor.png');
    ctx.note('取消勾选，清理状态');
    await checkPaletteMonitorOff(ctx, '成绩单');
}

/**
 * 取消调色板条目的监视器勾选。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} name - 变量/列表名。
 * @returns {Promise<void>} 完成。
 */
async function checkPaletteMonitorOff(ctx, name) {
    await ctx.evalJs(`(() => {
        const entries = [...document.querySelectorAll('.scratch-palette__entry')];
        const entry = entries.find(item => (item.textContent || '').includes(${JSON.stringify(name)}));
        const box = entry?.querySelector('.scratch-palette__monitor');
        if (box === null || box === undefined || !box.checked) return false;
        box.click();
        return true;
    })()`);
    await ctx.sleep(400);
}

/**
 * 状态 77：列表监视器（空表「（空）」）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureListMonitorEmpty(ctx) {
    await resetEditor(ctx);
    await createListViaDialog(ctx, '待办');
    await checkPaletteMonitor(ctx, '待办');
    await ctx.waitFor(`document.querySelectorAll('.list-monitor').length >= 1`, '空列表监视器');
    await ctx.sleep(400);
    await ctx.capture('77-list-monitor-empty.png');
    await checkPaletteMonitorOff(ctx, '待办');
}

/**
 * 状态 78/79：滑杆监视器菜单与「改变滑块范围」对话框。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
/**
 * 回作品库重新进入示例作品：清掉上一状态的弹窗/监视器/菜单残留（76-89 串行跑的幂等前置）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 编辑器已重新打开。
 */
async function resetEditor(ctx) {
    await ctx.evalJs(`(() => {
        document.querySelector('.editor-nav__logo')?.click();
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.project-card') !== null`, '回到作品库');
    await ctx.sleep(600);
    await ctx.click('.project-card__open');
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '重新进入编辑器',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(1200);
}

async function captureSliderRange(ctx) {
    // 78/79 共用本函数且连续执行；先重置页面，清掉上一状态的监视器与菜单残留。
    await resetEditor(ctx);
    // 变量「功率」可能在上一轮已入库（点 logo 回库会触发保存）：存在即复用，避免重名校验拦住对话框。
    const hasVariable = await ctx.evalJs(
        `[...document.querySelectorAll('.scratch-palette__entry')].some(el => (el.textContent || '').includes('功率'))`
    );
    if (hasVariable !== true) {
        ctx.note('建变量「功率」');
        await ctx.clickText('.scratch-palette', '建立一个变量');
        await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '新建变量对话框');
        await ctx.evalJs(`(() => {
            const input = document.querySelector('.dialog--prompt input[type="text"]');
            if (input === null) return false;
            input.value = '功率';
            input.dispatchEvent(new Event('input', {bubbles: true}));
            return true;
        })()`);
        await ctx.clickText('.dialog--prompt', '确定');
        await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '变量对话框关闭');
    }
    await ctx.sleep(600);
    // 勾选复选框确保监视器可见（上一轮可能已隐藏）。
    await checkPaletteMonitor(ctx, '功率');
    await ctx.waitFor(`document.querySelector('.scratch-monitor') !== null`, '功率监视器出现');
    await openVariableMonitorMenu(ctx, '功率');
    await ctx.clickText('.scratch-monitor-menu', '滑杆');
    await ctx.sleep(600);
    await openVariableMonitorMenu(ctx, '功率');
    ctx.note('监视器菜单（滑杆项 + 改变滑块范围）');
    await ctx.capture('79-monitor-menu-slider.png');
    await ctx.clickText('.scratch-monitor-menu', '改变滑块范围');
    await ctx.waitFor(`document.querySelector('.slider-range') !== null`, '滑块范围对话框');
    await ctx.sleep(300);
    await ctx.capture('78-slider-range-dialog.png');
    ctx.note('Esc 关闭对话框');
    await ctx.evalJs(`window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.slider-range') === null`, '对话框关闭');
    // 保留可见监视器：78/79 连续跑同一函数，隐藏后第二次会因复选框仍勾选而找不到监视器。
    // 后续状态都会 resetEditor 或重新打开工程，保留显隐不影响它们。
}

/**
 * 状态 80：角色删除确认气泡。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSpriteDeleteConfirm(ctx) {
    await resetEditor(ctx);
    ctx.note('右键角色卡 → 删除 → 确认气泡');
    await ctx.rightClick('.scratch-sprite-list li:nth-child(1) .scratch-sprite-card');
    await ctx.waitFor(`document.querySelector('.scratch-context-menu.menu') !== null`, '角色菜单');
    await ctx.clickText('.scratch-context-menu', '删除');
    await ctx.waitFor(`document.querySelector('.delete-confirm') !== null`, '删除确认气泡');
    await ctx.sleep(300);
    await ctx.capture('80-sprite-delete-confirm.png');
    ctx.note('点撤销取消删除');
    await ctx.evalJs(`(() => {
        const buttons = [...document.querySelectorAll('.delete-confirm__button')];
        buttons.at(-1)?.click();
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.delete-confirm') === null`, '气泡关闭');
}

/**
 * 状态 81：角色卡右键菜单（复制/导出/删除三项）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSpriteContextMenu(ctx) {
    await resetEditor(ctx);
    await ctx.rightClick('.scratch-sprite-list li:nth-child(1) .scratch-sprite-card');
    await ctx.waitFor(`document.querySelector('.scratch-context-menu.menu') !== null`, '角色菜单');
    await ctx.sleep(300);
    await ctx.capture('81-sprite-context-menu.png');
    await ctx.evalJs(`document.querySelector('.scratch-context-backdrop')
        ?.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.scratch-context-menu') === null`, '角色菜单关闭');
}

/**
 * 状态 82：角色库弹层（点角色区「＋」主钮）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSpriteLibrary(ctx) {
    await resetEditor(ctx);
    ctx.note('点角色区主钮打开角色库');
    await ctx.click('.scratch-sprite-selector .scratch-action-menu__main');
    await ctx.waitFor(`document.querySelector('.asset-library') !== null`, '角色库弹层', 20000);
    await ctx.sleep(1200);
    await ctx.capture('82-sprite-library.png');
    await ctx.evalJs(`window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.asset-library') === null`, '角色库关闭');
}

/**
 * 状态 83：造型库弹层（造型页 → 添加菜单「选择一个造型」）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCostumeLibrary(ctx) {
    await resetEditor(ctx);
    await enterPaintEditor(ctx);
    ctx.note('点添加主钮展开菜单 →「选择一个造型」');
    const opened = await ctx.evalJs(`(() => {
        const main = [...document.querySelectorAll('.asset-selector__add-main')]
            .find(item => (item.getAttribute('aria-label') || item.title || '').includes('造型'));
        if (main === null || main === undefined) return false;
        main.click();
        return true;
    })()`);
    if (!opened) {
        await ctx.click('.asset-selector__add-main');
    }
    await ctx.waitFor(`document.querySelector('.asset-selector__add-menu') !== null`, '添加菜单');
    await ctx.clickText('.asset-selector__add-menu', '选择一个造型');
    await ctx.waitFor(`document.querySelector('.asset-library') !== null`, '造型库弹层', 20000);
    await ctx.sleep(1200);
    await ctx.capture('83-costume-library.png');
    await ctx.evalJs(`window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.asset-library') === null`, '造型库关闭');
    ctx.note('切回代码页');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(600);
}

/**
 * 状态 84：背景库弹层（舞台选择器主钮）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureBackdropLibrary(ctx) {
    await resetEditor(ctx);
    ctx.note('点舞台选择器主钮打开背景库');
    await ctx.click('.scratch-stage-selector .scratch-action-menu__main');
    await ctx.waitFor(`document.querySelector('.asset-library') !== null`, '背景库弹层', 20000);
    await ctx.sleep(1200);
    await ctx.capture('84-backdrop-library.png');
    await ctx.evalJs(`window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.asset-library') === null`, '背景库关闭');
}

/**
 * 状态 85：声音库弹层（声音页 → 添加菜单「选择一个声音」）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSoundLibrary(ctx) {
    await resetEditor(ctx);
    await enterSoundEditor(ctx);
    ctx.note('点添加主钮展开菜单 →「选择一个声音」');
    await ctx.click('.asset-selector__add-main');
    await ctx.waitFor(`document.querySelector('.asset-selector__add-menu') !== null`, '添加菜单');
    await ctx.clickText('.asset-selector__add-menu', '选择一个声音');
    await ctx.waitFor(`document.querySelector('.asset-library') !== null`, '声音库弹层', 20000);
    await ctx.sleep(1200);
    await ctx.capture('85-sound-library.png');
    await ctx.evalJs(`window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.asset-library') === null`, '声音库关闭');
    ctx.note('切回代码页');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(600);
}

/**
 * 状态 86：小舞台。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSmallStage(ctx) {
    await resetEditor(ctx);
    ctx.note('点小舞台钮');
    await ctx.evalJs(`(() => {
        document
            .querySelector('.scratch-stage-size-button[aria-label="切换到小舞台"]')
            ?.click();
        return true;
    })()`);
    await ctx.sleep(900);
    await ctx.capture('86-stage-small.png');
    ctx.note('切回大舞台');
    await ctx.evalJs(`(() => {
        document
            .querySelector('.scratch-stage-size-button[aria-label="切换到大舞台"]')
            ?.click();
        return true;
    })()`);
    await ctx.sleep(600);
}

/**
 * 状态 87：舞台全屏。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureStageFullscreen(ctx) {
    await resetEditor(ctx);
    ctx.note('点全屏钮');
    await ctx.click('.scratch-stage-fullscreen-button');
    await ctx.waitFor(`document.querySelector('.scratch-stage--fullscreen') !== null`, '舞台全屏');
    await ctx.sleep(700);
    await ctx.capture('87-stage-fullscreen.png');
    ctx.note('Esc 退出全屏');
    await ctx.evalJs(`window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    await ctx.waitFor(`document.querySelector('.scratch-stage--fullscreen') === null`, '退出全屏');
    await ctx.sleep(500);
}

/**
 * 状态 88：加速徽标（Shift+点绿旗切换加速）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureTurboBadge(ctx) {
    await resetEditor(ctx);
    ctx.note('Shift+点绿旗开加速');
    await ctx.evalJs(`(() => {
        document.querySelector('.scratch-flag')?.dispatchEvent(
            new MouseEvent('click', {bubbles: true, shiftKey: true})
        );
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.scratch-turbo-badge') !== null`, '加速徽标');
    await ctx.sleep(400);
    await ctx.capture('88-turbo-badge.png');
    ctx.note('Shift+点绿旗关加速');
    await ctx.evalJs(`(() => {
        document.querySelector('.scratch-flag')?.dispatchEvent(
            new MouseEvent('click', {bubbles: true, shiftKey: true})
        );
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.scratch-turbo-badge') === null`, '加速关闭');
}

/**
 * 状态 89：舞台选中态（信息面板禁用 + 舞台选择器高亮）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureStageSelected(ctx) {
    await resetEditor(ctx);
    ctx.note('点舞台选择器');
    await ctx.evalJs(`(() => {
        document.querySelector('.scratch-stage-selector')?.dispatchEvent(
            new MouseEvent('click', {bubbles: true})
        );
        return true;
    })()`);
    await ctx.sleep(700);
    await ctx.capture('89-stage-selected-info.png');
    ctx.note('切回 Sprite1');
    await ctx.evalJs(`(() => {
        document
            .querySelector('.scratch-sprite-list .scratch-sprite-card')
            ?.dispatchEvent(new MouseEvent('click', {bubbles: true}));
        return true;
    })()`);
    await ctx.sleep(500);
}

/**
 * 恢复默认视口并关闭触摸模拟。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function resetViewport(ctx) {
    await ctx.send('Emulation.setTouchEmulationEnabled', {enabled: false});
    await setViewport(ctx, DEFAULT_VIEWPORT);
}

/**
 * 回到作品库（编辑器内点 logo；其它页面直接导航）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 作品库就绪。
 */
async function goLibrary(ctx) {
    const hasLibrary = await ctx.evalJs(`document.querySelector('.library') !== null`);
    if (hasLibrary !== true) {
        const hasEditor = await ctx.evalJs(`document.querySelector('.editor-shell') !== null`);
        if (hasEditor === true) {
            await ctx.click('.editor-nav__logo');
        } else {
            await ctx.send('Page.navigate', {url: ctx.url});
        }
        await ctx.waitFor(
            `document.querySelector('.library') !== null`,
            '作品库',
            FIRST_PAINT_TIMEOUT_MS
        );
    }
    await ctx.sleep(500);
}

/**
 * 清掉所有 missing 标记（mock 钩子按 id 逐条恢复）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function clearMissing(ctx) {
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        for (const id of mock.projectIds()) {
            mock.setMissing(id, false);
        }
        return true;
    })()`);
}

/**
 * 确保作品库有示例作品（内存库为空时重载页面让应用重新创建）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 作品库就绪。
 */
async function ensureLibrarySample(ctx) {
    await goLibrary(ctx);
    await clearMissing(ctx);
    const hasCard = await ctx.evalJs(`document.querySelector('.project-card') !== null`);
    if (hasCard !== true) {
        await ctx.send('Page.reload', {ignoreCache: false});
        await ctx.waitFor(
            `document.querySelector('.project-card') !== null`,
            '刷新后示例作品卡片',
            FIRST_PAINT_TIMEOUT_MS
        );
        await ctx.sleep(1000);
    }
}

/**
 * 打开示例作品并等编辑器积木画布就绪。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 编辑器就绪。
 */
async function openSampleProject(ctx) {
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    ctx.note('打开示例作品（跳过目录缺失卡）');
    const opened = await ctx.evalJs(`(() => {
        const card = [...document.querySelectorAll('.project-card')]
            .find(item => !item.classList.contains('project-card--missing'));
        const button = card?.querySelector('.project-card__open');
        if (button === undefined || button === null) return false;
        button.click();
        return true;
    })()`);
    if (opened !== true) {
        throw new Error('作品库里没有可打开的卡片');
    }
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '编辑器积木画布',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(1200);
}

/**
 * 确保当前在编辑器（已在则直接返回）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 编辑器就绪。
 */
async function ensureEditor(ctx) {
    const hasCanvas = await ctx.evalJs(`document.querySelector('.block-canvas svg') !== null`);
    if (hasCanvas !== true) {
        await openSampleProject(ctx);
    }
}

/**
 * 通过变量对话框新建变量（中英两种按钮文案）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} name - 变量名。
 * @param {'zh' | 'en'} [locale='zh'] - 界面语言。. Default is `'zh'`
 * @returns {Promise<void>} 完成。
 */
async function createVariableViaDialog(ctx, name, locale = 'zh') {
    await ctx.clickText('.scratch-palette', locale === 'en' ? 'Make a Variable' : '建立一个变量');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '新建变量对话框');
    await ctx.fillInput('.dialog--prompt input[type="text"]', name);
    await ctx.click('.dialog--prompt .btn--primary');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '变量对话框关闭');
    await ctx.sleep(700);
}

/**
 * 点绿旗启动舞台脚本。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function clickGreenFlag(ctx) {
    await ctx.click('.scratch-flag');
    await ctx.sleep(300);
}

/**
 * 通过编辑器设置菜单切换语言（热切换，不刷新）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} optionLabel - 语言自称（简体中文 / English）。
 * @param {string} expectedLang - DocumentElement.lang 期望值。
 * @returns {Promise<void>} 完成。
 */
async function switchLocaleViaMenu(ctx, optionLabel, expectedLang) {
    // 按菜单身份定位设置下拉：本轮新增了「布局」下拉，取第一个会点开布局菜单。
    await ctx.click('.editor-nav__dropdown[data-nav-menu="settings"] > .editor-nav__item');
    await ctx.waitFor(`document.querySelector('.editor-nav__menu') !== null`, '设置菜单');
    await ctx.clickText('.editor-nav__menu', optionLabel);
    await ctx.waitFor(
        `document.documentElement.lang === ${JSON.stringify(expectedLang)}`,
        `语言切到 ${expectedLang}`,
        20000
    );
    await ctx.sleep(900);
}

/**
 * 通过 localStorage + 重载切语言（应用壳层状态用；会回到作品库）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} locale - 语言键（zh-cn / en）。
 * @returns {Promise<void>} 作品库就绪。
 */
async function setLocaleByReload(ctx, locale) {
    await ctx.evalJs(
        `localStorage.setItem(${JSON.stringify(LOCALE_STORAGE_KEY)}, ${JSON.stringify(locale)})`
    );
    await ctx.send('Page.reload', {ignoreCache: false});
    await ctx.waitFor(
        `document.querySelector('.library') !== null &&
         document.querySelector('.project-card') !== null`,
        `重新加载后的作品库（${locale}）`,
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(1000);
}

/**
 * 确保应用语言为指定值（不一致时重载）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} locale - 语言键。
 * @returns {Promise<void>} 完成。
 */
async function ensureLocale(ctx, locale) {
    const current = await ctx.evalJs(
        `localStorage.getItem(${JSON.stringify(LOCALE_STORAGE_KEY)}) ?? ''`
    );
    if (current !== locale) {
        await setLocaleByReload(ctx, locale);
    }
}

/**
 * 经作品库「导入」载入一个 .sb3 素材（导入成功后自动进编辑器）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} filePath - 本地绝对路径。
 * @returns {Promise<void>} 编辑器就绪。
 */
async function importFixture(ctx, filePath) {
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    ctx.note(`导入素材 ${filePath}`);
    await ctx.setFileInput('.library__import', filePath);
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '导入后的编辑器积木画布',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(1600);
}

/**
 * 打开/关闭触摸模拟（窄屏动作面板用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {boolean} enabled - 是否启用。
 * @param {{width: number; height: number}} [viewport] - 启用时视口。
 * @returns {Promise<void>} 完成。
 */
async function setTouchMode(ctx, enabled, viewport = {width: 520, height: 760}) {
    await ctx.send('Emulation.setTouchEmulationEnabled', {
        enabled,
        maxTouchPoints: enabled ? 5 : 1
    });
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: enabled ? viewport.width : DEFAULT_VIEWPORT.width,
        height: enabled ? viewport.height : DEFAULT_VIEWPORT.height,
        deviceScaleFactor: 1,
        mobile: enabled
    });
    await ctx.sleep(700);
}

/**
 * 读当前工程的 monitors 数组（mock 宿主 project_read）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<Record<string, unknown>[]>} Monitors。
 */
async function readProjectMonitors(ctx) {
    return await ctx.evalJs(`(async () => {
        const ids = window.__TESSLO_MOCK__.projectIds();
        if (ids.length === 0) return [];
        const record = await window.__TAURI_INTERNALS__.invoke('project_read', {id: ids.at(-1)});
        return Array.isArray(record.project.monitors) ? record.project.monitors : [];
    })()`);
}

/**
 * 状态 100：新建作品对话框（默认位置 + 自定义目录可选）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureNewDialogStorage(ctx) {
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    ctx.note('点作品库「新建」');
    await ctx.clickText('.library__nav', '新建');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') !== null`, '新建作品对话框');
    const labels = await ctx.textsOf('.lib-dialog__option');
    ctx.assert(labels.length === 2, `存储位置应有 2 个选项，实际 ${labels.length}`);
    const pressed = await ctx.evalJs(
        `[...document.querySelectorAll('.lib-dialog__option')].map(item => item.getAttribute('aria-pressed'))`
    );
    ctx.assert(
        pressed[0] === 'true' && pressed[1] === 'false',
        `默认应选中首项，实际 ${JSON.stringify(pressed)}`
    );
    // N 系列后 App 始终接入 pick_dir，「自定义目录」不再降级禁用。
    const customDisabled = await ctx.evalJs(
        `document.querySelectorAll('.lib-dialog__option')[1]?.disabled === true`
    );
    ctx.assert(customDisabled === false, 'pickDir 可用时「自定义目录」不应禁用');
    ctx.note('点「自定义目录」（mock 未指定目录 → 选择器取消，保持表单）');
    await ctx.click('.lib-dialog__option:nth-child(2)');
    await ctx.waitFor(
        `document.querySelector('.lib-dialog__dir-row') !== null`,
        '自定义目录选择行'
    );
    const hint = await ctx.textOf('.lib-dialog__hint');
    ctx.assert(
        hint.includes('作品文件（.tess）会保存在这个文件夹里'),
        `自定义目录提示缺失，实际「${hint}」`
    );
    const pickButton = await ctx.textOf('.lib-dialog__dir-button');
    ctx.assert(pickButton.includes('选择空文件夹'), `目录按钮文案不符：「${pickButton}」`);
    ctx.note(`存储选项：${JSON.stringify(labels)}；提示：${hint}`);
    await ctx.sleep(300);
    await ctx.capture('100-new-dialog-storage.png');
    await ctx.clickText('.lib-dialog__actions', '取消');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') === null`, '新建对话框关闭');
}

/**
 * 状态 101：加载画面（载入作品）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLoadingOpen(ctx) {
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    ctx.note('CPU 降速 8x 后点开示例作品，抓加载画面');
    await ctx.send('Emulation.setCPUThrottlingRate', {rate: 8});
    await ctx.click('.project-card__open');
    await ctx.waitFor(`document.querySelector('.loading-screen') !== null`, '加载画面', 15000);
    const title = await ctx.textOf('.loading-screen__title');
    ctx.assert(title.includes('载入作品'), `加载标题应为「载入作品」，实际「${title}」`);
    await ctx.capture('101-loading-open.png');
    await ctx.send('Emulation.setCPUThrottlingRate', {rate: 1});
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '加载完成后的编辑器',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(800);
}

/**
 * 状态 102：加载画面（新建作品）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLoadingCreating(ctx) {
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    await ctx.clickText('.library__nav', '新建');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') !== null`, '新建作品对话框');
    await ctx.fillInput('.lib-dialog__input', '加载画面样张');
    await ctx.send('Emulation.setCPUThrottlingRate', {rate: 8});
    await ctx.click('.lib-dialog__actions .btn--primary');
    await ctx.waitFor(`document.querySelector('.loading-screen') !== null`, '加载画面', 15000);
    const title = await ctx.textOf('.loading-screen__title');
    ctx.assert(title.includes('新建作品'), `加载标题应为「新建作品」，实际「${title}」`);
    await ctx.capture('102-loading-creating.png');
    await ctx.send('Emulation.setCPUThrottlingRate', {rate: 1});
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '新建完成后的编辑器',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(800);
    await ctx.evalJs(`document.querySelector('.editor-nav__logo')?.click()`);
    await ctx.waitFor(`document.querySelector('.project-card') !== null`, '回到作品库');
}

/**
 * 状态 103：导出成功 Toast（库卡片导出 .tess）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureExportToast(ctx) {
    await openSampleProject(ctx);
    ctx.note('导航条「导出项目」→ 首个格式项（.tess）');
    await ctx.clickText('.editor-nav__actions', '导出项目');
    await ctx.waitFor(`document.querySelector('.export-dialog__options') !== null`, '导出对话框');
    await ctx.click('.export-dialog__option');
    await ctx.waitFor(`document.querySelector('.toast-host') !== null`, '导出成功 Toast', 20000);
    const message = await ctx.textOf('.toast-host');
    ctx.assert(message.includes('已导出'), `Toast 应含「已导出」，实际「${message}」`);
    ctx.assert(message.includes('.tess'), `Toast 应含 .tess，实际「${message}」`);
    ctx.note(`Toast：${message}`);
    await ctx.capture('103-export-toast.png');
    await ctx.waitFor(`document.querySelector('.toast-host') === null`, 'Toast 消失', 6000);
}

/**
 * 状态 104：导出失败弹层（mock 导出 begin 阶段抛错）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureExportFailure(ctx) {
    await openSampleProject(ctx);
    ctx.note('setExportFailure(begin) 后导出 .tess');
    await ctx.evalJs(`window.__TESSLO_MOCK__.setExportFailure('begin')`);
    await ctx.clickText('.editor-nav__actions', '导出项目');
    await ctx.waitFor(`document.querySelector('.export-dialog__options') !== null`, '导出对话框');
    await ctx.click('.export-dialog__option');
    await ctx.waitFor(
        `document.querySelector('.dialog-overlay--alert .alert-dialog__message') !== null`,
        '导出失败弹层',
        20000
    );
    const title = await ctx.textOf('.dialog-overlay--alert .dialog__title');
    const message = await ctx.textOf('.dialog-overlay--alert .alert-dialog__message');
    ctx.assert(message.length > 0, '导出失败弹层缺少文案');
    ctx.note(`失败弹层：${title} / ${message}`);
    await ctx.capture('104-export-failure.png');
    await ctx.click('.dialog-overlay--alert .btn--primary');
    await ctx.waitFor(`document.querySelector('.dialog-overlay--alert') === null`, '弹层关闭');
}

/**
 * 状态 105：dev 服务器导出 HTML 的明确报错。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureExportHtmlDevError(ctx) {
    await openSampleProject(ctx);
    ctx.note('导出对话框选 .html（dev 无内联模板）');
    await ctx.clickText('.editor-nav__actions', '导出项目');
    await ctx.waitFor(`document.querySelector('.export-dialog__options') !== null`, '导出对话框');
    await ctx.evalJs(`(() => {
        const option = [...document.querySelectorAll('.export-dialog__option')]
            .find(item => (item.textContent || '').includes('HTML') ||
                (item.textContent || '').includes('.html'));
        if (option === undefined) return false;
        option.click();
        return true;
    })()`);
    await ctx.waitFor(
        `document.querySelector('.dialog-overlay--alert .alert-dialog__message') !== null`,
        'HTML 导出报错弹层',
        20000
    );
    const message = await ctx.textOf('.dialog-overlay--alert .alert-dialog__message');
    ctx.assert(message.includes('构建版'), `报错应提示构建版，实际「${message}」`);
    await ctx.capture('105-export-html-dev-error.png');
    await ctx.click('.dialog-overlay--alert .btn--primary');
    await ctx.waitFor(`document.querySelector('.dialog-overlay--alert') === null`, '弹层关闭');
}

/**
 * 状态 106：作品库目录缺失卡。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLibraryMissingCard(ctx) {
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    ctx.note('把首个作品置为 missing 并刷新作品库');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        mock.setMissing(mock.projectIds()[0], true);
        document.querySelector('.library__brand').click();
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.project-card--missing') !== null`, '目录缺失卡');
    const meta = await ctx.textOf('.project-card--missing .project-card__time');
    ctx.assert(meta.includes('目录缺失'), `缺失卡 meta 应含「目录缺失」，实际「${meta}」`);
    const opacity = await ctx.styleOf('.project-card--missing', 'opacity');
    ctx.note(`缺失卡 meta「${meta}」；opacity ${opacity}`);
    await ctx.capture('106-library-missing-card.png');
    await clearMissing(ctx);
    await ctx.evalJs(`document.querySelector('.library__brand').click()`);
    await ctx.waitFor(
        `document.querySelector('.project-card--missing') === null`,
        '缺失标记清除后的作品库'
    );
    await ctx.sleep(400);
}

/**
 * 状态 107：缺失卡重新关联（pickDir 可用，走真实目录选择器返回值）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureRelinkMissingCard(ctx) {
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        mock.setMissing(mock.projectIds()[0], true);
        mock.setPickDir('/mock/relinked/project');
        document.querySelector('.library__brand').click();
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.project-card--missing') !== null`, '目录缺失卡');
    const metaBefore = await ctx.textOf('.project-card--missing .project-card__time');
    ctx.assert(metaBefore.includes('目录缺失'), `缺失卡应显示「目录缺失」，实际「${metaBefore}」`);
    ctx.note('点缺失卡（mock pick_dir 返回 /mock/relinked/project）');
    await ctx.click('.project-card--missing .project-card__open');
    await ctx.waitFor(
        `document.querySelector('.project-card--missing') === null`,
        '重新关联后的作品卡'
    );
    await ctx.sleep(600);
    const alertCount = await ctx.evalJs(
        `document.querySelectorAll('.dialog-overlay--alert').length`
    );
    ctx.assert(alertCount === 0, `重新关联成功不应弹提示，实际 ${alertCount} 个`);
    const metaAfter = await ctx.textOf('.project-card .project-card__time');
    ctx.assert(!metaAfter.includes('目录缺失'), `关联后仍显示缺失：${metaAfter}`);
    const location = await ctx.textOf('.project-card__location');
    ctx.note(`关联后 meta「${metaAfter}」；位置「${location}」`);
    await ctx.capture('107-relink-missing-card.png');
    await clearMissing(ctx);
    await ctx.click('.library__brand');
    await ctx.waitFor(
        `document.querySelector('.project-card--missing') === null`,
        '缺失标记清除后的作品库'
    );
    await ctx.sleep(400);
}

/**
 * 状态 108：造型页新建弹层展开。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureAddPopupCostume(ctx) {
    await ensureEditor(ctx);
    await enterPaintEditor(ctx);
    ctx.note('点造型列表左下主钮展开新建弹层');
    await ctx.click('.asset-selector__add-main');
    await ctx.waitFor(
        `document.querySelector('.asset-selector__add-menu') !== null`,
        '造型新建弹层'
    );
    const labels = await ctx.textsOf('.asset-selector__add-item__label');
    ctx.assert(labels.length === 4, `弹层应有 4 项，实际 ${labels.length}`);
    ctx.assert(labels[0].includes('上传造型'), `首项应为上传造型，实际 ${labels[0]}`);
    ctx.note(`造型弹层：${JSON.stringify(labels)}`);
    await ctx.sleep(300);
    await ctx.capture('108-add-popup-costume.png');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(`document.querySelector('.asset-selector__add-menu') === null`, '弹层关闭');
}

/**
 * 状态 109：背景页新建弹层展开（舞台目标）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureAddPopupBackdrop(ctx) {
    await ensureEditor(ctx);
    await enterPaintEditor(ctx);
    ctx.note('切到舞台目标（背景）');
    await ctx.evalJs(`document.querySelector('.scratch-stage-selector')
        ?.dispatchEvent(new MouseEvent('click', {bubbles: true}))`);
    await ctx.sleep(1200);
    await ctx.waitFor(
        `[...document.querySelectorAll('.paint-header__label')]
            .some(item => item.textContent.includes('背景'))`,
        '背景画板'
    );
    await ctx.click('.asset-selector__add-main');
    await ctx.waitFor(
        `document.querySelector('.asset-selector__add-menu') !== null`,
        '背景新建弹层'
    );
    const labels = await ctx.textsOf('.asset-selector__add-item__label');
    ctx.assert(labels[0].includes('上传背景'), `首项应为上传背景，实际 ${labels[0]}`);
    await ctx.capture('109-add-popup-backdrop.png');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.sleep(300);
    await ctx.evalJs(`document.querySelector('.scratch-sprite-list .scratch-sprite-card')
        ?.dispatchEvent(new MouseEvent('click', {bubbles: true}))`);
    await ctx.sleep(600);
}

/**
 * 状态 110：声音页新建弹层展开。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureAddPopupSound(ctx) {
    await ensureEditor(ctx);
    await enterSoundEditor(ctx);
    ctx.note('点声音列表左下主钮展开新建弹层');
    await ctx.click('.asset-selector__add-main');
    await ctx.waitFor(
        `document.querySelector('.asset-selector__add-menu') !== null`,
        '声音新建弹层'
    );
    const labels = await ctx.textsOf('.asset-selector__add-item__label');
    ctx.assert(labels.length === 4, `声音弹层应有 4 项，实际 ${labels.length}`);
    ctx.assert(
        labels.some(item => item.includes('录制')),
        `弹层应含「录制」，实际 ${JSON.stringify(labels)}`
    );
    ctx.note(`声音弹层：${JSON.stringify(labels)}`);
    await ctx.capture('110-add-popup-sound.png');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(`document.querySelector('.asset-selector__add-menu') === null`, '弹层关闭');
    ctx.note('切回代码页');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(500);
}

/**
 * 状态 111：位图↔矢量转换确认弹层（按当前模式决定方向）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintConvertConfirm(ctx) {
    await ensureEditor(ctx);
    await enterPaintEditor(ctx);
    const actionLabel = await ctx.textOf('.paint-bitmap-button__text');
    ctx.assert(actionLabel !== '', '找不到画板转换按钮');
    ctx.note(`点画布右下「${actionLabel.trim()}」`);
    await ctx.click('.paint-bitmap-button');
    await ctx.waitFor(
        `document.querySelector('.dialog-overlay--alert .dialog__title') !== null`,
        '转换确认弹层'
    );
    const title = await ctx.textOf('.dialog-overlay--alert .dialog__title');
    const message = await ctx.textOf('.dialog-overlay--alert .alert-dialog__message');
    ctx.assert(
        title === actionLabel.trim(),
        `转换标题应为「${actionLabel.trim()}」，实际「${title}」`
    );
    const keyword = actionLabel.includes('位图') ? '栅格化' : '嵌入';
    ctx.assert(message.includes(keyword), `转换说明应含「${keyword}」，实际「${message}」`);
    await ctx.capture('111-paint-convert-confirm.png');
    await ctx.clickText('.dialog-overlay--alert', '取消');
    await ctx.waitFor(`document.querySelector('.dialog-overlay--alert') === null`, '弹层关闭');
}

/**
 * 状态 112：画板白底（对照真机 27/30）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintWhite(ctx) {
    await ensureEditor(ctx);
    await enterPaintEditor(ctx);
    const rootBg = await ctx.styleOf('.paint-editor-root', 'backgroundColor');
    const radius = await ctx.styleOf('.paint-editor-root', 'borderTopRightRadius');
    const canvasBg = await ctx.styleOf('.paint-canvas-container', 'backgroundColor');
    ctx.assert(rootBg === 'rgb(255, 255, 255)', `画板根应为白底，实际 ${rootBg}`);
    ctx.assert(canvasBg === 'rgb(255, 255, 255)', `画布容器应为白底，实际 ${canvasBg}`);
    ctx.assert(parseFloat(radius) > 0, `画板右侧应有圆角，实际 ${radius}`);
    ctx.note(`画板白底 ${rootBg}；右圆角 ${radius}`);
    await ctx.capture('112-paint-white.png');
}

/**
 * 状态 113：问答输入条（导入 ask 素材后点绿旗）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureAskBar(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await importFixture(ctx, ASK_SB3);
    ctx.note('点绿旗触发「询问并等待」');
    await clickGreenFlag(ctx);
    await ctx.waitFor(`document.querySelector('.question-bar') !== null`, '问答输入条', 15000);
    const label = await ctx.textOf('.question-bar__label');
    ctx.assert(label.length > 0, '问答条缺少问题文本');
    const focused = await ctx.evalJs(
        `document.activeElement === document.querySelector('.question-bar__input input')`
    );
    ctx.assert(focused === true, '问答输入框应自动聚焦');
    ctx.note(`问题：${label}`);
    await ctx.capture('113-ask-bar.png');
    await ctx.fillInput('.question-bar__input input', '小测');
    await ctx.click('.question-bar__submit');
    await ctx.waitFor(`document.querySelector('.question-bar') === null`, '问答条关闭');
}

/**
 * 状态 114：监视器右键菜单文案（正常显示/大字显示/滑杆/隐藏）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureMonitorMenuNames(ctx) {
    await ensureEditor(ctx);
    await resetViewport(ctx);
    await createVariableViaDialog(ctx, '读数');
    await checkPaletteMonitor(ctx, '读数');
    await openVariableMonitorMenu(ctx, '读数');
    const items = await ctx.textsOf('.scratch-monitor-menu .menu__item');
    ctx.assert(
        JSON.stringify(items) === JSON.stringify(['正常显示', '大字显示', '滑杆', '隐藏']),
        `菜单项不符，实际 ${JSON.stringify(items)}`
    );
    ctx.note(`监视器菜单：${JSON.stringify(items)}`);
    await ctx.capture('114-monitor-menu-names.png');
    await ctx.clickText('.scratch-monitor-menu', '正常显示');
    await ctx.sleep(300);
    await checkPaletteMonitorOff(ctx, '读数');
}

/**
 * 状态 115：造型删除气泡（锚点与文案）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureDeleteBubbleCostume(ctx) {
    await ensureEditor(ctx);
    await enterPaintEditor(ctx);
    ctx.note('点造型卡删除钮');
    await ctx.click('.asset-selector__delete');
    await ctx.waitFor(`document.querySelector('.delete-confirm') !== null`, '造型删除气泡');
    const title = await ctx.textOf('.delete-confirm__title');
    const message = await ctx.textOf('.delete-confirm__message');
    ctx.assert(title === '确认删除', `气泡标题应为「确认删除」，实际「${title}」`);
    ctx.assert(message.includes('造型'), `气泡正文应提到造型，实际「${message}」`);
    const distance = await measureDeleteArrow(ctx);
    ctx.assert(distance <= 24, `箭头尖与删除钮中心距离应 ≤24px，实际 ${distance}`);
    ctx.note(`气泡「${title} / ${message}」；箭头距离 ${distance.toFixed(1)}px`);
    await ctx.capture('115-delete-bubble-costume.png');
    await ctx.evalJs(`[...document.querySelectorAll('.delete-confirm__button')].at(-1)?.click()`);
    await ctx.waitFor(`document.querySelector('.delete-confirm') === null`, '气泡关闭');
}

/**
 * 量删除气泡箭头尖到锚点（删除钮中心）的水平距离。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<number>} 距离（px）。
 */
async function measureDeleteArrow(ctx) {
    return await ctx.evalJs(`(() => {
        const bubble = document.querySelector('.delete-confirm');
        const arrow = document.querySelector('.delete-confirm__arrow');
        const anchor = document.querySelector('.asset-selector__delete');
        if (bubble === null || arrow === null || anchor === null) return 999;
        const arrowBox = arrow.getBoundingClientRect();
        const anchorBox = anchor.getBoundingClientRect();
        const tipX = bubble.classList.contains('delete-confirm--left')
            ? arrowBox.left
            : arrowBox.right;
        return Math.abs(tipX - (anchorBox.left + anchorBox.width / 2));
    })()`);
}

/**
 * 状态 116：声音删除气泡（无 alert-dialog 残留）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureDeleteBubbleSound(ctx) {
    await ensureEditor(ctx);
    await enterSoundEditor(ctx);
    ctx.note('新拷贝出一个声音后点删除钮');
    await ctx.clickText('.scratch-sound-editor', '新拷贝');
    await ctx.waitFor(
        `document.querySelectorAll('.asset-selector__card').length >= 2`,
        '第二个声音'
    );
    await ctx.sleep(900);
    await ctx.click('.asset-selector__delete');
    await ctx.waitFor(`document.querySelector('.delete-confirm') !== null`, '声音删除气泡');
    const message = await ctx.textOf('.delete-confirm__message');
    ctx.assert(message.includes('声音'), `气泡正文应提到声音，实际「${message}」`);
    const alertCount = await ctx.evalJs(
        `document.querySelectorAll('.alert-dialog__message').length`
    );
    ctx.assert(alertCount === 0, `声音删除不应出现 AlertDialog，实际 ${alertCount}`);
    const distance = await measureDeleteArrow(ctx);
    ctx.assert(distance <= 24, `箭头尖与删除钮中心距离应 ≤24px，实际 ${distance}`);
    await ctx.capture('116-delete-bubble-sound.png');
    await ctx.evalJs(`[...document.querySelectorAll('.delete-confirm__button')].at(-1)?.click()`);
    await ctx.waitFor(`document.querySelector('.delete-confirm') === null`, '气泡关闭');
    await ctx.clickText('.scratch-tabs', '代码');
    await ctx.sleep(500);
}

/**
 * 状态 117：角度槽三字符（-105）提交后仍是角度槽。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureAngleFieldWidth(ctx) {
    await ensureEditor(ctx);
    await resetViewport(ctx);
    await ensurePaletteBlock(ctx, 'motion', '面向');
    await clickCanvasSlot(ctx, {text: '90'});
    await ctx.waitFor(`document.querySelector('.field-angle') !== null`, '角度拨盘');
    ctx.note('输入 -105 并回车提交');
    await ctx.fillInput('.field-angle__input', '-105', true);
    await ctx.waitFor(`document.querySelector('.field-angle') === null`, '角度面板关闭');
    await ctx.sleep(500);
    await clickCanvasSlot(ctx, {text: '-105'});
    await ctx.waitFor(`document.querySelector('.field-angle') !== null`, '再次打开角度拨盘');
    const width = (await ctx.rect('.field-angle')).width;
    ctx.note(`角度槽重新打开，面板宽 ${width.toFixed(1)}px`);
    await ctx.capture('117-angle-field-width.png');
    await dismissPopovers(ctx);
}

/**
 * 状态 118：工作区点阵随平移（放大后横向滚动 142px）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureWorkspaceGridPanned(ctx) {
    await ensureEditor(ctx);
    // 窄视口 + 放到最大，保证单块脚本也横向溢出可平移。
    await setViewport(ctx, {width: 520, height: 760});
    await ensurePaletteBlock(ctx, 'motion', '移动');
    ctx.note('放大到上限后读取点阵背景位移');
    for (let step = 0; step < 12; step += 1) {
        await ctx.evalJs(`document.querySelector('.block-canvas__zoom-btn')?.click()`);
        await ctx.sleep(120);
    }
    await ctx.sleep(500);
    const scrollable = await ctx.evalJs(`(() => {
        const viewport = document.querySelector('.block-canvas__viewport');
        return viewport === null ? false : viewport.scrollWidth > viewport.clientWidth;
    })()`);
    ctx.assert(scrollable === true, '放大后工作区不可横向滚动，无法验证点阵平移');
    const before = await ctx.styleOf('.block-canvas', 'backgroundPosition');
    ctx.note('工作区横向平移 142px');
    await ctx.evalJs(`(() => {
        const viewport = document.querySelector('.block-canvas__viewport');
        if (viewport === null) return false;
        viewport.scrollLeft += 142;
        viewport.dispatchEvent(new Event('scroll', {bubbles: true}));
        return true;
    })()`);
    await ctx.sleep(600);
    const after = await ctx.styleOf('.block-canvas', 'backgroundPosition');
    ctx.assert(before !== after, `点阵背景应随平移变化，前后均为 ${before}`);
    ctx.note(`点阵位移 ${before} → ${after}`);
    await ctx.capture('118-workspace-grid-panned.png');
}

/**
 * 状态 119：响应式 520（隐藏作品名）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureResponsive520(ctx) {
    await ensureEditor(ctx);
    await setViewport(ctx, {width: 520, height: 800});
    const display = await ctx.styleOf('.editor-nav__title', 'display');
    ctx.assert(display === 'none', `520 下作品名应隐藏，实际 display=${display}`);
    const overflow = await ctx.evalJs(`document.documentElement.scrollWidth`);
    ctx.assert(overflow <= 521, `520 下不应横向溢出，实际 scrollWidth=${overflow}`);
    await ctx.capture('119-responsive-520.png');
}

/**
 * 状态 120：响应式 640（对话框按钮竖排铺满）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureResponsive640(ctx) {
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    await setViewport(ctx, {width: 640, height: 800});
    await ctx.clickText('.library__nav', '新建');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') !== null`, '新建作品对话框');
    const direction = await ctx.styleOf('.lib-dialog__actions', 'flexDirection');
    ctx.assert(direction.startsWith('column'), `640 下对话框按钮应竖排，实际 ${direction}`);
    const widths = await ctx.evalJs(`[...document.querySelectorAll('.lib-dialog__actions .btn')]
        .map(item => item.getBoundingClientRect().width)`);
    const actions = await ctx.rect('.lib-dialog__actions');
    const padding = await ctx.evalJs(`(() => {
        const style = getComputedStyle(document.querySelector('.lib-dialog__actions'));
        return (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    })()`);
    const expected = actions.width - padding;
    ctx.assert(
        widths.every(width => Math.abs(width - expected) <= 2),
        `按钮应铺满内容区，实际 ${JSON.stringify(widths)} / 期望 ${expected}`
    );
    await ctx.capture('120-responsive-640.png');
    await ctx.clickText('.lib-dialog__actions', '取消');
    await resetViewport(ctx);
}

/**
 * 状态 121：响应式 720（顶栏收紧）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureResponsive720(ctx) {
    await ensureEditor(ctx);
    await setViewport(ctx, {width: 720, height: 800});
    const maxWidth = await ctx.styleOf('.editor-nav__title', 'maxWidth');
    const font = await ctx.styleOf('.editor-nav__item', 'fontSize');
    ctx.assert(maxWidth !== 'none', `720 下作品名应有 max-width，实际 ${maxWidth}`);
    ctx.assert(font === '12px', `720 下顶栏按钮字号应为 12px，实际 ${font}`);
    await ctx.capture('121-responsive-720.png');
}

/**
 * 状态 122：响应式 1024（顶栏下拉文字规则；当前 DOM 无 .editor-nav__label）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureResponsive1024(ctx) {
    await ensureEditor(ctx);
    await setViewport(ctx, {width: 1024, height: 800});
    const labelCount = await ctx.evalJs(`document.querySelectorAll('.editor-nav__label').length`);
    const settingsText = await ctx.textOf(
        '.editor-nav__dropdown[data-nav-menu="settings"] > .editor-nav__item'
    );
    const overflow = await ctx.evalJs(`document.documentElement.scrollWidth`);
    ctx.assert(overflow <= 1025, `1024 下不应横向溢出，实际 ${overflow}`);
    ctx.note(`1024：.editor-nav__label 数 ${labelCount}；设置按钮文本「${settingsText}」`);
    await ctx.capture('122-responsive-1024.png');
}

/**
 * 状态 123：导出播放器的监视器与问答条（player.html + 注入数据块）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePlayerMonitorsQuestion(ctx) {
    await resetViewport(ctx);
    const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2">' +
        '<rect width="2" height="2" fill="#ffffff"/></svg>';
    const svgUri = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    const seed = {
        meta: {name: '播放器样张', projectId: 'player-seed'},
        project: {
            targets: [
                {
                    isStage: true,
                    name: 'Stage',
                    variables: {'seed-var': ['得分', 0]},
                    lists: {},
                    broadcasts: {},
                    blocks: {},
                    comments: {},
                    currentCostume: 0,
                    costumes: [
                        {
                            assetId: 'stage',
                            name: 'backdrop1',
                            md5ext: 'stage.svg',
                            dataFormat: 'svg',
                            rotationCenterX: 1,
                            rotationCenterY: 1
                        }
                    ],
                    sounds: [],
                    volume: 100,
                    layerOrder: 0,
                    tempo: 60,
                    videoTransparency: 50,
                    videoState: 'off',
                    textToSpeechLanguage: null
                },
                {
                    isStage: false,
                    name: 'Sprite1',
                    variables: {},
                    lists: {},
                    broadcasts: {},
                    blocks: {
                        hat: {
                            opcode: 'event_whenflagclicked',
                            next: 'ask',
                            parent: null,
                            inputs: {},
                            fields: {},
                            shadow: false,
                            topLevel: true,
                            x: 0,
                            y: 0
                        },
                        ask: {
                            opcode: 'sensing_askandwait',
                            next: null,
                            parent: 'hat',
                            inputs: {QUESTION: [1, [10, '你叫什么名字？']]},
                            fields: {},
                            shadow: false,
                            topLevel: false
                        }
                    },
                    comments: {},
                    currentCostume: 0,
                    costumes: [
                        {
                            assetId: 'sprite',
                            name: 'costume1',
                            bitmapResolution: 1,
                            md5ext: 'sprite.svg',
                            dataFormat: 'svg',
                            rotationCenterX: 1,
                            rotationCenterY: 1
                        }
                    ],
                    sounds: [],
                    volume: 100,
                    layerOrder: 1,
                    visible: true,
                    x: 0,
                    y: 0,
                    size: 100,
                    direction: 90,
                    draggable: false,
                    rotationStyle: 'all around'
                }
            ],
            monitors: [
                {
                    id: 'seed-var',
                    mode: 'default',
                    visible: true,
                    x: 5,
                    y: 5,
                    variable: '得分',
                    spriteName: null
                }
            ],
            extensions: [],
            meta: {semver: '3.0.0'},
            assets: {'stage.svg': svgUri, 'sprite.svg': svgUri}
        },
        assets: {'stage.svg': svgUri, 'sprite.svg': svgUri}
    };
    // 模板数据块在 dev 服务器是占位注释；在模块脚本执行前拦截 JSON.parse，
    // 把它换成最小工程数据（MutationObserver 在 deferred module 之后可能太晚）。
    const source = `(() => {
        const seed = ${JSON.stringify(seed)};
        const originalParse = JSON.parse;
        JSON.parse = function (text, reviver) {
            if (typeof text === 'string' && text.includes('__TESSLO_PLAYER_DATA__')) {
                return seed;
            }
            return originalParse.call(this, text, reviver);
        };
        const apply = () => {
            const element = document.getElementById('tesslo-player-data');
            if (element !== null && element.dataset.seeded !== '1') {
                element.textContent = JSON.stringify(seed);
                element.dataset.seeded = '1';
            }
        };
        const observer = new MutationObserver(apply);
        observer.observe(document.documentElement, {childList: true, subtree: true});
        apply();
    })();`;
    ctx.note('给 player.html 注入最小工程数据块');
    const {identifier} = await ctx.send('Page.addScriptToEvaluateOnNewDocument', {source});
    const playerUrl = new URL('player.html', ctx.url).href;
    await ctx.send('Page.navigate', {url: playerUrl});
    try {
        await ctx.waitFor(`document.querySelector('.player-shell') !== null`, '播放器外壳', 120000);
        await ctx.waitFor(
            `document.querySelectorAll('.player-monitors .scratch-monitor').length >= 1`,
            '播放器监视器',
            30000
        );
        ctx.note('点播放器绿旗');
        await ctx.click('.player-button--flag');
        await ctx.waitFor(
            `document.querySelector('.question-bar') !== null`,
            '播放器问答条',
            15000
        );
        const label = await ctx.textOf('.question-bar__label');
        ctx.assert(label.length > 0, '播放器问答条缺少问题文本');
        ctx.note(`播放器问题：${label}`);
        await ctx.capture('123-player-monitors-question.png');
    } finally {
        await ctx.send('Page.removeScriptToEvaluateOnNewDocument', {identifier});
        await ctx.send('Page.navigate', {url: ctx.url});
        await ctx.waitFor(`document.querySelector('.library') !== null`, '回到作品库', 60000);
        await ctx.sleep(1000);
    }
}

/**
 * 状态 124：作品库英文态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLibraryLocaleEn(ctx) {
    await resetViewport(ctx);
    await setLocaleByReload(ctx, LOCALE_EN);
    const actions = await ctx.textsOf('.library__action');
    ctx.assert(
        actions.includes('Import') && actions.includes('About'),
        `英文导航不符：${JSON.stringify(actions)}`
    );
    ctx.assert(
        actions.some(item => item.includes('New')),
        `缺少英文 New：${JSON.stringify(actions)}`
    );
    ctx.note(`英文作品库动作：${JSON.stringify(actions)}`);
    await ctx.capture('124-library-locale-en.png');
}

/**
 * 状态 125：新建作品对话框英文态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureNewProjectDialogEn(ctx) {
    await ensureLocale(ctx, LOCALE_EN);
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    await ctx.clickText('.library__nav', 'New');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') !== null`, '英文新建对话框');
    const title = await ctx.textOf('.lib-dialog__title');
    const options = await ctx.textsOf('.lib-dialog__option');
    ctx.assert(title === 'New Project', `标题应为 New Project，实际「${title}」`);
    ctx.assert(options[0].includes('Default location'), `首项英文不符：${options[0]}`);
    ctx.note(`英文新建：${title} / ${JSON.stringify(options)}`);
    await ctx.capture('125-new-project-dialog-en.png');
    await ctx.clickText('.lib-dialog__actions', 'Cancel');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') === null`, '对话框关闭');
}

/**
 * 状态 126：删除作品对话框英文态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureDeleteDialogEn(ctx) {
    await ensureLocale(ctx, LOCALE_EN);
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    ctx.note('卡片「More」→ Delete');
    await ctx.evalJs(`(() => {
        const card = document.querySelector('.project-card');
        const more = [...card.querySelectorAll('.project-card__tool')]
            .find(item => (item.textContent || '').includes('More'));
        more?.click();
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.project-card__menu') !== null`, '卡片菜单');
    await ctx.clickText('.project-card__menu', 'Delete');
    await ctx.waitFor(`document.querySelector('.dialog-overlay') !== null`, '删除作品对话框');
    const title = await ctx.textOf('.lib-dialog__title');
    ctx.assert(title === 'Delete Project', `标题应为 Delete Project，实际「${title}」`);
    await ctx.capture('126-delete-dialog-en.png');
    await ctx.clickText('.lib-dialog__actions', 'Cancel');
    await ctx.waitFor(`document.querySelector('.dialog-overlay') === null`, '对话框关闭');
}

/**
 * 状态 127：导出对话框英文态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureExportDialogEn(ctx) {
    await ensureLocale(ctx, LOCALE_EN);
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    ctx.note('卡片「Export Project」直开导出对话框');
    await ctx.evalJs(`(() => {
        const button = [...document.querySelectorAll('.project-card__tool')]
            .find(item => (item.textContent || '').includes('Export'));
        button?.click();
        return true;
    })()`);
    await ctx.waitFor(
        `document.querySelector('.export-dialog__options') !== null`,
        '英文导出对话框'
    );
    const title = await ctx.textOf('.lib-dialog__title');
    ctx.assert(title.startsWith('Export'), `英文标题应以 Export 开头，实际「${title}」`);
    const options = await ctx.textsOf('.export-dialog__option-name');
    ctx.assert(options.length === 3, `英文导出应有 3 项，实际 ${options.length}`);
    ctx.note(`英文导出：${title} / ${JSON.stringify(options)}`);
    await ctx.capture('127-export-dialog-en.png');
    await ctx.clickText('.lib-dialog__actions', 'Cancel');
    await ctx.waitFor(`document.querySelector('.export-dialog__options') === null`, '对话框关闭');
}

/**
 * 状态 128：关于弹层英文态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureAboutDialogEn(ctx) {
    await ensureLocale(ctx, LOCALE_EN);
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    await ctx.clickText('.library__nav', 'About');
    await ctx.waitFor(`document.querySelector('.about-dialog') !== null`, '英文关于弹层');
    const title = await ctx.textOf('.dialog-overlay .dialog__title');
    ctx.assert(title === 'About Tesslo', `标题应为 About Tesslo，实际「${title}」`);
    await ctx.capture('128-about-dialog-en.png');
    await ctx.click('.dialog-overlay .dialog__close');
    await ctx.waitFor(`document.querySelector('.about-dialog') === null`, '弹层关闭');
}

/**
 * 状态 129：保存失败告警条英文态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureSaveFailedAlertEn(ctx) {
    await ensureLocale(ctx, LOCALE_EN);
    await openSampleProject(ctx);
    ctx.note('setSaveFailure() 后点 Save Project');
    await ctx.evalJs(`window.__TESSLO_MOCK__.setSaveFailure()`);
    await ctx.clickText('.editor-nav__actions', 'Save Project');
    await ctx.waitFor(`document.querySelector('.alert-bar--save-failed') !== null`, '英文告警条');
    const message = await ctx.textOf('.alert-bar__message');
    const action = await ctx.textOf('.alert-bar__action');
    ctx.assert(message.includes('could not save'), `英文告警文案不符：${message}`);
    ctx.assert(action === 'Try Again', `英文按钮应为 Try Again，实际「${action}」`);
    await ctx.capture('129-save-failed-alert-en.png');
    await ctx.clickText('.alert-bar--save-failed', 'Try Again');
    await ctx.waitFor(`document.querySelector('.alert-bar--save-failed') === null`, '告警条收起');
}

/**
 * 状态 130：加载画面英文态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLoadingScreenEn(ctx) {
    await ensureLocale(ctx, LOCALE_EN);
    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    await ctx.send('Emulation.setCPUThrottlingRate', {rate: 8});
    await ctx.click('.project-card__open');
    await ctx.waitFor(`document.querySelector('.loading-screen') !== null`, '英文加载画面', 15000);
    const title = await ctx.textOf('.loading-screen__title');
    ctx.assert(title.includes('Loading'), `英文加载标题不符：${title}`);
    await ctx.capture('130-loading-screen-en.png');
    await ctx.send('Emulation.setCPUThrottlingRate', {rate: 1});
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '加载完成',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(700);
    await ctx.click('.editor-nav__logo');
    await ctx.waitFor(`document.querySelector('.project-card') !== null`, '作品库');
}

/**
 * 状态 131：作品库中文回归。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLibraryZhRegression(ctx) {
    await resetViewport(ctx);
    await setLocaleByReload(ctx, LOCALE_ZH);
    const actions = await ctx.textsOf('.library__action');
    ctx.assert(
        actions.includes('导入') && actions.includes('关于'),
        `中文导航不符：${JSON.stringify(actions)}`
    );
    await ctx.capture('131-library-zh-regression.png');
}

/**
 * 状态 132：编辑器中文全貌。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorZhBase(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await openSampleProject(ctx);
    const tabs = await ctx.textsOf('.scratch-tab');
    ctx.assert(
        tabs.some(item => item.includes('代码')),
        `中文页签缺失：${JSON.stringify(tabs)}`
    );
    await ctx.capture('132-editor-zh-base.png');
}

/**
 * 状态 133：编辑器中文调色板。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorZhPalette(ctx) {
    await ensureEditor(ctx);
    await ctx.clickText('.scratch-categories', '运动');
    await ctx.waitFor(
        `document.querySelector('.scratch-palette__group[data-group="motion"]') !== null`,
        '中文运动分类'
    );
    const texts = await ctx.textsOf('.scratch-palette__group[data-group="motion"] .scratch-block');
    ctx.assert(
        texts.some(item => item.includes('移动') && item.includes('步')),
        `缺少中文移动积木`
    );
    ctx.note(`中文调色板首屏 ${texts.length} 块`);
    await ctx.capture('133-editor-zh-palette.png');
}

/**
 * 状态 134：中文角色删除确认气泡。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorZhDeletePrompt(ctx) {
    await ensureEditor(ctx);
    await resetViewport(ctx);
    ctx.note('右键角色 → 删除');
    await ctx.rightClick('.scratch-sprite-list li:nth-child(1) .scratch-sprite-card');
    await ctx.waitFor(`document.querySelector('.scratch-context-menu.menu') !== null`, '角色菜单');
    await ctx.clickText('.scratch-context-menu', '删除');
    await ctx.waitFor(`document.querySelector('.delete-confirm') !== null`, '删除气泡');
    const title = await ctx.textOf('.delete-confirm__title');
    const message = await ctx.textOf('.delete-confirm__message');
    ctx.assert(title === '确认删除', `中文标题应为「确认删除」，实际「${title}」`);
    ctx.assert(message.includes('确定要删除这个角色吗'), `中文正文不符：${message}`);
    await ctx.capture('134-editor-zh-delete-prompt.png');
    await ctx.evalJs(`[...document.querySelectorAll('.delete-confirm__button')].at(-1)?.click()`);
    await ctx.waitFor(`document.querySelector('.delete-confirm') === null`, '气泡关闭');
}

/**
 * 状态 135：中文监视器菜单。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorZhMonitorMenu(ctx) {
    await ensureEditor(ctx);
    await createVariableViaDialog(ctx, '测读');
    await checkPaletteMonitor(ctx, '测读');
    await openVariableMonitorMenu(ctx, '测读');
    const items = await ctx.textsOf('.scratch-monitor-menu .menu__item');
    ctx.assert(
        JSON.stringify(items) === JSON.stringify(['正常显示', '大字显示', '滑杆', '隐藏']),
        `中文监视器菜单不符：${JSON.stringify(items)}`
    );
    await ctx.capture('135-editor-zh-monitor-menu.png');
    await ctx.clickText('.scratch-monitor-menu', '正常显示');
    await ctx.sleep(300);
    await checkPaletteMonitorOff(ctx, '测读');
}

/**
 * 状态 136：热切换英文（断言调色板 scrollTop 差 ≤2px）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorEnBase(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await openSampleProject(ctx);
    ctx.note('把调色板滚到 240px 后切 English');
    const before = await ctx.evalJs(`(() => {
        const palette = document.querySelector('.scratch-palette');
        palette.scrollTop = 240;
        return palette.scrollTop;
    })()`);
    await switchLocaleViaMenu(ctx, 'English', 'en');
    const after = await ctx.evalJs(`document.querySelector('.scratch-palette').scrollTop`);
    ctx.assert(
        Math.abs(after - before) <= 2,
        `切语言 scrollTop 应保持（±2px），${before} → ${after}`
    );
    const tabs = await ctx.textsOf('.scratch-tab');
    ctx.assert(
        tabs.some(item => item.includes('Code')),
        `英文页签缺失：${JSON.stringify(tabs)}`
    );
    ctx.note(`scrollTop ${before} → ${after}`);
    await ctx.capture('136-editor-en-base.png');
}

/**
 * 状态 137：英文调色板。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorEnPalette(ctx) {
    await ensureEditor(ctx);
    await ctx.clickText('.scratch-categories', 'Motion');
    await ctx.waitFor(
        `document.querySelector('.scratch-palette__group[data-group="motion"]') !== null`,
        '英文 Motion 分类'
    );
    const texts = await ctx.textsOf('.scratch-palette__group[data-group="motion"] .scratch-block');
    ctx.assert(
        texts.some(item => item.includes('move') && item.includes('steps')),
        '缺少英文 move 积木'
    );
    ctx.note(`英文调色板首屏 ${texts.length} 块`);
    await ctx.capture('137-editor-en-palette.png');
}

/**
 * 状态 138：英文角色删除气泡。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorEnDeletePrompt(ctx) {
    await ensureEditor(ctx);
    ctx.note('右键角色 → Delete');
    await ctx.rightClick('.scratch-sprite-list li:nth-child(1) .scratch-sprite-card');
    await ctx.waitFor(`document.querySelector('.scratch-context-menu.menu') !== null`, '角色菜单');
    await ctx.clickText('.scratch-context-menu', 'Delete');
    await ctx.waitFor(`document.querySelector('.delete-confirm') !== null`, '删除气泡');
    const title = await ctx.textOf('.delete-confirm__title');
    const message = await ctx.textOf('.delete-confirm__message');
    ctx.assert(title === 'Confirm deletion', `英文标题应为 Confirm deletion，实际「${title}」`);
    ctx.assert(message.includes('Are you sure'), `英文正文不符：${message}`);
    await ctx.capture('138-editor-en-delete-prompt.png');
    await ctx.evalJs(`[...document.querySelectorAll('.delete-confirm__button')].at(-1)?.click()`);
    await ctx.waitFor(`document.querySelector('.delete-confirm') === null`, '气泡关闭');
}

/**
 * 状态 139：英文监视器菜单。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorEnMonitorMenu(ctx) {
    await ensureEditor(ctx);
    await createVariableViaDialog(ctx, 'meter', 'en');
    await checkPaletteMonitor(ctx, 'meter');
    await openVariableMonitorMenu(ctx, 'meter');
    const items = await ctx.textsOf('.scratch-monitor-menu .menu__item');
    ctx.assert(
        JSON.stringify(items) ===
            JSON.stringify(['normal readout', 'large readout', 'slider', 'hide']),
        `英文监视器菜单不符：${JSON.stringify(items)}`
    );
    await ctx.capture('139-editor-en-monitor-menu.png');
    await ctx.clickText('.scratch-monitor-menu', 'normal readout');
    await ctx.sleep(300);
    await checkPaletteMonitorOff(ctx, 'meter');
}

/**
 * 状态 140：英文新建变量对话框。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorEnVariableDialog(ctx) {
    await ensureEditor(ctx);
    await ctx.clickText('.scratch-palette', 'Make a Variable');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '英文变量对话框');
    const title = await ctx.textOf('.dialog--prompt .dialog__title');
    ctx.assert(title === 'New Variable', `标题应为 New Variable，实际「${title}」`);
    await ctx.capture('140-editor-en-variable-dialog.png');
    await ctx.click('.dialog--prompt .btn--secondary');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '对话框关闭');
}

/**
 * 状态 141：英文按键下拉（42 项）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorEnKeyDropdown(ctx) {
    await ensureEditor(ctx);
    await dismissPopovers(ctx);
    await ctx.clickText('.scratch-categories', 'Sensing');
    await ctx.sleep(500);
    await ensurePaletteBlock(ctx, 'sensing', 'key');
    await clickCanvasSlot(ctx, {includes: 'space'});
    await ctx.waitFor(`document.querySelector('.field-dropdown') !== null`, '英文按键下拉');
    const items = await ctx.textsOf('.field-dropdown__item');
    ctx.assert(items.length === 42, `按键下拉应有 42 项，实际 ${items.length}`);
    ctx.assert(items[0] === 'space', `首项应为 space，实际 ${items[0]}`);
    ctx.note(`英文按键下拉 ${items.length} 项，首项 ${items[0]}`);
    await ctx.capture('141-editor-en-key-dropdown.png');
    await ctx.evalJs(`document.querySelector('.field-dropdown__item')?.click()`);
    await ctx.sleep(300);
}

/**
 * 状态 142：英文音乐鼓下拉（确保音乐扩展已加）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorEnMusicDropdown(ctx) {
    await ensureEditor(ctx);
    await dismissPopovers(ctx);
    const hasMusic = await ctx.evalJs(
        `document.querySelector('.scratch-palette__group[data-group="music"]') !== null`
    );
    if (hasMusic !== true) {
        ctx.note('英文态没有音乐扩展：临时切中文加入音乐后切回');
        await switchLocaleViaMenu(ctx, '简体中文', 'zh-CN');
        await openExtensionLibrary(ctx);
        // 卡片表顺序固定（音乐第一张），不依赖语言文案。
        await ctx.click('.extension-card');
        await ctx.waitFor(
            `document.querySelector('.scratch-palette__group[data-group="music"]') !== null`,
            '音乐分类',
            STATE_TIMEOUT_MS
        );
        await ensurePaletteBlock(ctx, 'music', '击打');
        await switchLocaleViaMenu(ctx, 'English', 'en');
    } else {
        await ctx.clickText('.scratch-categories', 'Music');
        await ctx.sleep(400);
        await ensurePaletteBlock(ctx, 'music', 'play drum');
    }
    await clickCanvasSlot(ctx, {includes: 'Snare Drum'});
    await ctx.waitFor(`document.querySelector('.field-dropdown') !== null`, '英文鼓下拉');
    const items = await ctx.textsOf('.field-dropdown__item');
    ctx.assert(items.length === 18, `鼓下拉应有 18 项，实际 ${items.length}`);
    ctx.assert(items[0].includes('Snare Drum'), `首项应为 Snare Drum，实际 ${items[0]}`);
    ctx.note(`英文鼓下拉 ${items.length} 项，首项 ${items[0]}`);
    await ctx.capture('142-editor-en-music-dropdown.png');
    await ctx.evalJs(`document.querySelector('.field-dropdown__item')?.click()`);
    await ctx.sleep(300);
}

/**
 * 状态 143：切回中文还原态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureEditorZhRestored(ctx) {
    await ensureEditor(ctx);
    await switchLocaleViaMenu(ctx, '简体中文', 'zh-CN');
    const nav = await ctx.textOf(
        '.editor-nav__dropdown[data-nav-menu="settings"] > .editor-nav__item'
    );
    ctx.assert(nav.includes('设置'), `切回中文后设置按钮文本不符：${nav}`);
    const tabs = await ctx.textsOf('.scratch-tab');
    ctx.assert(
        tabs.some(item => item.includes('代码')),
        `切回中文页签不符：${JSON.stringify(tabs)}`
    );
    await ctx.capture('143-editor-zh-restored.png');
}

/**
 * 状态 144：触屏底部动作面板（窄窗 + 触摸模拟）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureTouchActionPanel(ctx) {
    await setTouchMode(ctx, true, {width: 520, height: 760});
    await ensureLibrarySample(ctx);
    const coarse = await ctx.evalJs(`window.matchMedia('(pointer: coarse)').matches`);
    ctx.note(`pointer: coarse = ${coarse}`);
    await ctx.evalJs(`(() => {
        const card = document.querySelector('.project-card');
        const more = [...card.querySelectorAll('.project-card__tool')]
            .find(item => (item.textContent || '').includes('更多') ||
                (item.textContent || '').includes('More'));
        more?.click();
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.project-sheet') !== null`, '触屏底部面板');
    const popupCount = await ctx.evalJs(`document.querySelectorAll('.project-card__menu').length`);
    ctx.assert(popupCount === 0, `触屏态不应出现 PC 下拉，实际 ${popupCount}`);
    const items = await ctx.textsOf('.project-sheet__item');
    ctx.note(`底部面板项：${JSON.stringify(items)}`);
    await ctx.capture('144-touch-action-panel.png');
    await ctx.evalJs(`document.querySelector('.project-sheet__backdrop')?.click()`);
    await ctx.sleep(400);
    await setTouchMode(ctx, false);
}

/**
 * 状态 145：PM-W13 导入自定义积木（参数/布尔/循环）并显示。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureImportCustomBlock(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await importFixture(ctx, CUSTOM_BLOCKS_SB3);
    const canvasText = await ctx.textOf('.block-canvas');
    ctx.assert(
        canvasText.includes('do stuff'),
        `工作区缺少自定义积木「do stuff」：${canvasText.slice(0, 120)}`
    );
    ctx.assert(canvasText.includes('重复执行'), '工作区缺少循环积木「重复执行」');
    ctx.assert(canvasText.includes('定义'), '工作区缺少自定义积木定义块');
    ctx.note('工作区已显示自定义积木定义、调用与重复循环');
    await ctx.capture('145-pm-w13-import-custom-block.png');
}

/**
 * 状态 146：PM-W13 自定义积木执行（绿旗后 x 变化 4×10）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCustomBlockRun(ctx) {
    // `--only 146` 直跑：工作区为空时先导入同一素材。
    const hasBlock = await ctx.evalJs(
        `document.querySelector('.block-canvas g[data-kind="block"]') !== null`
    );
    if (hasBlock !== true) {
        await ensureLocale(ctx, LOCALE_ZH);
        await importFixture(ctx, CUSTOM_BLOCKS_SB3);
    } else {
        await ensureEditor(ctx);
    }
    // 编辑器装载工程后会 player.start()（舞台预跑，绿旗脚本随导入自动执行一次）。
    // 自定义积木体里 4 次将 score 增加参数 number（10）→ 监视器应稳定为 40。
    ctx.note('等待导入工程自动执行绿旗脚本（自定义积木内 4 × change score by 10）');
    const value = await ctx.waitFor(
        `(() => {
            const text = document.querySelector('.scratch-monitor b')?.textContent ?? '';
            const number = Number(text.trim());
            return number === 40 ? number : false;
        })()`,
        '自定义积木执行后的 score 监视器值',
        15000
    );
    ctx.assert(Math.abs(value - 40) <= PIXEL_TOLERANCE, `score 应变为 40，实际 ${value}`);
    ctx.note(`score 监视器 = ${value}（参数 10 × 循环 4 次，自定义积木体已执行）`);
    await ctx.capture('146-pm-w13-custom-block-run.png');
    ctx.note('点停止，清理运行态');
    await ctx.click('.scratch-stop');
    await ctx.sleep(300);
}

/**
 * 状态 147：PM-W14 多监视器按索引错开。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureMonitorStagger(ctx) {
    await ensureEditor(ctx);
    await resetViewport(ctx);
    await createVariableViaDialog(ctx, '甲');
    await createVariableViaDialog(ctx, '乙');
    await ctx.waitFor(`document.querySelectorAll('.scratch-monitor').length >= 2`, '两个监视器');
    const rects = await ctx.evalJs(`[...document.querySelectorAll('.scratch-monitor')]
        .map(item => { const box = item.getBoundingClientRect();
            return {x: box.x, y: box.y, width: box.width, height: box.height}; })`);
    const [first, second] = rects.slice(-2);
    ctx.assert(first !== undefined && second !== undefined, '监视器不足两个');
    ctx.assert(
        Math.abs(first.x - second.x) <= PIXEL_TOLERANCE,
        `两监视器 x 应相同：${first.x} / ${second.x}`
    );
    ctx.assert(second.y > first.y, `第二个监视器应在下方：${first.y} / ${second.y}`);
    // 监视器显隐只改内存工程；先保存再读宿主里的工程 JSON。
    await ctx.clickText('.editor-nav__actions', '保存项目');
    await ctx.sleep(1200);
    const monitors = await readProjectMonitors(ctx);
    const xs = monitors.map(item => item.x);
    const ys = monitors.map(item => item.y);
    ctx.assert(
        Math.max(...ys) - Math.min(...ys) >= 30,
        `工程 JSON 监视器 y 应至少错开 30：${JSON.stringify(ys)}`
    );
    ctx.note(
        `监视器屏幕 y ${first.y.toFixed(1)} / ${second.y.toFixed(1)}；工程 x=${JSON.stringify(xs)} y=${JSON.stringify(ys)}`
    );
    await ctx.capture('147-pm-w14-monitor-stagger.png');
}

/**
 * 状态 148：PM-K05 矢量 rotationCenter 与 bbox 一致（保存后读工程 JSON）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureVectorCenter(ctx) {
    await ensureEditor(ctx);
    await enterPaintEditor(ctx);
    ctx.note('保存项目后读取矢量造型 rotationCenter');
    await ctx.clickText('.editor-nav__actions', '保存项目');
    await ctx.sleep(1500);
    const result = await ctx.evalJs(`(async () => {
        const mock = window.__TESSLO_MOCK__;
        const id = mock.projectIds().at(-1);
        const record = await window.__TAURI_INTERNALS__.invoke('project_read', {id});
        const sprite = record.project.targets.find(target => target.isStage !== true);
        const costume = sprite.costumes[0];
        // 用宿主里的原始素材计算 bbox（画板里的坐标已平移到 480×360 中心，不能与原始中心比）。
        const bytes = await window.__TAURI_INTERNALS__.invoke('project_asset', {
            id, md5ext: costume.md5ext
        });
        const text = new TextDecoder().decode(new Uint8Array(bytes));
        const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
        const sourceRoot = parsed.documentElement;
        if (sourceRoot === null || sourceRoot.localName !== 'svg') {
            return {error: 'bad svg asset'};
        }
        const host = document.createElement('div');
        host.setAttribute('style', 'position:fixed;left:-10000px;top:0;width:1px;height:1px;overflow:hidden');
        host.appendChild(document.importNode(sourceRoot, true));
        document.body.appendChild(host);
        try {
            const svg = host.querySelector('svg');
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const child of svg.children) {
                if (['defs', 'title', 'desc', 'metadata'].includes(child.localName)) continue;
                let box;
                try { box = child.getBBox(); } catch { continue; }
                if (box.width === 0 && box.height === 0) continue;
                minX = Math.min(minX, box.x); minY = Math.min(minY, box.y);
                maxX = Math.max(maxX, box.x + box.width); maxY = Math.max(maxY, box.y + box.height);
            }
            if (!Number.isFinite(minX)) return {error: 'empty bbox'};
            return {
                format: costume.dataFormat,
                rotationCenter: {x: costume.rotationCenterX, y: costume.rotationCenterY},
                bbox: {x: minX, y: minY, width: maxX - minX, height: maxY - minY},
                center: {x: (minX + maxX) / 2, y: (minY + maxY) / 2}
            };
        } finally {
            host.remove();
        }
    })()`);
    ctx.assert(result.error === undefined, `读取矢量中心失败：${result.error}`);
    ctx.assert(result.format === 'svg', `首个造型应为 svg，实际 ${result.format}`);
    const dx = Math.abs(result.rotationCenter.x - result.center.x);
    const dy = Math.abs(result.rotationCenter.y - result.center.y);
    ctx.assert(
        dx <= PIXEL_TOLERANCE && dy <= PIXEL_TOLERANCE,
        `rotationCenter (${result.rotationCenter.x},${result.rotationCenter.y}) 与 bbox 中心 ` +
            `(${result.center.x.toFixed(2)},${result.center.y.toFixed(2)}) 偏差 ${dx.toFixed(2)}/${dy.toFixed(2)}px`
    );
    ctx.note(
        `rotationCenter=${JSON.stringify(result.rotationCenter)} bbox 中心=${JSON.stringify(result.center)}`
    );
    await ctx.capture('148-pm-k05-vector-center.png');
}

/**
 * 读一个遮罩层的背景色并校验（PM-V09 用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} label - 对话框名。
 * @param {'modal' | 'alert'} kind - 期望的遮罩类别。
 * @param {string} file - 截图文件名。
 * @returns {Promise<{label: string; background: string; expected: string}>} 审计结果。
 */
async function auditOverlay(ctx, label, kind, file) {
    const background = await ctx.styleOf('.dialog-overlay', 'backgroundColor');
    const expected = kind === 'alert' ? 'rgba(0, 0, 0, 0.35)' : 'rgba(0, 0, 0, 0.3)';
    ctx.assert(background === expected, `${label} 遮罩应为 ${expected}，实际 ${background}`);
    await ctx.capture(file);
    return {label, background, expected};
}

/**
 * 状态 149：PM-V09 遮罩值逐对话框对照。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureOverlayAudit(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await openSampleProject(ctx);
    const results = [];
    ctx.note('关于弹层遮罩');
    await ctx.clickText('.editor-nav__actions', '关于');
    await ctx.waitFor(`document.querySelector('.about-dialog') !== null`, '关于弹层');
    results.push(await auditOverlay(ctx, 'about', 'modal', '149-overlay-about.png'));
    await ctx.click('.dialog-overlay .dialog__close');
    await ctx.waitFor(`document.querySelector('.about-dialog') === null`, '关于关闭');

    ctx.note('导出对话框遮罩');
    await ctx.clickText('.editor-nav__actions', '导出项目');
    await ctx.waitFor(`document.querySelector('.export-dialog__options') !== null`, '导出对话框');
    results.push(await auditOverlay(ctx, 'export', 'modal', '149-overlay-export.png'));
    await ctx.clickText('.lib-dialog__actions', '取消');
    await ctx.waitFor(`document.querySelector('.export-dialog__options') === null`, '导出关闭');

    ctx.note('变量对话框遮罩');
    await ctx.clickText('.scratch-palette', '建立一个变量');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') !== null`, '变量对话框');
    results.push(await auditOverlay(ctx, 'variable', 'modal', '149-overlay-variable.png'));
    await ctx.click('.dialog--prompt .btn--secondary');
    await ctx.waitFor(`document.querySelector('.dialog--prompt') === null`, '变量关闭');

    ctx.note('导出失败弹层遮罩（AlertDialog 的 alert 遮罩）');
    await ctx.evalJs(`window.__TESSLO_MOCK__.setExportFailure('begin')`);
    await ctx.clickText('.editor-nav__actions', '导出项目');
    await ctx.waitFor(`document.querySelector('.export-dialog__options') !== null`, '导出对话框');
    await ctx.click('.export-dialog__option');
    await ctx.waitFor(
        `document.querySelector('.dialog-overlay--alert') !== null`,
        '告警弹层',
        20000
    );
    results.push(await auditOverlay(ctx, 'alert', 'alert', '149-overlay-alert.png'));
    await ctx.click('.dialog-overlay--alert .btn--primary');
    await ctx.waitFor(`document.querySelector('.dialog-overlay--alert') === null`, '告警关闭');

    await resetViewport(ctx);
    await ensureLibrarySample(ctx);
    ctx.note('新建作品对话框遮罩');
    await ctx.clickText('.library__nav', '新建');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') !== null`, '新建对话框');
    results.push(await auditOverlay(ctx, 'new-project', 'modal', '149-overlay-new-project.png'));
    await ctx.clickText('.lib-dialog__actions', '取消');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') === null`, '新建关闭');

    ctx.note('删除作品对话框遮罩');
    await ctx.evalJs(`(() => {
        const card = document.querySelector('.project-card');
        const more = [...card.querySelectorAll('.project-card__tool')]
            .find(item => (item.textContent || '').includes('更多'));
        more?.click();
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.project-card__menu') !== null`, '卡片菜单');
    await ctx.clickText('.project-card__menu', '删除');
    await ctx.waitFor(`document.querySelector('.dialog-overlay') !== null`, '删除对话框');
    results.push(
        await auditOverlay(ctx, 'delete-project', 'modal', '149-overlay-delete-project.png')
    );
    await ctx.clickText('.lib-dialog__actions', '取消');
    await ctx.waitFor(`document.querySelector('.dialog-overlay') === null`, '删除关闭');
    ctx.note(`遮罩审计：${JSON.stringify(results)}`);
}

/**
 * 状态 150：PM-V03 触屏目标尺寸抽查（master `--t-touch-target: 2.5rem` = 40px）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureTouchTargets(ctx) {
    await setTouchMode(ctx, true, {width: 520, height: 760});
    await ensureLibrarySample(ctx);
    const libraryEntries = await measureTargets(ctx, [
        ['library-new', '.library__action--primary'],
        ['library-import', '.library__action:not(.library__action--primary)'],
        ['card-more', '.project-card__tool:last-child'],
        ['card-open', '.project-card__open']
    ]);
    await ctx.clickText('.library__nav', '新建');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') !== null`, '新建对话框');
    const dialogEntries = await measureTargets(ctx, [
        ['dialog-cancel', '.lib-dialog__actions .btn--secondary'],
        ['dialog-create', '.lib-dialog__actions .btn--primary']
    ]);
    await ctx.clickText('.lib-dialog__actions', '取消');
    await ctx.waitFor(`document.querySelector('.lib-dialog__options') === null`, '新建关闭');
    await ctx.capture('150-pm-v03-touch-targets.png');
    await ctx.click('.project-card__open');
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '触屏态编辑器',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(1200);
    await ctx.capture('150-pm-v03-touch-targets-editor.png');
    const editorEntries = await measureTargets(ctx, [
        ['green-flag', '.scratch-flag'],
        ['stop-all', '.scratch-stop'],
        ['sprite-add', '.scratch-sprite-selector .scratch-action-menu__main'],
        ['stage-selector', '.scratch-stage-selector']
    ]);
    const all = [...libraryEntries, ...dialogEntries, ...editorEntries];
    ctx.note(`触屏目标尺寸：${JSON.stringify(all)}`);
    ctx.note(
        `基准：master --t-touch-target: 2.5rem（${TOUCH_TARGET_MIN_PX}px）；` +
            'master 的 .tesslo-launcher-button、dialog.css 按钮、workbench-nav.css 按钮同取该令牌'
    );
    const belowMaster = all.filter(entry => entry.height < TOUCH_TARGET_MIN_PX);
    ctx.note(
        `未达 master 触屏目标（${TOUCH_TARGET_MIN_PX}px）的条目：${JSON.stringify(belowMaster)}`
    );
    await setTouchMode(ctx, false);
    ctx.assert(
        belowMaster.length === 0,
        `触屏目标未达 master --t-touch-target（2.5rem / ${TOUCH_TARGET_MIN_PX}px）：` +
            JSON.stringify(belowMaster)
    );
}

/**
 * 测量一组选择器的高度。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {[string, string][]} entries - [名称, 选择器] 列表。
 * @returns {Promise<{name: string; selector: string; width: number; height: number}[]>} 测量结果。
 */
async function measureTargets(ctx, entries) {
    const results = [];
    for (const [name, selector] of entries) {
        const box = await ctx.evalJs(`(() => {
            const element = document.querySelector(${JSON.stringify(selector)});
            if (element === null) return null;
            const rect = element.getBoundingClientRect();
            return {width: rect.width, height: rect.height};
        })()`);
        results.push({name, selector, width: box?.width ?? 0, height: box?.height ?? 0});
    }
    return results;
}

/* —— N 系列新增界面（CAP-N，151–171）：Git / 宿主 / 代码侧栏 / 触屏 / 渐变 —— */

/**
 * 清空 mock 内存库并重载页面，让应用重新创建示例作品。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 作品库就绪。
 */
async function resetMockLibrary(ctx) {
    ctx.note('清空 mock 内存库并重载页面（重新创建示例作品）');
    await ctx.evalJs(`(() => {
        if (window.__TESSLO_MOCK__ === undefined) return false;
        window.__TESSLO_MOCK__.clear();
        return true;
    })()`);
    await ctx.send('Page.reload', {ignoreCache: false});
    await ctx.waitFor(
        `document.querySelector('.library') !== null &&
         document.querySelector('.project-card') !== null`,
        '重置后的作品库与示例作品',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(900);
}

/**
 * 给示例作品的第一个角色写入一段「绿旗 → 移动 10 步」脚本（代码侧栏状态用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function seedSampleScript(ctx) {
    ctx.note('mock setProjectContent：给示例角色写入事件脚本');
    const seeded = await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        const ids = mock.projectIds();
        if (ids.length === 0) return false;
        const id = ids[0];
        const project = mock.projectJson(id);
        const sprite = (project.targets ?? []).find(target => target.isStage !== true);
        if (sprite === undefined) return false;
        sprite.blocks = {
            'cap-hat': {
                opcode: 'event_whenflagclicked',
                next: 'cap-move',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 40,
                y: 40
            },
            'cap-move': {
                opcode: 'motion_movesteps',
                next: null,
                parent: 'cap-hat',
                inputs: {STEPS: [1, [4, '10']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        };
        mock.setProjectContent(id, project);
        return true;
    })()`);
    ctx.assert(seeded === true, '示例作品缺少可写入脚本的角色');
}

/**
 * 从作品库打开示例作品（不重置视口/内存库）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 编辑器就绪。
 */
async function openSampleFromLibrary(ctx) {
    ctx.note('打开示例作品');
    await ctx.click('.project-card__open');
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '编辑器积木画布',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(1200);
}

/**
 * 构造 Git 面板/合并夹具用的 project.json 文本（舞台 + Cat）。
 *
 * @param {number} blockCount - Cat 的积木数（2–4）。
 * @param {number} steps - 移动积木的步数（区分三阶段内容）。
 * @returns {string} Project.json 文本。
 */
function gitProjectJson(blockCount, steps) {
    const blocks = {};
    for (let index = 0; index < blockCount; index += 1) {
        const id = String.fromCharCode(97 + index);
        blocks[id] = {
            opcode: index === 0 ? 'event_whenflagclicked' : 'motion_movesteps',
            next: index + 1 < blockCount ? String.fromCharCode(98 + index) : null,
            parent: index === 0 ? null : String.fromCharCode(96 + index),
            inputs: index === 0 ? {} : {STEPS: [1, [4, String(steps)]]},
            topLevel: index === 0,
            ...(index === 0 ? {x: 0, y: 0} : {})
        };
    }
    return JSON.stringify({
        targets: [
            {isStage: true, name: 'Stage', blocks: {}, costumes: [], sounds: []},
            {
                isStage: false,
                name: 'Cat',
                blocks,
                costumes: [{name: 'cat', md5ext: 'cat.svg'}],
                sounds: []
            }
        ]
    });
}

/**
 * 复位 Git 相关 mock 钩子（识别结果 / 合并 / 延迟 / 强制错误）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function resetGitHooks(ctx) {
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setGitInfo(null);
        mock.setMergeStages(null);
        mock.setMergeResult(null);
        mock.setMergeResolveResult(null);
        mock.setMergeAbortResult(null);
        mock.setGitDelay(0);
        mock.setGitThrow('commit', null);
        mock.setGitAvailable(true);
        return true;
    })()`);
}

/**
 * 打开版本面板并等四块内容就绪。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 面板就绪。
 */
async function openGitPanel(ctx) {
    const visible = await ctx.evalJs(
        `document.querySelector('[data-testid="git-panel-button"]') !== null`
    );
    ctx.assert(visible === true, '导航条没有「版本」按钮（Git 识别或作品 ID 缺失）');
    ctx.note('点导航条「版本」');
    await ctx.click('[data-testid="git-panel-button"]');
    await ctx.waitFor(`document.querySelector('.git-panel') !== null`, '版本面板');
    await ctx.waitFor(
        `document.querySelectorAll('.git-panel__section').length === 4`,
        '版本面板四块内容',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(600);
}

/**
 * 关闭版本面板。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function closeGitPanel(ctx) {
    await ctx.click('.git-panel .dialog__close');
    await ctx.waitFor(`document.querySelector('.git-panel') === null`, '版本面板关闭');
    await ctx.sleep(300);
}

/**
 * 状态 151：版本面板（仓库 / 状态 / 历史 / 差异钩子）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureGitPanelAvailable(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    ctx.note('mock 钩子：setGitInfo + 状态 / 历史 / 差异');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setGitInfo({isRepo: true, branch: 'main'});
        mock.setGitStatus({
            branch: 'main',
            ahead: 1,
            behind: 0,
            entries: [
                {xy: ' M', path: 'project.json'},
                {xy: '??', path: 'notes.txt'}
            ]
        });
        mock.setGitLog([
            {
                hash: '1111111111111111111111111111111111111111',
                shortHash: '1111111',
                date: '2026-12-01',
                author: 'Tesslo',
                subject: '添加跳跃脚本'
            },
            {
                hash: '2222222222222222222222222222222222222222',
                shortHash: '2222222',
                date: '2026-11-30',
                author: 'Tesslo',
                subject: '初始版本'
            }
        ]);
        mock.setGitDiffStat([{additions: 8, deletions: 2, path: 'project.json'}]);
        mock.setGitDiffProject({
            head: ${JSON.stringify(gitProjectJson(2, 10))},
            work: ${JSON.stringify(gitProjectJson(4, 10))},
            diff: '@@ -1,2 +1,4 @@ 新增 2 块积木',
            truncated: false
        });
        mock.setGitBranches([{name: 'main', current: true}]);
        return true;
    })()`);
    await openSampleFromLibrary(ctx);
    await openGitPanel(ctx);
    const branch = await ctx.textOf('.git-panel__branch');
    ctx.assert(branch === 'main', `当前分支应为 main，实际「${branch}」`);
    const changes = await ctx.textsOf('.git-panel__change');
    ctx.assert(changes.length === 2, `变更文件应为 2 个，实际 ${changes.length}`);
    const commits = await ctx.textsOf('.git-panel__commit');
    ctx.assert(commits.length === 2, `历史提交应为 2 条，实际 ${commits.length}`);
    ctx.assert(
        commits.some(item => item.includes('添加跳跃脚本')),
        `历史缺少提交标题：${JSON.stringify(commits)}`
    );
    const summary = await ctx.textOf('.git-panel__summary');
    ctx.assert(summary.includes('积木'), `差异摘要缺少积木指标，实际「${summary}」`);
    const headings = await ctx.textsOf('.git-panel__heading');
    ctx.note(`四块标题：${JSON.stringify(headings)}`);
    ctx.note(`分支 ${branch}；变更 ${changes.length}；提交 ${commits.length}；摘要 ${summary}`);
    await ctx.capture('151-git-panel-available.png');
    await closeGitPanel(ctx);
    await resetGitHooks(ctx);
}

/**
 * 状态 152：版本面板分叉提示（ahead / behind 均 > 0）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureGitPanelDiverged(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    ctx.note('mock 钩子：setGitStatus 造 ahead=2 / behind=3 的分叉');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setGitInfo({isRepo: true, branch: 'main'});
        mock.setGitStatus({
            branch: 'main',
            ahead: 2,
            behind: 3,
            entries: []
        });
        mock.setGitLog([
            {
                hash: '3333333333333333333333333333333333333333',
                shortHash: '3333333',
                date: '2026-12-02',
                author: 'Tesslo',
                subject: '本地提交'
            }
        ]);
        mock.setGitDiffStat([]);
        mock.setGitDiffProject({head: null, work: null, diff: '', truncated: false});
        mock.setGitBranches([{name: 'main', current: true}]);
        return true;
    })()`);
    await openSampleFromLibrary(ctx);
    await openGitPanel(ctx);
    const hint = await ctx.textOf('.git-panel__diverge-text');
    ctx.assert(hint.includes('两边都有新提交'), `分叉提示缺失，实际「${hint}」`);
    ctx.assert(hint.includes('2') && hint.includes('3'), `分叉数量不符，实际「${hint}」`);
    const mergeLabel = await ctx.textOf('[data-testid="git-merge"]');
    ctx.assert(
        mergeLabel.trim() === '合并远端改动',
        `合并按钮文案应为「合并远端改动」，实际「${mergeLabel}」`
    );
    ctx.note(`分叉提示：${hint}`);
    await ctx.capture('152-git-panel-diverged.png');
    await closeGitPanel(ctx);
    await resetGitHooks(ctx);
}

/**
 * 状态 153：合并裁决对话框（角色冲突 + 三按钮 + 摘要）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureGitMergeResolver(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    ctx.note('mock 钩子：setMergeResult 强制冲突返回（三阶段在面板打开后写入）');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setGitInfo({isRepo: true, branch: 'main'});
        mock.setGitStatus({branch: 'main', ahead: 2, behind: 1, entries: []});
        mock.setMergeResult({
            result: {code: 1, stdout: '', stderr: 'CONFLICT (content): project.json'},
            conflicted: true,
            refName: 'origin/main'
        });
        return true;
    })()`);
    await openSampleFromLibrary(ctx);
    await openGitPanel(ctx);
    ctx.note('写合并三阶段（避免按钮因 merging 在面板加载时被禁用）');
    await ctx.evalJs(`(() => {
        window.__TESSLO_MOCK__.setMergeStages({
            merging: true,
            conflicts: [{code: 'UU', path: 'project.json'}],
            base: ${JSON.stringify(gitProjectJson(2, 10))},
            ours: ${JSON.stringify(gitProjectJson(2, 20))},
            theirs: ${JSON.stringify(gitProjectJson(2, 30))}
        });
        return true;
    })()`);
    ctx.note('点「合并远端改动」进入裁决');
    await ctx.click('[data-testid="git-merge"]');
    await ctx.waitFor(
        `document.querySelector('[data-testid="merge-resolver"]') !== null`,
        '合并裁决对话框',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(600);
    const summary = await ctx.textOf('[data-testid="merge-summary"]');
    ctx.assert(summary.includes('已自动合并'), `合并摘要缺少「已自动合并」：${summary}`);
    const conflicts = await ctx.textOf('.merge-dialog__summary-conflicts');
    ctx.assert(conflicts.includes('1 个角色'), `冲突提示应为 1 个角色，实际「${conflicts}」`);
    const cards = await ctx.textsOf('[data-testid="merge-card"] .merge-card__name');
    ctx.assert(cards.length === 1 && cards[0] === 'Cat', `冲突卡片不符：${JSON.stringify(cards)}`);
    const choices = await ctx.textsOf('.merge-card__choices button');
    ctx.assert(
        JSON.stringify(choices) === JSON.stringify(['保留我的', '用对方', '两份都留']),
        `裁决按钮应为三选一，实际 ${JSON.stringify(choices)}`
    );
    ctx.note(`摘要：${summary}；冲突：${conflicts}；卡片：${JSON.stringify(cards)}`);
    await ctx.capture('153-git-merge-resolver.png');
    ctx.note('关闭裁决对话框（不提交裁决）');
    await ctx.click('[data-testid="merge-resolver"] .dialog__close');
    await ctx.waitFor(
        `document.querySelector('[data-testid="merge-resolver"]') === null`,
        '裁决对话框关闭'
    );
    await closeGitPanel(ctx);
    await resetGitHooks(ctx);
}

/**
 * 状态 154：非仓库的作品文件夹标记区（「由 Git 管理」）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureGitFolderMark(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    ctx.note('mock 钩子：setGitInfo(null) 保持非仓库');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setGitInfo(null);
        return true;
    })()`);
    await openSampleFromLibrary(ctx);
    const versionButton = await ctx.evalJs(
        `document.querySelector('[data-testid="git-panel-button"]') !== null`
    );
    ctx.assert(versionButton === false, '非仓库不应出现「版本」按钮');
    ctx.note('打开设置菜单 →「作品文件夹…」');
    await ctx.clickText('.editor-nav__actions', '设置');
    await ctx.waitFor(`document.querySelector('.editor-nav__menu') !== null`, '设置菜单');
    await ctx.clickText('.editor-nav__menu', '作品文件夹');
    await ctx.waitFor(
        `document.querySelector('[data-testid="project-folder-dialog"]') !== null`,
        '作品文件夹弹窗',
        STATE_TIMEOUT_MS
    );
    await ctx.waitFor(
        `document.querySelector('[data-testid="project-git-mark"]') !== null`,
        '版本控制标记区'
    );
    const enable = await ctx.textOf('[data-testid="project-git-mark-enable"]');
    ctx.assert(enable.trim() === '由 Git 管理', `标记按钮应为「由 Git 管理」，实际「${enable}」`);
    const hint = await ctx.textOf('.folder-dialog__hint');
    ctx.assert(hint.includes('git init'), `非仓库提示缺少 git init 指引，实际「${hint}」`);
    const folderPath = await ctx.textOf('[data-testid="project-folder-path"]');
    ctx.assert(folderPath.includes('/mock/projects/'), `文件夹路径不符：${folderPath}`);
    ctx.note(`路径 ${folderPath}；标记按钮「${enable}」`);
    await ctx.sleep(300);
    await ctx.capture('154-git-folder-mark.png');
    await ctx.clickText('.folder-dialog .dialog__footer', '关闭');
    await ctx.waitFor(
        `document.querySelector('[data-testid="project-folder-dialog"]') === null`,
        '作品文件夹弹窗关闭'
    );
    await resetGitHooks(ctx);
}

/**
 * 状态 155：版本面板英文态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureGitPanelEn(ctx) {
    await ensureLocale(ctx, LOCALE_EN);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    ctx.note('英文态：mock 钩子设置仓库与状态/历史/差异');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setGitInfo({isRepo: true, branch: 'main'});
        mock.setGitStatus({
            branch: 'main',
            ahead: 1,
            behind: 0,
            entries: [{xy: ' M', path: 'project.json'}]
        });
        mock.setGitLog([
            {
                hash: '4444444444444444444444444444444444444444',
                shortHash: '4444444',
                date: '2026-12-03',
                author: 'Tesslo',
                subject: 'Add jump script'
            }
        ]);
        mock.setGitDiffStat([{additions: 3, deletions: 0, path: 'project.json'}]);
        mock.setGitDiffProject({
            head: ${JSON.stringify(gitProjectJson(2, 10))},
            work: ${JSON.stringify(gitProjectJson(4, 10))},
            diff: '@@ -1,2 +1,4 @@',
            truncated: false
        });
        mock.setGitBranches([{name: 'main', current: true}]);
        return true;
    })()`);
    await openSampleFromLibrary(ctx);
    await openGitPanel(ctx);
    const title = await ctx.textOf('.git-panel .dialog__title');
    ctx.assert(title === 'Version control', `英文标题应为 Version control，实际「${title}」`);
    const headings = await ctx.textsOf('.git-panel__heading');
    ctx.assert(
        headings.some(item => item.includes('History')) &&
            headings.some(item => item.includes('Commit')) &&
            headings.some(item => item.includes('Remote')),
        `英文四块标题不符：${JSON.stringify(headings)}`
    );
    ctx.note(`英文标题：${title}；四块：${JSON.stringify(headings)}`);
    await ctx.capture('155-git-panel-en.png');
    await closeGitPanel(ctx);
    await resetGitHooks(ctx);
    await setLocaleByReload(ctx, LOCALE_ZH);
}

/**
 * 状态 156：作品库顶栏「打开文件夹」（窄屏 620px 不溢出）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLibraryOpenFolder(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    ctx.note('切 620×760 窄屏');
    await setViewport(ctx, {width: 620, height: 760});
    const actions = await ctx.textsOf('.library__action');
    ctx.assert(
        actions.some(item => item.trim() === '打开文件夹'),
        `顶栏缺少「打开文件夹」入口：${JSON.stringify(actions)}`
    );
    const overflow = await ctx.evalJs(`(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
    })()`);
    ctx.assert(overflow <= 1, `620px 作品库横向溢出 ${overflow}px`);
    const folderBox = await ctx.rect('.library__nav .library__action:nth-child(2)');
    ctx.assert(folderBox.width > 0, '「打开文件夹」按钮不可见');
    ctx.note(`顶栏动作：${JSON.stringify(actions)}；横向溢出 ${overflow}px`);
    await ctx.capture('156-library-open-folder.png');
    ctx.note('mock setPickDir 后点「打开文件夹」，应登记并打开该目录作品');
    await ctx.evalJs(`(() => {
        window.__TESSLO_MOCK__.setPickDir('/mock/external/opened-folder');
        return true;
    })()`);
    await ctx.clickText('.library__nav', '打开文件夹');
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '打开文件夹后的编辑器',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(600);
    const openedName = await ctx.textOf('.editor-nav__title');
    ctx.assert(openedName === 'opened-folder', `打开的作品名不符：${openedName}`);
    ctx.note(`已打开目录作品「${openedName}」`);
    await ctx.click('.editor-nav__logo');
    await ctx.waitFor(
        `[...document.querySelectorAll('.project-card__name')]
            .some(item => item.textContent.includes('opened-folder'))`,
        '作品库出现目录作品卡片'
    );
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await resetMockLibrary(ctx);
}

/**
 * 状态 157：导入重复作品弹窗。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureLibraryImportDuplicate(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    const before = await ctx.evalJs(`window.__TESSLO_MOCK__.count()`);
    ctx.note('第一次导入 ask.sb3');
    await ctx.setFileInput('.library__import', ASK_SB3);
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '导入后的编辑器',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(1200);
    await ctx.click('.editor-nav__logo');
    await ctx.waitFor(`document.querySelector('.library') !== null`, '回到作品库');
    await ctx.sleep(600);
    const afterFirst = await ctx.evalJs(`window.__TESSLO_MOCK__.count()`);
    ctx.assert(afterFirst === before + 1, `首次导入后作品数应为 ${before + 1}，实际 ${afterFirst}`);
    ctx.note('第二次导入同一文件，应命中导入去重');
    await ctx.setFileInput('.library__import', ASK_SB3);
    await ctx.waitFor(
        `(() => {
            const title = document.querySelector('.lib-dialog__title');
            return title !== null && title.textContent.includes('这个作品已经存在');
        })()`,
        '导入去重弹窗',
        STATE_TIMEOUT_MS
    );
    const text = await ctx.textOf('.dialog-overlay .lib-dialog__text');
    ctx.assert(text.includes('不能重复导入'), `去重文案缺少「不能重复导入」：${text}`);
    const afterSecond = await ctx.evalJs(`window.__TESSLO_MOCK__.count()`);
    ctx.assert(
        afterSecond === afterFirst,
        `重复导入不应新增作品（${afterFirst} → ${afterSecond}）`
    );
    ctx.note(`去重文案：${text}`);
    await ctx.sleep(300);
    await ctx.capture('157-library-import-duplicate.png');
    await ctx.clickText('.dialog-overlay .lib-dialog__actions', '知道了');
    await ctx.waitFor(`document.querySelector('.dialog-overlay') === null`, '去重弹窗关闭');
    await resetMockLibrary(ctx);
}

/**
 * 状态 158：导出对话框等待系统保存框的 busy 文案。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureExportSaveDialogBusy(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    await openSampleFromLibrary(ctx);
    ctx.note('mock 钩子：setSaveFileDelay(5000) 让保存框挂起');
    await ctx.evalJs(`(() => {
        window.__TESSLO_MOCK__.setSaveFileDelay(5000);
        return true;
    })()`);
    await ctx.clickText('.editor-nav__actions', '导出项目');
    await ctx.waitFor(`document.querySelector('.export-dialog__options') !== null`, '导出对话框');
    ctx.note('点第一个格式项（.tess）');
    await ctx.click('.export-dialog__option');
    await ctx.waitFor(
        `(() => {
            const busy = document.querySelector('.export-dialog__busy');
            return busy !== null && busy.textContent.includes('请在弹出的保存窗口中选择位置');
        })()`,
        '导出等待保存框文案',
        STATE_TIMEOUT_MS
    );
    const busy = await ctx.textOf('.export-dialog__busy');
    ctx.assert(busy.includes('请在弹出的保存窗口中选择位置'), `busy 文案不符，实际「${busy}」`);
    await ctx.sleep(300);
    await ctx.capture('158-export-save-dialog-busy.png');
    ctx.note('等保存框返回并复位延迟');
    await ctx.waitFor(`document.querySelector('.export-dialog') === null`, '导出完成', 20000);
    await ctx.evalJs(`(() => {
        window.__TESSLO_MOCK__.setSaveFileDelay(0);
        return true;
    })()`);
    await ctx.sleep(600);
    await resetMockLibrary(ctx);
}

/**
 * 状态 159：导出成功 Toast 带保存路径。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureExportSaveSuccessPath(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    await openSampleFromLibrary(ctx);
    const target = '/mock/exports/capn-export.tess';
    ctx.note(`mock 钩子：setSaveFilePath(${target})`);
    await ctx.evalJs(`(() => {
        window.__TESSLO_MOCK__.setSaveFilePath(${JSON.stringify(target)});
        return true;
    })()`);
    await ctx.clickText('.editor-nav__actions', '导出项目');
    await ctx.waitFor(`document.querySelector('.export-dialog__options') !== null`, '导出对话框');
    await ctx.click('.export-dialog__option');
    await ctx.waitFor(
        `document.querySelector('.toast-host') !== null`,
        '导出成功 Toast',
        STATE_TIMEOUT_MS
    );
    const toast = await ctx.textOf('.toast-host');
    ctx.assert(toast.includes(target), `Toast 缺少保存路径 ${target}，实际「${toast}」`);
    ctx.assert(toast.includes('已导出'), `Toast 缺少「已导出」，实际「${toast}」`);
    ctx.note(`Toast：${toast}`);
    await ctx.capture('159-export-save-success-path.png');
    await ctx.waitFor(`document.querySelector('.export-dialog') === null`, '导出对话框关闭');
    await ctx.sleep(400);
    await resetMockLibrary(ctx);
}

/**
 * 确保画板处于示例作品的造型页（重置数据后重开）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 造型页就绪。
 */
async function prepareSamplePaintEditor(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    await openSampleFromLibrary(ctx);
    await enterPaintEditor(ctx);
}

/**
 * 点画板颜色面板里的渐变类型按钮（按 aria-label）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {string} label - 类型文案（水平渐变 / 径向渐变）。
 * @returns {Promise<void>} 完成。
 */
async function pickGradientType(ctx, label) {
    const clicked = await ctx.evalJs(`(() => {
        const button = [...document.querySelectorAll('.paint-gradient-type')]
            .find(item => item.getAttribute('aria-label') === ${JSON.stringify(label)});
        if (button === undefined) return false;
        button.click();
        return true;
    })()`);
    if (!clicked) {
        throw new Error(`找不到渐变类型按钮：${label}`);
    }
    await ctx.sleep(500);
}

/**
 * 在矢量画板上按 480×360 画板坐标拖一个矩形。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {{x: number; y: number}} from - 起点。
 * @param {{x: number; y: number}} to - 终点。
 * @returns {Promise<void>} 完成。
 */
async function paintVectorDrag(ctx, from, to) {
    const dragged = await ctx.evalJs(`(() => {
        const host = document.querySelector('.paint-vector-canvas');
        if (host === null) return false;
        const rect = host.getBoundingClientRect();
        const at = point => ({
            clientX: rect.left + (point.x * rect.width) / 480,
            clientY: rect.top + (point.y * rect.height) / 360
        });
        const base = {
            bubbles: true,
            cancelable: true,
            pointerId: 41,
            isPrimary: true,
            pointerType: 'mouse',
            button: 0,
            buttons: 1
        };
        host.dispatchEvent(new PointerEvent('pointerdown', {...base, ...at(${JSON.stringify(from)})}));
        host.dispatchEvent(new PointerEvent('pointermove', {...base, ...at(${JSON.stringify(to)})}));
        host.dispatchEvent(
            new PointerEvent('pointerup', {...base, buttons: 0, ...at(${JSON.stringify(to)})})
        );
        return true;
    })()`);
    if (!dragged) {
        throw new Error('找不到矢量画板');
    }
    await ctx.sleep(700);
}

/**
 * 把代码侧栏滚到最底部（虚拟高度按帧增长，重复设置直到稳定）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function scrollCodePanelToEnd(ctx) {
    for (let index = 0; index < 4; index += 1) {
        await ctx.evalJs(`(() => {
            const body = document.querySelector('.code-panel__body');
            if (body === null) return 0;
            body.scrollTop = body.scrollHeight;
            return body.scrollTop;
        })()`);
        await ctx.sleep(350);
    }
}

/**
 * 分段滚动代码侧栏并拼接所有可见行（虚拟列表只渲染窗口内的行）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<string>} 全文（可能含重叠行）。
 */
async function readCodePanelFullText(ctx) {
    const scrollHeight = await ctx.evalJs(
        `document.querySelector('.code-panel__body')?.scrollHeight ?? 0`
    );
    let text = '';
    for (let top = 0; top <= scrollHeight; top += 180) {
        await ctx.evalJs(`(() => {
            const body = document.querySelector('.code-panel__body');
            if (body === null) return false;
            body.scrollTop = ${top};
            return true;
        })()`);
        await ctx.sleep(130);
        text += await ctx.textOf('.code-panel__body');
    }
    await scrollCodePanelToEnd(ctx);
    return text;
}

/**
 * 状态 160：代码侧栏打开（横幅 + import + 脚本 + 行号）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCodeviewPanelOpen(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    await seedSampleScript(ctx);
    await openSampleFromLibrary(ctx);
    ctx.note('点舞台头部「代码」开关');
    await ctx.click('.scratch-code-toggle');
    await ctx.waitFor(`document.querySelector('.code-panel') !== null`, '代码侧栏');
    await ctx.sleep(600);
    const label = await ctx.textOf('.code-panel__file');
    ctx.assert(label === 'Sprite1', `代码侧栏文件名应为 Sprite1，实际「${label}」`);
    const rows = await ctx.evalJs(`document.querySelectorAll('.code-panel__row').length`);
    ctx.assert(rows > 5, `代码侧栏行数过少：${rows}`);
    ctx.note('分段滚动收集全文（横幅 + import + 脚本正文）');
    const fullText = await readCodePanelFullText(ctx);
    ctx.assert(fullText.includes('本文件由 Tesslo 依据积木自动生成'), '代码横幅缺失');
    ctx.assert(fullText.includes("from './tesslo-runtime'"), '代码缺少运行时 import 行');
    // 运行时契约已独立成模块，角色文件不再内联接口声明。
    ctx.assert(!fullText.includes('interface TessloRuntime'), '角色文件不应再内联运行时接口声明');
    ctx.assert(fullText.includes('moveSteps'), `脚本正文缺少 moveSteps`);
    ctx.assert(fullText.includes('// @b:'), '脚本正文缺少块 ID 锚点注释');
    ctx.note(`文件 ${label}；行数 ${rows}`);
    await ctx.capture('160-codeview-panel-open.png');
    await ctx.click('.scratch-code-toggle');
    await ctx.waitFor(`document.querySelector('.code-panel') === null`, '代码侧栏关闭');
}

/**
 * 状态 161：关闭「行内提示」。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCodeviewHintsOff(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    await seedSampleScript(ctx);
    await openSampleFromLibrary(ctx);
    await ctx.click('.scratch-code-toggle');
    await ctx.waitFor(`document.querySelector('.code-panel') !== null`, '代码侧栏');
    await ctx.sleep(600);
    ctx.note('分段滚动收集开启行内提示的全文');
    const before = await readCodePanelFullText(ctx);
    const pressedBefore = await ctx.evalJs(
        `document.querySelector('.code-panel__tool').getAttribute('aria-pressed')`
    );
    ctx.assert(pressedBefore === 'true', '「行内提示」初始应为开启');
    ctx.assert(
        before.includes('移动 10 步'),
        `开启时锚点行应含行内提示，实际 ${before.slice(0, 120)}`
    );
    ctx.note('点「行内提示」关闭');
    await ctx.evalJs(`document.querySelector('.code-panel__tool').click()`);
    await ctx.waitFor(
        `document.querySelector('.code-panel__tool').getAttribute('aria-pressed') === 'false'`,
        '行内提示关闭'
    );
    await ctx.sleep(400);
    const after = await readCodePanelFullText(ctx);
    ctx.assert(!after.includes('移动 10 步'), '关闭后锚点行不应再出现积木提示');
    ctx.assert(after !== before, '关闭行内提示后代码文本应变化');
    ctx.note('行内提示已关闭（aria-pressed=false）');
    await ctx.capture('161-codeview-hints-off.png');
    await ctx.evalJs(`document.querySelector('.code-panel__tool').click()`);
    await ctx.waitFor(
        `document.querySelector('.code-panel__tool').getAttribute('aria-pressed') === 'true'`,
        '行内提示恢复'
    );
    await ctx.click('.scratch-code-toggle');
    await ctx.waitFor(`document.querySelector('.code-panel') === null`, '代码侧栏关闭');
}

/**
 * 状态 162：窄视口（700px）代码侧栏覆盖显示。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCodeviewNarrowOverlay(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    await seedSampleScript(ctx);
    await openSampleFromLibrary(ctx);
    await ctx.click('.scratch-code-toggle');
    await ctx.waitFor(`document.querySelector('.code-panel') !== null`, '代码侧栏');
    await ctx.sleep(500);
    ctx.note(`切到 ${CODE_OVERLAY_VIEWPORT.width}×${CODE_OVERLAY_VIEWPORT.height} 窄视口`);
    await setViewport(ctx, CODE_OVERLAY_VIEWPORT);
    await ctx.waitFor(
        `document.querySelector('.code-panel--overlay') !== null`,
        '代码侧栏覆盖模式',
        STATE_TIMEOUT_MS
    );
    await ctx.sleep(600);
    const overlay = await ctx.evalJs(
        `document.querySelector('.code-panel').classList.contains('code-panel--overlay')`
    );
    ctx.assert(overlay === true, '窄视口应切换为覆盖模式');
    const mainClass = await ctx.evalJs(
        `document.querySelector('.scratch-editor__main--code-overlay') !== null`
    );
    ctx.assert(mainClass === true, '编辑列缺少 code-overlay 布局类');
    const box = await ctx.rect('.code-panel');
    ctx.assert(box.width > 0 && box.height > 0, `覆盖层不可见：${JSON.stringify(box)}`);
    const overflow = await ctx.evalJs(`(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
    })()`);
    ctx.assert(overflow <= 1, `700px 视口横向溢出 ${overflow}px`);
    ctx.note(`覆盖层 ${Math.round(box.width)}×${Math.round(box.height)}；横向溢出 ${overflow}px`);
    await ctx.capture('162-codeview-narrow-overlay.png');
    ctx.note('用「收起」关闭侧栏并恢复默认视口');
    await ctx.clickText('.code-panel__tools', '收起');
    await ctx.waitFor(`document.querySelector('.code-panel') === null`, '代码侧栏关闭');
    await setViewport(ctx, DEFAULT_VIEWPORT);
}

/**
 * 状态 163：代码侧栏英文态。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureCodeviewEn(ctx) {
    await ensureLocale(ctx, LOCALE_EN);
    await resetViewport(ctx);
    await resetMockLibrary(ctx);
    await seedSampleScript(ctx);
    await openSampleFromLibrary(ctx);
    await ctx.click('.scratch-code-toggle');
    await ctx.waitFor(`document.querySelector('.code-panel') !== null`, '代码侧栏');
    await ctx.sleep(600);
    const label = await ctx.textOf('.code-panel__file');
    ctx.assert(label === 'Sprite1', `英文代码侧栏文件名应为 Sprite1，实际「${label}」`);
    const hints = await ctx.textOf('.code-panel__tool');
    ctx.assert(hints.trim() === 'Inline hints', `英文行内提示按钮不符：${hints}`);
    const rows = await ctx.evalJs(`document.querySelectorAll('.code-panel__row').length`);
    ctx.assert(rows > 5, `英文代码侧栏行数过少：${rows}`);
    const scriptText = await readCodePanelFullText(ctx);
    ctx.assert(scriptText.includes('moveSteps'), '英文代码正文缺少 moveSteps');
    ctx.note(`英文侧栏：${label} / ${hints} / ${rows} 行`);
    await ctx.capture('163-codeview-en.png');
    await ctx.click('.scratch-code-toggle');
    await ctx.waitFor(`document.querySelector('.code-panel') === null`, '代码侧栏关闭');
    await setLocaleByReload(ctx, LOCALE_ZH);
}

/**
 * 带 `?touch=on` 打开示例作品编辑器（触摸模拟 + 窄视口）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {{width: number; height: number}} viewport - 视口。
 * @returns {Promise<void>} 编辑器就绪。
 */
async function enterTouchEditor(ctx, viewport) {
    ctx.note(`以 ?touch=on 打开编辑器（${viewport.width}×${viewport.height}，触摸模拟）`);
    await ctx.evalJs(`(() => {
        localStorage.setItem('tesslo.locale', 'zh-cn');
        localStorage.setItem('tesslo.touch', 'on');
        return true;
    })()`);
    await ctx.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: true
    });
    const touchUrl = new URL(ctx.url);
    touchUrl.searchParams.set('touch', 'on');
    await ctx.send('Page.navigate', {url: touchUrl.toString()});
    await ctx.waitFor(
        `document.querySelector('.library') !== null &&
         document.querySelector('.project-card') !== null`,
        '触屏作品库与示例作品',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(900);
    await ctx.click('.project-card__open');
    await ctx.waitFor(
        `document.querySelector('.block-canvas svg') !== null`,
        '触屏编辑器积木画布',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(1200);
    const touchRoot = await ctx.evalJs(`document.querySelector('.editor--touch') !== null`);
    ctx.assert(touchRoot === true, '触屏模式未挂 .editor--touch 根类');
}

/**
 * 退出触屏模式并复位 URL / 触摸模拟 / 视口。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 作品库就绪。
 */
async function leaveTouchMode(ctx) {
    ctx.note('退出触屏模式（清 touch 存储、关触摸模拟、回默认视口与地址）');
    await ctx.evalJs(`(() => {
        localStorage.removeItem('tesslo.touch');
        return true;
    })()`);
    await ctx.send('Emulation.setTouchEmulationEnabled', {enabled: false, maxTouchPoints: 1});
    await ctx.send('Emulation.setDeviceMetricsOverride', {
        width: DEFAULT_VIEWPORT.width,
        height: DEFAULT_VIEWPORT.height,
        deviceScaleFactor: 1,
        mobile: false
    });
    await ctx.send('Page.navigate', {url: ctx.url});
    await ctx.waitFor(
        `document.querySelector('.library') !== null &&
         document.querySelector('.project-card') !== null`,
        '复位后的作品库',
        FIRST_PAINT_TIMEOUT_MS
    );
    await ctx.sleep(700);
}

/**
 * 状态 164：触屏数字参数软键盘。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureTouchKeypadOpen(ctx) {
    await enterTouchEditor(ctx, NARROW_VIEWPORT);
    ctx.note('加「移动 10 步」并点数值槽');
    await ensurePaletteBlock(ctx, 'motion', '移动');
    await clickCanvasSlot(ctx, {text: '10'});
    await ctx.waitFor(`document.querySelector('.touch-keypad') !== null`, '数字软键盘');
    await ctx.sleep(400);
    const display = await ctx.textOf('.touch-keypad__display');
    ctx.assert(display.trim() === '10', `键盘初始值应为 10，实际「${display}」`);
    const keys = await ctx.evalJs(`document.querySelectorAll('.touch-keypad__key').length`);
    ctx.assert(keys === 15, `软键盘应有 15 个键，实际 ${keys}`);
    const numberField = await ctx.evalJs(`document.querySelector('.field-number') !== null`);
    ctx.assert(numberField === false, '触屏态不应渲染 PC 数字输入框');
    ctx.note(`键盘显示 ${display}；键数 ${keys}`);
    await ctx.capture('164-touch-keypad-open.png');
    await ctx.click('.touch-keypad__close');
    await ctx.waitFor(`document.querySelector('.touch-keypad') === null`, '软键盘关闭');
    await leaveTouchMode(ctx);
}

/**
 * 状态 165：角度槽拨盘 →「123」→ 数字键盘显示 −90。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureTouchAngleKeypad(ctx) {
    await enterTouchEditor(ctx, NARROW_VIEWPORT);
    ctx.note('加「面向 90 方向」并点角度槽');
    await ensurePaletteBlock(ctx, 'motion', '面向');
    await clickCanvasSlot(ctx, {text: '90'});
    await ctx.waitFor(`document.querySelector('.field-angle') !== null`, '触屏角度拨盘');
    const keypadButton = await ctx.textOf('.field-angle__keypad-btn');
    ctx.assert(keypadButton.trim() === '123', `拨盘应有「123」按钮，实际「${keypadButton}」`);
    ctx.note('拖拨盘到左侧 → -90');
    const dialed = await ctx.evalJs(`(() => {
        const dial = document.querySelector('.field-angle__dial');
        if (dial === null) return false;
        const rect = dial.getBoundingClientRect();
        const options = {
            bubbles: true,
            cancelable: true,
            pointerId: 51,
            isPrimary: true,
            pointerType: 'touch',
            button: 0,
            buttons: 1,
            clientX: rect.left + 2,
            clientY: rect.top + rect.height / 2
        };
        dial.dispatchEvent(new PointerEvent('pointerdown', options));
        dial.dispatchEvent(new PointerEvent('pointerup', {...options, buttons: 0}));
        return true;
    })()`);
    ctx.assert(dialed === true, '找不到角度拨盘');
    await ctx.waitFor(`document.querySelector('.field-angle') === null`, '角度提交');
    await ctx.sleep(400);
    const angleTexts = await ctx.textsOf('.block-canvas g[data-kind="slot"]');
    ctx.assert(
        angleTexts.includes('-90'),
        `拨盘提交后角度应为 -90，实际 ${JSON.stringify(angleTexts)}`
    );
    ctx.note('再次点角度槽 →「123」切数字键盘');
    await clickCanvasSlot(ctx, {text: '-90'});
    await ctx.waitFor(`document.querySelector('.field-angle') !== null`, '角度拨盘重开');
    await ctx.click('.field-angle__keypad-btn');
    await ctx.waitFor(`document.querySelector('.touch-keypad') !== null`, '角度数字键盘');
    await ctx.sleep(400);
    const display = await ctx.textOf('.touch-keypad__display');
    ctx.assert(display.trim() === '-90', `角度键盘应显示 -90，实际「${display}」`);
    ctx.note(`角度键盘显示 ${display}`);
    await ctx.capture('165-touch-angle-keypad.png');
    await ctx.click('.touch-keypad__close');
    await ctx.waitFor(`document.querySelector('.touch-keypad') === null`, '角度键盘关闭');
    await leaveTouchMode(ctx);
}

/**
 * 状态 166：触屏颜色槽（自绘滑杆 + 常用色块）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureTouchColourPanel(ctx) {
    await enterTouchEditor(ctx, NARROW_VIEWPORT);
    ctx.note('加「碰到颜色」并点颜色槽');
    await ensurePaletteBlock(ctx, 'sensing', '碰到颜色');
    const clicked = await ctx.evalJs(`(() => {
        const owner = [...document.querySelectorAll('.block-canvas g[data-block]')]
            .find(element => (element.textContent || '').includes('碰到颜色'));
        if (owner === undefined) return false;
        const slot = [...document.querySelectorAll('.block-canvas g[data-kind="slot"]')]
            .find(element => element.getAttribute('data-block') === owner.getAttribute('data-block') &&
                /#[0-9a-f]{6}/i.test(element.querySelector('rect')?.getAttribute('fill') ?? ''));
        if (slot === undefined) return false;
        const rect = slot.getBoundingClientRect();
        const options = {
            bubbles: true, cancelable: true, pointerId: 61, isPrimary: true,
            pointerType: 'touch', button: 0, buttons: 1,
            clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2
        };
        slot.dispatchEvent(new PointerEvent('pointerdown', options));
        slot.dispatchEvent(new PointerEvent('pointerup', {...options, buttons: 0}));
        return true;
    })()`);
    if (!clicked) {
        throw new Error('画布上没有颜色槽');
    }
    await ctx.waitFor(`document.querySelector('.field-colour--touch') !== null`, '触屏取色器');
    await ctx.sleep(400);
    const tracks = await ctx.evalJs(`document.querySelectorAll('.field-colour__track').length`);
    ctx.assert(tracks === 3, `自绘滑杆应有 3 条，实际 ${tracks}`);
    const swatches = await ctx.evalJs(`document.querySelectorAll('.field-colour__swatch').length`);
    ctx.assert(swatches === 10, `常用颜色块应有 10 个，实际 ${swatches}`);
    const sliders = await ctx.evalJs(`document.querySelectorAll('.field-colour__slider').length`);
    ctx.assert(sliders === 0, '触屏取色器不应渲染 PC range 输入');
    ctx.note(`滑杆 ${tracks}；色块 ${swatches}`);
    await ctx.capture('166-touch-colour-panel.png');
    ctx.note('点画板外部关闭取色器');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(`document.querySelector('.field-colour') === null`, '取色器关闭');
    await leaveTouchMode(ctx);
}

/**
 * 状态 167：触屏拖积木时出现删除区。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureTouchDeleteZone(ctx) {
    await enterTouchEditor(ctx, NARROW_VIEWPORT);
    ctx.note('加一段积木后按住并拖动');
    await ensurePaletteBlock(ctx, 'motion', '移动');
    const started = await ctx.evalJs(`(() => {
        const block = document.querySelector('.block-canvas g[data-kind="block"]');
        const viewport = document.querySelector('.block-canvas__viewport');
        if (block === null || viewport === null) return false;
        const rect = block.getBoundingClientRect();
        const options = {
            bubbles: true,
            cancelable: true,
            pointerId: 71,
            isPrimary: true,
            pointerType: 'touch',
            button: 0,
            buttons: 1,
            clientX: rect.x + 6,
            clientY: rect.y + 6
        };
        viewport.dispatchEvent(new PointerEvent('pointerdown', options));
        viewport.dispatchEvent(new PointerEvent('pointermove', {...options, clientX: options.clientX + 20}));
        return true;
    })()`);
    ctx.assert(started === true, '工作区没有可拖动的积木');
    await ctx.waitFor(`document.querySelector('.block-canvas__delete') !== null`, '触屏删除区');
    await ctx.sleep(400);
    const box = await ctx.rect('.block-canvas__delete');
    ctx.assert(box.width > 0 && box.height > 0, '删除区不可见');
    ctx.note(`删除区 ${Math.round(box.width)}×${Math.round(box.height)}`);
    await ctx.capture('167-touch-delete-zone.png');
    ctx.note('松手结束拖动（不落入删除区）');
    await ctx.evalJs(`(() => {
        const viewport = document.querySelector('.block-canvas__viewport');
        const block = document.querySelector('.block-canvas g[data-kind="block"]');
        if (viewport === null || block === null) return false;
        const rect = block.getBoundingClientRect();
        viewport.dispatchEvent(new PointerEvent('pointerup', {
            bubbles: true, cancelable: true, pointerId: 71, isPrimary: true,
            pointerType: 'touch', button: 0, buttons: 0,
            clientX: rect.x + 6, clientY: rect.y + 6
        }));
        return true;
    })()`);
    await ctx.waitFor(`document.querySelector('.block-canvas__delete') === null`, '删除区收起');
    await leaveTouchMode(ctx);
}

/**
 * 状态 168：矢量矩形切水平渐变（四类型 + 双色块 + 画布渐变）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintGradientVector(ctx) {
    await prepareSamplePaintEditor(ctx);
    const modeLabel = await ctx.textOf('.paint-bitmap-button__text');
    ctx.assert(modeLabel.includes('转换为位图'), `默认应为矢量模式，实际按钮「${modeLabel}」`);
    ctx.note('选矩形工具并拖出一块矩形');
    if (!(await clickPaintTool(ctx, '矩形'))) {
        throw new Error('画板没有矩形工具');
    }
    await paintVectorDrag(ctx, {x: 110, y: 90}, {x: 390, y: 270});
    const rects = await ctx.evalJs(
        `document.querySelectorAll('.paint-vector-canvas svg rect[data-tesslo-id]').length`
    );
    ctx.assert(rects >= 1, `画布上没有矢量矩形，实际 ${rects}`);
    ctx.note('打开填充颜色面板');
    await ctx.click('.paint-color-button');
    await ctx.waitFor(`document.querySelector('.paint-color-popover') !== null`, '颜色面板');
    const types = await ctx.evalJs(`document.querySelectorAll('.paint-gradient-type').length`);
    ctx.assert(types === 4, `渐变类型按钮应有 4 个，实际 ${types}`);
    await pickGradientType(ctx, '水平渐变');
    const pressed = await ctx.evalJs(`(() => {
        const button = [...document.querySelectorAll('.paint-gradient-type')]
            .find(item => item.getAttribute('aria-label') === '水平渐变');
        return button === null || button === undefined ? '' : button.getAttribute('aria-pressed');
    })()`);
    ctx.assert(pressed === 'true', `水平渐变按钮未按下，实际 ${pressed}`);
    const swatches = await ctx.evalJs(`document.querySelectorAll('.paint-gradient-swatch').length`);
    ctx.assert(swatches === 2, `渐变双色块应有 2 个，实际 ${swatches}`);
    const fill = await ctx.evalJs(`(() => {
        const rect = document.querySelector('.paint-vector-canvas svg rect[data-tesslo-id]');
        return rect === null ? '' : rect.getAttribute('fill') ?? '';
    })()`);
    ctx.assert(fill.startsWith('url('), `矩形填充应为渐变引用，实际「${fill}」`);
    ctx.note(`类型 4；色块 ${swatches}；矩形填充 ${fill}`);
    await ctx.sleep(300);
    await ctx.capture('168-paint-gradient-vector.png');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(`document.querySelector('.paint-color-popover') === null`, '颜色面板关闭');
}

/**
 * 状态 169：位图油漆桶径向渐变。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintGradientBitmap(ctx) {
    await prepareSamplePaintEditor(ctx);
    await ensureBitmapPaintMode(ctx);
    ctx.note('位图矩形工具拖一块底，再切油漆桶');
    if (!(await clickPaintTool(ctx, '矩形'))) {
        throw new Error('画板没有矩形工具');
    }
    await ctx.evalJs(`(() => {
        const stack = document.querySelector('.paint-canvas-stack');
        if (stack === null) return false;
        const rect = stack.getBoundingClientRect();
        const at = point => ({
            clientX: rect.left + (point.x * rect.width) / 480,
            clientY: rect.top + (point.y * rect.height) / 360
        });
        const base = {
            bubbles: true, cancelable: true, pointerId: 81,
            isPrimary: true, pointerType: 'mouse', button: 0, buttons: 1
        };
        const from = at({x: 80, y: 80});
        const to = at({x: 400, y: 280});
        stack.dispatchEvent(new PointerEvent('pointerdown', {...base, ...from}));
        stack.dispatchEvent(new PointerEvent('pointermove', {...base, ...to}));
        stack.dispatchEvent(new PointerEvent('pointerup', {...base, buttons: 0, ...to}));
        return true;
    })()`);
    await ctx.sleep(700);
    if (!(await clickPaintTool(ctx, '填充'))) {
        throw new Error('画板没有填充（油漆桶）工具');
    }
    ctx.note('打开颜色面板并选径向渐变');
    await ctx.click('.paint-color-button');
    await ctx.waitFor(`document.querySelector('.paint-color-popover') !== null`, '颜色面板');
    const types = await ctx.evalJs(`document.querySelectorAll('.paint-gradient-type').length`);
    ctx.assert(types === 4, `位图渐变类型按钮应有 4 个，实际 ${types}`);
    await pickGradientType(ctx, '径向渐变');
    const pressed = await ctx.evalJs(`(() => {
        const button = [...document.querySelectorAll('.paint-gradient-type')]
            .find(item => item.getAttribute('aria-label') === '径向渐变');
        return button === null || button === undefined ? '' : button.getAttribute('aria-pressed');
    })()`);
    ctx.assert(pressed === 'true', `径向渐变按钮未按下，实际 ${pressed}`);
    const swatches = await ctx.evalJs(`document.querySelectorAll('.paint-gradient-swatch').length`);
    ctx.assert(swatches === 2, `渐变双色块应有 2 个，实际 ${swatches}`);
    ctx.note('点矩形内部执行油漆桶填充');
    const filled = await ctx.evalJs(`(() => {
        const stack = document.querySelector('.paint-canvas-stack');
        if (stack === null) return false;
        const rect = stack.getBoundingClientRect();
        const options = {
            bubbles: true, cancelable: true, pointerId: 82,
            isPrimary: true, pointerType: 'mouse', button: 0, buttons: 1,
            clientX: rect.left + (240 * rect.width) / 480,
            clientY: rect.top + (180 * rect.height) / 360
        };
        stack.dispatchEvent(new PointerEvent('pointerdown', options));
        stack.dispatchEvent(new PointerEvent('pointerup', {...options, buttons: 0}));
        return true;
    })()`);
    ctx.assert(filled === true, '找不到位图画布');
    await ctx.sleep(900);
    ctx.note('重新打开面板以便截图同时看到类型与色块');
    await ctx.click('.paint-color-button');
    await ctx.waitFor(`document.querySelector('.paint-color-popover') !== null`, '颜色面板');
    await ctx.sleep(400);
    const samples = await ctx.evalJs(`(() => {
        const canvas = document.querySelector('canvas.paint-stage__canvas');
        if (canvas === null) return [];
        const context = canvas.getContext('2d');
        return [100, 180, 240, 300, 380].map(x => {
            const data = context.getImageData(x, 180, 1, 1).data;
            return [data[0], data[1], data[2], data[3]].join(',');
        });
    })()`);
    const distinct = new Set(samples).size;
    ctx.assert(distinct >= 2, `画布径向渐变未生效（采样 ${JSON.stringify(samples)}）`);
    ctx.note(`画布采样：${JSON.stringify(samples)}；不同颜色 ${distinct} 种`);
    await ctx.capture('169-paint-gradient-bitmap.png');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(`document.querySelector('.paint-color-popover') === null`, '颜色面板关闭');
}

/**
 * 统计画板图层顺序按钮的可见数量（宽屏平铺组）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<{wide: number; narrow: number}>} 可见数量。
 */
async function measureLayerOrder(ctx) {
    return await ctx.evalJs(`(() => {
        const visible = element => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        };
        const wide = [...document.querySelectorAll('.paint-layer-order--wide .paint-labeled-button')]
            .filter(visible).length;
        const narrow = [...document.querySelectorAll(
            '.paint-layer-order--narrow .paint-more-dropdown__button'
        )].filter(visible).length;
        return {wide, narrow};
    })()`);
}

/**
 * 状态 170：宽视口六个平铺按钮、无「更多」。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintMoreWide(ctx) {
    await prepareSamplePaintEditor(ctx);
    await setViewport(ctx, DEFAULT_VIEWPORT);
    await ctx.sleep(500);
    const extras = await ctx.evalJs(`(() => {
        const visible = element => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        };
        return [...document.querySelectorAll(
            '.paint-header__extras .paint-labeled-button, ' +
            '.paint-layer-order--wide .paint-labeled-button'
        )].filter(visible).length;
    })()`);
    ctx.assert(
        extras === 6,
        `宽视口应有 6 个平铺图层按钮，实际 ${extras}（断点 ${PAINT_MORE_BREAKPOINT}px）`
    );
    const order = await measureLayerOrder(ctx);
    ctx.assert(order.wide === 2, `宽视口「最前/最后」应平铺，实际 ${order.wide}`);
    ctx.assert(order.narrow === 0, `宽视口不应显示「更多」按钮，实际 ${order.narrow}`);
    const overflow = await ctx.evalJs(`(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
    })()`);
    ctx.assert(overflow <= 1, `宽视口横向溢出 ${overflow}px`);
    ctx.note(`平铺按钮 6；更多按钮 ${order.narrow}；横向溢出 ${overflow}px`);
    await ctx.capture('170-paint-more-wide.png');
}

/**
 * 状态 171：窄视口「更多」菜单两项（最前 / 最后）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function capturePaintMoreNarrow(ctx) {
    await prepareSamplePaintEditor(ctx);
    await setViewport(ctx, PAINT_MORE_NARROW_VIEWPORT);
    await ctx.sleep(700);
    const order = await measureLayerOrder(ctx);
    ctx.assert(order.wide === 0, `窄视口不应平铺「最前/最后」，实际 ${order.wide}`);
    ctx.assert(order.narrow === 1, `窄视口应显示 1 个「更多」按钮，实际 ${order.narrow}`);
    ctx.note('点「更多」展开图层菜单');
    await ctx.click('.paint-more-dropdown__button');
    await ctx.waitFor(
        `document.querySelector('.paint-more-dropdown__menu') !== null`,
        '「更多」菜单'
    );
    await ctx.sleep(300);
    const items = await ctx.textsOf('.paint-more-dropdown__menu .menu__item');
    ctx.assert(items.length === 2, `「更多」菜单应有 2 项，实际 ${items.length}`);
    ctx.assert(
        items.some(item => item.includes('最前')) && items.some(item => item.includes('最后')),
        `「更多」菜单项应为最前/最后，实际 ${JSON.stringify(items)}`
    );
    ctx.note(`菜单项：${JSON.stringify(items)}`);
    await ctx.capture('171-paint-more-narrow.png');
    await ctx.evalJs(
        `document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`
    );
    await ctx.waitFor(
        `document.querySelector('.paint-more-dropdown__menu') === null`,
        '「更多」菜单关闭'
    );
    await setViewport(ctx, DEFAULT_VIEWPORT);
}

/**
 * 打开设备面板（设置菜单「设备…」入口），并等面板就位。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 面板就绪。
 */
async function openDevicePanel(ctx) {
    await ctx.clickText('.editor-nav__actions', '设置');
    await ctx.waitFor(`document.querySelector('.editor-nav__menu') !== null`, '设置菜单');
    const entry = await ctx.evalJs(
        `document.querySelector('[data-testid="device-panel-menu"]') !== null`
    );
    ctx.assert(entry === true, '设置菜单里没有「设备…」入口');
    await ctx.click('[data-testid="device-panel-menu"]');
    await ctx.waitFor(
        `document.querySelector('[data-testid="device-panel"]') !== null`,
        '设备面板'
    );
    await ctx.sleep(400);
}

/**
 * 关闭设备面板。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 面板关闭。
 */
async function closeDevicePanel(ctx) {
    await ctx.click('[data-testid="device-panel"] .dialog__close');
    await ctx.waitFor(
        `document.querySelector('[data-testid="device-panel"]') === null`,
        '设备面板关闭'
    );
    await ctx.sleep(200);
}

/**
 * 统计宿主收到的 link_discover 次数（设备面板的扫描次数断言用）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<number>} 扫描次数。
 */
async function linkDiscoverCount(ctx) {
    return await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return -1;
        return mock.calls().filter(item => item.command === 'link_discover').length;
    })()`);
}

/**
 * 清掉设备面板记住的「权限被拒」偏好（拒绝态会写偏好；不清理会污染下一个状态）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function resetDevicePrefs(ctx) {
    await ctx.evalJs(`(() => {
        localStorage.removeItem(${JSON.stringify(DEVICE_PERMISSION_DENIED_KEY)});
        const mock = window.__TESSLO_MOCK__;
        if (mock !== undefined && typeof mock.setPrefs === 'function') {
            mock.setPrefs(null);
        }
        return true;
    })()`);
}

/**
 * 状态 172：设备面板（打开即扫描，渲染扫描结果与重新扫描按钮）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureDevicePanel(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    // 拒绝态会写「权限被拒」偏好：先清掉，避免污染本状态的扫描行为。
    await resetDevicePrefs(ctx);
    await resetMockLibrary(ctx);
    ctx.note('mock 钩子：setLinkDevices 造两条外设');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setLinkError(null);
        mock.setLinkDevices([
            {peripheralId: 'mock-ble-1', name: 'micro:bit (mock)', rssi: -42},
            {peripheralId: 'mock-ble-2', name: 'micro:bit (mock 2)', rssi: -61}
        ]);
        return true;
    })()`);
    await openSampleFromLibrary(ctx);
    await openDevicePanel(ctx);
    const scans = await linkDiscoverCount(ctx);
    ctx.assert(scans === 1, `打开面板应触发一次扫描，实际 ${scans}`);
    const status = await ctx.textOf('[data-testid="device-status"]');
    ctx.assert(status.includes('发现 2 个设备'), `设备面板状态文案不符，实际「${status}」`);
    const names = await ctx.textsOf('.device-panel__name');
    ctx.assert(names.length === 2, `设备列表应为 2 条，实际 ${names.length}`);
    ctx.assert(
        names.includes('micro:bit (mock)'),
        `设备列表缺少 mock 设备：${JSON.stringify(names)}`
    );
    const rssi = await ctx.textsOf('.device-panel__rssi');
    ctx.assert(
        rssi.some(item => item.includes('-42')),
        `信号强度缺少 -42：${JSON.stringify(rssi)}`
    );
    const rescan = await ctx.textOf('[data-testid="device-rescan"]');
    ctx.assert(rescan.trim() === '重新扫描', `重扫按钮文案应为「重新扫描」，实际「${rescan}」`);
    const connects = await ctx.textsOf('[data-testid="device-list"] .btn');
    ctx.assert(connects.length === 2, `每个设备一个连接按钮，实际 ${connects.length}`);
    ctx.note(`设备：${JSON.stringify(names)}；信号：${JSON.stringify(rssi)}`);
    await ctx.capture('172-device-panel.png');
    await closeDevicePanel(ctx);
}

/**
 * 状态 173：设备面板空态（扫描完成但没有设备）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureDevicePanelEmpty(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    // 拒绝态会写「权限被拒」偏好：先清掉，避免污染本状态的扫描行为。
    await resetDevicePrefs(ctx);
    await resetMockLibrary(ctx);
    ctx.note('mock 钩子：setLinkDevices 造空列表');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setLinkError(null);
        mock.setLinkDevices([]);
        return true;
    })()`);
    await openSampleFromLibrary(ctx);
    await openDevicePanel(ctx);
    const status = await ctx.textOf('[data-testid="device-status"]');
    ctx.assert(status.includes('没有发现设备'), `空态文案不符，实际「${status}」`);
    const hint = await ctx.textOf('[data-testid="device-hint"]');
    ctx.assert(hint.includes('重新扫描'), `空态提示应引导重新扫描，实际「${hint}」`);
    const list = await ctx.evalJs(`document.querySelector('[data-testid="device-list"]') === null`);
    ctx.assert(list === true, '空态不应渲染设备列表');
    await ctx.capture('173-device-panel-empty.png');
    await closeDevicePanel(ctx);
}

/**
 * 状态 174：设备面板权限拒绝态（含操作提示，且重开不再反复触发扫描）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureDevicePanelDenied(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    // 拒绝态会写「权限被拒」偏好：先清掉，避免污染本状态的扫描行为。
    await resetDevicePrefs(ctx);
    await resetMockLibrary(ctx);
    ctx.note('mock 钩子：setLinkError(E_NO_AUTH) 模拟权限被拒');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setLinkError('E_NO_AUTH');
        mock.setLinkDevices([]);
        return true;
    })()`);
    await openSampleFromLibrary(ctx);
    await openDevicePanel(ctx);
    const status = await ctx.textOf('[data-testid="device-status"]');
    ctx.assert(status.includes('没有蓝牙权限'), `拒绝态文案不符，实际「${status}」`);
    const hint = await ctx.textOf('[data-testid="device-hint"]');
    ctx.assert(hint.includes('系统设置'), `拒绝态提示应给出可操作指引，实际「${hint}」`);
    const scans = await linkDiscoverCount(ctx);
    ctx.assert(scans === 1, `拒绝态应只扫描一次，实际 ${scans}`);
    await ctx.capture('174-device-panel-denied.png');
    await closeDevicePanel(ctx);
    ctx.note('重开面板：记住的权限拒绝不应再次触发扫描');
    await openDevicePanel(ctx);
    const scansAfter = await linkDiscoverCount(ctx);
    ctx.assert(scansAfter === scans, `重开不应再次扫描，实际扫描 ${scansAfter} 次`);
    const statusAgain = await ctx.textOf('[data-testid="device-status"]');
    ctx.assert(statusAgain.includes('没有蓝牙权限'), `重开应仍是拒绝态，实际「${statusAgain}」`);
    await closeDevicePanel(ctx);
}

/**
 * 状态 175：设备面板已连接态（连接成功后按钮与提示切换）。
 *
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @returns {Promise<void>} 完成。
 */
async function captureDevicePanelConnected(ctx) {
    await ensureLocale(ctx, LOCALE_ZH);
    await resetViewport(ctx);
    // 拒绝态会写「权限被拒」偏好：先清掉，避免污染本状态的扫描行为。
    await resetDevicePrefs(ctx);
    await resetMockLibrary(ctx);
    ctx.note('mock 钩子：setLinkDevices 造一条外设');
    await ctx.evalJs(`(() => {
        const mock = window.__TESSLO_MOCK__;
        if (mock === undefined) return false;
        mock.setLinkError(null);
        mock.setLinkDevices([
            {peripheralId: 'mock-ble-1', name: 'micro:bit (mock)', rssi: -42}
        ]);
        return true;
    })()`);
    await openSampleFromLibrary(ctx);
    await openDevicePanel(ctx);
    await ctx.click('[data-testid="device-connect-mock-ble-1"]');
    await ctx.waitFor(
        `document.querySelector('[data-testid="device-connect-mock-ble-1"]') !== null &&
         document.querySelector('[data-testid="device-connect-mock-ble-1"]').textContent.includes('已连接')`,
        '设备已连接态',
        STATE_TIMEOUT_MS
    );
    const hint = await ctx.textOf('[data-testid="device-hint"]');
    ctx.assert(hint.includes('已连接'), `已连接提示不符，实际「${hint}」`);
    const label = await ctx.textOf('[data-testid="device-connect-mock-ble-1"]');
    ctx.assert(label.trim() === '已连接', `连接按钮文案应为「已连接」，实际「${label}」`);
    await ctx.capture('175-device-panel-connected.png');
    await closeDevicePanel(ctx);
}

/**
 * 状态分组表：`[分组名, 起始序号, 结束序号]`，按序号闭区间归属。
 */
const STATE_GROUP_RANGES = Object.freeze([
    ['library', 1, 3],
    ['editor', 4, 24],
    ['workspace', 25, 45],
    ['extensions', 46, 58],
    ['paint', 59, 67],
    ['sound', 68, 75],
    ['monitors', 76, 89],
    ['fields', 90, 99],
    ['shell-new', 100, 107],
    ['paint-new', 108, 112],
    ['uifix', 113, 123],
    ['l10n-shell', 124, 131],
    ['l10n-editor', 132, 143],
    ['browser', 144, 150],
    ['git', 151, 155],
    ['host', 156, 159],
    ['codeview', 160, 163],
    ['touch', 164, 167],
    ['paint', 168, 171],
    ['device', 172, 175],
    ['permission', 176, 178],
    ['workspace', 179, 181],
    ['layout', 182, 189]
]);

/**
 * 取状态所属分组名。
 *
 * @param {number} index - 状态序号。
 * @returns {string} 分组名；未知序号返回 `other`。
 */
function stateGroupOf(index) {
    const range = STATE_GROUP_RANGES.find(([, from, to]) => index >= from && index <= to);
    return range === undefined ? 'other' : range[0];
}

/**
 * 判断状态是否被 `--only` 选中。
 *
 * @param {{index: number; slug: string; title: string}} state - 状态。
 * @param {string} only - `--only` 值。
 * @returns {boolean} 选中时为 true。
 */
function stateMatches(state, only) {
    if (only === '') {
        return true;
    }
    if (/^\d+$/.test(only)) {
        return String(state.index) === only;
    }
    return state.slug === only || state.title.includes(only);
}

/**
 * 依赖“编辑器已打开”的状态；`--only` 时先静默跑状态 4 作为前置。
 */
const EDITOR_DEPENDENT_STATES = new Set([
    5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
    30, 31, 32, 33, 34, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 53, 54, 55,
    56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79,
    80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 103, 104, 105,
    108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 129, 132, 133, 134,
    135, 136, 137, 138, 139, 140, 141, 142, 143, 146, 147, 148, 149, 151, 152, 153, 154, 155, 158,
    159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 176, 177, 178, 179, 180, 181,
    182, 183, 184, 185, 186, 187, 188, 189
]);

/**
 * 跑一个状态并生成 manifest 记录。
 *
 * @param {{index: number; slug: string; title: string; run: Function}} state - 状态。
 * @param {Record<string, Function | unknown[]>} ctx - 截图上下文。
 * @param {{silent?: boolean}} [runOptions] - Silent 为 true 时只做前置操作、不截图。
 * @returns {Promise<Record<string, unknown>>} Manifest 记录。
 */
async function runState(state, ctx, runOptions = {}) {
    ctx.steps.length = 0;
    ctx.shots.length = 0;
    ctx.setSilent(runOptions.silent === true);
    ctx.note(`开始状态 ${state.index}：${state.title}`);
    const startedAt = new Date().toISOString();
    const started = Date.now();
    let status = 'captured';
    let error = '';
    try {
        await state.run(ctx);
    } catch (cause) {
        if (cause instanceof Error && cause.name === 'VisualStateUnavailable') {
            status = 'na';
            error = cause.message;
        } else {
            status = 'error';
            error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
        }
    } finally {
        ctx.setSilent(false);
    }
    const durationMs = Date.now() - started;
    const label =
        runOptions.silent === true
            ? 'PRE'
            : status === 'captured'
              ? 'OK'
              : status === 'na'
                ? 'NA'
                : 'ERR';
    console.log(
        `${label}  ${String(state.index).padStart(2, '0')} ${state.title}（${durationMs} ms）`
    );
    if (error !== '') {
        console.error(`     ${error.split('\n')[0]}`);
    }
    return {
        index: state.index,
        group: stateGroupOf(state.index),
        slug: state.slug,
        title: state.title,
        status,
        error,
        startedAt,
        durationMs,
        steps: [...ctx.steps],
        shots: [...ctx.shots]
    };
}

/**
 * 主流程。
 *
 * @returns {Promise<void>} 完成。
 */
async function main() {
    const options = parseArgs(process.argv.slice(2));
    cdpPort = options.port;
    cdpEndpoint = `http://127.0.0.1:${cdpPort}`;
    const states = STATES.filter(
        state =>
            stateMatches(state, options.only) &&
            (options.group === '' || stateGroupOf(state.index) === options.group)
    );
    if (states.length === 0) {
        throw new Error(
            `--only/--group 没有匹配的状态：${options.only || '(全部)'} / ${options.group || '(全部分组)'}`
        );
    }
    if (options.only !== '' && states.length > 1) {
        throw new Error(`--only 匹配到 ${states.length} 个状态，请用序号或 slug 精确指定`);
    }
    await mkdir(options.out, {recursive: true});
    const manifest = {
        tool: 'tests/visual/capture.mjs',
        url: options.url,
        viewport: `${options.viewport.width}x${options.viewport.height}`,
        narrowViewport: `${NARROW_VIEWPORT.width}x${NARROW_VIEWPORT.height}`,
        group: options.group,
        startedAt: new Date().toISOString(),
        finishedAt: '',
        chrome: {binary: '', owned: false},
        states: [],
        console: []
    };
    let launched = null;
    let target = null;
    let client = null;
    try {
        const reuse = await isCdpAlive();
        if (reuse) {
            console.log(`复用已运行的 CDP：${cdpEndpoint}`);
            manifest.chrome.owned = false;
        } else {
            const binary = resolveChromeBinary(options.chrome);
            console.log(`启动 Chrome：${binary}`);
            launched = await launchChrome(binary);
            manifest.chrome = {binary, owned: true};
        }
        target = await createTarget();
        client = await connectCdp(target.webSocketDebuggerUrl);
        manifest.console = client.consoleLines;
        await client.send('Page.enable');
        await client.send('Runtime.enable');
        await client.send('Log.enable');
        await client.send('Emulation.setDeviceMetricsOverride', {
            width: options.viewport.width,
            height: options.viewport.height,
            deviceScaleFactor: 1,
            mobile: false
        });
        await installMockTauriHost({send: client.send});
        const ctx = createContext(client, options);
        ctx.note(`导航到 ${options.url}`);
        await client.send('Page.navigate', {url: options.url});
        await ctx.waitFor(
            `document.querySelector('.library') !== null &&
             document.querySelector('.project-card') !== null`,
            '作品库与示例作品卡片',
            FIRST_PAINT_TIMEOUT_MS
        );
        await ctx.sleep(1200);
        const plan = [];
        // `--only` / `--group` 从依赖编辑器的状态起跑时，先静默打开示例作品。
        if (
            (options.only !== '' || options.group !== '') &&
            EDITOR_DEPENDENT_STATES.has(states[0].index)
        ) {
            const editorState = STATES.find(state => state.index === 4);
            plan.push({state: editorState, silent: true});
        }
        for (const state of states) {
            plan.push({state, silent: false});
        }
        for (const item of plan) {
            const record = await runState(item.state, ctx, {silent: item.silent});
            if (!item.silent) {
                manifest.states.push(record);
            }
        }
    } catch (cause) {
        console.error(cause instanceof Error ? (cause.stack ?? cause.message) : String(cause));
        process.exitCode = 1;
        manifest.error = cause instanceof Error ? cause.message : String(cause);
    } finally {
        manifest.finishedAt = new Date().toISOString();
        manifest.console = client === null ? [] : [...client.consoleLines];
        client?.close();
        if (target !== null) {
            await closeTarget(target.id);
        }
        if (launched !== null) {
            await stopChrome(launched);
        }
        await writeFile(
            join(options.out, 'manifest.json'),
            `${JSON.stringify(manifest, null, 2)}\n`
        );
        const captured = manifest.states.filter(state => state.status === 'captured').length;
        const na = manifest.states.filter(state => state.status === 'na').length;
        const errors = manifest.states.filter(state => state.status === 'error').length;
        console.log(
            `完成：${captured} 张状态截图，${na} 个 N/A，${errors} 个失败；输出 ${options.out}`
        );
        if (errors > 0) {
            process.exitCode = 1;
        }
    }
}

await main();
