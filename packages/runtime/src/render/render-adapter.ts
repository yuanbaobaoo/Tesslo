// 渲染适配：帧增量 → scratch-render 的 drawable 调用。
//
// 核心不碰渲染：每拍给一帧（目标状态），这里做差分——新建/删除 drawable、
// 更新位置/方向/缩放/可见/皮肤，最后 draw 一次。跨 wasm 边界的是帧，
// 不是每个积木。
//
// 皮肤由宿主解析（`SkinResolver`）：核心只给 `md5ext`，素材字节在
// `AssetStore`/渲染器手里。

import type {Frame, FrameTarget, PenCommand} from '../wasm/frame.ts';

/** 渲染器接口（`scratch-render` 的结构子集，便于测试替换）。 */
export interface RendererLike {
    /** 新建 drawable，返回 ID。 */
    createDrawable(group?: string): number;
    /** 删除 drawable。 */
    destroyDrawable(drawableId: number): void;
    /** 设置绘制顺序。 */
    setDrawableOrder(drawableId: number, order: number, group?: string, isRelative?: boolean, min?: number): void;
    /** 换皮肤。 */
    updateDrawableSkinId(drawableId: number, skinId: number): void;
    /** 更新位置（舞台坐标）。 */
    updateDrawablePosition(drawableId: number, position: [number, number]): void;
    /** 更新方向与缩放。 */
    updateDrawableDirectionScale(drawableId: number, direction: number, scale: [number, number]): void;
    /** 更新可见性。 */
    updateDrawableVisible(drawableId: number, visible: boolean): void;
    /** 更新图形效果（可选：不支持效果的渲染器可以不实现）。 */
    updateDrawableEffect?(drawableId: number, effect: string, value: number): void;
    /** 建画笔皮肤（可选：不支持画笔的渲染器可以不实现）。 */
    createPenSkin?(): number;
    /** 画笔点。 */
    penPoint?(penSkinId: number, penAttributes: PenAttributes, x: number, y: number): void;
    /** 画笔线。 */
    penLine?(
        penSkinId: number,
        penAttributes: PenAttributes,
        x1: number,
        y1: number,
        x2: number,
        y2: number
    ): void;
    /** 清空画笔皮肤。 */
    clearPenSkin?(penSkinId: number): void;
    /** 画一帧。 */
    draw(): void;
}

/** 画笔属性（与 scratch-render 的 `penAttributes` 一致）。 */
export interface PenAttributes {
    /** RGBA，各分量 0..1。 */
    readonly color4f: readonly [number, number, number, number];
    /** 笔迹粗细。 */
    readonly diameter: number;
}

/** 皮肤解析：`md5ext` → 渲染器 skin id；解析不到给 `null`。 */
export interface SkinResolver {
    /**
     * @param md5ext - 素材键。
     * @returns skin id 或 `null`。
     */
    resolve(md5ext: string): number | null;
}

/** 精灵图层组（与 scratch-render 的 `StageLayering` 一致）。 */
const SPRITE_LAYER = 'sprite';

/** 官方 `_getRenderedDirectionAndScale`：旋转风格决定绘制方向与缩放。 */
const renderedDirectionAndScale = (
    target: FrameTarget
): {direction: number; scale: [number, number]} => {
    if (target.rotationStyle === "don't rotate") {
        return {direction: 90, scale: [target.size, target.size]};
    }
    if (target.rotationStyle === 'left-right') {
        const flip = target.direction < 0 ? -1 : 1;
        return {direction: 90, scale: [flip * target.size, target.size]};
    }
    return {direction: target.direction, scale: [target.size, target.size]};
};

/** 每个目标的渲染状态。 */
interface DrawableState {
    /** drawable ID。 */
    drawable: number;
    /** 当前皮肤。 */
    skinId: number | null;
    /** 上一帧的坐标。 */
    x: number;
    /** 上一帧的坐标。 */
    y: number;
    /** 上一帧的方向。 */
    direction: number;
    /** 上一帧的缩放。 */
    size: number;
    /** 上一帧的可见性。 */
    visible: boolean;
    /** 图层顺序（按帧内序号）。 */
    order: number;
    /** 渲染缩放 Y（左右翻转时为同样的 size）。 */
    scaleY: number;
    /** 已下发的图形效果。 */
    effects: Record<string, number>;
}

/**
 * 帧驱动的渲染适配器。
 */
export class RenderAdapter {
    private readonly renderer: RendererLike;
    private readonly resolver: SkinResolver;
    private readonly drawables = new Map<string, DrawableState>();
    private penSkinId: number | null = null;

    /**
     * @param renderer - 渲染器。
     * @param resolver - 皮肤解析器。
     */
    constructor(renderer: RendererLike, resolver: SkinResolver) {
        this.renderer = renderer;
        this.resolver = resolver;
    }

