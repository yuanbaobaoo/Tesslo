// wasm 会话：加载核心、驱动拍、取帧。
//
// 这一层刻意薄：只负责内存搬运与错误码映射，不持有任何业务状态。
// GUI 门面（VmFacade）在它之上，按 `vm.*` 的形状暴露成员。

import {decodeFrame, type Frame} from './frame.ts';
import {decodeBlockLayout, type BlockElement} from './blocks.ts';
import {decodeRenderList, type RenderOp} from './render.ts';

/**
 * 核心导出的 C ABI。
 */
export interface CoreExports {
    /**
     * Wasm 线性内存。
     */
    readonly memory: WebAssembly.Memory;
    /**
     * ABI 版本。
     */
    tesslo_version(): number;
    /**
     * 分配宿主写入缓冲。
     */
    tesslo_alloc(length: number): number;
    /**
     * 释放缓冲。
     */
    tesslo_free(pointer: number, length: number): void;
    /**
     * 加载 project.json（无渲染器语义）。
     */
    tesslo_load(pointer: number, length: number): number;
    /**
     * 加载 project.json，并声明宿主已接渲染器。
     */
    tesslo_load_with_renderer(pointer: number, length: number): number;
    /**
     * 点绿旗。
     */
    tesslo_green_flag(): number;
    /**
     * 停止全部。
     */
    tesslo_stop_all(): number;
    /**
     * 开关 turbo。
     */
    tesslo_set_turbo(on: number): number;
    /**
     * 回答「询问并等待」。
     */
    tesslo_answer(pointer: number, length: number): number;
    /**
     * 设置变量值。
     */
    tesslo_set_variable(pointer: number, length: number, value: number): number;
    /**
     * 读取当前问题（返回字节数）。
     */
    tesslo_ask_question(): number;
    /**
     * 当前问题字节地址。
     */
    tesslo_ask_question_ptr(): number;
    /**
     * 当前问题字节数。
     */
    tesslo_ask_question_len(): number;
    /**
     * 注入一次点击。
     */
    tesslo_click(pointer: number, length: number): number;
    /**
     * 注入一次按键。
     */
    tesslo_key(pointer: number, length: number): number;
    /**
     * 注入鼠标状态（舞台坐标）。
     */
    tesslo_mouse(x: number, y: number, down: number): number;
    /**
     * 登记造型尺寸（物理像素）。
     */
    tesslo_set_costume_size(pointer: number, length: number, width: number, height: number): number;
    /**
     * 注入本地时区偏移（分钟）。
     */
    tesslo_set_timezone(minutes: number): number;
    /**
     * 推进一拍。
     */
    tesslo_tick(nowMs: number): number;
    /**
     * 生成当前帧。
     */
    tesslo_capture_frame(): number;
    /**
     * 帧数据指针。
     */
    tesslo_frame_ptr(): number;
    /**
     * 帧长度。
     */
    tesslo_frame_len(): number;
    /**
     * 已执行步数。
     */
    tesslo_steps(): number;
    /**
     * 登记皮肤几何。
     */
    tesslo_skin_register(
        pointer: number,
        length: number,
        id: number,
        width: number,
        height: number,
        rotationX: number,
        rotationY: number,
        resolution: number
    ): number;
    /**
     * 清空皮肤表。
     */
    tesslo_skin_clear(): void;
    /**
     * 生成显示列表。
     */
    tesslo_render_build(): number;
    /**
     * 显示列表指针。
     */
    tesslo_render_ptr(): number;
    /**
     * 显示列表长度。
     */
    tesslo_render_len(): number;
    /**
     * 命中测试（返回码）。
     */
    tesslo_hit_test(x: number, y: number): number;
    /**
     * 命中目标 ID 指针。
     */
    tesslo_hit_ptr(): number;
    /**
     * 命中目标 ID 长度。
     */
    tesslo_hit_len(): number;
    /**
     * 解码 WAV（0 成功，-1 失败）。
     */
    tesslo_wav_decode(pointer: number, length: number): number;
    /**
     * 解码结果采样率。
     */
    tesslo_wav_sample_rate(): number;
    /**
     * 解码结果声道数。
     */
    tesslo_wav_channels(): number;
    /**
     * 解码结果帧数。
     */
    tesslo_wav_frames(): number;
    /**
     * 解码结果交错 f32 采样地址。
     */
    tesslo_wav_samples(): number;
    /**
     * 新建画板。
     */
    tesslo_paint_new(width: number, height: number): number;
    /**
     * 清空画板。
     */
    tesslo_paint_clear(): void;
    /**
     * 载入 RGBA 像素。
     */
    tesslo_paint_load(pointer: number, length: number): number;
    /**
     * 画线。
     */
    tesslo_paint_line(
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        radius: number,
        color: number
    ): void;
    /**
     * 填充矩形。
     */
    tesslo_paint_rect(x: number, y: number, width: number, height: number, color: number): void;
    /**
     * 填充椭圆。
     */
    tesslo_paint_ellipse(cx: number, cy: number, rx: number, ry: number, color: number): void;
    /**
     * 油漆桶。
     */
    tesslo_paint_fill(x: number, y: number, color: number): void;
    /**
     * 擦除线条。
     */
    tesslo_paint_erase_line(x1: number, y1: number, x2: number, y2: number, radius: number): void;
    /**
     * 标记操作起点。
     */
    tesslo_paint_mark(): void;
    /**
     * 原地更新角色位置。
     */
    tesslo_patch_position(pointer: number, length: number, x: number, y: number): number;
    /**
     * 原地更新角色属性。
     */
    tesslo_patch_target(
        pointer: number,
        length: number,
        fieldPointer: number,
        fieldLength: number,
        value: number
    ): number;
    /**
     * 原地更新角色旋转方式。
     */
    tesslo_patch_rotation_style(
        pointer: number,
        length: number,
        stylePointer: number,
        styleLength: number
    ): number;
    /**
     * 撤销一步（0 成功）。
     */
    tesslo_paint_undo(): number;
    /**
     * 画板像素地址。
     */
    tesslo_paint_pixels(): number;
    /**
     * 读一个像素（0xRRGGBBAA；越界返回 0）。
     */
    tesslo_paint_pixel(x: number, y: number): number;
    /**
     * 平移一块矩形区域。
     */
    tesslo_paint_move_region(
        x: number,
        y: number,
        width: number,
        height: number,
        dx: number,
        dy: number
    ): void;
    /**
     * 清空一块矩形区域。
     */
    tesslo_paint_erase_region(x: number, y: number, width: number, height: number): void;
    /**
     * SVG 栅格化。
     */
    tesslo_svg_rasterize(pointer: number, length: number, width: number, height: number): number;
    /**
     * 栅格化宽度。
     */
    tesslo_svg_width(): number;
    /**
     * 栅格化高度。
     */
    tesslo_svg_height(): number;
    /**
     * 栅格化 RGBA 地址。
     */
    tesslo_svg_pixels(): number;
    /**
     * 读取 SVG 固有尺寸。
     */
    tesslo_svg_measure(pointer: number, length: number): number;
    /**
     * 固有尺寸宽。
     */
    tesslo_svg_intrinsic_width(): number;
    /**
     * 固有尺寸高。
     */
    tesslo_svg_intrinsic_height(): number;
    /**
     * 画板宽度。
     */
    tesslo_paint_width(): number;
    /**
     * 画板高度。
     */
    tesslo_paint_height(): number;
    /**
     * 排布目标积木。
     */
    tesslo_blocks_layout(pointer: number, length: number): number;
    /**
     * 积木显示列表指针。
     */
    tesslo_blocks_ptr(): number;
    /**
     * 积木显示列表长度。
     */
    tesslo_blocks_len(): number;
}

