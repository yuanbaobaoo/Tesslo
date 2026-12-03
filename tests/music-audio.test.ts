// 音乐播放单测（stage/audio.ts 的 music 通道）。
//
// Node 下没有 WebAudio，用模块内手写的 mock 替换 AudioContext / fetch /
// document；验证倍速与增益取值、音符释放包络时刻、鼓不提前 stop、并发
// 上限、独立于工程声音的 stopAll、声部自动移出、采样缓存与预取。
import test from 'node:test';
import assert from 'node:assert/strict';

import {AssetCache} from '../apps/ui/src/stage/assets.ts';
import {AudioPlayer, MAX_MUSIC_VOICES} from '../apps/ui/src/stage/audio.ts';
import type {MusicCommand} from '../apps/ui/src/engine/wasm/frame.ts';

/**
 * AudioParam 记录器：记当前值与全部调度调用（供时刻断言）。
 */
class MockParam {
    value = 0;
    readonly calls: Array<{method: string; args: number[]}> = [];

    /**
     * 记录 setValueAtTime。
     */
    setValueAtTime(value: number, time: number): void {
        this.calls.push({method: 'setValueAtTime', args: [value, time]});
    }

    /**
     * 记录 linearRampToValueAtTime。
     */
    linearRampToValueAtTime(value: number, time: number): void {
        this.calls.push({method: 'linearRampToValueAtTime', args: [value, time]});
    }
}

/**
 * 源节点 mock：记录倍速、起播、stop 与事件回调。
 */
class MockSource {
    buffer: unknown = null;
    readonly playbackRate = new MockParam();
    /**
     * Start() 的时刻参数（无参起播记 0）。
     */
    readonly started: number[] = [];
    /**
     * Stop() 的时刻参数；空数组即从未被 stop。
     */
    readonly stopped: number[] = [];
    private readonly listeners = new Map<string, Array<() => void>>();

    /**
     * 连接下游节点（记录连接次数即可）。
     */
    connect(): void {}

    /**
     * 登记事件回调。
     */
    addEventListener(type: string, listener: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    /**
     * 测试手动触发 ended（模拟播放自然结束）。
     */
    end(): void {
        for (const listener of this.listeners.get('ended') ?? []) {
            listener();
        }
    }

    /**
     * 记录起播。
     */
    start(time?: number): void {
        this.started.push(time ?? 0);
    }

    /**
     * 记录 stop。
     */
    stop(time?: number): void {
        this.stopped.push(time ?? -1);
    }
}

/**
 * 增益节点 mock。
 */
class MockGain {
    readonly gain = new MockParam();
    readonly inputs: unknown[] = [];

    /**
     * 连接下游节点。
     */
    connect(node: unknown): void {
        this.inputs.push(node);
    }
}

/**
 * AudioContext mock：聚合全部节点与解码记录。
 */
class MockAudioContext {
    /**
     * 当前时刻（秒），测试固定 0 便于断言包络时刻。
     */
    currentTime = 0;
    state = 'running';
    readonly destination = {kind: 'destination'};
    readonly sources: MockSource[] = [];
    readonly gains: MockGain[] = [];
    readonly decodes: ArrayBuffer[] = [];

    /**
     * 恢复上下文（本 mock 恒 running）。
     */
    async resume(): Promise<void> {}

    /**
     * 新建源节点。
     */
    createBufferSource(): MockSource {
        const source = new MockSource();
        CONTEXTS.at(-1)?.sources.push(source);
        return source;
    }

    /**
     * 新建增益节点。
     */
    createGain(): MockGain {
        const gain = new MockGain();
        CONTEXTS.at(-1)?.gains.push(gain);
        return gain;
    }

    /**
     * 声像节点（工程声音命令路径用，music 不经过）。
     */
    createStereoPanner(): {pan: MockParam; connect: (node: unknown) => void} {
        const pan = new MockParam();
        return {pan, connect: () => {}};
    }

