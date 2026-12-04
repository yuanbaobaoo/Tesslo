// 麦克风响度公式单测（官方 `scratch-audio/src/Loudness.js` 口径）。
//
// loudness.ts 里公式是纯函数（不碰 DOM/Audio），node:test 直接跑；
// 采集器本身要真设备，不在单测覆盖范围。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    LOUDNESS_UNWIRED,
    LoudnessMonitor,
    computeLoudness,
    usesLoudnessBlocks
} from '../apps/ui/src/stage/loudness.ts';

/**
 * 造一段恒定幅度的时域样本。
 *
 * @param amplitude - 样本幅度。
 * @param count - 样本个数。
 * @returns 时域样本。
 */
function constantSamples(amplitude: number, count: number): Float32Array {
    return new Float32Array(count).fill(amplitude);
}

/**
 * 造一段正弦时域样本。
 *
 * @param amplitude - 幅度。
 * @param count - 样本个数。
 * @returns 时域样本。
 */
function sineSamples(amplitude: number, count: number): Float32Array {
    const samples = new Float32Array(count);
    for (let index = 0; index < count; index += 1) {
        samples[index] = amplitude * Math.sin((2 * Math.PI * index) / count);
    }
    return samples;
}

test('响度公式：静音读数为 0', () => {
    const reading = computeLoudness(constantSamples(0, 64), 0);
    assert.equal(reading.value, 0);
    assert.equal(reading.rms, 0);
});

test('响度公式：恒定幅度走 sqrt(rms*1.63)*100 并四舍五入', () => {
    // rms = 0.5 → sqrt(0.5*1.63) = 0.902773… → 90.2773… → 90
    const reading = computeLoudness(constantSamples(0.5, 64), 0);
    assert.equal(reading.value, 90);
});

test('响度公式：正弦波按均方根取值（幅度 1 的正弦 rms ≈ 0.7071）', () => {
    // rms = 1/√2 ≈ 0.70711 → sqrt(0.70711*1.63) ≈ 1.0736 → 107.36 → 封顶 100
    const reading = computeLoudness(sineSamples(1, 256), 0);
    assert.equal(reading.value, 100);
});

test('响度公式：上限封顶 100（幅度 2 远超满量程）', () => {
    const reading = computeLoudness(constantSamples(2, 64), 0);
    assert.equal(reading.value, 100);
});

test('响度公式：下降沿平滑按上一拍的 0.6 回落', () => {
    // 首拍：幅度 0.5 → rms 0.5，读数 90，rms 存 0.5。
    const first = computeLoudness(constantSamples(0.5, 64), 0);
    assert.equal(first.value, 90);
    assert.equal(first.rms, 0.5);
    // 第二拍静音：本拍 rms 为 0，但按上一拍 0.5 * 0.6 = 0.3 回落。
    const second = computeLoudness(constantSamples(0, 64), first.rms);
    assert.equal(second.rms, 0.3);
    // sqrt(0.3*1.63) = 0.6994… → 69.94… → 70
    assert.equal(second.value, 70);
});

test('响度公式：响度上升沿不受上一拍影响', () => {
    const quiet = computeLoudness(constantSamples(0.1, 64), 0);
    const loud = computeLoudness(constantSamples(0.5, 64), quiet.rms);
    assert.equal(loud.value, 90);
});

test('响度公式：读数是 0–100 的整数', () => {
    for (const amplitude of [0, 0.05, 0.1, 0.2, 0.33, 0.5, 0.75, 1]) {
        const reading = computeLoudness(constantSamples(amplitude, 128), 0);
        assert.ok(Number.isInteger(reading.value), `读数应为整数：${reading.value}`);
        assert.ok(reading.value >= 0 && reading.value <= 100, `读数应在区间内：${reading.value}`);
    }
});

test('响度公式：未接线的读数是 -1', () => {
    assert.equal(LOUDNESS_UNWIRED, -1);
});

test('响度积木判定：识别 sensing_loudness', () => {
    const project = {
        targets: [
            {
                isStage: true,
                blocks: {
                    hat: {opcode: 'event_whenflagclicked', fields: {}, inputs: {}},
                    rep: {opcode: 'sensing_loudness', fields: {}, inputs: {}}
                }
            }
        ]
    };
    assert.equal(usesLoudnessBlocks(project), true);
});

test('响度积木判定：识别 sensing_loud', () => {
    const project = {
        targets: [
            {
                isStage: false,
                blocks: {
                    rep: {opcode: 'sensing_loud', fields: {}, inputs: {}}
                }
            }
        ]
    };
    assert.equal(usesLoudnessBlocks(project), true);
});

