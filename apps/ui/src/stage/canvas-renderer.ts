// 舞台后端：把 Rust 渲染器产出的显示列表画到 Canvas2D。
//
// 几何（图层顺序、旋转、翻转、透明度、亮度）全部由 `packages/render`
// 计算；这里只按序执行 drawImage。气泡与画笔仍是宿主侧资源（官方也由
// GUI/画笔皮肤处理），不参与显示列表的几何决策。

import type {Frame, RenderOp, StampPenCommand} from '@/engine';

import {readTokenColor} from '../styles/token-color.ts';
import {formatRgba} from './color.ts';
import type {ProjectSkins, Skin} from './project-skins.ts';

/**
 * 舞台逻辑宽（与官方一致）。
 */
export const STAGE_WIDTH = 480;

/**
 * 舞台逻辑高。
 */
export const STAGE_HEIGHT = 360;

/**
 * 追踪一个圆角矩形路径（`roundRect` 在部分 ArkWeb 内核上不可用）。
 *
 * @param context - 2D 上下文。
 * @param left - 左边缘。
 * @param top - 上边缘。
 * @param width - 宽。
 * @param height - 高。
 * @param radius - 圆角半径。
 */
export function traceRoundedRect(
    context: CanvasRenderingContext2D,
    left: number,
    top: number,
    width: number,
    height: number,
    radius: number
): void {
    const right = left + width;
    const bottom = top + height;
    const r = Math.min(radius, width / 2, height / 2);
    context.moveTo(left + r, top);
    context.arcTo(right, top, right, bottom, r);
    context.arcTo(right, bottom, left, bottom, r);
    context.arcTo(left, bottom, left, top, r);
    context.arcTo(left, top, right, top, r);
    context.closePath();
}

/**
 * 把一条图章命令按姿态画进 2D 画笔层上下文（帧 v12）。
 *
 * 与角色渲染（drawOp）同规则：旋转与「左右翻转」镜像按旋转风格处理， ghost 转透明度，brightness 走 filter；造型图片取自皮肤表（与角色渲染 同源，含 SVG
 * 栅格化结果）。皮肤尚未就绪时跳过——与显示列表对缺失 皮肤的处理一致，等皮肤就绪后的下一帧重放命令即可补上。
 *
 * 画笔层每帧从透明画布重建，命令在历史里只存一份，图章在层上只出现 一次（不会随帧累积）。
 *
 * @param context - 画笔层 2D 上下文。
 * @param command - 图章命令。
 * @param skins - 皮肤表。
 */
export function drawStampIntoPenLayer(
    context: CanvasRenderingContext2D,
    command: StampPenCommand,
    skins: ProjectSkins
): void {
    const skin = skins.get(command.costumeMd5);
    if (skin === undefined) {
        return;
    }
    const scale = command.size / 100;
    const flip = command.rotationStyle === 'left-right' && command.direction < 0 ? -1 : 1;
    const angle =
        command.rotationStyle === 'left-right' || command.rotationStyle === "don't rotate"
            ? 0
            : ((command.direction - 90) * Math.PI) / 180;
    context.save();
    context.translate(STAGE_WIDTH / 2 + command.x, STAGE_HEIGHT / 2 - command.y);
    if (angle !== 0) {
        context.rotate(angle);
    }
    context.scale(flip * scale, scale);
    context.globalAlpha = Math.min(1, Math.max(0, 1 - command.ghost / 100));
    if (command.brightness !== 0) {
        const brightness = Math.min(100, Math.max(-100, command.brightness));
        context.filter = `brightness(${100 + brightness}%)`;
    }
    const resolutionScale = 1 / skin.bitmapResolution;
    context.drawImage(
        skin.image,
        0,
        0,
        skin.width,
        skin.height,
        -skin.rotationCenterX * resolutionScale,
        -skin.rotationCenterY * resolutionScale,
        skin.width * resolutionScale,
        skin.height * resolutionScale
    );
    context.restore();
}

/**
 * 舞台渲染器。
 */
