// 帧协议的解码（与 `core/src/engine/frame.rs` 对应）。
//
// 布局见 Rust 侧文档；这里只做顺序读，不做拷贝——目标状态是数值字段，
// 变量值是短字符串。解码前先校验 magic/version，错版本直接报错。

/**
 * 帧魔数（小端读出的值）。
 */
export const FRAME_MAGIC = 0x4d534654;

/**
 * 支持的协议版本（当前 v12：列表内容段 + 图章画笔命令）。
 */
export const FRAME_VERSION = 12;

/**
 * 旋转风格（与官方字符串一致）。
 */
export type RotationStyle = 'all around' | 'left-right' | "don't rotate";

/**
 * 画笔状态（官方 `Scratch.pen` 的子集）。
 */
export interface PenState {
    /**
     * 是否落笔。
     */
    readonly down: boolean;
    /**
     * 笔迹粗细。
     */
    readonly size: number;
    /**
     * 色相 0..100。
     */
    readonly color: number;
    /**
     * 饱和度 0..100。
     */
    readonly saturation: number;
    /**
     * 亮度 0..100。
     */
    readonly brightness: number;
    /**
     * 透明度 0..100。
     */
    readonly transparency: number;
}

/**
 * 一帧里的目标。
 */
export interface FrameTarget {
    /**
     * 稳定 ID（原角色 ID 或 `clone-N`）。
     */
    readonly id: string;
    /**
     * 名称。
     */
    readonly name: string;
    /**
     * X 坐标。
     */
    readonly x: number;
    /**
     * Y 坐标。
     */
    readonly y: number;
    /**
     * 方向。
     */
    readonly direction: number;
    /**
     * 大小（百分比）。
     */
    readonly size: number;
    /**
     * 是否可见。
     */
    readonly visible: boolean;
    /**
     * 是否克隆体。
     */
    readonly isClone: boolean;
    /**
     * 是否舞台。
     */
    readonly isStage: boolean;
    /**
     * 当前造型下标。
     */
    readonly costume: number;
    /**
     * 说话气泡内容。
     */
    readonly say: string;
    /**
     * 当前造型的素材键（`<md5>.<ext>`）；没有造型为空串。
     */
    readonly costumeMd5: string;
    /**
     * 变量：ID → 值（字符串形态，与官方 `String(value)` 一致）。
     */
    readonly variables: Readonly<Record<string, string>>;
    /**
     * 图形效果：名字 → 数值（七项，默认 0）。
     */
    readonly effects: Readonly<Record<string, number>>;
    /**
     * 执行顺序下标（官方 executableTargets）：值越大越靠前，舞台为 0。
     */
    readonly layer: number;
    /**
     * 旋转风格（官方字符串）。
     */
    readonly rotationStyle: RotationStyle;
    /**
     * 画笔状态；用第一次画笔积木前为 `null`（与官方惰性初始化一致）。
     */
    readonly pen: PenState | null;
}

/**
 * 一条画笔绘制命令：点（落笔时的起点小圆点）。
 */
export interface DotPenCommand {
    /**
     * 类别。
     */
    readonly kind: 'dot';
    /**
     * 出笔的目标。
     */
    readonly targetId: string;
    /**
     * 圆心 X / Y。
     */
    readonly x1: number;
    /**
     * 圆心 Y。
     */
    readonly y1: number;
    /**
     * 与点重合（协议里与线段同构）。
     */
    readonly x2: number;
    /**
     * 与点重合。
     */
    readonly y2: number;
    /**
     * 笔迹粗细。
     */
    readonly diameter: number;
    /**
     * RGBA，各分量 0..1。
     */
    readonly color: readonly [number, number, number, number];
}

/**
 * 一条画笔绘制命令：线段。
 */
export interface LinePenCommand {
    /**
     * 类别。
     */
    readonly kind: 'line';
    /**
     * 出笔的目标。
     */
    readonly targetId: string;
    /**
     * 起点 X / Y。
     */
    readonly x1: number;
    /**
     * 起点 Y。
     */
    readonly y1: number;
    /**
     * 终点 X / Y。
     */
    readonly x2: number;
    /**
     * 终点 Y。
     */
    readonly y2: number;
    /**
     * 笔迹粗细。
     */
    readonly diameter: number;
    /**
     * RGBA，各分量 0..1。
     */
    readonly color: readonly [number, number, number, number];
}

/**
 * 一条画笔绘制命令：清空整个画笔层（图章随之消失）。
 */
export interface ClearPenCommand {
    /**
     * 类别。
     */
    readonly kind: 'clear';
    /**
     * 出笔的目标。
     */
    readonly targetId: string;
}