    /**
     * 解码音频（记录输入字节；按输入长度返回不同时长的缓冲，便于区分来源）。
     */
    async decodeAudioData(bytes: ArrayBuffer): Promise<AudioBuffer> {
        CONTEXTS.at(-1)?.decodes.push(bytes);
        const duration = bytes.byteLength === 0 ? 0.25 : 0.5;
        return {duration, sampleRate: 44_100} as AudioBuffer;
    }
}

/**
 * 全部创建过的上下文（每个用例取末位）。
 */
const CONTEXTS: MockAudioContext[] = [];
/**
 * Fetch 收到的 URL（按序）。
 */
const FETCH_CALLS: string[] = [];
/**
 * 下一次 fetch 对这个 URL 返回失败；null 表示全部成功。
 */
let FAIL_URL: string | null = null;

// Node 无 DOM 与 WebAudio：替换 document / AudioContext / fetch。
(globalThis as unknown as {document: {baseURI: string}}).document = {
    baseURI: 'http://localhost:5173/'
};
(globalThis as unknown as {AudioContext: unknown}).AudioContext = class extends MockAudioContext {
    constructor() {
        super();
        CONTEXTS.push(this);
    }
};
(globalThis as unknown as {fetch: unknown}).fetch = (async (input: URL | RequestInfo) => {
    const url = String(input);
    FETCH_CALLS.push(url);
    if (FAIL_URL !== null && url === FAIL_URL) {
        return {ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0)};
    }
    return {ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8)};
}) as typeof fetch;

/**
 * 排空微任务队列（mock 全部即时 resolve）。
 */
async function flush(): Promise<void> {
    for (let round = 0; round < 4; round += 1) {
        await new Promise<void>(resolve => setImmediate(resolve));
    }
}

/**
 * 清空模块级记录（fetch 调用与失败注入），供各用例互不污染。
 */
function resetFetch(): void {
    FETCH_CALLS.length = 0;
    FAIL_URL = null;
}

/**
 * 新建一个以 mock 上下文驱动的播放器。
 */
function newPlayer(): AudioPlayer {
    return new AudioPlayer(new AssetCache(async () => new ArrayBuffer(0)));
}

/**
 * 一条鼓命令（增益 0.6）。
 */
function drumCommand(volume = 0.6): MusicCommand {
    return {kind: 'drum', targetId: 'sprite1', sample: 'drums/1-snare', volume, durationMs: 250};
}

/**
 * 一条音符命令（高八度：倍速 2，release 500ms）。
 */
function noteCommand(): MusicCommand {
    return {
        kind: 'note',
        targetId: 'sprite1',
        sample: 'instruments/1-piano/60',
        playbackRate: 2,
        volume: 0.6,
        durationMs: 250,
        releaseMs: 500
    };
}

/**
 * 一条工程声音命令。
 */
function soundCommand(kind: 'play' | 'stop-all'): Parameters<AudioPlayer['handle']>[0] {
    return {
        kind,
        targetId: 'sprite1',
        soundName: 'meow',
        md5ext: 'x.wav',
        volume: 100,
        pitch: 0,
        pan: 0
    };
}

test('音符：倍速与增益取自命令，释放包络从发声结束点线性降到 0.0001 后 stop', async () => {
    resetFetch();
    const player = newPlayer();
    player.handleMusic(noteCommand());
    await flush();
    const context = CONTEXTS.at(-1)!;
    const source = context.sources[0];
    assert.equal(source.playbackRate.value, 2);
    assert.equal(context.gains.length, 2, '官方两级增益：音量 + 释放');
    assert.equal(context.gains[0]?.gain.value, 0.6);
    // releaseGain：currentTime=0 时释放从 0.25s 起、0.75s 降到 0.0001。
    assert.deepEqual(context.gains[1]?.gain.calls, [
        {method: 'setValueAtTime', args: [1, 0.25]},
        {method: 'linearRampToValueAtTime', args: [0.0001, 0.75]}
    ]);
    // 音量级接释放级，释放级接输出。
    assert.equal(context.gains[0]?.inputs[0], context.gains[1]);
    assert.equal(context.gains[1]?.inputs[0], context.destination);
    assert.deepEqual(source.stopped, [0.75], 'stop 排程在释放终点');
    assert.equal(source.started.length, 1);
});

