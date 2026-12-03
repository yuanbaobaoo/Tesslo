// 页面层音频自愈单测（stage/audio-recovery.ts 的包装与恢复触发）。
//
// Node 下没有 DOM 与 WebAudio，用模块内手写的 mock 替换 AudioContext /
// window / document（风格同 music-audio.test.ts）：验证包装替换与跟踪、
// statechange 与手势/可见性 kick 只补非 running、进行中 resume 不重复、
// rejection 被吞、__tessloResumeAudio 的 force 语义与重复 install 幂等。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    __resetAudioRecoveryForTests,
    installAudioRecovery,
    trackedAudioContextCount
} from '../apps/ui/src/stage/audio-recovery.ts';

/**
 * 上下文状态（与 WebAudio 的 running / suspended / closed 对齐）。
 */
type FakeState = 'running' | 'suspended' | 'closed';
/**
 * Resume 行为：resolve 正常恢复；reject 模拟缺手势被拒；manual 由测试手动放行。
 */
type ResumeBehavior = 'resolve' | 'reject' | 'manual';

/**
 * 页面事件目标桩：登记监听并允许测试按事件类型手动派发。
 */
interface FakeEventTarget {
    handlers: Map<string, Array<(event?: unknown) => void>>;
    addEventListener: (type: string, listener: (event?: unknown) => void) => void;
    removeEventListener: (type: string, listener: (event?: unknown) => void) => void;
    fire: (type: string, event?: unknown) => void;
}

/**
 * Window 桩（多出 AudioContext 字段与 hidden 之外的页面状态）。
 */
interface FakeWindow extends FakeEventTarget {
    AudioContext?: unknown;
}

/**
 * Document 桩（多出可见性标志）。
 */
interface FakeDocument extends FakeEventTarget {
    hidden: boolean;
}

/**
 * AudioContext 桩：记录 resume/suspend 调用与 statechange 监听，行为可控。
 */
class FakeAudioContext {
    /**
     * 当前状态（默认挂起，模拟无手势创建的上下文）。
     */
    state: FakeState = 'suspended';
    /**
     * Resume 行为开关。
     */
    behavior: ResumeBehavior = 'resolve';
    /**
     * 构造参数（验证包装透传）。
     */
    readonly options: unknown;
    /**
     * 每次 resume 调用时所处的状态（按序）。
     */
    readonly resumeCalls: FakeState[] = [];
    /**
     * 每次 suspend 调用时所处的状态（按序）。
     */
    readonly suspendCalls: FakeState[] = [];
    /**
     * Statechange 监听（由包装层注册）。
     */
    private readonly listeners = new Map<string, Array<() => void>>();
    /**
     * Manual 模式下未放行的 resume resolver。
     */
    private readonly pendingResolves: Array<() => void> = [];

    constructor(options?: unknown) {
        this.options = options;
    }

