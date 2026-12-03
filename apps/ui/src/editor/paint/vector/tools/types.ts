// 矢量工具框架的接口契约（P1b 定型，P2/P3/P4/P6 按此扩展）。
//
// 设计原则：
// - 工具是"事件到文档操作"的翻译器：画布把指针/键盘事件翻译成画板坐标的
//   VectorPointerEvent/VectorKeyEvent，工具直接操作 VectorDocument 的 SVG DOM，
//   预览元素挂 helperLayer（data-tesslo-helper，导出自动剔除）。
// - 工具不持有颜色/文档状态：全部通过 VectorToolContext 访问，切工具/切造型时
//   上下文由画布重建，工具实例保持无状态可复用。
// - 所有回调可选：占位工具只声明 id/icon/labelKey 即可，实现包按需补方法。

import type {MessageKey} from '../../../../i18n/index.ts';
import type {BBox, Vec2} from '../geometry.ts';
import type {GradientType} from '../gradient.ts';
import type {Selection, UndoStack, VectorDocument} from '../document.ts';

/**
 * 矢量工具 id（与官方 paint-editor.jsx 矢量模式工具表一一对应）。
 */
export type VectorToolId =
    /**
     * 选择（选中/移动/框选，官方 select-tool + selection-box-tool）。
     */
    | 'select'
    /**
     * 变形（path segment/handle 编辑，官方 reshape-tool）。
     */
    | 'reshape'
    /**
     * 画笔（追加描边 path，官方 segment-brush-helper）。
     */
    | 'brush'
    /**
     * 橡皮（相交分割删除，官方 blob）。
     */
    | 'eraser'
    /**
     * 填充（点选图元改 fill/stroke，官方 fill-tool）。
     */
    | 'fill'
    /**
     * 文本（追加 <text>，官方 text-tool）。
     */
    | 'text'
    /**
     * 线段（拖拽直线，官方 line-tool）。
     */
    | 'line'
    /**
     * 圆（拖拽椭圆，官方 oval-tool）。
     */
    | 'oval'
    /**
     * 矩形（拖拽矩形，官方 rect-tool）。
     */
    | 'rect';

/**
 * 画板坐标系下的指针事件快照（画布已换算好坐标，工具不接触 DOM 事件）。
 */
export interface VectorPointerEvent {
    /**
     * 画板坐标（480×360 单位，可为负——画板外拖拽合法）。
     */
    point: Vec2;
    /**
     * Shift 修饰键（约束水平/垂直/等比）。
     */
    shift: boolean;
    /**
     * Alt 修饰键（官方：从中心缩放等语义）。
     */
    alt: boolean;
    /**
     * Ctrl 或 Cmd 修饰键。
     */
    ctrl: boolean;
    /**
     * 按下时为 true（move 事件里用于区分悬停与拖拽）。
     */
    buttons: number;
}

/**
 * 画板键盘事件快照（onKeyDown 用）。
 */
export interface VectorKeyEvent {
    /**
     * 键名（KeyboardEvent.key 原值，如 'Escape'、'Delete'）。
     */
    key: string;
    /**
     * Shift 修饰键。
     */
    shift: boolean;
    /**
     * Ctrl 或 Cmd 修饰键。
     */
    ctrl: boolean;
}

/**
 * 工具访问文档与编辑器状态的唯一通道（由 VectorCanvas 构建并随 activate 传入）。
 */