test('响度积木判定：识别「响度 > N」帽子（字段直挂）', () => {
    const project = {
        targets: [
            {
                isStage: true,
                blocks: {
                    hat: {
                        opcode: 'event_whengreaterthan',
                        fields: {WHENGREATERTHANMENU: ['LOUDNESS', null]},
                        inputs: {VALUE: [1, [4, '10']]}
                    }
                }
            }
        ]
    };
    assert.equal(usesLoudnessBlocks(project), true);
});

test('响度积木判定：识别「响度 > N」帽子（影子菜单块）', () => {
    const project = {
        targets: [
            {
                isStage: true,
                blocks: {
                    hat: {
                        opcode: 'event_whengreaterthan',
                        fields: {},
                        inputs: {WHENGREATERTHANMENU: [1, 'menu'], VALUE: [1, [4, '10']]}
                    },
                    menu: {
                        opcode: 'event_whengreaterthanmenu',
                        fields: {WHENGREATERTHANMENU: ['LOUDNESS', null]},
                        inputs: {}
                    }
                }
            }
        ]
    };
    assert.equal(usesLoudnessBlocks(project), true);
});

test('响度积木判定：计时器帽子不算响度积木', () => {
    const project = {
        targets: [
            {
                isStage: true,
                blocks: {
                    hat: {
                        opcode: 'event_whengreaterthan',
                        fields: {WHENGREATERTHANMENU: ['TIMER', null]},
                        inputs: {VALUE: [1, [4, '10']]}
                    }
                }
            }
        ]
    };
    assert.equal(usesLoudnessBlocks(project), false);
});

test('响度积木判定：普通积木工程不申请权限', () => {
    const project = {
        targets: [
            {
                isStage: true,
                blocks: {
                    hat: {opcode: 'event_whenflagclicked', fields: {}, inputs: {}},
                    move: {opcode: 'motion_movesteps', fields: {}, inputs: {STEPS: [1, [4, '10']]}}
                }
            }
        ]
    };
    assert.equal(usesLoudnessBlocks(project), false);
});

test('响度积木判定：非法输入按不涉及处理', () => {
    assert.equal(usesLoudnessBlocks(null), false);
    assert.equal(usesLoudnessBlocks(undefined), false);
    assert.equal(usesLoudnessBlocks({}), false);
    assert.equal(usesLoudnessBlocks({targets: 'x'}), false);
    assert.equal(usesLoudnessBlocks({targets: [null, 3]}), false);
});

/**
 * 采集器测试用的假环境：宿主命令、navigator.mediaDevices 与 AudioContext。
 */
interface MicEnvironment {
    /**
     * 事件顺序记录（'permission' / 'getUserMedia'）。
     */
    readonly order: string[];
    /**
     * 宿主命令调用次数。
     */
    hostCalls: number;
    /**
     * GetUserMedia 调用次数。
     */
    mediaCalls: number;
    /**
     * GetUserMedia 收到的约束（逐次记录）。
     */
    readonly constraints: unknown[];
    /**
     * 已创建的假 AudioContext 实例（按创建顺序）。
     */
    readonly contexts: FakeAudioContext[];
    /**
     * 恢复原环境。
     */
    restore(): void;
}

/**
 * 假 AudioContext 实例（可控状态与 resume 行为）。
 */
interface FakeAudioContext {
    /**
     * 上下文状态。
     */
    state: 'running' | 'suspended' | 'closed';
    /**
     * Resume 调用次数。
     */
    resumeCalls: number;
}

/**
 * 假 AudioContext 的行为开关。
 */
interface FakeContextOptions {
    /**
     * 第几次 resume 之后才恢复到 running；不设表示永不恢复。
     */
    recoversAfter?: number;
    /**
     * Resume 是否抛 InvalidStateError。
     */
    throws?: boolean;
    /**
     * Analyser 读到的样本幅度。
     */
    amplitude?: number;
}

/**
 * 造一个可控状态的假 AudioContext 构造器。
 *
 * @param state - 初始状态。
 * @param options - 行为开关。
 * @param instances - 已创建实例的登记表（按创建顺序）。
 * @returns 假 AudioContext 构造器。
 */
