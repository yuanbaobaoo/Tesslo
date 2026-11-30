// 差分驱动：自研核心 vs 官方 scratch-vm，同一份项目、同一套时钟。
//
// 两侧都把"预算时钟"换成"一拍只跑一轮"，并注入同一个假时钟；差异只应
// 来自实现。官方侧不接渲染器，核心侧也以 has_renderer=false 运行。
import {join} from 'node:path';
import {createRequire} from 'node:module';

import {REPO_ROOT, STEP_MS, TICKS} from './paths.ts';

const require2 = createRequire(import.meta.url);

export {CORPUS_DIR, STEP_MS, TICKS} from './paths.ts';
export {coreTrace, compareFrame} from './trace.ts';

// 官方语义引擎：dist 不入库，缺了给出可执行指引（与兼容矩阵一致）。
const engineDir: string = join(REPO_ROOT, 'vendor', 'scratch');
const vmFile: string = join(engineDir, 'scratch-vm', 'dist', 'node', 'scratch-vm.js');
let VirtualMachine: new () => OfficialVm;
try {
    VirtualMachine = require2(vmFile);
} catch (cause) {
    throw new Error(
        `缺少引擎 node 构建产物（差分基线需要官方语义引擎）：${vmFile}\n` +
        '请先执行 `pnpm build:compat-deps`。原始错误：' +
        String(cause)
    );
}

// 官方 VM 的最小结构投影（只声明测试用到的成员）。
interface OfficialTarget {
    getName(): string;
    getCustomState?(key: string): unknown;
    isOriginal?: boolean;
    x: number;
    y: number;
    direction: number;
    size: number;
    visible: boolean;
    effects?: Record<string, number>;
    rotationStyle?: string;
    currentCostume?: number;
    // scratch-vm 把列表也放在 variables 里（type === 'list'），按类型拆开。
    variables: Record<string, {name: string; value: unknown; type?: string}>;
    // 「停止全部」会触发声音扩展的清音效链，node 里用 Proxy 兜住任意方法。
    sprite?: {soundBank?: unknown} | null;
}

interface OfficialRuntime {
    targets: OfficialTarget[];
    currentStepTime: number;
    startHats(opcode: string, matchFields?: Record<string, unknown>, target?: OfficialTarget): void;
    _step(): void;
    sequencer: {timer: unknown};
    ioDevices?: {clock?: {resetProjectTimer?: () => void}};
    executableTargets: OfficialTarget[];
}

interface OfficialVm {
    runtime: OfficialRuntime;
    attachAudioEngine(engine: unknown): void;
    loadProject(input: Uint8Array | string): Promise<void>;
    postIOData(device: string, data: Record<string, unknown>): void;
}

// 音乐/声音扩展在加载期会触碰音频引擎：用 Proxy 全量吞掉（同兼容矩阵）。
const makeAudioEngineStub = (): object => {
    const soundBank = {stopAllSounds: (): void => undefined, playSound: (): void => undefined};
    return new Proxy({}, {
        get: (_target: object, property: string | symbol): unknown => {
            if (property === 'then') {
                return undefined;
            }
            if (property === 'ingestedSoundsFor') {
                return (): typeof soundBank => soundBank;
            }
            return async (): Promise<null> => null;
        }
    });
};

// 声音扩展在 stopAll / 清音效时会调用 soundBank 上的若干方法；node 里
// 不需要真实音频，用 Proxy 把任意属性都变成 no-op。
const noopSoundBank = (): object => new Proxy({}, {
    get: (_target: object, property: string | symbol): unknown => {
        if (property === 'then') {
            return undefined;
        }
        return (): void => undefined;
    }
});

// 一拍只跑一轮线程的预算时钟：第一次查询 0，之后无穷大。
const onePassTimer = (): {start: () => void; timeElapsed: () => number} => {
    let calls = 0;
    return {
        start: (): void => {
            calls = 0;
        },
        timeElapsed: (): number => {
            calls += 1;
            return calls === 1 ? 0 : Number.POSITIVE_INFINITY;
        }
    };
};

// 官方侧逐拍快照。
export interface OfficialClick {
    /** 第几拍注入（在推进该拍之前）。 */
    readonly tick: number;
    /** 目标 ID 或名字。 */
    readonly target: string;
}

export interface OfficialKey {
    /** 第几拍按下。 */
    readonly tick: number;
    /** 浏览器风格的按键名（`a` / ` ` / `ArrowLeft` …）。 */
    readonly key: string;
}