/**
 * 一条画笔绘制命令：图章（v12）。
 *
 * 核心在调用瞬间抓取姿态，宿主把该造型的图片按舞台坐标与姿态栅格化进 画笔层（与笔迹同层、按调用顺序合成）。隐藏的目标也盖章（官方 `ignoreVisibility: true`）。
 */
export interface StampPenCommand {
    /**
     * 类别。
     */
    readonly kind: 'stamp';
    /**
     * 发起盖章的目标。
     */
    readonly targetId: string;
    /**
     * 盖章的舞台坐标 X。
     */
    readonly x: number;
    /**
     * 盖章的舞台坐标 Y。
     */
    readonly y: number;
    /**
     * 盖章时的造型素材键。
     */
    readonly costumeMd5: string;
    /**
     * 盖章时的方向（度）。
     */
    readonly direction: number;
    /**
     * 盖章时的大小（百分比）。
     */
    readonly size: number;
    /**
     * 盖章时的旋转风格；「左右翻转」镜像由宿主按与角色渲染相同的规则处理。
     */
    readonly rotationStyle: RotationStyle;
    /**
     * 盖章时的 ghost 效果（0..100，透明度）。
     */
    readonly ghost: number;
    /**
     * 盖章时的 brightness 效果（-100..100）。
     */
    readonly brightness: number;
}

/**
 * 一条画笔绘制命令（按 `kind` 区分的判别联合）。
 */
export type PenCommand = DotPenCommand | LinePenCommand | ClearPenCommand | StampPenCommand;

/**
 * 一条列表快照（帧 v12，列表监视器 UI 的数据源）。
 */
export interface ListSnapshot {
    /**
     * 所属目标 ID（全局列表挂在舞台 ID 上）。
     */
    readonly targetId: string;
    /**
     * 列表 ID。
     */
    readonly listId: string;
    /**
     * 列表名。
     */
    readonly name: string;
    /**
     * 元素（逐项字符串化，与官方 `String(value)` 一致）；空表为空数组。
     */
    readonly items: readonly string[];
    /**
     * 是否因超出单帧条目上限被截断（超限列表的脏标记保留，改动后会重发）。
     */
    readonly truncated: boolean;
}

/**
 * 一条声音命令。
 */
export interface SoundCommand {
    /**
     * 类别。
     */
    readonly kind: 'play' | 'stop-all';
    /**
     * 发起播放的目标。
     */
    readonly targetId: string;
    /**
     * 声音名。
     */
    readonly soundName: string;
    /**
     * 素材键。
     */
    readonly md5ext: string;
    /**
     * 音量 0..100。
     */
    readonly volume: number;
    /**
     * 音高效果 -360..360。
     */
    readonly pitch: number;
    /**
     * 声像效果 -100..100。
     */
    readonly pan: number;
    /**
     * 宿主试听淡入/淡出（非核心帧字段）。
     */
    readonly fade?: 'in' | 'out';
}

/**
 * 一条音乐命令：击打鼓（无变调、无释放包络）。
 */
export interface MusicDrumCommand {
    /**
     * 类别。
     */
    readonly kind: 'drum';
    /**
     * 发起播放的目标。
     */
    readonly targetId: string;
    /**
     * 采样键（相对 `music/` 资源根，如 `drums/1-snare`）。
     */
    readonly sample: string;
    /**
     * 音量增益 0..1（目标音量 / 100）。
     */
    readonly volume: number;
    /**
     * 积木的节拍时长（毫秒）；鼓采样按自然长度播完。
     */
    readonly durationMs: number;
}

/**
 * 一条音乐命令：演奏音符（当前乐器选样 + 变调 + 释放包络）。
 */
export interface MusicNoteCommand {
    /**
     * 类别。
     */
    readonly kind: 'note';
    /**
     * 发起播放的目标。
     */
    readonly targetId: string;
    /**
     * 采样键（相对 `music/` 资源根，如 `instruments/1-piano/60`）。
     */
    readonly sample: string;
    /**
     * 变调比（`AudioBufferSourceNode.playbackRate`）。
     */
    readonly playbackRate: number;
    /**
     * 音量增益 0..1（目标音量 / 100）。
     */
    readonly volume: number;
    /**
     * 发声时长（毫秒，不含释放包络）。
     */
    readonly durationMs: number;
    /**
     * 释放包络时长（毫秒；从发声结束处线性降到 0.0001）。
     */
    readonly releaseMs: number;
}

/**
 * 一条音乐命令（按 `kind` 区分）。
 */
export type MusicCommand = MusicDrumCommand | MusicNoteCommand;

/**
 * 一条运行中的线程。
 */