function makeFakeContextClass(
    state: 'running' | 'suspended' | 'closed',
    options: FakeContextOptions,
    instances: FakeAudioContext[]
): new () => unknown {
    return class {
        public state: 'running' | 'suspended' | 'closed' = state;
        public resumeCalls = 0;

        public constructor() {
            instances.push(this as unknown as FakeAudioContext);
        }

        public async resume(): Promise<void> {
            this.resumeCalls += 1;
            if (options.throws === true) {
                const error = new Error('Cannot resume a closed AudioContext');
                error.name = 'InvalidStateError';
                throw error;
            }
            if (options.recoversAfter !== undefined && this.resumeCalls >= options.recoversAfter) {
                this.state = 'running';
            }
        }

        public createAnalyser(): {
            fftSize: number;
            getFloatTimeDomainData: (buffer: Float32Array) => void;
        } {
            const amplitude = options.amplitude ?? 0;
            return {
                fftSize: 2048,
                getFloatTimeDomainData: (buffer: Float32Array) => {
                    buffer.fill(amplitude);
                }
            };
        }

        public createMediaStreamSource(): {connect: () => void} {
            return {connect: () => {}};
        }

        public async close(): Promise<void> {
            this.state = 'closed';
        }
    };
}

/**
 * 挂一套假麦克风环境。
 *
 * @param hostOutcome - 宿主返回值；抛错则模拟宿主失败。
 * @param gate - 宿主返回的挂起闸门（用于观察申请期间的读数）。
 * @param contextOptions - 假 AudioContext 的初始状态与行为；不传时用「running 且可恢复」。
 * @returns 假环境句柄。
 */
function installMicEnvironment(
    hostOutcome: {granted: boolean; prompted: boolean} | Error,
    gate?: {release: () => void},
    contextOptions?: FakeContextOptions & {state?: 'running' | 'suspended' | 'closed'}
): MicEnvironment {
    const globals = globalThis as {
        window?: unknown;
        __TAURI_INTERNALS__?: unknown;
        navigator?: unknown;
        AudioContext?: unknown;
    };
    const originalInternals = globals.__TAURI_INTERNALS__;
    const originalNavigator = globals.navigator;
    const originalAudioContext = globals.AudioContext;
    globals.window = globals;
    const order: string[] = [];
    const contexts: FakeAudioContext[] = [];
    const constraints: unknown[] = [];
    const state: MicEnvironment = {
        order,
        hostCalls: 0,
        mediaCalls: 0,
        constraints,
        contexts,
        restore: () => {
            if (originalInternals === undefined) {
                delete globals.__TAURI_INTERNALS__;
            } else {
                Object.defineProperty(globals, '__TAURI_INTERNALS__', {
                    value: originalInternals,
                    configurable: true,
                    writable: true
                });
            }
            Object.defineProperty(globals, 'navigator', {
                value: originalNavigator,
                configurable: true,
                writable: true
            });
            Object.defineProperty(globals, 'AudioContext', {
                value: originalAudioContext,
                configurable: true,
                writable: true
            });
        }
    };
    Object.defineProperty(globals, '__TAURI_INTERNALS__', {
        value: {
            invoke: async (command: string) => {
                state.hostCalls += 1;
                order.push(command);
                if (hostOutcome instanceof Error) {
                    throw hostOutcome;
                }
                if (gate !== undefined) {
                    await new Promise<void>(resolve => {
                        gate.release = resolve;
                    });
                }
                return {...hostOutcome};
            }
        },
        configurable: true,
        writable: true
    });
    Object.defineProperty(globals, 'navigator', {
        value: {
            mediaDevices: {
                getUserMedia: async (constraintsArg: unknown) => {
                    state.mediaCalls += 1;
                    order.push('getUserMedia');
                    constraints.push(constraintsArg);
                    return {getTracks: () => [{stop: () => {}}]};
                }
            }
        },
        configurable: true,
        writable: true
    });
    const fakeContextClass = makeFakeContextClass(
        contextOptions?.state ?? 'running',
        {
            // 默认假上下文一开始就在 running；显式给了 state 的用例默认「永不恢复」，
            // 由用例自己用 recoversAfter 决定第几次 resume 后才恢复。
            recoversAfter: contextOptions === undefined ? 0 : undefined,
            ...contextOptions
        },
        contexts
    );
    Object.defineProperty(globals, 'AudioContext', {
        value: fakeContextClass,
        configurable: true,
        writable: true
    });
    return state;
}

test('响度采集：先申请系统权限再开流（顺序不能反）', async () => {
    const env = installMicEnvironment({granted: true, prompted: true});
    try {
        const monitor = new LoudnessMonitor();
        assert.equal(await monitor.start(), true);
        assert.deepEqual(env.order, ['device_permission_request', 'getUserMedia']);
        assert.equal(monitor.available(), true);
    } finally {
        env.restore();
    }
});

test('响度采集：权限未授予时不碰 getUserMedia，读数恒为 -1', async () => {
    const env = installMicEnvironment({granted: false, prompted: true});
    try {
        const monitor = new LoudnessMonitor();
        assert.equal(await monitor.start(), false);
        assert.equal(env.mediaCalls, 0, '未授权不得调用 getUserMedia');
        assert.equal(monitor.value(), LOUDNESS_UNWIRED);
        assert.equal(monitor.available(), false);
    } finally {
        env.restore();
    }
});

