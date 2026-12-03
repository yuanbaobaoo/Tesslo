// 帧协议解码：手工拼一帧，验证字段顺序与错误分支。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    decodeFrame,
    FrameError,
    FRAME_MAGIC,
    FRAME_VERSION,
    type MusicCommand
} from '../../apps/ui/src/engine/wasm/frame.ts';

type Chunk = number | string | {f64: number};

// 画笔命令（构造帧用；kind 3 图章的专有字段可选）。
interface CommandSpec {
    kind: number;
    targetId: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    diameter: number;
    color: [number, number, number, number];
    md5ext?: string;
    direction?: number;
    size?: number;
    rotation?: number;
    ghost?: number;
    brightness?: number;
}

// 音乐命令（构造帧用；kind 0 鼓 / 1 音符，字段随 kind 不同）。
type MusicSpec =
    | {kind: 0; targetId: string; sample: string; volume: number; durationMs: number}
    | {
          kind: 1;
          targetId: string;
          sample: string;
          playbackRate: number;
          volume: number;
          durationMs: number;
          releaseMs: number;
      };

// 列表段（构造帧用；kind 3 图章命令的专有字段可选）。
interface ListSectionSpec {
    full: number;
    entries: Array<
        [targetId: string, listId: string, name: string, items: string[], truncated: number]
    >;
}

/**
 * 按 Rust 侧布局拼一帧。
 *
 * @param magic - 魔数。
 * @param version - 版本。
 * @param threads - 线程数。
 * @param targets - 目标描述。
 * @param music - 音乐命令段（v11）。
 * @param tempo - 帧尾 tempo。
 * @param lists - 列表内容段（v12；缺省为全量 0 + 空列表）。
 * @returns 字节。
 */
const buildFrame = (
    magic: number,
    version: number,
    threads: number,
    targets: Array<{
        x: number;
        y: number;
        direction: number;
        size: number;
        packed: number;
        id: string;
        name: string;
        say: string;
        costumeMd5: string;
        variables: Array<[string, string, string]>;
        lists: number;
        commands?: CommandSpec[];
        layer?: number;
        rotation?: number;
        pen?: {down: boolean; flags: number; values: [number, number, number, number, number]};
        effects?: Array<[string, number]>;
    }>,
    music?: MusicSpec[],
    tempo?: number,
    lists?: ListSectionSpec
): Uint8Array => {
    const chunks: Chunk[] = [];
    const u32 = (value: number): void => {
        chunks.push(value);
    };
    const f64 = (value: number): void => {
        chunks.push({f64: value});
    };
    const str = (value: string): void => {
        chunks.push(value);
    };
    u32(magic);
    u32(version);
    u32(threads);
    u32(targets.length);
    for (const target of targets) {
        f64(target.x);
        f64(target.y);
        f64(target.direction);
        f64(target.size);
        u32(target.packed);
        str(target.id);
        str(target.name);
        str(target.say);
        str(target.costumeMd5);
        u32(target.variables.length);
        for (const [id, name, value] of target.variables) {
            str(id);
            str(name);
            str(value);
        }
        u32(target.lists);
        u32(target.layer ?? 0);
        u32(target.rotation ?? 0);
        const pen = target.pen;
        u32(pen ? (pen.down ? 0b11 : 0b1) : 0);
        for (const value of pen?.values ?? [0, 0, 0, 0, 0]) {
            f64(value);
        }
        const effects = target.effects ?? [['ghost', 0]];
        u32(effects.length);
        for (const [name, value] of effects) {
            str(name);
            f64(value);
        }
    }
    // 帧尾：画笔命令（默认没有）。

    const commands = targets[0]?.commands ?? [];
    u32(commands.length);
    for (const command of commands) {
        u32(command.kind);
        str(command.targetId);
        f64(command.x1);
        f64(command.y1);
        f64(command.x2);
        f64(command.y2);
        f64(command.diameter);
        for (const channel of command.color) f64(channel);
        if (command.kind === 3) {
            // Stamp（v12）：公共字段之后追加造型与姿态字段。
            str(command.md5ext ?? '');
            f64(command.direction ?? 0);
            f64(command.size ?? 0);
            u32(command.rotation ?? 0);
            f64(command.ghost ?? 0);
            f64(command.brightness ?? 0);
        }
    }
    // 线程段：默认没有。
    u32(0);
    // 声音命令段：默认没有（v10 新增）。
    u32(0);
    // 音乐命令段（v11 新增）：默认没有；随后是帧尾 tempo。
    u32(music?.length ?? 0);
    for (const command of music ?? []) {
        u32(command.kind);
        str(command.targetId);
        str(command.sample);
        if (command.kind === 0) {
            f64(command.volume);
            f64(command.durationMs);
        } else {
            f64(command.playbackRate);
            f64(command.volume);
            f64(command.durationMs);
            f64(command.releaseMs);
        }
    }
    f64(tempo ?? 60);
    // 列表内容段（v12 新增）：默认增量空段。
    u32(lists?.full ?? 0);
    u32(lists?.entries.length ?? 0);
    for (const [targetId, listId, name, items, truncated] of lists?.entries ?? []) {
        str(targetId);
        str(listId);
        str(name);
        u32(items.length);
        for (const item of items) str(item);
        u32(truncated);
    }
    const parts: number[] = [];
    const encoder = new TextEncoder();
    for (const chunk of chunks) {
        if (typeof chunk === 'number') {
            const buffer = new ArrayBuffer(4);
            new DataView(buffer).setUint32(0, chunk, true);
            parts.push(...new Uint8Array(buffer));
        } else if (typeof chunk === 'string') {
            const bytes = encoder.encode(chunk);
            const length = new Uint8Array(2);
            new DataView(length.buffer).setUint16(0, bytes.length, true);
            parts.push(...length, ...bytes);
        } else {
            const buffer = new ArrayBuffer(8);
            new DataView(buffer).setFloat64(0, chunk.f64, true);
            parts.push(...new Uint8Array(buffer));
        }
    }
    return new Uint8Array(parts);
};