export interface FrameThread {
    /**
     * 线程 ID。
     */
    readonly id: number;
    /**
     * 所属目标。
     */
    readonly targetId: string;
    /**
     * 最近执行的块 ID（代码视图的"当前块"高亮用）；空串表示还没有执行。
     */
    readonly glowBlock: string;
    /**
     * 是否已结束。
     */
    readonly done: boolean;
}

/**
 * 一帧。
 */
export interface Frame {
    /**
     * 协议版本。
     */
    readonly version: number;
    /**
     * 仍在运行的线程数。
     */
    readonly threadCount: number;
    /**
     * 目标（顺序与官方 `runtime.targets` 一致）。
     */
    readonly targets: readonly FrameTarget[];
    /**
     * 本拍的画笔命令（按顺序画到画笔皮肤）。
     */
    readonly commands: readonly PenCommand[];
    /**
     * 本拍的声音命令（按顺序交给音频引擎）。
     */
    readonly sounds: readonly SoundCommand[];
    /**
     * 本拍的音乐命令（v11 独立段；与「停止所有声音」无交叉）。
     */
    readonly music: readonly MusicCommand[];
    /**
     * 当前演奏速度（bpm）。
     */
    readonly tempo: number;
    /**
     * 本帧是否为全量列表快照（工程加载后 / 绿旗后的首帧）。
     */
    readonly listsFull: boolean;
    /**
     * 本帧带下来的列表：全量帧包含所有列表（含空表），增量帧只含被改过的。
     */
    readonly lists: readonly ListSnapshot[];
    /**
     * 运行中的线程（含正在执行的块）。
     */
    readonly threads: readonly FrameThread[];
}

/**
 * 帧格式错误。
 */
export class FrameError extends Error {
    /**
     * @param message - 说明。
     */
    constructor(message: string) {
        super(message);
        this.name = 'FrameError';
    }
}

/**
 * 解码一帧。
 *
 * @param bytes - 帧字节（wasm 内存里的一段）。
 * @returns 帧。
 * @throws FrameError magic/version 不匹配或长度不足。
 */
