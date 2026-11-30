// 舞台后端：把 Rust 渲染器产出的显示列表画到 Canvas2D。
//
// 几何（图层顺序、旋转、翻转、透明度、亮度）全部由 `packages/render`
// 计算；这里只按序执行 drawImage。气泡与画笔仍是宿主侧资源（官方也由
// GUI/画笔皮肤处理），不参与显示列表的几何决策。

import type {Frame, RenderOp} from '@tesslo/runtime';

import type {ProjectSkins, Skin} from './project-skins.ts';

/** 舞台逻辑宽（与官方一致）。 */
export const STAGE_WIDTH = 480;
/** 舞台逻辑高。 */
export const STAGE_HEIGHT = 360;

/** 画笔层：与舞台同尺寸的离屏画布。 */
interface PenLayer {
    readonly canvas: HTMLCanvasElement;
    readonly context: CanvasRenderingContext2D;
}

/** 把 0..1 的 RGBA 分量转成 CSS 颜色。 */
const cssColor = (color: readonly [number, number, number, number]): string => {
    const [red, green, blue, alpha] = color;
    return `rgba(${Math.round(red * 255)},${Math.round(green * 255)},${Math.round(blue * 255)},${alpha})`;
};

/** 舞台渲染器。 */
export class CanvasRenderer {
    /** 渲染器类型（UI 显示用）。 */
    public readonly kind = 'canvas2d' as const;
    /** 主画布。 */
    private readonly canvas: HTMLCanvasElement;
    /** 主上下文。 */
    private readonly context: CanvasRenderingContext2D;
    /** 累计画笔命令（直接重放到主画布，避免 ArkWeb 离屏合成问题）。 */
    private penHistory: Array<Frame['commands'][number]> = [];
    /** 当前 devicePixelRatio（画布物理尺寸按它放大）。 */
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

    /** 按当前设备像素比重建画布，避免高分屏发虚。 */
    public resize(): void {
        this.ratio = Math.min(window.devicePixelRatio || 1, 3);
        const width = Math.round(STAGE_WIDTH * this.ratio);
        const height = Math.round(STAGE_HEIGHT * this.ratio);
        this.canvas.width = width;
        this.canvas.height = height;
        this.context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    }

    /** 清空画笔层。 */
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
        this.paintPen(context, this.penHistory, false);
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
        context.fillStyle = '#ffffff';
        context.strokeStyle = 'rgba(0,0,0,.15)';
        context.lineWidth = 1;
        context.beginPath();
        context.roundRect(left, top, width, height, 8);
        context.fill();
        context.stroke();
        context.fillStyle = '#575e75';
        context.textBaseline = 'top';
        lines.forEach((item, index) => {
            context.fillText(item, left + 8, top + 7 + index * 18);
        });
        context.restore();
    }

    /**
     * 记录画笔命令（clear 直接清空历史）。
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
     * 把画笔历史重放到目标上下文。
     *
     * @param context - 目标上下文。
     * @param commands - 命令。
     * @param clear - 是否先清空。
     */
    private paintPen(
        context: CanvasRenderingContext2D,
        commands: readonly Frame['commands'][number][],
        clear: boolean
    ): void {
        if (clear) {
            context.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
        }
        for (const command of commands) {
            if (command.kind === 'clear') {
                continue;
            }
            const x1 = STAGE_WIDTH / 2 + command.x1;
            const y1 = STAGE_HEIGHT / 2 - command.y1;
            const radius = Math.max(command.diameter / 2, 0.5);
            context.fillStyle = cssColor(command.color);
            context.strokeStyle = cssColor(command.color);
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
