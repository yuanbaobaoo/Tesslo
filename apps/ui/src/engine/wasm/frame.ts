// 帧协议 v1 的解码（与 `packages/core/src/frame.rs` 对应）。
//
// 布局见 Rust 侧文档；这里只做顺序读，不做拷贝——目标状态是数值字段，
// 变量值是短字符串。解码前先校验 magic/version，错版本直接报错。

/**
 * 帧魔数（小端读出的值）。
 */
export const FRAME_MAGIC = 0x4d534654;

/**
 * 支持的协议版本。
 */
export const FRAME_VERSION = 10;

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
    readonly rotationStyle: 'all around' | 'left-right' | "don't rotate";
    /**
     * 画笔状态；用第一次画笔积木前为 `null`（与官方惰性初始化一致）。
     */
    readonly pen: PenState | null;
}

/**
 * 一条画笔绘制命令。
 */
export interface PenCommand {
    /**
     * 类别。
     */
    readonly kind: 'dot' | 'line' | 'clear';
    /**
     * 出笔的目标。
     */
    readonly targetId: string;
    /**
     * 起点 X / Y。
     */
    readonly x1: number;
    /**
     * 起点 X / Y。
     */
    readonly y1: number;
    /**
     * 终点 X / Y。
     */
    readonly x2: number;
    /**
     * 终点 X / Y。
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
        readU32(); // 列表数量：R4 后半段再给内容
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
        const x1 = readF64();
        const y1 = readF64();
        const x2 = readF64();
        const y2 = readF64();
        const diameter = readF64();
        const color = [readF64(), readF64(), readF64(), readF64()] as const;
        commands.push({
            kind: kindCode === 0 ? 'dot' : kindCode === 1 ? 'line' : 'clear',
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
    return {version, threadCount, targets, commands, sounds, threads};
};
