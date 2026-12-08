// 播放器：加载作品、驱动 wasm 核心的拍、把帧交给渲染器。
//
// 一拍一次 `tick(now)`；核心内部按自己的步长累积，宿主只需给单调时钟。
// 运行状态通过回调交给 Vue 组件，播放器本身不依赖任何 UI 框架。

import {
    DEFAULT_LOCALE,
    CoreSession,
    type BlockElement,
    type Frame,
    type ListSnapshot,
    type Locale,
    type MusicCommand
} from '@/engine';

import {readTokenColor} from '../styles/token-color.ts';

import {AudioPlayer} from './audio.ts';
import {shouldForwardKey} from './key-filter.ts';
import type {AssetCache} from './assets.ts';
import {CanvasRenderer, STAGE_HEIGHT, STAGE_WIDTH} from './canvas-renderer.ts';
import {WebGLRenderer} from './webgl-renderer.ts';
import {LoudnessMonitor, usesLoudnessBlocks} from './loudness.ts';
import {ProjectSkins, type ProjectJson} from './project-skins.ts';

/**
 * 缺省演奏速度（bpm），与 core `music::DEFAULT_TEMPO` 一致；还没有帧时的 tempo 展示值。
 */
const DEFAULT_TEMPO = 60;

/**
 * 舞台上的一个目标（给列表用）。
 */
export interface PlayerTarget {
    /**
     * 稳定 ID。
     */
    readonly id: string;
    /**
     * 名称。
     */
    readonly name: string;
    /**
     * 是否舞台。
     */
    readonly isStage: boolean;
    /**
     * 是否可见。
     */
    readonly visible: boolean;
    /**
     * 变量：ID → 字符串值。
     */
    readonly variables: Readonly<Record<string, string>>;
}

/**
 * 播放器对外暴露的快照。
 */
export interface PlayerState {
    /**
     * 是否正在运行（绿旗后）。
     */
    readonly running: boolean;
    /**
     * 已执行的原语步数。
     */
    readonly steps: number;
    /**
     * 仍在运行的线程数。
     */
    readonly threads: number;
    /**
     * 目标列表（含克隆体）。
     */
    readonly targets: readonly PlayerTarget[];
    /**
     * 已开始播放的声音数。
     */
    readonly soundsPlayed: number;
    /**
     * Rust 解码的 WAV 数。
     */
    readonly rustDecoded: number;
    /**
     * 是否使用 AudioWorklet 混音。
     */
    /**
     * 是否处于加速模式。
     */
    readonly turbo: boolean;
    /**
     * 最近一次音频错误。
     */
    readonly audioError: string;
    /**
     * 当前等待回答的问题；空串表示没有。
     */
    readonly ask: string;
    /**
     * 当前渲染后端。
     */
    readonly renderer: 'webgl' | 'canvas2d' | '';
    /**
     * 累计画笔命令数。
     */
    readonly penStrokes: number;
    /**
     * 最后一条画笔命令摘要（诊断）。
     */
    readonly penLast: string;
    /**
     * 当前演奏速度（bpm，帧尾 tempo）；「演奏速度」监视器读这里。
     */
    readonly tempo: number;
    /**
     * 本帧是否为列表全量快照（true = 整体重建监视器列表缓存）；无帧时为 true。
     */
    readonly listsFull: boolean;
    /**
     * 本帧携带的列表快照（增量帧只含置脏列表，由消费方按 (targetId, listId) 合并）。
     */
    readonly lists: readonly ListSnapshot[];
    /**
     * 最近一次错误。
     */
    readonly error: string;
}

/**
 * 官方 Scratch 键名映射（与 `scratch-vm/src/io/keyboard.js` 一致）。
 */
const keyName = (event: KeyboardEvent): string | null => {
    switch (event.key) {
        case ' ':
            return 'space';
        case 'ArrowLeft':
            return 'left arrow';
        case 'ArrowUp':
            return 'up arrow';
        case 'ArrowRight':
            return 'right arrow';
        case 'ArrowDown':
            return 'down arrow';
        case 'Enter':
            return 'enter';
        default:
            break;
    }
    if (event.key.length === 1) {
        return event.key.toUpperCase();
    }
    return null;
};

/**
 * 一个已加载作品的播放会话。
 */