export class CanvasRenderer {
    /**
     * 渲染器类型（UI 显示用）。
     */
    public readonly kind = 'canvas2d' as const;
    /**
     * 主画布。
     */
    private readonly canvas: HTMLCanvasElement;
    /**
     * 主上下文。
     */
    private readonly context: CanvasRenderingContext2D;
    /**
     * 累计画笔命令（直接重放到主画布，避免 ArkWeb 离屏合成问题）。
     */
    private penHistory: Array<Frame['commands'][number]> = [];
    /**
     * 最近一帧的数据，颜色侦测用。
     */
    private lastFrame: Frame | null = null;
    private lastSkins: ProjectSkins | null = null;
    private lastOps: readonly RenderOp[] = [];
    private probeScene: CanvasRenderer | null = null;
    private probeMask: CanvasRenderer | null = null;
    /**
     * 当前 devicePixelRatio（画布物理尺寸按它放大）。
     */
    private ratio = 1;

    /**
     * @param canvas - 主画布（显示尺寸由 CSS 决定）。
     */
    public constructor(canvas: HTMLCanvasElement) {
        const context = canvas.getContext('2d');
        if (context === null) {
            throw new Error('无法创建 2D 画布');
        }
        this.canvas = canvas;
        this.context = context;
        this.resize();
    }

    /**
     * 按当前设备像素比重建画布，避免高分屏发虚。
     */
    public resize(): void {
        this.ratio = Math.min(window.devicePixelRatio || 1, 3);
        const width = Math.round(STAGE_WIDTH * this.ratio);
        const height = Math.round(STAGE_HEIGHT * this.ratio);
        this.canvas.width = width;
        this.canvas.height = height;
        this.context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    }

    /**
     * 清空画笔层。
     */
    public clearPen(): void {
        this.penHistory = [];
    }

    /**
     * 画一帧：显示列表 + 画笔层 + 气泡。
     *
     * @param frame - 核心帧（画笔命令与气泡文字）。
     * @param skins - 皮肤表。
     * @param ops - 渲染器产出的显示列表（已按图层排序）。
     * @param overrides - 拖拽预览：目标 ID → 临时坐标。
     */
    public draw(
        frame: Frame,
        skins: ProjectSkins,
        ops: readonly RenderOp[],
        overrides?: ReadonlyMap<string, {x: number; y: number}>
    ): void {
        this.lastFrame = frame;
        this.lastSkins = skins;
        this.lastOps = ops;
        const context = this.context;
        context.save();
        context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        context.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

        let index = 0;
        const first = ops[0];
        if (first !== undefined && first.isStage) {
            this.drawOp(first, skins);
            index = 1;
        }
        this.recordPenCommands(frame.commands);
        this.paintPen(context, this.penHistory, false, skins);
        for (; index < ops.length; index += 1) {
            const op = ops[index];
            if (op === undefined) {
                continue;
            }
            const override = overrides?.get(op.targetId);
            this.drawOp(override === undefined ? op : {...op, x: override.x, y: override.y}, skins);
        }
        for (const target of frame.targets) {
            if (!target.isStage && target.visible && target.say !== '') {
                this.drawBubble(target.x, target.y, target.say);
            }
        }
        context.restore();
    }

