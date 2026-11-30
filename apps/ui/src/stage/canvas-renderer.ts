// 舞台渲染：把核心帧画到 Canvas2D。
//
// 这是渲染器逻辑的宿主后端；几何（旋转中心、缩放、旋转风格）与图层顺序
// 都在这里按官方 `_getRenderedDirectionAndScale` 的规则计算。S1 会把这部分
// 决策搬进 `packages/render`（Rust）并换成 WebGL，本文件随后只留绘制调用。

import type {Frame, FrameTarget, PenCommand} from '@tesslo/runtime';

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

/** 一个目标的绘制参数。 */
interface DrawParams {
    readonly angle: number;
    readonly flip: number;
    readonly scale: number;
}

/** 旋转风格决定绘制角度与水平翻转（官方 `_getRenderedDirectionAndScale`）。 */
const drawParams = (target: FrameTarget): DrawParams => {
    const scale = target.size / 100;
    if (target.rotationStyle === 'left-right') {
        return {angle: 0, flip: target.direction < 0 ? -1 : 1, scale};
    }
    if (target.rotationStyle === "don't rotate") {
        return {angle: 0, flip: 1, scale};
    }
    return {angle: ((target.direction - 90) * Math.PI) / 180, flip: 1, scale};
};

/** 把 0..1 的 RGBA 分量转成 CSS 颜色。 */
const cssColor = (color: readonly [number, number, number, number]): string => {
    const [red, green, blue, alpha] = color;
    return `rgba(${Math.round(red * 255)},${Math.round(green * 255)},${Math.round(blue * 255)},${alpha})`;
};

/** 把 NaN / 无穷钳到 0，避免画布变换矩阵失效。 */
const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