export const officialTrace = async (
    project: Record<string, unknown>,
    clicks: readonly OfficialClick[] = [],
    keys: readonly OfficialKey[] = []
): Promise<Array<Record<string, unknown>>> => {
    const realNow: () => number = Date.now;
    let fakeNow = 0;
    Date.now = (): number => fakeNow;
    try {
        const vm = new VirtualMachine();
        vm.attachAudioEngine(makeAudioEngineStub());
        // 无头运行也要有输入设备的"零状态"：鼠标在画布中心（舞台坐标 0,0），
        // 没有按键按下。否则官方会读到 undefined，无法与真实运行比对。
        vm.postIOData('mouse', {x: 240, y: 180, canvasWidth: 480, canvasHeight: 360, isDown: false});
        vm.postIOData('keyboard', {key: 'none', isDown: false});
        await vm.loadProject(JSON.stringify(project));
        vm.runtime.currentStepTime = STEP_MS;
        for (const target of vm.runtime.targets) {
            if (target.sprite !== undefined && target.sprite !== null) {
                target.sprite.soundBank = noopSoundBank();
            }
        }
        // 用 startHats 而不是 vm.greenFlag()：后者会先 stopAll，触发声音扩展
        // 访问不存在的 soundBank。新项目没有要停的线程，语义等价。
        vm.runtime.startHats('event_whenflagclicked');
        vm.runtime.ioDevices?.clock?.resetProjectTimer?.();
        const frames: Array<Record<string, unknown>> = [];
        const pressedKeys = new Set<string>();
        for (let tick = 0; tick < TICKS; tick += 1) {
            fakeNow = tick * STEP_MS;
            for (const click of clicks) {
                if (click.tick !== tick) continue;
                const target = vm.runtime.targets.find(
                    item => item.getName() === click.target || (item as {id?: string}).id === click.target
                );
                if (target === undefined) continue;
                const opcode = target.getName() === 'Stage'
                    ? 'event_whenstageclicked'
                    : 'event_whenthisspriteclicked';
                vm.runtime.startHats(opcode, {}, target);
            }
            for (const entry of keys) {
                // 先松开上一拍的键，再按当前拍要按的键（设备只认状态变化）。
                for (const pressed of pressedKeys) {
                    vm.postIOData('keyboard', {key: pressed, isDown: false});
                }
                pressedKeys.clear();
                if (entry.tick === tick) {
                    vm.postIOData('keyboard', {key: entry.key, isDown: true});
                    pressedKeys.add(entry.key);
                }
            }
            vm.runtime.sequencer.timer = onePassTimer();
            vm.runtime._step();
            frames.push(officialSnapshot(vm.runtime));
        }
        return frames;
    } finally {
        Date.now = realNow;
    }
};

// 官方侧状态投影。
const officialSnapshot = (runtime: OfficialRuntime): Record<string, unknown> => {
    const targets: Record<string, unknown>[] = runtime.targets.map(target => {
        const variables: Record<string, string> = {};
        const lists: Record<string, string[]> = {};
        for (const [id, variable] of Object.entries(target.variables)) {
            if (variable.type === 'list') {
                lists[id] = (variable.value as unknown[]).map(item => String(item));
            } else if (variable.type !== 'broadcast_msg') {
                // 官方把广播消息也存成变量（type = broadcast_msg），不算用户变量。
                variables[id] = String(variable.value);
            }
        }
        return {
            name: target.getName(),
            isClone: target.isOriginal === false,
            x: target.x,
            y: target.y,
            direction: target.direction,
            size: target.size,
            visible: target.visible,
            // 拷贝而不是引用：官方原地改 effects，引用会让先前帧看到最终值。
            effects: {...target.effects},
            layer: runtime.executableTargets.indexOf(target),
            rotationStyle: target.rotationStyle,
            pen: (() => {
                const state = target.getCustomState?.('Scratch.pen') as {
                    penDown?: boolean;
                    color?: number;
                    saturation?: number;
                    brightness?: number;
                    transparency?: number;
                    penAttributes?: {diameter?: number};
                } | undefined;
                if (state === undefined) return null;
                return {
                    down: state.penDown === true,
                    size: state.penAttributes?.diameter ?? 0,
                    color: state.color ?? 0,
                    saturation: state.saturation ?? 0,
                    brightness: state.brightness ?? 0,
                    transparency: state.transparency ?? 0
                };
            })(),
            costume: target.currentCostume ?? -1,
            variables,
            lists
        };
    });
    return {targets};
};
