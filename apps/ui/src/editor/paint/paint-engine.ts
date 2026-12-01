// 画板状态机：工具切换、拖拽会话、选区几何与 TS 侧重做栈。
//
// 只做纯状态与决策，不碰 DOM / wasm：指针事件由 PaintEditor 翻译成这里的
// 调用，返回值决定向 Rust 画板下发哪种操作。可被 node:test 直接单测。

/**
 * 画板工具（顺序与造型 tab 工具条一致）。
 */
export type PaintTool =
    | 'select'
    | 'brush'
    | 'eraser'
    | 'line'
    | 'rect'
    | 'ellipse'
    | 'text'
    | 'fill'
    | 'eyedropper';

/**
 * 需要拖拽预览的形状工具。
 */
export type ShapeTool = 'line' | 'rect' | 'ellipse';

/**
 * 画板坐标点。
 */
export interface PaintPoint {
    /**
     * X。
     */
    x: number;
    /**
     * Y。
     */
    y: number;
}

/**
 * 整数像素矩形（选区）。
 */
export interface PaintRect {
    /**
     * X。
     */
    x: number;
    /**
     * Y。
     */
    y: number;
    /**
     * 宽。
     */
    width: number;
    /**
     * 高。
     */
    height: number;
}

/**
 * 拖拽会话类型。
 */
export type DragKind = 'draw' | 'marquee' | 'move' | 'none';

/**
 * 拖拽结束的结论：告诉调用方发生了什么。
 */
export interface DragResult {
    /**
     * 会话类型。
     */
    kind: DragKind;
    /**
     * Marquee 结束时的选区；move 结束时是移动后的选区；其余为 null。
     */
    rect: PaintRect | null;
    /**
     * 是否实际改动过像素（draw/move 为真，点击取消选区为假）。
     */
    changed: boolean;
    /**
     * 拖拽起点（画板坐标）。
     */
    from: PaintPoint;
    /**
     * 拖拽终点（画板坐标）。
     */
    to: PaintPoint;
}

/**
 * 重做栈上限（与 Rust 侧撤销快照同量级）。
 */
const REDO_LIMIT = 12;

/**
 * 画板导出交给宿主落盘的载荷（覆盖 PNG 或追加新造型）。
 */
export interface PaintApplyPayload {
    /**
     * 画板导出的 PNG 字节。
     */
    bytes: ArrayBuffer;
    /**
     * True：覆盖 `md5ext` 指向的原素材；false：追加为新造型。
     */
    overwrite: boolean;
    /**
     * 覆盖模式下的原素材名；追加模式为空。
     */
    md5ext?: string;
}

/**
 * 画板状态机。
 *
 * 持有当前工具、拖拽会话与选区；重做栈存像素快照（Rust 只管撤销）。
 */
export class PaintEngine {
    /**
     * 当前工具。
     */
    public tool: PaintTool = 'brush';
    /**
     * 上一个取色工具（吸管用完切回）。
     */
    public previousTool: PaintTool = 'brush';
    /**
     * 当前选区；null 表示没有。
     */
    public selection: PaintRect | null = null;
    /**
     * 进行中的拖拽类型；'none' 表示空闲。
     */
    public dragKind: DragKind = 'none';
    /**
     * 是否在本次拖拽里改动过像素。
     */
    public dragChanged = false;
    /**
     * 拖拽起点（画板坐标）。
     */
    private dragStart: PaintPoint = {x: 0, y: 0};
    /**
     * 上一次事件点（画板坐标）。
     */
    private dragLast: PaintPoint = {x: 0, y: 0};
    /**
     * Move 会话已落盘的整数位移。
     */
    private moveApplied: PaintPoint = {x: 0, y: 0};
    /**
     * TS 侧重做栈（像素快照，后进先出）。
     */
    private redoStack: Uint8ClampedArray[] = [];

    /**
     * 切换工具；吸管记录来源工具，其余清掉选区。
     *
     * @param tool - 目标工具。
     */
    public setTool(tool: PaintTool): void {
        if (tool === this.tool) {
            return;
        }
        if (tool === 'eyedropper') {
            this.previousTool = this.tool === 'eyedropper' ? this.previousTool : this.tool;
        } else {
            this.selection = null;
            this.previousTool = tool;
        }
        this.tool = tool;
        this.dragKind = 'none';
    }

    /**
     * 吸管取色完成后切回上一个工具。
     *
     * @returns 切回的工具；无法切回时为 null。
     */
    public finishEyedropper(): PaintTool | null {
        if (this.tool !== 'eyedropper') {
            return null;
        }
        const restored = this.previousTool === 'eyedropper' ? 'brush' : this.previousTool;
        this.tool = restored;
        this.previousTool = restored;
        return restored;
    }

    /**
     * 开始一次拖拽：决定会话类型。
     *
     * @param point - 画板坐标。
     * @returns 会话类型（'none' 表示该工具不拖拽，走点击逻辑）。
     */
    public beginDrag(point: PaintPoint): DragKind {
        this.dragStart = point;
        this.dragLast = point;
        this.dragChanged = false;
        this.moveApplied = {x: 0, y: 0};
        if (this.tool === 'select') {
            // 点在已有选区内 → 移动；否则重新拉选区。
            if (this.selection !== null && pointInRect(point, this.selection)) {
                this.dragKind = 'move';
                return 'move';
            }
            this.selection = null;
            this.dragKind = 'marquee';
            return 'marquee';
        }
        if (this.tool === 'brush' || this.tool === 'eraser') {
            this.dragKind = 'draw';
            return 'draw';
        }
        // 直线/矩形/椭圆也走拖拽会话：预览由调用方画，松手落笔。
        if (this.tool === 'line' || this.tool === 'rect' || this.tool === 'ellipse') {
            this.dragKind = 'draw';
            return 'draw';
        }
        this.dragKind = 'none';
        return 'none';
    }