const sample = (): Uint8Array =>
    buildFrame(FRAME_MAGIC, FRAME_VERSION, 2, [
        {
            x: 1.5,
            y: -2.25,
            direction: 45,
            size: 80,
            packed: 0b1 | (3 << 16),
            id: 'stage',
            name: 'Stage',
            say: '',
            costumeMd5: '',
            variables: [['v1', '计数', '12']],
            lists: 0,
            layer: 1,
            rotation: 1,
            pen: {down: true, flags: 0, values: [1, 66.66, 100, 100, 0]},
            effects: [
                ['color', 0],
                ['ghost', 25]
            ]
        },
        {
            x: 0,
            y: 0,
            direction: 90,
            size: 100,
            packed: 0b10 | (0 << 16),
            id: 'clone-1',
            name: 'Sprite1',
            say: '你好',
            costumeMd5: 'abc.svg',
            variables: [],
            lists: 1
        }
    ]);

test('解码：头部、目标字段、克隆标记、变量与气泡', () => {
    const frame = decodeFrame(sample());
    assert.equal(frame.version, FRAME_VERSION);
    assert.equal(frame.threadCount, 2);
    assert.equal(frame.targets.length, 2);
    const [stage, clone] = frame.targets;
    assert.equal(stage?.id, 'stage');
    assert.equal(stage?.x, 1.5);
    assert.equal(stage?.y, -2.25);
    assert.equal(stage?.direction, 45);
    assert.equal(stage?.size, 80);
    assert.equal(stage?.visible, true);
    assert.equal(stage?.isClone, false);
    assert.equal(stage?.costume, 3);
    assert.deepEqual(stage?.variables, {v1: '12'});
    assert.equal(clone?.isClone, true);
    assert.equal(clone?.visible, false);
    assert.equal(clone?.say, '你好');
    assert.equal(clone?.costumeMd5, 'abc.svg');
    assert.deepEqual(stage?.effects, {color: 0, ghost: 25});
    assert.equal(stage?.layer, 1);
    assert.equal(stage?.rotationStyle, 'left-right');
    assert.deepEqual(stage?.pen, {
        down: true,
        size: 1,
        color: 66.66,
        saturation: 100,
        brightness: 100,
        transparency: 0
    });
});