    /**
     * 颜色侦测：把目标轮廓与场景分开画到离屏画布，再做像素比较。
     *
     * @param targetId - 目标 ID。
     * @param first - 目标颜色（单色侦测时为场景颜色）。
     * @param second - 场景颜色；0 表示单色侦测。
     * @param tolerance - 每通道容差 0..255。
     */
    public colorProbe(targetId: string, first: number, second: number, tolerance: number): boolean {
        const frame = this.lastFrame;
        const skins = this.lastSkins;
        if (frame === null || skins === null) {
            return false;
        }
        const scene = this.probeScene ?? this.createProbeRenderer();
        const mask = this.probeMask ?? this.createProbeRenderer();
        this.probeScene = scene;
        this.probeMask = mask;
        scene.drawProbe(frame, skins, this.lastOps, {hidden: targetId});
        mask.drawProbe(frame, skins, this.lastOps, {only: targetId});
        const sceneContext = scene.context;
        const maskContext = mask.context;
        const width = scene.canvas.width;
        const height = scene.canvas.height;
        let sceneData: ImageData;
        let maskData: ImageData;
        try {
            sceneData = sceneContext.getImageData(0, 0, width, height);
            maskData = maskContext.getImageData(0, 0, width, height);
        } catch {
            return false;
        }
        const toleranceValue = Math.max(0, Math.min(255, Math.round(tolerance)));
        const matches = (r: number, g: number, b: number, color: number): boolean => {
            const tr = (color >> 16) & 0xff;
            const tg = (color >> 8) & 0xff;
            const tb = color & 0xff;
            return (
                Math.abs(r - tr) <= toleranceValue &&
                Math.abs(g - tg) <= toleranceValue &&
                Math.abs(b - tb) <= toleranceValue
            );
        };
        const scenePixels = sceneData.data;
        const maskPixels = maskData.data;
        for (let index = 0; index < maskPixels.length; index += 4) {
            if (maskPixels[index + 3] === 0) {
                continue;
            }
            const sceneAlpha = scenePixels[index + 3];
            if (sceneAlpha === 0) {
                continue;
            }
            if (second === 0) {
                if (
                    matches(
                        scenePixels[index] ?? 0,
                        scenePixels[index + 1] ?? 0,
                        scenePixels[index + 2] ?? 0,
                        first
                    )
                ) {
                    return true;
                }
            } else if (
                matches(
                    maskPixels[index] ?? 0,
                    maskPixels[index + 1] ?? 0,
                    maskPixels[index + 2] ?? 0,
                    first
                ) &&
                matches(
                    scenePixels[index] ?? 0,
                    scenePixels[index + 1] ?? 0,
                    scenePixels[index + 2] ?? 0,
                    second
                )
            ) {
                return true;
            }
        }
        return false;
    }

    /**
     * 创建一个 480×360 的离屏侦测渲染器。
     */
    private createProbeRenderer(): CanvasRenderer {
        const canvas = document.createElement('canvas');
        canvas.width = STAGE_WIDTH;
        canvas.height = STAGE_HEIGHT;
        // 侦测用固定 1 倍比例，避免高分屏物理像素干扰。
        const renderer = new CanvasRenderer(canvas);
        renderer.ratio = 1;
        renderer.canvas.width = STAGE_WIDTH;
        renderer.canvas.height = STAGE_HEIGHT;
        renderer.context.setTransform(1, 0, 0, 1, 0, 0);
        return renderer;
    }

    /**
     * 只画显示列表（不画画笔/气泡），用于颜色侦测。
     */
    private drawProbe(
        _frame: Frame,
        skins: ProjectSkins,
        ops: readonly RenderOp[],
        filter: {only?: string; hidden?: string}
    ): void {
        const context = this.context;
        context.save();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
        for (const op of ops) {
            if (filter.hidden !== undefined && op.targetId === filter.hidden && !op.isStage) {
                continue;
            }
            if (filter.only !== undefined && (op.isStage || op.targetId !== filter.only)) {
                continue;
            }
            this.drawOp(op, skins);
        }
        context.restore();
    }