/**
 * 皮肤几何（与 Rust `SkinInfo` 同形）。
 */
export interface SkinRegistration {
    /**
     * 宿主皮肤 ID。
     */
    readonly id: number;
    /**
     * 物理像素宽。
     */
    readonly width: number;
    /**
     * 物理像素高。
     */
    readonly height: number;
    /**
     * 旋转中心 X（造型逻辑单位）。
     */
    readonly rotationX: number;
    /**
     * 旋转中心 Y。
     */
    readonly rotationY: number;
    /**
     * 位图分辨率。
     */
    readonly resolution: number;
}

/**
 * 扩展积木的宿主实现：核心不认识的 opcode 会走到这里。
 */
export interface ExtensionDispatcher {
    /**
     * 执行一个扩展积木。
     *
     * @param opcode - 积木 opcode。
     * @param args - 实参（数字 / 字符串 / 布尔）。
     * @returns 返回值；返回 `undefined` 表示不认识。
     */
    call(opcode: string, args: Readonly<Record<string, number | string | boolean>>): unknown;
}

/**
 * 会话创建选项。
 */
export interface CoreSessionOptions {
    /**
     * 扩展分发器。
     */
    readonly host?: ExtensionDispatcher;
    /**
     * 是否声明宿主已接渲染器。 尺寸类积木在无渲染器时按官方 headless 语义不生效，播放端要开。
     */
    readonly renderer?: boolean;
    /**
     * 颜色侦测：目标 ID、颜色 1、颜色 2（单色为 0）、容差 0..255。
     */
    readonly colorProbe?: (
        targetId: string,
        rgb1: number,
        rgb2: number,
        tolerance: number
    ) => boolean;
}