test('鼓：倍速恒 1、单级增益、按自然长度播完不提前 stop', async () => {
    resetFetch();
    const player = newPlayer();
    player.handleMusic(drumCommand());
    await flush();
    const context = CONTEXTS.at(-1)!;
    const source = context.sources[0];
    assert.equal(source.playbackRate.value, 1);
    assert.equal(context.gains.length, 1);
    assert.equal(context.gains[0]?.inputs[0], context.destination);
    assert.equal(source.stopped.length, 0, '鼓不应被排程 stop');
    assert.equal(source.started.length, 1);
});

test('并发上限：在播计数超过 30 后跳过发声', async () => {
    resetFetch();
    const player = newPlayer();
    // 官方判定是「在播 > 30 跳过」：31 个在播放行，第 32 条被跳过。
    for (let count = 0; count < MAX_MUSIC_VOICES + 2; count += 1) {
        player.handleMusic(drumCommand());
    }
    await flush();
    const context = CONTEXTS.at(-1)!;
    assert.equal(context.sources.length, MAX_MUSIC_VOICES + 1, '31 个在播放行，第 32 条命令被跳过');
});

test('「停止所有声音」只停工程声音，music 声部照常播放', async () => {
    resetFetch();
    const player = newPlayer();
    player.handleMusic(drumCommand());
    player.handle(soundCommand('play'));
    await flush();
    const context = CONTEXTS.at(-1)!;
    assert.equal(context.sources.length, 2, '一条 music + 一条工程声音');
    player.handle(soundCommand('stop-all'));
    // 两条源里只有工程声音那条被 stop（mock 按输入长度区分缓冲来源）。
    const stoppedSources = context.sources.filter(source => source.stopped.length > 0);
    assert.equal(stoppedSources.length, 1, '只停了一条');
    assert.equal(stoppedSources[0]?.buffer?.duration, 0.25, '被停的是工程声音');
    const musicSource = context.sources.find(source => source.stopped.length === 0);
    assert.equal(musicSource?.buffer?.duration, 0.5, 'music 声部未被 stop');
});

test('声部播放结束自动移出集合，腾出并发额度', async () => {
    resetFetch();
    const player = newPlayer();
    // 占满并发额度（31 个在播，再多会被跳过）。
    for (let count = 0; count < MAX_MUSIC_VOICES + 1; count += 1) {
        player.handleMusic(drumCommand());
    }
    await flush();
    const context = CONTEXTS.at(-1)!;
    assert.equal(context.sources.length, MAX_MUSIC_VOICES + 1);
    // 一条声部自然播完：移出集合后新命令可以起播。
    context.sources[0]?.end();
    player.handleMusic(drumCommand());
    await flush();
    assert.equal(context.sources.length, MAX_MUSIC_VOICES + 2);
});

test('采样缓存：并发请求同一键只 fetch / 解码一次', async () => {
    resetFetch();
    const player = newPlayer();
    const [first, second] = await Promise.all([
        player.loadMusicSample('drums/1-snare'),
        player.loadMusicSample('drums/1-snare')
    ]);
    const context = CONTEXTS.at(-1)!;
    assert.deepEqual(FETCH_CALLS, ['http://localhost:5173/music/drums/1-snare.mp3']);
    assert.equal(context.decodes.length, 1);
    assert.equal(first, second, '两个等待拿到同一份解码结果');
    // 再次取用直接命中缓存。
    await player.loadMusicSample('drums/1-snare');
    assert.equal(context.decodes.length, 1);
});

test('采样失败缓存 null，不反复重试同一坏键', async () => {
    resetFetch();
    FAIL_URL = 'http://localhost:5173/music/drums/missing.mp3';
    const player = newPlayer();
    assert.equal(await player.loadMusicSample('drums/missing'), null);
    assert.equal(await player.loadMusicSample('drums/missing'), null);
    assert.equal(FETCH_CALLS.length, 1, '失败的键只请求一次');
    FAIL_URL = null;
});

test('preloadMusic：后台预取全部给定键', async () => {
    resetFetch();
    FETCH_CALLS.length = 0;
    const player = newPlayer();
    const keys = Array.from({length: 61}, (_, index) => `keys/sample-${index}`);
    player.preloadMusic(keys);
    await flush();
    assert.equal(FETCH_CALLS.length, 61);
    for (const key of keys) {
        assert.ok(
            FETCH_CALLS.includes(`http://localhost:5173/music/${key}.mp3`),
            `${key} 应被预取`
        );
    }
});