test('响度采集：宿主通道异常时静默降级且不再重试', async () => {
    const env = installMicEnvironment(new Error('[E_IO] 通道故障'));
    try {
        const monitor = new LoudnessMonitor();
        assert.equal(await monitor.start(), false);
        assert.equal(env.mediaCalls, 0);
        // 第二次调用不再申请（不反复弹窗）。
        assert.equal(await monitor.start(), false);
        assert.equal(env.hostCalls, 1);
        assert.equal(monitor.value(), LOUDNESS_UNWIRED);
    } finally {
        env.restore();
    }
});

test('响度采集：申请期间读数为 -1（不打断积木推进）', async () => {
    const gate: {release: () => void} = {release: () => undefined};
    const env = installMicEnvironment({granted: true, prompted: true}, gate);
    try {
        const monitor = new LoudnessMonitor();
        const starting = monitor.start();
        // 宿主还没回：读数保持未接线。
        assert.equal(monitor.value(), LOUDNESS_UNWIRED);
        gate.release();
        assert.equal(await starting, true);
        assert.equal(env.mediaCalls, 1);
    } finally {
        env.restore();
    }
});

test('响度采集：上下文挂起时读数为 -1（不是误导性的 0），并自动尝试恢复', async () => {
    // 假上下文恒为 suspended：resume 被调用但状态不变。
    const env = installMicEnvironment({granted: true, prompted: true}, undefined, {
        state: 'suspended'
    });
    try {
        const monitor = new LoudnessMonitor();
        // 挂起不算致命：采集器保留，等 value() 逐拍重试。
        assert.equal(await monitor.start(), true);
        assert.equal(monitor.available(), true);
        // 关键：不能返回 0——0 会被读成「环境真的没声音」。
        assert.equal(monitor.value(), LOUDNESS_UNWIRED);
        assert.equal(monitor.value(), LOUDNESS_UNWIRED);
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.ok((env.contexts[0]?.resumeCalls ?? 0) >= 2, '挂起时应自动尝试 resume');
    } finally {
        env.restore();
    }
});

test('响度采集：上下文恢复 running 后读数回到真实值', async () => {
    // 第一次 resume（start() 里）不恢复，第二次（value() 触发）才恢复。
    const env = installMicEnvironment({granted: true, prompted: true}, undefined, {
        state: 'suspended',
        recoversAfter: 2,
        amplitude: 0.5
    });
    try {
        const monitor = new LoudnessMonitor();
        assert.equal(await monitor.start(), true);
        // 初始挂起：未接线（不是 0）。
        assert.equal(monitor.value(), LOUDNESS_UNWIRED);
        // 等待自动恢复完成后再读。
        await new Promise(resolve => setTimeout(resolve, 0));
        // 已 running：读数是真实响度（幅度 0.5 → rms 0.5 → 90）。
        assert.equal(monitor.value(), 90);
    } finally {
        env.restore();
    }
});

test('响度采集：上下文已关闭时采集失败且读数为 -1', async () => {
    const env = installMicEnvironment({granted: true, prompted: true}, undefined, {
        state: 'closed'
    });
    try {
        const monitor = new LoudnessMonitor();
        // 已关闭的上下文无法再 resume：采集整体失败。
        assert.equal(await monitor.start(), false);
        assert.equal(monitor.available(), false);
        assert.equal(monitor.value(), LOUDNESS_UNWIRED);
    } finally {
        env.restore();
    }
});

test('响度采集：start() 里 resume 抛错也不静默吞（仍挂起则保留采集器）', async () => {
    const env = installMicEnvironment({granted: true, prompted: true}, undefined, {
        state: 'suspended',
        throws: true
    });
    try {
        const monitor = new LoudnessMonitor();
        // resume 抛错但上下文没关：不是致命失败，采集器保留待重试。
        assert.equal(await monitor.start(), true);
        assert.equal(monitor.value(), LOUDNESS_UNWIRED);
    } finally {
        env.restore();
    }
});

test('响度采集：采集约束用官方默认口径 {audio: true}（不关 EC/NS/AGC）', async () => {
    const env = installMicEnvironment({granted: true, prompted: true});
    try {
        const monitor = new LoudnessMonitor();
        assert.equal(await monitor.start(), true);
        // 官方 scratch-audio Loudness.js 与 scratch-gui audio-recorder.js 都用默认约束。
        assert.deepEqual(env.constraints, [{audio: true}]);
    } finally {
        env.restore();
    }
});