/**
 * 核心返回非零时的错误。
 */
export class CoreError extends Error {
    /**
     * 核心返回码。
     */
    readonly code: number;

    /**
     * @param message - 说明。
     * @param code - 核心返回码。
     */
    constructor(message: string, code: number) {
        super(message);
        this.name = 'CoreError';
        this.code = code;
    }
}

/**
 * 一个已加载的作品会话。
 */
// wasm 导入桥：把扩展调用转给 JS，并把结果按句柄登记，供核心回读。
class HostBridge {
    private readonly host: ExtensionDispatcher | undefined;
    private readonly colorProbe:
        | ((targetId: string, rgb1: number, rgb2: number, tolerance: number) => boolean)
        | undefined;
    private exports: CoreExports | undefined;
    private readonly results = new Map<number, Uint8Array>();
    private nextHandle = 1;

    public constructor(
        host: ExtensionDispatcher | undefined,
        colorProbe:
            | ((targetId: string, rgb1: number, rgb2: number, tolerance: number) => boolean)
            | undefined
    ) {
        this.host = host;
        this.colorProbe = colorProbe;
    }

    public attach(exports: CoreExports): void {
        this.exports = exports;
    }

    public imports(): {env: Record<string, (...args: number[]) => number>} {
        return {
            env: {
                host_call: (
                    opPtr: number,
                    opLen: number,
                    argsPtr: number,
                    argsLen: number
                ): number => this.call(opPtr, opLen, argsPtr, argsLen),
                host_result_len: (handle: number): number => this.results.get(handle)?.length ?? -1,
                host_result_copy: (handle: number, dstPtr: number, capacity: number): number =>
                    this.copy(handle, dstPtr, capacity),
                tesslo_host_touching_color: (
                    pointer: number,
                    length: number,
                    r: number,
                    g: number,
                    b: number,
                    tolerance: number
                ): number => {
                    const id = this.readText(pointer, length);
                    const color = (r << 16) | (g << 8) | b;
                    return this.colorProbe?.(id, color, 0, tolerance) === true ? 1 : 0;
                },
                tesslo_host_color_touching: (
                    pointer: number,
                    length: number,
                    r1: number,
                    g1: number,
                    b1: number,
                    r2: number,
                    g2: number,
                    b2: number,
                    tolerance: number
                ): number => {
                    const id = this.readText(pointer, length);
                    const first = (r1 << 16) | (g1 << 8) | b1;
                    const second = (r2 << 16) | (g2 << 8) | b2;
                    return this.colorProbe?.(id, first, second, tolerance) === true ? 1 : 0;
                }
            }
        };
    }

    private call(opPtr: number, opLen: number, argsPtr: number, argsLen: number): number {
        if (this.host === undefined || this.exports === undefined) {
            return -1;
        }
        const opcode = this.readText(opPtr, opLen);
        let args: Record<string, number | string | boolean>;
        try {
            args = JSON.parse(this.readText(argsPtr, argsLen)) as Record<
                string,
                number | string | boolean
            >;
        } catch {
            return -1;
        }
        let result: unknown;
        try {
            result = this.host.call(opcode, args);
        } catch {
            return -1;
        }
        if (result === undefined) {
            return -1;
        }
        const bytes = new TextEncoder().encode(JSON.stringify(result));
        const handle = this.nextHandle;
        this.nextHandle += 1;
        this.results.set(handle, bytes);
        return handle;
    }