export class Player {
    /**
     * 主画布。
     */
    private readonly canvas: HTMLCanvasElement;
    /**
     * 渲染器（WebGL 失败时退回 Canvas2D）。
     */
    private readonly renderer: CanvasRenderer | WebGLRenderer;
    /**
     * 气泡覆盖画布（仅 WebGL 使用）。
     */
    private readonly overlay: HTMLCanvasElement;
    /**
     * 状态回调。
     */
    private readonly onState: (state: PlayerState) => void;
    /**
     * 核心会话。
     */
    private session: CoreSession | null = null;
    /**
     * 皮肤表。
     */
    private skins: ProjectSkins | null = null;
    /**
     * 音频引擎。
     */
    private audio: AudioPlayer | null = null;
    /**
     * 麦克风响度采集器。
     */
    private readonly loudness = new LoudnessMonitor();
    /**
     * 工程是否用到响度积木（决定要不要开麦）。
     */
    private usesLoudness = false;
    /**
     * 麦克风是否已发起过申请（避免同一轮运行里并发重复申请）。
     *
     * 停止时复位：下一次绿旗要能重新开麦。权限被拒的情形由采集器内部的 `denied` 标志兜底，不会反复弹窗。
     */
    private micRequested = false;
    /**
     * 素材表（编辑后重新装配皮肤用）。
     */
    private assets: AssetCache | null = null;
    /**
     * 重载序号：快速连续编辑时只让最后一次生效。
     */
    private reloadToken = 0;
    /**
     * 最近一帧（点击命中测试用）。
     */
    private frame: Frame | null = null;
    /**
     * 播放循环的定时器句柄；null 表示未运行。
     */
    private timer: number | null = null;
    /**
     * 是否已点绿旗。
     */
    private running = false;
    /**
     * 加速模式。
     */
    private turbo = false;
    /**
     * 鼠标是否按下（注入 `sensing_mousedown`）。
     */
    private pointerDown = false;
    /**
     * 拖拽预览的临时位置。
     */
    private dragOverride: {id: string; x: number; y: number} | null = null;
    /**
     * 累计画笔命令数。
     */
    private penStrokes = 0;
    /**
     * 最后一条画笔命令摘要。
     */
    private penLast = '';

    /**
     * @param canvas - 舞台画布。
     * @param onState - 状态回调。
     */
    public constructor(canvas: HTMLCanvasElement, onState: (state: PlayerState) => void) {
        this.canvas = canvas;
        const overlay = document.createElement('canvas');
        overlay.className = 'stage-panel__overlay';
        canvas.parentElement?.appendChild(overlay);
        this.overlay = overlay;
        try {
            this.renderer = new WebGLRenderer(canvas, overlay);
        } catch {
            this.renderer = new CanvasRenderer(canvas);
        }
        this.onState = onState;
        canvas.addEventListener('pointerdown', this.handlePointerDown);
        canvas.addEventListener('pointermove', this.handlePointerMove);
        canvas.addEventListener('pointerup', this.handlePointerUp);
        canvas.addEventListener('pointerleave', this.handlePointerUp);
        window.addEventListener('keydown', this.handleKey);
        window.addEventListener('resize', this.handleResize);
    }

    /**
     * 释放监听与循环。
     */
    public dispose(): void {
        this.overlay?.remove();
        this.clearTimer();
        this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
        this.canvas.removeEventListener('pointermove', this.handlePointerMove);
        this.canvas.removeEventListener('pointerup', this.handlePointerUp);
        this.canvas.removeEventListener('pointerleave', this.handlePointerUp);
        window.removeEventListener('keydown', this.handleKey);
        window.removeEventListener('resize', this.handleResize);
        this.loudness.stop();
        this.session = null;
        this.skins = null;
        this.audio = null;
        this.assets = null;
    }

    /**
     * 重设渲染器尺寸并重绘一帧（容器 CSS 尺寸变化后调用，如播放器全屏切换）。
     */
    public resize(): void {
        this.renderer.resize();
        this.drawOnce();
    }