export const decodeFrame = (bytes: Uint8Array): Frame => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    const readU32 = (): number => {
        if (offset + 4 > bytes.byteLength) throw new FrameError('帧在 u32 处截断');
        const value = view.getUint32(offset, true);
        offset += 4;
        return value;
    };
    const readF64 = (): number => {
        if (offset + 8 > bytes.byteLength) throw new FrameError('帧在 f64 处截断');
        const value = view.getFloat64(offset, true);
        offset += 8;
        return value;
    };
    const readString = (): string => {
        if (offset + 2 > bytes.byteLength) throw new FrameError('帧在字符串长度处截断');
        const length = view.getUint16(offset, true);
        offset += 2;
        if (offset + length > bytes.byteLength) throw new FrameError('帧在字符串内容处截断');
        const text = new TextDecoder().decode(bytes.subarray(offset, offset + length));
        offset += length;
        return text;
    };

    if (readU32() !== FRAME_MAGIC) throw new FrameError('不是 Tesslo 帧（magic 不匹配）');
    const version = readU32();
    if (version !== FRAME_VERSION) throw new FrameError(`不支持的帧版本 ${version}`);
    const threadCount = readU32();
    const targetCount = readU32();
    const targets: FrameTarget[] = [];
    for (let index = 0; index < targetCount; index += 1) {
        const x = readF64();
        const y = readF64();
        const direction = readF64();
        const size = readF64();
        const packed = readU32();
        const id = readString();
        const name = readString();
        const say = readString();
        const costumeMd5 = readString();
        const variableCount = readU32();
        const variables: Record<string, string> = {};
        for (let variable = 0; variable < variableCount; variable += 1) {
            const variableId = readString();
            readString(); // 变量名：值与名字都在 sb3 里，这里只用 ID 建索引
            variables[variableId] = readString();
        }
        readU32(); // 列表数量：内容在帧尾 v12 列表段（按脏标记增量下发）
        const layer = readU32();
        const rotation = readU32();
        const penFlags = readU32();
        const penSize = readF64();
        const penColor = readF64();
        const penSaturation = readF64();
        const penBrightness = readF64();
        const penTransparency = readF64();
        const effectCount = readU32();
        const effects: Record<string, number> = {};
        for (let effect = 0; effect < effectCount; effect += 1) {
            const effectName = readString();
            effects[effectName] = readF64();
        }
        targets.push({
            id,
            name,
            x,
            y,
            direction,
            size,
            visible: (packed & 0b1) !== 0,
            isClone: (packed & 0b10) !== 0,
            isStage: (packed & 0b100) !== 0,
            costume: (packed >>> 16) & 0xff,
            say,
            costumeMd5,
            effects,
            layer,
            rotationStyle:
                rotation === 1 ? 'left-right' : rotation === 2 ? "don't rotate" : 'all around',
            pen:
                (penFlags & 1) === 0
                    ? null
                    : {
                          down: (penFlags & 0b10) !== 0,
                          size: penSize,
                          color: penColor,
                          saturation: penSaturation,
                          brightness: penBrightness,
                          transparency: penTransparency
                      },
            variables
        });
    }
    const commandCount = readU32();
    const commands: PenCommand[] = [];
    for (let index = 0; index < commandCount; index += 1) {
        const kindCode = readU32();
        const targetId = readString();
        if (kindCode === 3) {
            // Stamp（v12）：盖章位置走公共字段 x1/y1，其余公共字段为 0；
            // 姿态字段在公共字段之后。
            const x = readF64();
            const y = readF64();
            readF64(); // x2 / y2 / diameter / color：Stamp 不使用
            readF64();
            readF64();
            readF64();
            readF64();
            readF64();
            readF64();
            const costumeMd5 = readString();
            const direction = readF64();
            const size = readF64();
            const rotation = readU32();
            const ghost = readF64();
            const brightness = readF64();
            commands.push({
                kind: 'stamp',
                targetId,
                x,
                y,
                costumeMd5,
                direction,
                size,
                rotationStyle:
                    rotation === 1 ? 'left-right' : rotation === 2 ? "don't rotate" : 'all around',
                ghost,
                brightness
            });
            continue;
        }
        const x1 = readF64();
        const y1 = readF64();
        const x2 = readF64();
        const y2 = readF64();
        const diameter = readF64();
        const color = [readF64(), readF64(), readF64(), readF64()] as const;
        if (kindCode === 2) {
            commands.push({kind: 'clear', targetId});
            continue;
        }
        commands.push({
            kind: kindCode === 1 ? 'line' : 'dot',
            targetId,
            x1,
            y1,
            x2,
            y2,
            diameter,
            color
        });
    }
    const runningCount = readU32();
    const threads: FrameThread[] = [];
    for (let index = 0; index < runningCount; index += 1) {
        if (offset + 8 > bytes.byteLength) throw new FrameError('帧在线程 ID 处截断');
        const threadId = Number(view.getBigUint64(offset, true));
        offset += 8;
        const targetId = readString();
        const glowBlock = readString();
        const flags = readU32();
        threads.push({id: threadId, targetId, glowBlock, done: (flags & 1) !== 0});
    }
    const soundCount = readU32();
    const sounds: SoundCommand[] = [];
    for (let index = 0; index < soundCount; index += 1) {
        const kindCode = readU32();
        const targetId = readString();
        const soundName = readString();
        const md5ext = readString();
        const volume = readF64();
        const pitch = readF64();
        const pan = readF64();
        sounds.push({
            kind: kindCode === 1 ? 'stop-all' : 'play',
            targetId,
            soundName,
            md5ext,
            volume,
            pitch,
            pan
        });
    }
    // 音乐命令段（v11）：按 kind 决定后面的 f64 个数。
    const musicCount = readU32();
    const music: MusicCommand[] = [];
    for (let index = 0; index < musicCount; index += 1) {
        const kindCode = readU32();
        const targetId = readString();
        const sample = readString();
        if (kindCode === 0) {
            const volume = readF64();
            const durationMs = readF64();
            music.push({kind: 'drum', targetId, sample, volume, durationMs});
        } else {
            const playbackRate = readF64();
            const volume = readF64();
            const durationMs = readF64();
            const releaseMs = readF64();
            music.push({
                kind: 'note',
                targetId,
                sample,
                playbackRate,
                volume,
                durationMs,
                releaseMs
            });
        }
    }
    // 帧尾：当前演奏速度（bpm）。
    const tempo = readF64();
    // 列表内容段（v12，追加在 tempo 之后）：全量帧输出所有列表（含空表），
    // 增量帧只输出本拍改过的列表。
    const listsFull = readU32() === 1;
    const listCount = readU32();
    const lists: ListSnapshot[] = [];
    for (let index = 0; index < listCount; index += 1) {
        const targetId = readString();
        const listId = readString();
        const name = readString();
        const itemCount = readU32();
        const items: string[] = [];
        for (let item = 0; item < itemCount; item += 1) {
            items.push(readString());
        }
        const truncated = readU32() === 1;
        lists.push({targetId, listId, name, items, truncated});
    }
    return {
        version,
        threadCount,
        targets,
        commands,
        sounds,
        music,
        tempo,
        listsFull,
        lists,
        threads
    };
};