    private copy(handle: number, dstPtr: number, capacity: number): number {
        const bytes = this.results.get(handle);
        if (bytes === undefined || this.exports === undefined) {
            return -1;
        }
        const length = Math.min(bytes.length, capacity);
        new Uint8Array(this.exports.memory.buffer, dstPtr, length).set(bytes.subarray(0, length));
        return length;
    }

    private readText(ptr: number, length: number): string {
        if (this.exports === undefined) {
            return '';
        }
        const bytes = new Uint8Array(this.exports.memory.buffer, ptr, length);
        return new TextDecoder().decode(bytes);
    }
}

/**
 * 一个已加载的作品会话。
 */
export class CoreSession {
    /**
     * 核心导出面。
     */
    private readonly exports: CoreExports;
    /**
     * 是否按"宿主已接渲染器"加载作品。
     */
    private readonly hasRenderer: boolean;

    /**
     * @param exports - 核心导出面。
     * @param hasRenderer - 是否按渲染器语义加载作品。
     */
    private constructor(exports: CoreExports, hasRenderer: boolean) {
        this.exports = exports;
        this.hasRenderer = hasRenderer;
    }

    /**
     * 实例化核心。
     *
     * @param source - Wasm 字节。
     * @returns 会话（尚未加载作品）。
     */
    static async create(
        source: BufferSource,
        options: CoreSessionOptions = {}
    ): Promise<CoreSession> {
        // 先 compile 再 instantiate：BufferSource 的重载在部分 TS 版本里
        // 被推断成返回 Instance，分开调用可以避开歧义。
        const module = await WebAssembly.compile(source);
        const bridge = new HostBridge(options.host, options.colorProbe);
        const instance = await WebAssembly.instantiate(module, bridge.imports());
        const exports = instance.exports as unknown as CoreExports;
        bridge.attach(exports);
        return new CoreSession(exports, options.renderer === true);
    }

    /**
     * ABI 版本。
     *
     * @returns 版本号。
     */
    get version(): number {
        return this.exports.tesslo_version();
    }

    /**
     * 新建画板。
     *
     * @param width - 宽。
     * @param height - 高。
     */
    public paintNew(width: number, height: number): boolean {
        return this.exports.tesslo_paint_new(width, height) === 0;
    }

    /**
     * 清空画板。
     */
    public paintClear(): void {
        this.exports.tesslo_paint_clear();
    }

    /**
     * 载入 RGBA 像素到画板。
     *
     * @param data - 像素。
     */
    public paintLoad(data: Uint8ClampedArray): boolean {
        const pointer = this.exports.tesslo_alloc(data.length);
        if (pointer === 0) {
            return false;
        }
        new Uint8Array(this.exports.memory.buffer, pointer, data.length).set(data);
        const code = this.exports.tesslo_paint_load(pointer, data.length);
        this.exports.tesslo_free(pointer, data.length);
        return code === 0;
    }

    /**
     * 画线。
     *
     * @param x1 - 起点 X。
     * @param y1 - 起点 Y。
     * @param x2 - 终点 X。
     * @param y2 - 终点 Y。
     * @param radius - 半径。
     * @param color - 0xRRGGBBAA。
     */
    public paintLine(
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        radius: number,
        color: number
    ): void {
        this.exports.tesslo_paint_line(x1, y1, x2, y2, radius, color);
    }

    /**
     * 填充矩形。
     */
    public paintRect(x: number, y: number, width: number, height: number, color: number): void {
        this.exports.tesslo_paint_rect(x, y, width, height, color);
    }

    /**
     * 填充椭圆。
     */
    public paintEllipse(cx: number, cy: number, rx: number, ry: number, color: number): void {
        this.exports.tesslo_paint_ellipse(cx, cy, rx, ry, color);
    }

    /**
     * 擦除线条。
     */
    public paintEraseLine(x1: number, y1: number, x2: number, y2: number, radius: number): void {
        this.exports.tesslo_paint_erase_line(x1, y1, x2, y2, radius);
    }