    /**
     * 载入作品。
     *
     * @param projectJson - `project.json` 文本。
     * @param assets - 素材表。
     */
    public async load(projectJson: string, assets: AssetCache): Promise<void> {
        // extensions 不在皮肤装配用的 ProjectJson 形状里，这里就地放宽读取。
        const project = JSON.parse(projectJson) as ProjectJson & {
            extensions?: readonly string[];
        };
        this.assets = assets;
        // 只判定工程是否用到响度积木，不在这里申请麦克风权限。
        this.usesLoudness = usesLoudnessBlocks(project);
        const embedded = (window as unknown as {__TESSLO_WASM_B64__?: string}).__TESSLO_WASM_B64__;
        let moduleBytes: ArrayBuffer;
        if (typeof embedded === 'string' && embedded.length > 0) {
            const binary = atob(embedded);
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) {
                bytes[index] = binary.charCodeAt(index);
            }
            moduleBytes = bytes.buffer;
        } else {
            const source = await fetch(new URL('wasm/tesslo_core.wasm', document.baseURI));
            if (!source.ok) {
                throw new Error(`读取 wasm 失败：${source.status}`);
            }
            moduleBytes = await source.arrayBuffer();
        }
        this.audio = new AudioPlayer(assets, bytes => this.session?.decodeWav(bytes) ?? null);
        this.session = await CoreSession.create(moduleBytes, {
            renderer: true,
            colorProbe: (id, first, second, tolerance) =>
                this.renderer?.colorProbe(id, first, second, tolerance) ?? false
        });
        this.skins = await ProjectSkins.load(
            project,
            assets,
            (bytes, width, height) => this.session?.rasterizeSvg(bytes, width, height) ?? null,
            bytes => this.session?.measureSvg(bytes) ?? null
        );
        this.session.loadProject(projectJson);
        // 造型尺寸与皮肤几何回填核心：渲染决策与边缘反弹都在 Rust 侧。
        for (const skin of this.skins.all()) {
            this.session.setCostumeSize(skin.md5ext, skin.width, skin.height);
            this.session.registerSkin(skin.md5ext, {
                id: skin.id,
                width: skin.width,
                height: skin.height,
                rotationX: skin.rotationCenterX,
                rotationY: skin.rotationCenterY,
                resolution: skin.bitmapResolution
            });
        }
        // 日期/时间积木按本地时区解释；核心不读系统时钟。
        this.session.setTimezone(-new Date().getTimezoneOffset());
        // 官方在扩展构造时全量预载采样；这里改为工程启用音乐扩展时后台预取，
        // 首个命令按需等待解码后立即起播。
        if (project.extensions?.includes('music') === true) {
            this.audio?.preloadMusic(await this.session.musicSamples());
        }
        this.running = false;
        this.emit('');
        this.drawOnce();
    }

    /**
     * 重新加载工程（编辑后立即刷新舞台，不自动跑脚本）。
     *
     * @param projectJson - 新的 `project.json`。
     */
    public async reload(projectJson: string): Promise<void> {
        if (this.session === null || this.assets === null) {
            return;
        }
        this.clearTimer();
        this.running = false;
        const token = ++this.reloadToken;
        try {
            const project = JSON.parse(projectJson) as ProjectJson;
            // 工程 reload 后重新判定：不再用到响度积木就关麦。
            this.usesLoudness = usesLoudnessBlocks(project);
            if (!this.usesLoudness) {
                this.loudness.stop();
                this.micRequested = false;
            }
            // 造型可能新增：重新装配皮肤并清掉旧注册。
            const skins = await ProjectSkins.load(
                project,
                this.assets,
                (bytes, width, height) => this.session?.rasterizeSvg(bytes, width, height) ?? null,
                bytes => this.session?.measureSvg(bytes) ?? null
            );
            if (token !== this.reloadToken) {
                return;
            }
            this.skins = skins;
            this.session.clearSkins();
            this.session.loadProject(projectJson);
            // 加载入口会点一次绿旗；编辑器里先清掉线程，等用户按绿旗。
            this.session.stopAll();
            this.session.setTimezone(-new Date().getTimezoneOffset());
            for (const skin of this.skins.all()) {
                this.session.setCostumeSize(skin.md5ext, skin.width, skin.height);
                this.session.registerSkin(skin.md5ext, {
                    id: skin.id,
                    width: skin.width,
                    height: skin.height,
                    rotationX: skin.rotationCenterX,
                    rotationY: skin.rotationCenterY,
                    resolution: skin.bitmapResolution
                });
            }
            this.drawOnce();
            this.emit('');
        } catch (cause) {
            this.emit(cause instanceof Error ? cause.message : String(cause));
        }
    }

    /**
     * 新建画板。
     *
     * @param width - 宽。
     * @param height - 高。
     */
    public paintNew(width: number, height: number): boolean {
        return this.session?.paintNew(width, height) ?? false;
    }

    /**
     * 清空画板。
     */
    public paintClear(): void {
        this.session?.paintClear();
    }

    /**
     * 载入像素到画板。
     */
    public paintLoad(data: Uint8ClampedArray): boolean {
        return this.session?.paintLoad(data) ?? false;
    }

    /**
     * 切换加速模式。
     *
     * @param on - 是否加速。
     */
    public setTurbo(on: boolean): void {
        this.turbo = on;
        this.session?.setTurbo(on);
        this.emit('');
    }

    /**
     * 试听声音素材。
     *
     * @param md5ext - 素材键。
     * @param name - 声音名。
     */
    public previewSound(
        md5ext: string,
        name: string,
        volume = 100,
        pitch = 0,
        fade?: 'in' | 'out'
    ): void {
        this.audio?.handle({
            kind: 'play',
            targetId: 'preview',
            soundName: name,
            md5ext,
            volume,
            pitch,
            pan: 0,
            fade
        });
        // 解码/播放是异步的，稍后再把统计刷到 UI。
        window.setTimeout(() => this.emit(''), 500);
    }

    /**
     * 用 Rust 音频引擎解码 WAV（声音编辑器取采样用）。
     *
     * @param bytes - WAV 字节。
     * @returns 交错采样；失败为 null。
     */
    public decodeWav(
        bytes: Uint8Array
    ): {sampleRate: number; channels: number; frames: number; samples: Float32Array} | null {
        return this.session?.decodeWav(bytes) ?? null;
    }

    /**
     * 核心会话访问器（编辑器音乐下拉 / 钢琴预览读菜单与预览命令用）。
     *
     * @returns 当前会话；播放器未就绪为 null。
     */
    public getCoreSession(): CoreSession | null {
        return this.session;
    }

    /**
     * 最近一帧的运行线程（代码视图的运行高亮用）。
     *
     * @returns 线程列表（targetId + glowBlock）；未运行或已停止为空。
     */
    public glowThreads(): ReadonlyArray<{targetId: string; glowBlock: string}> {
        const frame = this.frame;
        // 停止后帧仍保留画面；高亮必须随停止一起消失，所以只在运行中给线程。
        if (frame === null || !this.running) {
            return [];
        }
        return frame.threads
            .filter(thread => !thread.done && thread.glowBlock !== '')
            .map(thread => ({targetId: thread.targetId, glowBlock: thread.glowBlock}));
    }

    /**
     * 预览一条 music 命令（编辑器下拉 / 钢琴键盘试听，走与运行时同一播放路径）。
     *
     * @param command - Wasm `musicPreview` 产出的一条 music 命令。
     */
    public previewMusic(command: MusicCommand): void {
        this.audio?.handleMusic(command);
        // 解码/播放是异步的，稍后再把统计刷到 UI。
        window.setTimeout(() => this.emit(''), 500);
    }

    /**
     * 设置变量值（监视器滑杆）。
     *
     * @param id - 变量 ID。
     * @param value - 新数值。
     */
    public setVariable(id: string, value: number): void {
        this.session?.setVariable(id, value);
        this.drawOnce();
        this.emit('');
    }

    /**
     * 回答「询问并等待」。
     *
     * @param text - 回答文本。
     */
    public answer(text: string): void {
        if (this.session === null) {
            return;
        }
        this.session.setAnswer(text);
        // 强制推进一拍，保证询问线程立即恢复（即使循环计时器暂停）。
        this.session.tick(performance.now());
        this.drawOnce();
        this.emit('');
    }

    /**
     * 生成作品封面：320×240 JPEG，白底。
     *
     * 舞台画布本身可能透明，JPEG 无 alpha 通道，先铺白底再缩放绘制。
     */
    public thumbnail(): string | null {
        const canvas = this.canvas;
        const offscreen = document.createElement('canvas');
        offscreen.width = 320;
        offscreen.height = 240;
        const context = offscreen.getContext('2d');
        if (context === null) {
            return null;
        }
        context.fillStyle = readTokenColor('--t-ui-white') || 'white';
        context.fillRect(0, 0, offscreen.width, offscreen.height);
        context.drawImage(canvas, 0, 0, offscreen.width, offscreen.height);
        return offscreen.toDataURL('image/jpeg', 0.78);
    }

    /**
     * Rust SVG 固有尺寸。
     */
    public measureSvg(bytes: Uint8Array): {width: number; height: number} | null {
        return this.session?.measureSvg(bytes) ?? null;
    }

    /**
     * Rust SVG 栅格化。
     */
    public rasterizeSvg(
        bytes: Uint8Array,
        width: number,
        height: number
    ): {width: number; height: number; data: Uint8ClampedArray} | null {
        return this.session?.rasterizeSvg(bytes, width, height) ?? null;
    }

    /**
     * 画线。
     */
    public paintLine(
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        radius: number,
        color: number
    ): void {
        this.session?.paintLine(x1, y1, x2, y2, radius, color);
    }

    /**
     * 填充矩形。
     */
    public paintRect(x: number, y: number, width: number, height: number, color: number): void {
        this.session?.paintRect(x, y, width, height, color);
    }

    /**
     * 填充椭圆。
     */
    public paintEllipse(cx: number, cy: number, rx: number, ry: number, color: number): void {
        this.session?.paintEllipse(cx, cy, rx, ry, color);
    }

    /**
     * 擦除线条。
     */
    public paintEraseLine(x1: number, y1: number, x2: number, y2: number, radius: number): void {
        this.session?.paintEraseLine(x1, y1, x2, y2, radius);
    }

    /**
     * 原地更新角色位置（拖动落点）。
     *
     * @param id - 目标 ID。
     * @param x - 舞台 X。
     * @param y - 舞台 Y。
     */
    public patchPosition(id: string, x: number, y: number): void {
        this.session?.patchPosition(id, x, y);
        this.drawOnce();
    }

    /**
     * 原地更新角色属性（属性面板）。
     *
     * @param id - 目标 ID。
     * @param field - X/y/size/direction/visible。
     * @param value - 新值。
     */
    public patchTarget(id: string, field: string, value: number): void {
        this.session?.patchTarget(id, field, value);
        this.drawOnce();
    }

    /**
     * 原地更新旋转方式。
     *
     * @param id - 目标 ID。
     * @param style - 旋转方式。
     */
    public patchRotationStyle(id: string, style: string): void {
        this.session?.patchRotationStyle(id, style);
        this.drawOnce();
    }

    /**
     * 标记一次绘制操作的起点。
     */
    public paintMark(): void {
        this.session?.paintMark();
    }

    /**
     * 撤销一步。
     */
    public paintUndo(): boolean {
        return this.session?.paintUndo() ?? false;
    }

    /**
     * 读一个像素（吸管取色）。
     *
     * @param x - 像素 X。
     * @param y - 像素 Y。
     * @returns 0xRRGGBBAA；越界返回 0（透明）。
     */
    public paintPixel(x: number, y: number): number {
        return this.session?.paintPixel(x, y) ?? 0;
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
        this.session?.paintMoveRegion(x, y, width, height, dx, dy);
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
        this.session?.paintEraseRegion(x, y, width, height);
    }

    /**
     * 油漆桶。
     */
    public paintFill(x: number, y: number, color: number): void {
        this.session?.paintFill(x, y, color);
    }

    /**
     * 取画板像素。
     */
    public paintPixels(): {width: number; height: number; data: Uint8ClampedArray} | null {
        return this.session?.paintPixels() ?? null;
    }

    /**
     * 舞台命中测试（编辑器拖拽角色用）。
     *
     * @param x - 舞台坐标 X。
     * @param y - 舞台坐标 Y。
     * @returns 目标 ID；未命中为 null。
     */
    public hitTest(x: number, y: number): string | null {
        return this.session?.hitTest(x, y) ?? null;
    }

    /**
     * 拖拽预览：只改绘制坐标，不动核心状态。
     *
     * @param id - 目标 ID；null 清除。
     * @param x - 舞台 X。
     * @param y - 舞台 Y。
     */
    public setDragOverride(id: string | null, x = 0, y = 0): void {
        this.dragOverride = id === null ? null : {id, x, y};
        this.drawOnce();
    }

    /**
     * 拖拽预览坐标表。
     */
    private overrides(): ReadonlyMap<string, {x: number; y: number}> | undefined {
        const drag = this.dragOverride;
        if (drag === null) {
            return undefined;
        }
        return new Map([[drag.id, {x: drag.x, y: drag.y}]]);
    }

    /**
     * 排布一个目标的积木。
     *
     * @param blocksJson - 目标 JSON 里的 `blocks` 对象。
     * @param locale - 文案语言；缺省 zh-cn（既有调用点保持原行为）。
     * @param metrics - 文本实测宽度表（文本 → advance 宽）；缺省则按字形估算。
     * @returns 显示元素；核心未加载时为空。
     */
    public layoutBlocks(
        blocksJson: string,
        locale: Locale = DEFAULT_LOCALE,
        metrics?: Readonly<Record<string, number>>
    ): readonly BlockElement[] {
        if (this.session === null) {
            return [];
        }
        try {
            return this.session.layoutBlocks(blocksJson, locale, metrics);
        } catch {
            return [];
        }
    }

    /**
     * 点绿旗并开始播放。
     */
    public start(): void {
        if (this.session === null) {
            return;
        }
        try {
            void this.audio?.resume();
            this.session.greenFlag();
            this.running = true;
            this.emit('');
            // 绿旗不阻塞：麦克风是异步申请，权限弹窗不该卡住脚本启动。
            this.requestMicrophone();
            // ArkWeb 的 WebView 在部分窗口形态下不派发 requestAnimationFrame；
            // 用定时器驱动拍，帧率由核心的 stepTime 决定，不依赖 vsync。
            this.schedule();
        } catch (cause) {
            this.emit(cause instanceof Error ? cause.message : String(cause));
        }
    }

    /**
     * 需要响度积木且本会话还没申请过时，申请麦克风。
     *
     * 权限被拒由采集器内部处理（不再重试），这里只发起一次。
     */
    private requestMicrophone(): void {
        if (!this.usesLoudness || this.micRequested) {
            return;
        }
        this.micRequested = true;
        void this.loudness.start();
    }

    /**
     * 停止全部脚本，保留当前画面。
     */
    public stop(): void {
        this.running = false;
        this.clearTimer();
        // 停止即释放麦克风；下次绿旗可再次申请（被拒过则采集器内部不再弹窗）。
        this.loudness.stop();
        this.micRequested = false;
        if (this.session !== null) {
            try {
                this.session.stopAll();
            } catch (cause) {
                this.emit(cause instanceof Error ? cause.message : String(cause));
            }
        }
        this.emit('');
    }

    /**
     * 重画画笔层之外的一帧（停止后也保留画面）。
     */
    private drawOnce(): void {
        if (this.session === null || this.skins === null) {
            return;
        }
        const frame = this.session.frame();
        this.frame = frame;
        this.renderer.draw(frame, this.skins, this.session.renderOps(), this.overrides());
    }

    /**
     * 安排下一拍。
     */
    private schedule(): void {
        if (this.timer !== null) {
            return;
        }
        this.timer = window.setTimeout(this.loop, 16);
    }

    /**
     * 取消播放循环。
     */
    private clearTimer(): void {
        if (this.timer !== null) {
            window.clearTimeout(this.timer);
            this.timer = null;
        }
    }

    /**
     * 推进一拍并重绘；循环期间持续安排下一拍。
     */
    private readonly loop = (): void => {
        this.timer = null;
        if (this.session === null || this.skins === null) {
            return;
        }
        try {
            // 一拍一测：响度在推进前注入，积木读到的就是本拍的读数。
            this.session.setLoudness(this.loudness.value());
            this.session.tick(performance.now());
            const frame = this.session.frame();
            this.frame = frame;
            this.penStrokes += frame.commands.length;
            const lastPen = frame.commands[frame.commands.length - 1];
            if (lastPen !== undefined) {
                // 图章与点/线走同一命令段；摘要里区分 kind 便于诊断。
                this.penLast =
                    lastPen.kind === 'clear'
                        ? 'clear'
                        : lastPen.kind === 'stamp'
                          ? `stamp ${lastPen.costumeMd5} (${Math.round(lastPen.x)},${Math.round(lastPen.y)})`
                          : `${lastPen.kind} d=${lastPen.diameter.toFixed(1)} c=${lastPen.color.join(',')} (${Math.round(lastPen.x1)},${Math.round(lastPen.y1)})`;
            }
            for (const command of frame.sounds) {
                this.audio?.handle(command);
            }
            // music 段独立于声音段：走独立声部集合，「停止所有声音」不影响。
            for (const command of frame.music) {
                this.audio?.handleMusic(command);
            }
            this.renderer.draw(frame, this.skins, this.session.renderOps(), this.overrides());
            this.emit('');
            this.schedule();
        } catch (cause) {
            this.running = false;
            this.emit(cause instanceof Error ? cause.message : String(cause));
        }
    };

    /**
     * 指针位置 → 舞台坐标。
     */
    private stagePoint(event: PointerEvent): {x: number; y: number} {
        const rect = this.canvas.getBoundingClientRect();
        return {
            x: ((event.clientX - rect.left) / rect.width) * STAGE_WIDTH - STAGE_WIDTH / 2,
            y: STAGE_HEIGHT / 2 - ((event.clientY - rect.top) / rect.height) * STAGE_HEIGHT
        };
    }

    /**
     * 指针按下：更新鼠标状态并注入点击帽子。
     */
    private readonly handlePointerDown = (event: PointerEvent): void => {
        if (this.session === null || this.frame === null || this.skins === null) {
            return;
        }
        const point = this.stagePoint(event);
        this.pointerDown = true;
        this.session.setMouse(point.x, point.y, true);
        // 指针按下是用户手势：借此恢复音频上下文。
        void this.audio?.resume();
        const targetId = this.session.hitTest(point.x, point.y);
        if (targetId === null) {
            return;
        }
        try {
            this.session.click(targetId);
        } catch (cause) {
            this.emit(cause instanceof Error ? cause.message : String(cause));
        }
    };

    /**
     * 指针移动：更新鼠标坐标。
     */
    private readonly handlePointerMove = (event: PointerEvent): void => {
        if (this.session === null) {
            return;
        }
        const point = this.stagePoint(event);
        this.session.setMouse(point.x, point.y, this.pointerDown);
    };

    /**
     * 指针抬起：清除按下状态。
     */
    private readonly handlePointerUp = (event: PointerEvent): void => {
        if (this.session === null) {
            return;
        }
        const point = this.stagePoint(event);
        this.pointerDown = false;
        this.session.setMouse(point.x, point.y, false);
    };

    /**
     * 键盘：归一化后注入按键帽子。
     */
    private readonly handleKey = (event: KeyboardEvent): void => {
        if (this.session === null) {
            return;
        }
        // 只有 document / body / SVG 目标放行（master handleKeyDown 口径，PM-S13）。
        if (!shouldForwardKey(event.target)) {
            return;
        }
        const key = keyName(event);
        if (key === null) {
            return;
        }
        try {
            this.session.keyPress(key);
        } catch (cause) {
            this.emit(cause instanceof Error ? cause.message : String(cause));
        }
    };

    /**
     * 窗口尺寸变化时重建画布。
     */
    private readonly handleResize = (): void => {
        this.renderer.resize();
        this.drawOnce();
    };

    /**
     * 上报状态。
     *
     * @param error - 最近错误；空串表示正常。
     */
    private emit(error: string): void {
        const session = this.session;
        const targets =
            this.frame === null
                ? []
                : this.frame.targets.map(target => ({
                      id: target.id,
                      name: target.name,
                      isStage: target.isStage,
                      visible: target.visible,
                      variables: target.variables
                  }));
        const audio = this.audio?.stats();
        const ask = session?.askQuestion() ?? '';
        this.onState({
            running: this.running,
            steps: session === null ? 0 : session.steps(),
            threads: this.frame === null ? 0 : this.frame.threadCount,
            targets,
            soundsPlayed: audio?.played ?? 0,
            rustDecoded: audio?.rustDecoded ?? 0,
            turbo: this.turbo,
            audioError: audio?.error ?? '',
            ask,
            renderer: this.renderer.kind,
            penStrokes: this.penStrokes,
            penLast: this.penLast,
            tempo: this.frame === null ? DEFAULT_TEMPO : this.frame.tempo,
            // 列表段随帧透传：全量帧整体重建、增量帧按 (targetId, listId) 合并。
            listsFull: this.frame === null ? true : this.frame.listsFull,
            lists: this.frame === null ? [] : this.frame.lists,
            error
        });
    }
}