/** 舞台渲染器。 */
export class CanvasRenderer {
    /** 主画布。 */
    private readonly canvas: HTMLCanvasElement;
    /** 主上下文。 */
    private readonly context: CanvasRenderingContext2D;
    /** 画笔层。 */
    private readonly pen: PenLayer;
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
        const penCanvas = document.createElement('canvas');
        const penContext = penCanvas.getContext('2d');
        if (penContext === null) {
            throw new Error('无法创建画笔画布');
        }
        this.pen = {canvas: penCanvas, context: penContext};
        this.resize();
    }

    /** 按当前设备像素比重建画布，避免高分屏发虚。 */
    public resize(): void {
        this.ratio = Math.min(window.devicePixelRatio || 1, 3);
        const width = Math.round(STAGE_WIDTH * this.ratio);
        const height = Math.round(STAGE_HEIGHT * this.ratio);
        this.canvas.width = width;
        this.canvas.height = height;
        this.pen.canvas.width = width;
        this.pen.canvas.height = height;
        this.context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        this.pen.context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    }

    /** 清空画笔层。 */
    public clearPen(): void {
        this.pen.context.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }

    /**
     * 画一帧。
     *
     * @param frame - 核心帧。
     * @param skins - 皮肤表。
     */
    public draw(frame: Frame, skins: ProjectSkins): void {
        const context = this.context;
        context.save();
        context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        context.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

        const stage = frame.targets.find(target => target.isStage);
        if (stage !== undefined) {
            this.drawStage(stage, skins);
        }
        this.applyPenCommands(frame.commands);
        context.drawImage(this.pen.canvas, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);

        const sprites = frame.targets
            .filter(target => !target.isStage && target.visible)
            .slice()
            .sort((left, right) => left.layer - right.layer);
        for (const sprite of sprites) {
            this.drawSprite(sprite, skins);
        }
        for (const sprite of sprites) {
            if (sprite.say !== '') {
                this.drawBubble(sprite);
            }
        }
        context.restore();
    }

    /**
     * 命中测试：返回最靠前、包含该舞台坐标的目标 ID。
     *
     * @param frame - 核心帧。
     * @param skins - 皮肤表。
     * @param stageX - 舞台坐标 X。
     * @param stageY - 舞台坐标 Y。
     * @returns 目标 ID；未命中为 null。
     */
    public hitTest(frame: Frame, skins: ProjectSkins, stageX: number, stageY: number): string | null {
        const sprites = frame.targets
            .filter(target => !target.isStage && target.visible)
            .slice()
            .sort((left, right) => right.layer - left.layer);
        for (const sprite of sprites) {
            const skin = skins.get(sprite.costumeMd5);
            if (skin === undefined) {
                continue;
            }
            const params = drawParams(sprite);
            const dx = stageX - sprite.x;
            const dy = stageY - sprite.y;
            const cos = Math.cos(-params.angle);
            const sin = Math.sin(-params.angle);
            const localX = (dx * cos - dy * sin) / params.scale * params.flip;
            const localY = (dx * sin + dy * cos) / params.scale;
            const width = skin.width / skin.bitmapResolution;
            const height = skin.height / skin.bitmapResolution;
            if (
                localX >= -skin.rotationCenterX &&
                localX <= width - skin.rotationCenterX &&
                localY >= -skin.rotationCenterY &&
                localY <= height - skin.rotationCenterY
            ) {
                return sprite.id;
            }
        }
        const stage = frame.targets.find(target => target.isStage);
        return stage === undefined ? null : stage.id;
    }

    /**
     * 画舞台背景：背景按舞台尺寸拉伸（官方舞台 drawable 固定 480×360）。
     *
     * @param stage - 舞台目标。
     * @param skins - 皮肤表。
     */
    private drawStage(stage: FrameTarget, skins: ProjectSkins): void {
        const skin = skins.get(stage.costumeMd5);
        if (skin === undefined) {
            return;
        }
        this.context.drawImage(skin.image, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }

    /**
     * 画一个角色。
     *
     * @param target - 目标状态。
     * @param skins - 皮肤表。
     */
    private drawSprite(target: FrameTarget, skins: ProjectSkins): void {
        const skin = skins.get(target.costumeMd5);
        if (skin === undefined) {
            return;
        }
        const params = drawParams(target);
        const context = this.context;
        context.save();
        context.translate(STAGE_WIDTH / 2 + finite(target.x), STAGE_HEIGHT / 2 - finite(target.y));
        if (params.angle !== 0) {
            context.rotate(params.angle);
        }
        context.scale(params.flip * params.scale, params.scale);
        context.globalAlpha = this.alphaOf(target);
        const filter = this.filterOf(target);
        if (filter !== '') {
            context.filter = filter;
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
     * 透明度效果：ghost 0..100 → alpha 1..0。
     *
     * @param target - 目标状态。
     * @returns 0..1 的透明度。
     */
    private alphaOf(target: FrameTarget): number {
        const ghost = Math.min(100, Math.max(0, target.effects.ghost ?? 0));
        return 1 - ghost / 100;
    }

    /**
     * 亮度效果：-100..100 → CSS brightness 百分比。
     *
     * @param target - 目标状态。
     * @returns CSS filter；无效果为空串。
     */
    private filterOf(target: FrameTarget): string {
        const brightness = Math.min(100, Math.max(-100, target.effects.brightness ?? 0));
        return brightness === 0 ? '' : `brightness(${100 + brightness}%)`;
    }

    /**
     * 说话气泡：白底圆角矩形 + 文本，锚在角色上方。
     *
     * @param target - 目标状态。
     */
    private drawBubble(target: FrameTarget): void {
        const context = this.context;
        const text = target.say;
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
        const centerX = STAGE_WIDTH / 2 + target.x;
        const centerY = STAGE_HEIGHT / 2 - target.y - 60;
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
     * 把本拍画笔命令画到画笔层。
     *
     * @param commands - 画笔命令。
     */
    private applyPenCommands(commands: readonly PenCommand[]): void {
        const context = this.pen.context;
        for (const command of commands) {
            if (command.kind === 'clear') {
                context.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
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