    /**
     * 原地更新角色位置，不重载工程。
     *
     * @param id - 目标 ID。
     * @param x - 舞台 X。
     * @param y - 舞台 Y。
     * @returns 是否成功。
     */
    public patchPosition(id: string, x: number, y: number): boolean {
        const bytes = new TextEncoder().encode(id);
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            return false;
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        const code = this.exports.tesslo_patch_position(pointer, bytes.length, x, y);
        this.exports.tesslo_free(pointer, bytes.length);
        return code === 0;
    }

    /**
     * 原地更新角色属性，不重载工程。
     *
     * @param id - 目标 ID。
     * @param field - X/y/size/direction/visible。
     * @param value - 新值。
     * @returns 是否成功。
     */
    public patchTarget(id: string, field: string, value: number): boolean {
        const idBytes = new TextEncoder().encode(id);
        const fieldBytes = new TextEncoder().encode(field);
        const idPointer = this.exports.tesslo_alloc(idBytes.length);
        const fieldPointer = this.exports.tesslo_alloc(fieldBytes.length);
        if (idPointer === 0 || fieldPointer === 0) {
            return false;
        }
        new Uint8Array(this.exports.memory.buffer, idPointer, idBytes.length).set(idBytes);
        new Uint8Array(this.exports.memory.buffer, fieldPointer, fieldBytes.length).set(fieldBytes);
        const code = this.exports.tesslo_patch_target(
            idPointer,
            idBytes.length,
            fieldPointer,
            fieldBytes.length,
            value
        );
        this.exports.tesslo_free(idPointer, idBytes.length);
        this.exports.tesslo_free(fieldPointer, fieldBytes.length);
        return code === 0;
    }

    /**
     * 原地更新角色旋转方式，不重载工程。
     *
     * @param id - 目标 ID。
     * @param style - All around / left-right / don't rotate。
     * @returns 是否成功。
     */
    public patchRotationStyle(id: string, style: string): boolean {
        const idBytes = new TextEncoder().encode(id);
        const styleBytes = new TextEncoder().encode(style);
        const idPointer = this.exports.tesslo_alloc(idBytes.length);
        const stylePointer = this.exports.tesslo_alloc(styleBytes.length);
        if (idPointer === 0 || stylePointer === 0) {
            return false;
        }
        new Uint8Array(this.exports.memory.buffer, idPointer, idBytes.length).set(idBytes);
        new Uint8Array(this.exports.memory.buffer, stylePointer, styleBytes.length).set(styleBytes);
        const code = this.exports.tesslo_patch_rotation_style(
            idPointer,
            idBytes.length,
            stylePointer,
            styleBytes.length
        );
        this.exports.tesslo_free(idPointer, idBytes.length);
        this.exports.tesslo_free(stylePointer, styleBytes.length);
        return code === 0;
    }

    /**
     * 标记一次绘制操作的起点。
     */
    public paintMark(): void {
        this.exports.tesslo_paint_mark();
    }

    /**
     * 撤销一步。
     */
    public paintUndo(): boolean {
        return this.exports.tesslo_paint_undo() === 0;
    }

    /**
     * 读一个像素（吸管取色）。
     *
     * @param x - 像素 X。
     * @param y - 像素 Y。
     * @returns 0xRRGGBBAA；越界返回 0（透明）。
     */
    public paintPixel(x: number, y: number): number {
        // wasm 出口按 i32 传回，高位颜色会变负数，这里转回无符号。
        return this.exports.tesslo_paint_pixel(x, y) >>> 0;
    }

    /**
     * 平移一块矩形区域（选区移动）。
     *
     * @param x - 区域 X。
     * @param y - 区域 Y。
     * @param width - 区域宽。
     * @param height - 区域高。
     * @param dx - 平移 X。
     * @param dy - 平移 Y。
     */
    public paintMoveRegion(
        x: number,
        y: number,
        width: number,
        height: number,
        dx: number,
        dy: number
    ): void {
        this.exports.tesslo_paint_move_region(x, y, width, height, dx, dy);
    }

    /**
     * 清空一块矩形区域（选区删除）。
     *
     * @param x - 区域 X。
     * @param y - 区域 Y。
     * @param width - 区域宽。
     * @param height - 区域高。
     */
    public paintEraseRegion(x: number, y: number, width: number, height: number): void {
        this.exports.tesslo_paint_erase_region(x, y, width, height);
    }

