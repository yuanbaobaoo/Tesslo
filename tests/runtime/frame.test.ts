// 帧协议解码：手工拼一帧，验证字段顺序与错误分支。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    decodeFrame,
    FrameError,
    FRAME_MAGIC,
    FRAME_VERSION
} from '../../apps/ui/src/engine/wasm/frame.ts';

type Chunk = number | string | {f64: number};

// 画笔命令（构造帧用）。
interface CommandSpec {
    kind: number;
    targetId: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    diameter: number;
    color: [number, number, number, number];
}

/**
 * 按 Rust 侧布局拼一帧。
 *
 * @param magic - 魔数。
 * @param version - 版本。
 * @param threads - 线程数。
 * @param targets - 目标描述。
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
    }>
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
    }
    // 线程段：默认没有。
    u32(0);
    // 声音命令段：默认没有（v10 新增）。
    u32(0);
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