    /**
     * 执行一条显示列表指令。
     *
     * @param op - 指令。
     * @param skins - 皮肤表。
     */
    private drawOp(op: RenderOp, skins: ProjectSkins): void {
        const skin = skins.getById(op.skin);
        if (skin === undefined) {
            return;
        }
        if (op.isStage) {
            this.context.drawImage(skin.image, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
            return;
        }
        const context = this.context;
        context.save();
        context.translate(STAGE_WIDTH / 2 + op.x, STAGE_HEIGHT / 2 - op.y);
        if (op.angle !== 0) {
            context.rotate(op.angle);
        }
        context.scale(op.scaleX, op.scaleY);
        context.globalAlpha = Math.min(1, Math.max(0, op.alpha));
        if (op.brightness !== 0) {
            const brightness = Math.min(100, Math.max(-100, op.brightness));
            context.filter = `brightness(${100 + brightness}%)`;
        }
        this.drawSkin(skin);
        context.restore();
    }

    /**
     * 按造型的位图分辨率绘制图片，锚点为旋转中心。
     *
     * @param skin - 皮肤。
     */
    private drawSkin(skin: Skin): void {
        const scale = 1 / skin.bitmapResolution;
        this.context.drawImage(
            skin.image,
            0,
            0,
            skin.width,
            skin.height,
            -skin.rotationCenterX * scale,
            -skin.rotationCenterY * scale,
            skin.width * scale,
            skin.height * scale
        );
    }

    /**
     * 说话气泡：白底圆角矩形 + 文本，锚在角色上方。
     *
     * @param x - 舞台坐标 X。
     * @param y - 舞台坐标 Y。
     * @param text - 气泡文本。
     */
    private drawBubble(x: number, y: number, text: string): void {
        const context = this.context;
        context.save();
        context.font = '14px "Helvetica Neue", Helvetica, Arial, sans-serif';
        const maxWidth = 170;
        const lines: string[] = [];
        let line = '';
        for (const char of text) {
            const candidate = line + char;
            if (context.measureText(candidate).width > maxWidth && line !== '') {
                lines.push(line);
                line = char;
            } else {
                line = candidate;
            }
        }
        if (line !== '') {
            lines.push(line);
        }
        const width = Math.min(
            maxWidth + 16,
            Math.max(40, ...lines.map(item => context.measureText(item).width)) + 16
        );
        const height = lines.length * 18 + 14;
        const centerX = STAGE_WIDTH / 2 + x;
        const centerY = STAGE_HEIGHT / 2 - y - 60;
        const left = Math.min(Math.max(4, centerX - width / 2), STAGE_WIDTH - width - 4);
        const top = Math.min(Math.max(4, centerY - height), STAGE_HEIGHT - height - 4);
        context.fillStyle = readTokenColor('--t-ui-white');
        context.strokeStyle = readTokenColor('--t-ui-black-transparent');
        context.lineWidth = 1;
        context.beginPath();
        traceRoundedRect(context, left, top, width, height, 8);
        context.fill();
        context.stroke();
        context.fillStyle = readTokenColor('--t-text-primary');
        context.textBaseline = 'top';
        lines.forEach((item, index) => {
            context.fillText(item, left + 8, top + 7 + index * 18);
        });
        context.restore();
    }

    /**
     * 记录画笔命令（clear 直接清空历史；图章与笔迹同存一份，按调用顺序重放）。
     *
     * @param commands - 本拍命令。
     */
    private recordPenCommands(commands: Frame['commands']): void {
        for (const command of commands) {
            if (command.kind === 'clear') {
                this.penHistory = [];
                continue;
            }
            this.penHistory.push(command);
        }
        // 上限保护，避免长跑无限增长。
        if (this.penHistory.length > 20_000) {
            this.penHistory = this.penHistory.slice(-20_000);
        }
    }

    /**
     * 把画笔历史重放到目标上下文（点 / 线按命令画，图章按姿态 drawImage）。
     *
     * @param context - 目标上下文。
     * @param commands - 命令。
     * @param clear - 是否先清空。
     * @param skins - 皮肤表（图章按造型素材键取图）。
     */
    private paintPen(
        context: CanvasRenderingContext2D,
        commands: readonly Frame['commands'][number][],
        clear: boolean,
        skins: ProjectSkins
    ): void {
        if (clear) {
            context.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
        }
        for (const command of commands) {
            if (command.kind === 'clear') {
                continue;
            }
            if (command.kind === 'stamp') {
                drawStampIntoPenLayer(context, command, skins);
                continue;
            }
            const x1 = STAGE_WIDTH / 2 + command.x1;
            const y1 = STAGE_HEIGHT / 2 - command.y1;
            const radius = Math.max(command.diameter / 2, 0.5);
            context.fillStyle = formatRgba(command.color);
            context.strokeStyle = formatRgba(command.color);
            context.lineWidth = Math.max(command.diameter, 1);
            context.lineCap = 'round';
            if (command.kind === 'dot') {
                context.beginPath();
                context.arc(x1, y1, radius, 0, Math.PI * 2);
                context.fill();
                continue;
            }
            context.beginPath();
            context.moveTo(x1, y1);
            context.lineTo(STAGE_WIDTH / 2 + command.x2, STAGE_HEIGHT / 2 - command.y2);
            context.stroke();
        }
    }
}