    /**
     * 油漆桶。
     */
    public paintFill(x: number, y: number, color: number): void {
        this.exports.tesslo_paint_fill(x, y, color);
    }

    /**
     * 取画板像素。
     */
    public paintPixels(): {width: number; height: number; data: Uint8ClampedArray} | null {
        const width = this.exports.tesslo_paint_width();
        const height = this.exports.tesslo_paint_height();
        const pointer = this.exports.tesslo_paint_pixels();
        if (width === 0 || height === 0 || pointer === 0) {
            return null;
        }
        const data = new Uint8ClampedArray(
            this.exports.memory.buffer,
            pointer,
            width * height * 4
        ).slice();
        return {width, height, data};
    }

    /**
     * 读取 SVG 固有尺寸。
     *
     * @param bytes - SVG 字节。
     */
    public measureSvg(bytes: Uint8Array): {width: number; height: number} | null {
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            return null;
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        const code = this.exports.tesslo_svg_measure(pointer, bytes.length);
        this.exports.tesslo_free(pointer, bytes.length);
        if (code !== 0) {
            return null;
        }
        const width = this.exports.tesslo_svg_intrinsic_width();
        const height = this.exports.tesslo_svg_intrinsic_height();
        return width > 0 && height > 0 ? {width, height} : null;
    }

    /**
     * 把 SVG 等比栅格化到指定画布。
     *
     * @param bytes - SVG 字节。
     * @param width - 宽。
     * @param height - 高。
     */
    public rasterizeSvg(
        bytes: Uint8Array,
        width: number,
        height: number
    ): {width: number; height: number; data: Uint8ClampedArray} | null {
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            return null;
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        const code = this.exports.tesslo_svg_rasterize(pointer, bytes.length, width, height);
        this.exports.tesslo_free(pointer, bytes.length);
        if (code !== 0) {
            return null;
        }
        const outputWidth = this.exports.tesslo_svg_width();
        const outputHeight = this.exports.tesslo_svg_height();
        const pixels = this.exports.tesslo_svg_pixels();
        if (outputWidth === 0 || outputHeight === 0 || pixels === 0) {
            return null;
        }
        return {
            width: outputWidth,
            height: outputHeight,
            data: new Uint8ClampedArray(
                this.exports.memory.buffer,
                pixels,
                outputWidth * outputHeight * 4
            ).slice()
        };
    }

    /**
     * 解码 WAV（Rust 音频引擎）。
     *
     * @param bytes - WAV 字节。
     * @returns 交错采样；失败为 null。
     */
    public decodeWav(
        bytes: Uint8Array
    ): {sampleRate: number; channels: number; frames: number; samples: Float32Array} | null {
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            return null;
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        const code = this.exports.tesslo_wav_decode(pointer, bytes.length);
        this.exports.tesslo_free(pointer, bytes.length);
        if (code !== 0) {
            return null;
        }
        const sampleRate = this.exports.tesslo_wav_sample_rate();
        const channels = this.exports.tesslo_wav_channels();
        const frames = this.exports.tesslo_wav_frames();
        const samplesPointer = this.exports.tesslo_wav_samples();
        if (sampleRate === 0 || channels === 0 || frames === 0 || samplesPointer === 0) {
            return null;
        }
        const samples = new Float32Array(
            this.exports.memory.buffer,
            samplesPointer,
            frames * channels
        ).slice();
        return {sampleRate, channels, frames, samples};
    }

    /**
     * 加载 `project.json` 文本。
     *
     * @param projectJson - 作品 JSON。
     */
    loadProject(projectJson: string): void {
        const bytes = new TextEncoder().encode(projectJson);
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            throw new CoreError('核心分配内存失败', 1);
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        const code = this.hasRenderer
            ? this.exports.tesslo_load_with_renderer(pointer, bytes.length)
            : this.exports.tesslo_load(pointer, bytes.length);
        this.exports.tesslo_free(pointer, bytes.length);
        if (code !== 0) {
            throw new CoreError(`加载作品失败（返回码 ${code}）`, code);
        }
    }

    /**
     * 点绿旗：清空线程、重置计时器。
     */
    greenFlag(): void {
        const code = this.exports.tesslo_green_flag();
        if (code !== 0) {
            throw new CoreError(`绿旗失败（返回码 ${code}）`, code);
        }
    }