export interface VectorToolContext {
    /**
     * 矢量文档（SVG DOM 即数据模型）。
     */
    readonly document: VectorDocument;
    /**
     * 选中集（顶层图元 id 集合）。
     */
    readonly selection: Selection;
    /**
     * 撤销栈（快照 = snapshotContent 序列化串，深度 12）。
     */
    readonly undo: UndoStack;
    /**
     * 当前填充色（null = 无填充/透明）。
     */
    readonly fillColor: string | null;
    /**
     * 渐变次色（null = 透明；仅 fillGradientType 非 solid 时参与落色）。
     */
    readonly fillColor2: string | null;
    /**
     * 当前填充渐变类型（solid 走纯色路径）。
     */
    readonly fillGradientType: GradientType;
    /**
     * 当前轮廓色（null = 无描边）。
     */
    readonly strokeColor: string | null;
    /**
     * 轮廓渐变次色（null = 透明；仅 strokeGradientType 非 solid 时参与落色）。
     */
    readonly strokeColor2: string | null;
    /**
     * 当前轮廓渐变类型（solid 走纯色路径）。
     */
    readonly strokeGradientType: GradientType;
    /**
     * 描边宽度（画板单位，官方 stroke-width 默认 4，上限 100）。
     */
    readonly strokeWidth: number;
    /**
     * 画布缩放（1 = 画板单位与屏幕像素 1:1）。 画笔/橡皮的采样与抽稀容差按它换算（strokeEpsilon(zoom)），当前画布无缩放恒为 1， 画布加缩放后无需改工具。
     */
    readonly zoom: number;
    /**
     * 辅助层（<g data-tesslo-helper>）：预览/临时覆盖物挂这里，导出时整层剔除。
     */
    readonly helperLayer: SVGGElement;
    /**
     * 把改动记入撤销栈并请求自动提交（工具完成一次语义操作后调用一次； 拖拽过程只调 finalize 时机，不要每帧调用）。
     *
     * @param mergeKey - 可选合并键；相同键的连续改动合并为一步（如拖拽预览）。
     */
    commitChange(mergeKey?: string): void;
    /**
     * 请求重绘选中框等画布叠加物（不触发自动提交）。
     */
    requestRender(): void;
    /**
     * 内容包围盒（画板坐标；空内容为 null）。
     */
    contentBBox(): BBox | null;
}

/**
 * 矢量工具接口：P2/P3/P4/P6 的扩展契约。 每个工具一个文件（vector/tools/ 下），实现后在 index.ts 注册表登记一行。
 */
export interface VectorTool {
    /**
     * 工具 id（注册表与工具条渲染的键）。
     */
    readonly id: VectorToolId;
    /**
     * 官方图标文件名（apps/ui/public/icons/vector-<id>.svg）。
     */
    readonly icon: string;
    /**
     * 工具名的 i18n 键（title/aria-label；按当前语言查表）。
     */
    readonly labelKey: MessageKey;
    /**
     * CSS cursor 值（画布在该工具激活时套用；缺省 crosshair）。
     */
    readonly cursor?: string;
    /**
     * 是否可用：未实现的工具返回 false（UI 渲染禁用态而不是隐藏，对齐官方 mode-selector 全量展示）。
     *
     * @returns 可用为真。
     */
    isAvailable(): boolean;
    /**
     * 激活（切到本工具时调用；可初始化光标/监听）。
     *
     * @param context - 工具上下文。
     */
    activate?(context: VectorToolContext): void;
    /**
     * 停用（切走时调用；清理预览与临时状态）。
     */
    deactivate?(): void;
    /**
     * 指针按下。
     *
     * @param event - 画板坐标事件。
     */
    onPointerDown?(event: VectorPointerEvent): void;
    /**
     * 指针移动（按下与否都转发，用 event.buttons 区分）。
     *
     * @param event - 画板坐标事件。
     */
    onPointerMove?(event: VectorPointerEvent): void;
    /**
     * 指针抬起/取消。
     *
     * @param event - 画板坐标事件。
     */
    onPointerUp?(event: VectorPointerEvent): void;
    /**
     * 画布聚焦时的键盘事件。
     *
     * @param event - 键盘事件快照。
     */
    onKeyDown?(event: VectorKeyEvent): void;
    /**
     * 画布每轮渲染后的工具叠加物重绘通知（VectorCanvas.render() 末尾回调）。 供工具在画布自己刷新叠加层（如选中框重算）后同步重画手柄/控制点。
     */
    onRender?(): void;
}