test('解码：magic 或版本不对时明确报错', () => {
    assert.throws(() => decodeFrame(buildFrame(0x12345678, FRAME_VERSION, 0, [])), FrameError);
    assert.throws(() => decodeFrame(buildFrame(FRAME_MAGIC, FRAME_VERSION + 1, 0, [])), FrameError);
    // 旧版本号（v11 及更早）同样报错。
    assert.throws(() => decodeFrame(buildFrame(FRAME_MAGIC, 11, 0, [])), FrameError);
    assert.throws(() => decodeFrame(buildFrame(FRAME_MAGIC, 10, 0, [])), FrameError);
    assert.throws(() => decodeFrame(buildFrame(FRAME_MAGIC, 1, 0, [])), FrameError);
});

test('解码：字节截断时报错而不是读出垃圾', () => {
    const truncated = sample().slice(0, 20);
    assert.throws(() => decodeFrame(truncated), FrameError);
});

test('解码：画笔命令（点 / 线 / 清空）', () => {
    const bytes = buildFrame(FRAME_MAGIC, FRAME_VERSION, 0, [
        {
            x: 0,
            y: 0,
            direction: 90,
            size: 100,
            packed: 0,
            id: 's1',
            name: 'S',
            say: '',
            costumeMd5: '',
            variables: [],
            lists: 0,
            commands: [
                {
                    kind: 2,
                    targetId: 's1',
                    x1: 0,
                    y1: 0,
                    x2: 0,
                    y2: 0,
                    diameter: 0,
                    color: [0, 0, 0, 0]
                },
                {
                    kind: 0,
                    targetId: 's1',
                    x1: 1,
                    y1: 2,
                    x2: 1,
                    y2: 2,
                    diameter: 3,
                    color: [1, 0, 0, 1]
                },
                {
                    kind: 1,
                    targetId: 's1',
                    x1: 1,
                    y1: 2,
                    x2: 5,
                    y2: 6,
                    diameter: 3,
                    color: [0.5, 0, 0, 1]
                }
            ]
        }
    ]);
    const frame = decodeFrame(bytes);
    assert.equal(frame.commands.length, 3);
    assert.equal(frame.commands[0]?.kind, 'clear');
    assert.equal(frame.commands[1]?.kind, 'dot');
    assert.deepEqual(frame.commands[2], {
        kind: 'line',
        targetId: 's1',
        x1: 1,
        y1: 2,
        x2: 5,
        y2: 6,
        diameter: 3,
        color: [0.5, 0, 0, 1]
    });
});

test('解码：音乐命令段（鼓 / 音符）与帧尾 tempo（v11）', () => {
    const bytes = buildFrame(
        FRAME_MAGIC,
        FRAME_VERSION,
        0,
        [
            {
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                packed: 0,
                id: 's1',
                name: 'S',
                say: '',
                costumeMd5: '',
                variables: [],
                lists: 0
            }
        ],
        [
            {
                kind: 0,
                targetId: 's1',
                sample: 'drums/1-snare',
                volume: 0.6,
                durationMs: 250
            },
            {
                kind: 1,
                targetId: 's1',
                sample: 'instruments/1-piano/72',
                playbackRate: 2,
                volume: 1,
                durationMs: 500,
                releaseMs: 500
            }
        ],
        120
    );
    const frame = decodeFrame(bytes);
    assert.equal(frame.version, FRAME_VERSION);
    const music: readonly MusicCommand[] = frame.music;
    assert.equal(music.length, 2);
    assert.deepEqual(music[0], {
        kind: 'drum',
        targetId: 's1',
        sample: 'drums/1-snare',
        volume: 0.6,
        durationMs: 250
    });
    assert.deepEqual(music[1], {
        kind: 'note',
        targetId: 's1',
        sample: 'instruments/1-piano/72',
        playbackRate: 2,
        volume: 1,
        durationMs: 500,
        releaseMs: 500
    });
    assert.equal(frame.tempo, 120);
});

test('解码：音乐段为空时默认 tempo 与空命令', () => {
    const frame = decodeFrame(sample());
    assert.deepEqual(frame.music, []);
    assert.equal(frame.tempo, 60);
});