    /**
     * 设置变量值（监视器滑杆）。
     *
     * @param id - 变量 ID。
     * @param value - 新数值。
     * @returns 是否成功。
     */
    public setVariable(id: string, value: number): boolean {
        const bytes = new TextEncoder().encode(id);
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            return false;
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        const code = this.exports.tesslo_set_variable(pointer, bytes.length, value);
        this.exports.tesslo_free(pointer, bytes.length);
        return code === 0;
    }

    /**
     * 读取当前等待回答的问题。
     *
     * @returns 问题文本；没有时为 null。
     */
    public askQuestion(): string | null {
        const length = this.exports.tesslo_ask_question();
        if (length === 0) {
            return null;
        }
        const pointer = this.exports.tesslo_ask_question_ptr();
        const bytes = new Uint8Array(this.exports.memory.buffer, pointer, length);
        return new TextDecoder().decode(bytes);
    }

    /**
     * 回答「询问并等待」：唤醒等待中的线程。
     *
     * 空回答也要提交：`tesslo_alloc` 约定 0 长度返回空指针，这里改申请 1 字节并按 0 长度传给 `tesslo_answer`，保证空串同样唤醒线程。
     *
     * @param text - 回答文本。
     */
    setAnswer(text: string): void {
        const bytes = new TextEncoder().encode(text);
        const length = Math.max(bytes.length, 1);
        const pointer = this.exports.tesslo_alloc(length);
        if (pointer === 0) {
            throw new CoreError('核心分配内存失败', 1);
        }
        if (bytes.length > 0) {
            new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        }
        const code = this.exports.tesslo_answer(pointer, bytes.length);
        this.exports.tesslo_free(pointer, length);
        if (code !== 0) {
            throw new CoreError(`回答失败（返回码 ${code}）`, code);
        }
    }

    /**
     * 注入一次点击：在指定目标上启动"当角色/舞台被点击"脚本。
     *
     * @param targetId - 目标 ID（舞台用舞台的 ID）。
     */
    click(targetId: string): void {
        const bytes = new TextEncoder().encode(targetId);
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            throw new CoreError('核心分配内存失败', 1);
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        const code = this.exports.tesslo_click(pointer, bytes.length);
        this.exports.tesslo_free(pointer, bytes.length);
        if (code !== 0) {
            throw new CoreError(`点击失败（返回码 ${code}）`, code);
        }
    }

    /**
     * 注入一次按键：启动匹配该键与 `any` 的帽子。
     *
     * @param key - 归一化后的 Scratch 键名（`space` / `left` / `a` …）。
     */
    keyPress(key: string): void {
        const bytes = new TextEncoder().encode(key);
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            throw new CoreError('核心分配内存失败', 1);
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        const code = this.exports.tesslo_key(pointer, bytes.length);
        this.exports.tesslo_free(pointer, bytes.length);
        if (code !== 0) {
            throw new CoreError(`按键失败（返回码 ${code}）`, code);
        }
    }

    /**
     * 登记造型尺寸：宿主解码图片后回填，边缘反弹与包围盒依赖它。
     *
     * @param md5ext - 素材键。
     * @param width - 物理像素宽。
     * @param height - 物理像素高。
     */
    setCostumeSize(md5ext: string, width: number, height: number): void {
        const bytes = new TextEncoder().encode(md5ext);
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            throw new CoreError('核心分配内存失败', 1);
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        this.exports.tesslo_set_costume_size(pointer, bytes.length, width, height);
        this.exports.tesslo_free(pointer, bytes.length);
    }

    /**
     * 注入鼠标状态。
     *
     * @param x - 舞台 X。
     * @param y - 舞台 Y。
     * @param down - 是否按下。
     */
    setMouse(x: number, y: number, down: boolean): void {
        this.exports.tesslo_mouse(x, y, down ? 1 : 0);
    }

    /**
     * 注入本地时区偏移（分钟，东八区为 480）。
     *
     * @param minutes - 相对 UTC 的分钟数。
     */
    setTimezone(minutes: number): void {
        this.exports.tesslo_set_timezone(minutes);
    }

    /**
     * 停止全部：清线程、销毁克隆体。
     */
    stopAll(): void {
        const code = this.exports.tesslo_stop_all();
        if (code !== 0) {
            throw new CoreError(`停止失败（返回码 ${code}）`, code);
        }
    }