    /**
     * 应用一帧：差分更新后 draw 一次。
     *
     * @param frame - 状态帧。
     */
    apply(frame: Frame): void {
        const seen = new Set<string>();
        for (const target of frame.targets) {
            if (target.isStage) {
                // 舞台背景走另一条通道（R4 后半段），这里不建 drawable。
                continue;
            }
            seen.add(target.id);
            const state = this.drawables.get(target.id);
            if (state === undefined) {
                this.create(target, target.layer);
            } else {
                this.update(target, state, target.layer);
            }
        }
        for (const [id, state] of this.drawables) {
            if (!seen.has(id)) {
                this.renderer.destroyDrawable(state.drawable);
                this.drawables.delete(id);
            }
        }
        this.applyPenCommands(frame.commands);
        this.renderer.draw();
    }

    /**
     * 把本拍画笔命令按顺序画到画笔皮肤上。
     *
     * @param commands - 命令列表。
     */
    private applyPenCommands(commands: readonly PenCommand[]): void {
        if (commands.length === 0 || this.renderer.createPenSkin === undefined) {
            return;
        }
        for (const command of commands) {
            if (command.kind === 'clear') {
                if (this.penSkinId !== null) {
                    this.renderer.clearPenSkin?.(this.penSkinId);
                }
                continue;
            }
            if (this.penSkinId === null) {
                this.penSkinId = this.renderer.createPenSkin();
            }
            const attributes: PenAttributes = {color4f: command.color, diameter: command.diameter};
            if (command.kind === 'dot') {
                this.renderer.penPoint?.(this.penSkinId, attributes, command.x1, command.y1);
            } else {
                this.renderer.penLine?.(
                    this.penSkinId,
                    attributes,
                    command.x1,
                    command.y1,
                    command.x2,
                    command.y2
                );
            }
        }
    }

    /**
     * 取目标的 drawable ID（调试 / 命中测试用）。
     *
     * @param id - 目标 ID。
     * @returns drawable ID 或 `undefined`。
     */
    drawableOf(id: string): number | undefined {
        return this.drawables.get(id)?.drawable;
    }

    /**
     * 新建 drawable 并写入初始状态。
     *
     * @param target - 目标。
     * @param order - 图层序号。
     */
    private create(target: FrameTarget, order: number): void {
        const drawable = this.renderer.createDrawable(SPRITE_LAYER);
        const skinId = this.resolveSkin(target);
        if (skinId !== null) {
            this.renderer.updateDrawableSkinId(drawable, skinId);
        }
        this.renderer.updateDrawablePosition(drawable, [target.x, target.y]);
        const rendered = renderedDirectionAndScale(target);
        this.renderer.updateDrawableDirectionScale(drawable, rendered.direction, rendered.scale);
        this.renderer.updateDrawableVisible(drawable, target.visible);
        const effects: Record<string, number> = {};
        for (const [name, value] of Object.entries(target.effects)) {
            effects[name] = value;
            if (value !== 0) {
                this.renderer.updateDrawableEffect?.(drawable, name, value);
            }
        }
        this.renderer.setDrawableOrder(drawable, order, SPRITE_LAYER, false);
        this.drawables.set(target.id, {
            drawable,
            skinId,
            x: target.x,
            y: target.y,
            direction: rendered.direction,
            size: rendered.scale[0],
            visible: target.visible,
            order,
            scaleY: rendered.scale[1],
            effects
        });
    }

    /**
     * 差分更新 drawable（没变的字段不发调用）。
     *
     * @param target - 目标。
     * @param state - 上一帧状态。
     * @param order - 图层序号。
     */
    private update(target: FrameTarget, state: DrawableState, order: number): void {
        if (state.x !== target.x || state.y !== target.y) {
            this.renderer.updateDrawablePosition(state.drawable, [target.x, target.y]);
            state.x = target.x;
            state.y = target.y;
        }
        const rendered = renderedDirectionAndScale(target);
        if (
            state.direction !== rendered.direction
            || state.size !== rendered.scale[0]
            || state.scaleY !== rendered.scale[1]
        ) {
            this.renderer.updateDrawableDirectionScale(state.drawable, rendered.direction, rendered.scale);
            state.direction = rendered.direction;
            state.size = rendered.scale[0];
            state.scaleY = rendered.scale[1];
        }
        if (state.visible !== target.visible) {
            this.renderer.updateDrawableVisible(state.drawable, target.visible);
            state.visible = target.visible;
        }
        for (const [name, value] of Object.entries(target.effects)) {
            if (state.effects[name] !== value) {
                this.renderer.updateDrawableEffect?.(state.drawable, name, value);
                state.effects[name] = value;
            }
        }
        if (state.order !== order) {
            this.renderer.setDrawableOrder(state.drawable, order, SPRITE_LAYER, false);
            state.order = order;
        }
        if (state.skinId === null || target.costumeMd5 !== '') {
            const skinId = this.resolveSkin(target);
            if (skinId !== null && skinId !== state.skinId) {
                this.renderer.updateDrawableSkinId(state.drawable, skinId);
                state.skinId = skinId;
            }
        }
    }

    /**
     * 解析目标当前造型的皮肤。
     *
     * @param target - 目标。
     * @returns skin id 或 `null`。
     */
    private resolveSkin(target: FrameTarget): number | null {
        if (target.costumeMd5 === '') {
            return null;
        }
        return this.resolver.resolve(target.costumeMd5);
    }
}