test('解码：音乐命令截断时报错', () => {
    const bytes = buildFrame(
        FRAME_MAGIC,
        FRAME_VERSION,
        0,
        [
            {
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                packed: 0,
                id: 's1',
                name: 'S',
                say: '',
                costumeMd5: '',
                variables: [],
                lists: 0
            }
        ],
        [{kind: 0, targetId: 's1', sample: 'drums/1-snare', volume: 0.5, durationMs: 250}],
        60
    );
    // 截掉帧尾列表段的最后 4 字节。
    assert.throws(() => decodeFrame(bytes.slice(0, bytes.length - 4)), FrameError);
});

test('解码：列表段（全量 / 增量、空表、截断标记）', () => {
    const bytes = buildFrame(
        FRAME_MAGIC,
        FRAME_VERSION,
        0,
        [
            {
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                packed: 0,
                id: 's1',
                name: 'S',
                say: '',
                costumeMd5: '',
                variables: [],
                lists: 0
            }
        ],
        undefined,
        60,
        {
            full: 1,
            entries: [
                ['stage', 'g1', '成绩', ['甲', '乙'], 0],
                ['s1', 'l1', '空表', [], 0],
                ['s1', 'big', '大表', ['0', '1'], 1]
            ]
        }
    );
    const frame = decodeFrame(bytes);
    assert.equal(frame.listsFull, true, '全量标记');
    assert.equal(frame.lists.length, 3);
    assert.deepEqual(frame.lists[0], {
        targetId: 'stage',
        listId: 'g1',
        name: '成绩',
        items: ['甲', '乙'],
        truncated: false
    });
    assert.deepEqual(frame.lists[1]?.items, [], '空表也要能表达');
    assert.equal(frame.lists[2]?.truncated, true, '截断标记可识别');
    assert.equal(frame.lists[2]?.name, '大表');
});

test('解码：列表段缺省时为增量空段', () => {
    const frame = decodeFrame(sample());
    assert.equal(frame.listsFull, false);
    assert.deepEqual(frame.lists, []);
});

test('解码：图章命令（stamp，公共字段 + 姿态字段）', () => {
    const bytes = buildFrame(FRAME_MAGIC, FRAME_VERSION, 0, [
        {
            x: 0,
            y: 0,
            direction: 90,
            size: 100,
            packed: 0,
            id: 's1',
            name: 'S',
            say: '',
            costumeMd5: '',
            variables: [],
            lists: 0,
            commands: [
                {
                    kind: 3,
                    targetId: 's1',
                    x1: 12,
                    y1: -34,
                    x2: 0,
                    y2: 0,
                    diameter: 0,
                    color: [0, 0, 0, 0],
                    md5ext: 'a.svg',
                    direction: -90,
                    size: 60,
                    rotation: 1,
                    ghost: 25,
                    brightness: 15
                }
            ]
        }
    ]);
    const frame = decodeFrame(bytes);
    assert.equal(frame.commands.length, 1);
    assert.deepEqual(frame.commands[0], {
        kind: 'stamp',
        targetId: 's1',
        x: 12,
        y: -34,
        costumeMd5: 'a.svg',
        direction: -90,
        size: 60,
        rotationStyle: 'left-right',
        ghost: 25,
        brightness: 15
    });
});

test('解码：点 / 线命令在判别联合里保持旧字段', () => {
    const bytes = buildFrame(FRAME_MAGIC, FRAME_VERSION, 0, [
        {
            x: 0,
            y: 0,
            direction: 90,
            size: 100,
            packed: 0,
            id: 's1',
            name: 'S',
            say: '',
            costumeMd5: '',
            variables: [],
            lists: 0,
            commands: [
                {
                    kind: 0,
                    targetId: 's1',
                    x1: 1,
                    y1: 2,
                    x2: 1,
                    y2: 2,
                    diameter: 3,
                    color: [1, 0, 0, 1]
                },
                {
                    kind: 1,
                    targetId: 's1',
                    x1: 1,
                    y1: 2,
                    x2: 5,
                    y2: 6,
                    diameter: 3,
                    color: [0.5, 0, 0, 1]
                }
            ]
        }
    ]);
    const frame = decodeFrame(bytes);
    const [dot, line] = frame.commands;
    assert.equal(dot?.kind, 'dot');
    assert.equal(line?.kind, 'line');
    if (line?.kind === 'line') {
        assert.equal(line.x2, 5);
        assert.equal(line.diameter, 3);
    }
});