    /**
     * 开关 turbo 模式。
     *
     * @param on - 是否开启。
     */
    setTurbo(on: boolean): void {
        const code = this.exports.tesslo_set_turbo(on ? 1 : 0);
        if (code !== 0) {
            throw new CoreError(`设置 turbo 失败（返回码 ${code}）`, code);
        }
    }

    /**
     * 推进一拍。
     *
     * @param nowMs - 当前时刻（毫秒），由宿主时钟给出。
     */
    tick(nowMs: number): void {
        const code = this.exports.tesslo_tick(nowMs);
        if (code !== 0) {
            throw new CoreError(`推进失败（返回码 ${code}）`, code);
        }
    }

    /**
     * 取一帧状态。
     *
     * @returns 解码后的帧。
     */
    frame(): Frame {
        const code = this.exports.tesslo_capture_frame();
        if (code !== 0) {
            throw new CoreError(`取帧失败（返回码 ${code}）`, code);
        }
        const pointer = this.exports.tesslo_frame_ptr();
        const length = this.exports.tesslo_frame_len();
        const bytes = new Uint8Array(this.exports.memory.buffer, pointer, length);
        return decodeFrame(bytes);
    }

    /**
     * 已执行的原语步数。
     *
     * @returns 步数。
     */
    steps(): number {
        return this.exports.tesslo_steps();
    }

    /**
     * 登记皮肤几何：宿主解码造型后调用。
     *
     * @param md5ext - 素材键。
     * @param skin - 皮肤几何。
     */
    registerSkin(md5ext: string, skin: SkinRegistration): void {
        const bytes = new TextEncoder().encode(md5ext);
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            throw new CoreError('核心分配内存失败', 1);
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        this.exports.tesslo_skin_register(
            pointer,
            bytes.length,
            skin.id,
            skin.width,
            skin.height,
            skin.rotationX,
            skin.rotationY,
            skin.resolution
        );
        this.exports.tesslo_free(pointer, bytes.length);
    }

    /**
     * 清空皮肤表（重新加载作品前调用）。
     */
    clearSkins(): void {
        this.exports.tesslo_skin_clear();
    }

    /**
     * 生成并解码本帧的显示列表。
     *
     * @returns 绘制指令（已按图层排序）。
     */
    renderOps(): RenderOp[] {
        const code = this.exports.tesslo_render_build();
        if (code !== 0) {
            throw new CoreError(`生成显示列表失败（返回码 ${code}）`, code);
        }
        const pointer = this.exports.tesslo_render_ptr();
        const length = this.exports.tesslo_render_len();
        const bytes = new Uint8Array(this.exports.memory.buffer, pointer, length);
        return decodeRenderList(bytes);
    }

    /**
     * 排布一个目标的积木，返回显示列表。
     *
     * @param blocksJson - 目标 JSON 里的 `blocks` 对象。
     * @returns 显示元素。
     */
    layoutBlocks(blocksJson: string): BlockElement[] {
        const bytes = new TextEncoder().encode(blocksJson);
        const pointer = this.exports.tesslo_alloc(bytes.length);
        if (pointer === 0) {
            throw new CoreError('核心分配内存失败', 1);
        }
        new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
        const code = this.exports.tesslo_blocks_layout(pointer, bytes.length);
        this.exports.tesslo_free(pointer, bytes.length);
        if (code !== 0) {
            throw new CoreError(`积木布局失败（返回码 ${code}）`, code);
        }
        const start = this.exports.tesslo_blocks_ptr();
        const length = this.exports.tesslo_blocks_len();
        return decodeBlockLayout(new Uint8Array(this.exports.memory.buffer, start, length));
    }

    /**
     * 命中测试。
     *
     * @param x - 舞台坐标 X。
     * @param y - 舞台坐标 Y。
     * @returns 目标 ID；未命中为 null。
     */
    hitTest(x: number, y: number): string | null {
        const code = this.exports.tesslo_hit_test(x, y);
        if (code !== 0) {
            return null;
        }
        const pointer = this.exports.tesslo_hit_ptr();
        const length = this.exports.tesslo_hit_len();
        return new TextDecoder().decode(
            new Uint8Array(this.exports.memory.buffer, pointer, length)
        );
    }
}