    /**
     * 推进拖拽。
     *
     * @param point - 画板坐标。
     * @returns Move 会话返回本次应平移的整数步长；其余返回 null。
     */
    public updateDrag(point: PaintPoint): PaintPoint | null {
        if (this.dragKind === 'none') {
            return null;
        }
        if (point.x !== this.dragLast.x || point.y !== this.dragLast.y) {
            this.dragChanged = true;
        }
        this.dragLast = point;
        if (this.dragKind !== 'move') {
            return null;
        }
        // 用整数累计消除逐帧取整漂移。
        const totalX = Math.round(this.dragLast.x - this.dragStart.x);
        const totalY = Math.round(this.dragLast.y - this.dragStart.y);
        const step = {x: totalX - this.moveApplied.x, y: totalY - this.moveApplied.y};
        this.moveApplied = {x: totalX, y: totalY};
        return step;
    }

    /**
     * 结束拖拽。
     *
     * @returns 会话结论；空闲时返回 null。
     */
    public endDrag(): DragResult | null {
        if (this.dragKind === 'none') {
            return null;
        }
        const kind = this.dragKind;
        const changed = this.dragChanged;
        let rect: PaintRect | null = null;
        if (kind === 'marquee') {
            rect = this.normalizeRect(this.dragStart, this.dragLast);
            // 太小的拖拽视为点击：不保留选区。
            this.selection = rect.width >= 2 && rect.height >= 2 ? rect : null;
            rect = this.selection === null ? null : {...this.selection};
        } else if (kind === 'move') {
            rect =
                this.selection === null
                    ? null
                    : {
                          x: this.selection.x + this.moveApplied.x,
                          y: this.selection.y + this.moveApplied.y,
                          width: this.selection.width,
                          height: this.selection.height
                      };
            this.selection = rect === null ? null : {...rect};
        }
        this.dragKind = 'none';
        return {kind, rect, changed, from: {...this.dragStart}, to: {...this.dragLast}};
    }

    /**
     * 取消进行中的拖拽（指针中断）。
     *
     * @returns Move 会话已落盘的位移，供调用方决定是否撤销半步；其余 null。
     */
    public cancelDrag(): PaintPoint | null {
        if (this.dragKind === 'none') {
            return null;
        }
        const applied = this.dragKind === 'move' ? {...this.moveApplied} : null;
        this.dragKind = 'none';
        return applied;
    }

    /**
     * 当前正在拉的选区（marquee 拖拽中）。
     *
     * @returns 归一化矩形；不在 marquee 会话时返回 null。
     */
    public activeMarquee(): PaintRect | null {
        return this.dragKind === 'marquee'
            ? this.normalizeRect(this.dragStart, this.dragLast)
            : null;
    }

    /**
     * 当前拖拽起点（形状预览用）。
     *
     * @returns 画板坐标。
     */
    public get dragFrom(): PaintPoint {
        return {...this.dragStart};
    }

    /**
     * 当前拖拽终点（形状预览用）。
     *
     * @returns 画板坐标。
     */
    public get dragTo(): PaintPoint {
        return {...this.dragLast};
    }

    /**
     * 当前选区（含移动中的实时位置）。
     *
     * @returns 选区副本；无选区返回 null。
     */
    public currentSelection(): PaintRect | null {
        if (this.selection === null) {
            return null;
        }
        if (this.dragKind === 'move') {
            return {
                x: this.selection.x + this.moveApplied.x,
                y: this.selection.y + this.moveApplied.y,
                width: this.selection.width,
                height: this.selection.height
            };
        }
        return {...this.selection};
    }

    /**
     * 清掉选区（点击外部 / Esc / 删除后）。
     */
    public clearSelection(): void {
        this.selection = null;
    }

    /**
     * 新增一笔绘制：TS 侧重做栈作废。
     */
    public clearRedo(): void {
        this.redoStack = [];
    }

    /**
     * 压入一份重做快照（撤销成功前调）。
     *
     * @param snapshot - 撤销前的画板像素。
     */
    public pushRedo(snapshot: Uint8ClampedArray): void {
        this.redoStack.push(snapshot);
        if (this.redoStack.length > REDO_LIMIT) {
            this.redoStack.shift();
        }
    }

    /**
     * 弹出一份重做快照。
     *
     * @returns 快照；栈空返回 null。
     */
    public popRedo(): Uint8ClampedArray | null {
        return this.redoStack.pop() ?? null;
    }

    /**
     * 重做栈是否为空。
     */
    public get redoEmpty(): boolean {
        return this.redoStack.length === 0;
    }

    /**
     * 把两点归一化成整数矩形（含 1px 最小尺寸）。
     *
     * @param a - 点 A。
     * @param b - 点 B。
     * @returns 整数矩形。
     */
    private normalizeRect(a: PaintPoint, b: PaintPoint): PaintRect {
        const x = Math.round(Math.min(a.x, b.x));
        const y = Math.round(Math.min(a.y, b.y));
        const width = Math.max(1, Math.round(Math.max(a.x, b.x)) - x);
        const height = Math.max(1, Math.round(Math.max(a.y, b.y)) - y);
        return {x, y, width, height};
    }
}

/**
 * 点是否在矩形内（含边界）。
 *
 * @param point - 点。
 * @param rect - 矩形。
 * @returns 是否命中。
 */
export const pointInRect = (point: PaintPoint, rect: PaintRect): boolean =>
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height;