    /**
     * 登记事件监听（包装层只挂 statechange）。
     */
    addEventListener(type: string, listener: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    /**
     * 恢复上下文：按 behavior 决定 resolve / reject / 手动放行；成功即转 running。
     */
    resume(): Promise<void> {
        this.resumeCalls.push(this.state);
        if (this.behavior === 'reject') {
            return Promise.reject(new Error('gesture required'));
        }
        if (this.behavior === 'manual') {
            return new Promise(resolve => {
                this.pendingResolves.push(resolve);
            });
        }
        this.state = 'running';
        return Promise.resolve();
    }

    /**
     * 挂起上下文（状态同步变 suspended，像真实浏览器一样）。
     */
    suspend(): Promise<void> {
        this.suspendCalls.push(this.state);
        this.state = 'suspended';
        return Promise.resolve();
    }

    /**
     * 测试手动触发 statechange（模拟状态变化事件派发）。
     */
    dispatchStateChange(): void {
        for (const listener of this.listeners.get('statechange') ?? []) {
            listener();
        }
    }

    /**
     * 放行全部 manual 挂起的 resume（模拟浏览器最终完成恢复）。
     */
    settleResume(): void {
        for (const resolve of this.pendingResolves.splice(0)) {
            resolve();
        }
    }
}

/**
 * 造一个记录监听的事件目标桩。
 *
 * @param extra - 目标上的额外字段（window 的 AudioContext / document 的 hidden）。
 * @returns 事件目标桩。
 */
function makeEventTarget(extra: Record<string, unknown> = {}): FakeEventTarget {
    const handlers = new Map<string, Array<(event?: unknown) => void>>();
    const target = {
        handlers,
        ...extra,
        addEventListener(type: string, listener: (event?: unknown) => void): void {
            const list = handlers.get(type) ?? [];
            list.push(listener);
            handlers.set(type, list);
        },
        removeEventListener(type: string, listener: (event?: unknown) => void): void {
            handlers.set(
                type,
                (handlers.get(type) ?? []).filter(item => item !== listener)
            );
        },
        fire(type: string, event?: unknown): void {
            for (const listener of handlers.get(type) ?? []) {
                listener(event);
            }
        }
    } as FakeEventTarget;
    return target;
}

/**
 * 统计桩目标上登记的监听总数（各事件类型求和）。
 *
 * @param target - Window / document 桩。
 * @returns 监听总数。
 */
function countHandlers(target: FakeEventTarget): number {
    let total = 0;
    for (const list of target.handlers.values()) {
        total += list.length;
    }
    return total;
}

/**
 * 造一套全新全局（window / document / 原生 AudioContext 类）并安装包装层。
 *
 * @param contextCount - 安装后顺手创建的被跟踪上下文数量。
 * @returns Window / document 桩与按序创建的上下文。
 */
function setup(contextCount = 0): {
    window: FakeWindow;
    document: FakeDocument;
    contexts: FakeAudioContext[];
} {
    __resetAudioRecoveryForTests();
    const fakeWindow = makeEventTarget({AudioContext: FakeAudioContext}) as FakeWindow;
    const fakeDocument = makeEventTarget({hidden: false}) as FakeDocument;
    (globalThis as unknown as {window: unknown; document: unknown}).window = fakeWindow;
    (globalThis as unknown as {window: unknown; document: unknown}).document = fakeDocument;
    installAudioRecovery();
    const contexts: FakeAudioContext[] = [];
    for (let index = 0; index < contextCount; index += 1) {
        contexts.push(new (fakeWindow.AudioContext as unknown as new () => FakeAudioContext)());
    }
    return {window: fakeWindow, document: fakeDocument, contexts};
}

/**
 * 排空微任务队列（mock 全部即时 resolve；等 finally 清理 in-flight 落地）。
 */
async function flush(): Promise<void> {
    for (let round = 0; round < 4; round += 1) {
        await new Promise<void>(resolve => setImmediate(resolve));
    }
}

/**
 * 把 window 桩上的全局恢复入口还原为可调用形态。
 *
 * @param window - Window 桩。
 * @returns __tessloResumeAudio 函数。
 */
function resumeAudio(window: FakeWindow): (force: boolean) => number {
    return (window as unknown as {__tessloResumeAudio: (force: boolean) => number})
        .__tessloResumeAudio;
}

test('包装替换 window.AudioContext，new 出的实例被跟踪且 instanceof 成立', () => {
    const {window, contexts} = setup(2);
    assert.notEqual(window.AudioContext, FakeAudioContext, '构造器已被替换');
    assert.equal(trackedAudioContextCount(), 2, '每个实例都被跟踪');
    assert.ok(contexts[0] instanceof FakeAudioContext, '原型链仍是原生类');
    // 构造参数原样透传（master：new NativeAC(...args)）。
    const third = new (window.AudioContext as unknown as new (
        options: unknown
    ) => FakeAudioContext)({
        sampleRate: 8000
    });
    assert.deepEqual(third.options, {sampleRate: 8000});
    assert.equal(trackedAudioContextCount(), 3);
});

test('statechange 变 suspended 触发一次 resume，running 时不触发', async () => {
    const {contexts} = setup(1);
    const context = contexts[0]!;
    context.state = 'suspended';
    context.dispatchStateChange();
    await flush();
    assert.equal(context.resumeCalls.length, 1, '挂起态补一次 resume');
    context.state = 'running';
    context.dispatchStateChange();
    await flush();
    assert.equal(context.resumeCalls.length, 1, 'running 态不再触发');
});

test('手势事件只 kick 非 running 的上下文', async () => {
    const {document, contexts} = setup(2);
    const [running, suspended] = contexts as [FakeAudioContext, FakeAudioContext];
    running.state = 'running';
    suspended.state = 'suspended';
    for (const type of ['pointerdown', 'touchend', 'keydown']) {
        suspended.state = 'suspended';
        document.fire(type);
        await flush();
    }
    assert.equal(running.resumeCalls.length, 0, 'running 不被 kick');
    assert.equal(suspended.resumeCalls.length, 3, '三类手势各触发一次');
});

test('同一上下文进行中的 resume 不重复发起', async () => {
    const {document, contexts} = setup(1);
    const context = contexts[0]!;
    context.behavior = 'manual';
    context.state = 'suspended';
    context.dispatchStateChange();
    assert.equal(context.resumeCalls.length, 1, '发起一次 resume');
    context.dispatchStateChange();
    document.fire('pointerdown');
    assert.equal(context.resumeCalls.length, 1, '进行中不再重复发起');
    context.settleResume();
    await flush();
    context.state = 'suspended';
    context.dispatchStateChange();
    assert.equal(context.resumeCalls.length, 2, '完成后下一次 kick 可重新发起');
});

test('resume 被 reject（缺手势）时吞掉不抛，且留给下一次 kick 重试', async () => {
    const {window, document, contexts} = setup(1);
    const context = contexts[0]!;
    context.behavior = 'reject';
    context.state = 'suspended';
    context.dispatchStateChange();
    await flush();
    assert.equal(context.resumeCalls.length, 1, '失败的 resume 被吞掉未抛出');
    document.fire('pointerdown');
    await flush();
    window.fire('focus');
    await flush();
    assert.equal(context.resumeCalls.length, 3, '失败后每一次 kick 都重新发起');
});

test('__tessloResumeAudio(false) 只补非 running，closed 被过滤，返回触达数', async () => {
    const {window, contexts} = setup(3);
    const [running, suspended, closed] = contexts as [
        FakeAudioContext,
        FakeAudioContext,
        FakeAudioContext
    ];
    running.state = 'running';
    suspended.state = 'suspended';
    closed.state = 'closed';
    assert.equal(resumeAudio(window)(false), 1, '只有 suspended 的上下文被触达');
    await flush();
    assert.equal(running.resumeCalls.length, 0);
    assert.equal(suspended.resumeCalls.length, 1);
    assert.equal(closed.resumeCalls.length, 0, 'closed 的上下文不参与恢复');
});

test('__tessloResumeAudio(true)：running 走 suspend→resume，suspended 只 resume', async () => {
    const {window, contexts} = setup(2);
    const [running, suspended] = contexts as [FakeAudioContext, FakeAudioContext];
    running.state = 'running';
    suspended.state = 'suspended';
    resumeAudio(window)(true);
    await flush();
    assert.deepEqual(running.suspendCalls, ['running'], '强制路径先 suspend');
    assert.equal(running.resumeCalls.length, 1, 'suspend 后 resume 回 running');
    assert.equal(running.state, 'running');
    assert.equal(suspended.suspendCalls.length, 0, '挂起态不重复 suspend');
    assert.equal(suspended.resumeCalls.length, 1);
});

test('visibilitychange 只在回到可见时 kick，pageshow 只在 persisted 时，focus 总是', async () => {
    const {window, document, contexts} = setup(1);
    const context = contexts[0]!;
    context.state = 'suspended';
    document.hidden = true;
    document.fire('visibilitychange');
    await flush();
    assert.equal(context.resumeCalls.length, 0, '后台不可见不 kick');
    document.hidden = false;
    document.fire('visibilitychange');
    await flush();
    assert.equal(context.resumeCalls.length, 1, '回到可见 kick');
    window.fire('pageshow', {persisted: false});
    await flush();
    assert.equal(context.resumeCalls.length, 1, '普通 pageshow 不 kick');
    context.state = 'suspended';
    window.fire('pageshow', {persisted: true});
    await flush();
    assert.equal(context.resumeCalls.length, 2, 'bfcache 回显 kick');
    context.state = 'suspended';
    window.fire('focus');
    await flush();
    assert.equal(context.resumeCalls.length, 3, '聚焦 kick');
});

test('重复 install 幂等：不重复包装、不重复注册、不重复跟踪', () => {
    const {window, document, contexts} = setup(1);
    const wrapped = window.AudioContext;
    const windowListeners = countHandlers(window);
    const documentListeners = countHandlers(document);
    installAudioRecovery();
    assert.equal(window.AudioContext, wrapped, '构造器身份不变（无二次包装）');
    assert.equal(countHandlers(window), windowListeners, 'window 监听不重复注册');
    assert.equal(countHandlers(document), documentListeners, 'document 监听不重复注册');
    assert.equal(trackedAudioContextCount(), contexts.length, '跟踪表不受重复 install 影响');
});

test('__resetAudioRecoveryForTests 复位干净且可重新安装', async () => {
    const first = setup(1);
    __resetAudioRecoveryForTests();
    assert.equal(first.window.AudioContext, FakeAudioContext, '构造器还原为原生类');
    assert.equal(trackedAudioContextCount(), 0, '跟踪表清空');
    assert.equal(resumeAudio(first.window), undefined, '全局恢复入口已摘除');
    assert.equal(countHandlers(first.window), 0, 'window 监听全部移除');
    assert.equal(countHandlers(first.document), 0, 'document 监听全部移除');
    // 复位后重新安装，包装与恢复监听照常工作。
    const second = setup(1);
    const context = second.contexts[0]!;
    assert.notEqual(second.window.AudioContext, FakeAudioContext, '重新安装成功');
    assert.equal(trackedAudioContextCount(), 1, '复位前的实例不残留');
    context.state = 'suspended';
    second.document.fire('pointerdown');
    await flush();
    assert.equal(context.resumeCalls.length, 1, '重装后手势 kick 生效');
});
