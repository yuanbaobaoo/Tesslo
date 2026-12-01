<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import type {Player} from '../../stage/player.ts';
import {mimeOf, type AssetCache} from '../../stage/assets.ts';
import {
    PaintEngine,
    type PaintApplyPayload,
    type PaintPoint,
    type PaintRect,
    type PaintTool,
    type ShapeTool
} from './paint-engine.ts';

/**
 * 画板位图尺寸（Scratch 位图默认边界，与旧弹窗一致）。
 */
const CANVAS_WIDTH = 480;
const CANVAS_HEIGHT = 360;
/**
 * 文本工具字号（Scratch 位图默认 Helvetica/无衬线）。
 */
const TEXT_FONT_SIZE = 18;
/**
 * 笔迹落定后延迟应用（合并连续笔触，避免频繁重载运行时）。
 */
const APPLY_DELAY = 900;
/**
 * 画布相对舞台的留白比例。
 */
const CANVAS_INSET = 0.86;
/**
 * 画布最大放大倍数（超出只留白不再放大）。
 */
const CANVAS_MAX_SCALE = 2.2;
/**
 * 属性条与间隙预留高度（像素，随布局微调）。
 */
const PROPS_RESERVED = 92;

/**
 * 工具条定义（顺序照原型：选择、画笔、橡皮、直线、矩形、椭圆、文本、填充、吸管）。
 */
const TOOLS: ReadonlyArray<{id: PaintTool; icon: string; label: string}> = [
    {id: 'select', icon: 'marquee.svg', label: '选择'},
    {id: 'brush', icon: 'brush.svg', label: '画笔'},
    {id: 'eraser', icon: 'eraser.svg', label: '橡皮'},
    {id: 'line', icon: 'line.svg', label: '直线'},
    {id: 'rect', icon: 'rectangle.svg', label: '矩形'},
    {id: 'ellipse', icon: 'oval.svg', label: '椭圆'},
    {id: 'text', icon: 'text.svg', label: '文本'},
    {id: 'fill', icon: 'fill.svg', label: '填充'},
    {id: 'eyedropper', icon: 'eye-dropper.svg', label: '吸管'}
];

/**
 * 需要抬起落笔的形状工具。
 */
const SHAPE_TOOLS: ReadonlyArray<ShapeTool> = ['line', 'rect', 'ellipse'];

/**
 * 造型列表条目（父组件按选中目标派生）。
 */
interface CostumeEntry {
    /**
     * 造型名。
     */
    name: string;
    /**
     * 素材名。
     */
    md5ext: string;
    /**
     * 数据格式（png/svg/...）。
     */
    dataFormat: string;
}

const props = defineProps<{
    /**
     * 取运行时实例（画板 wasm 出口挂在 Player 上）。
     */
    getPlayer: () => Player | null;
    /**
     * 素材缓存。
     */
    assets: AssetCache;
    /**
     * 宿主写素材；缺省时只改内存缓存。
     */
    writeAsset?: (md5ext: string, bytes: ArrayBuffer) => Promise<void>;
    /**
     * 当前目标的造型列表。
     */
    costumes: ReadonlyArray<CostumeEntry>;
    /**
     * 当前造型下标。
     */
    currentIndex: number;
    /**
     * 舞台背景模式（文案与新增入口不同）。
     */
    isStage: boolean;
    /**
     * 外部工具请求（角色面板“画/绘制”激活画笔）。
     */
    toolRequest: {tool: PaintTool; token: number} | null;
}>();

const emit = defineEmits<{
    'select-costume': [index: number];
    'duplicate-costume': [index: number];
    'delete-costume': [index: number];
    'add-costume': [];
    apply: [payload: PaintApplyPayload];
}>();

// 状态机（非响应式；模板用的字段在 syncFromEngine 里镜像成 ref）
const engine = new PaintEngine();
// 当前工具镜像
const activeTool = ref<PaintTool>('brush');
// 当前颜色
const color = ref('#ff0000');
// 笔刷粗细
const size = ref(8);
// 是否可重做
const redoAvailable = ref(false);
// 文本输入状态；null 表示未编辑
const textEdit = ref<{x: number; y: number; value: string} | null>(null);
// 状态提示（回填/保存失败等）
const status = ref('');
// 选区镜像（覆盖层重绘用）
const selectionRect = ref<PaintRect | null>(null);

// 基础画布与覆盖层
const baseCanvas = ref<HTMLCanvasElement | null>(null);
const overlayCanvas = ref<HTMLCanvasElement | null>(null);
// 画布外框（缩放适配的定位容器）
const canvasStack = ref<HTMLDivElement | null>(null);
// 画布舞台（量尺寸用）
const stageBox = ref<HTMLDivElement | null>(null);
// 画布缩放（CSS 尺寸 / 位图尺寸）
const canvasScale = ref(1);
// 文本输入 DOM
const textInput = ref<HTMLInputElement | null>(null);

// 会话来源：编辑原 PNG（覆盖）还是导出为新造型
type PaintSource = {kind: 'png'; md5ext: string} | {kind: 'derived'};
// 当前会话来源
let source: PaintSource = {kind: 'derived'};
// 初始化令牌（造型切换竞态保护）
let initToken = 0;
// 应用防抖定时器
let applyTimer: number | null = null;
// 移动会话是否已记过撤销快照（真正移动第一像素时才记）
let moveMarked = false;
// 舞台尺寸观察器
let stageObserver: ResizeObserver | null = null;
// 列表缩略图 objectURL（卸载/重建时回收）
const thumbs = ref<Record<string, string>>({});
let thumbUrls: string[] = [];

/**
 * 官方画板图标地址。
 */
const iconUrl = (name: string): string => new URL(`icons/paint/${name}`, document.baseURI).href;

/**
 * 列表底部计数文案。
 */
const costumeCount = computed(
    () => `${props.costumes.length} 个${props.isStage ? '背景' : '造型'}`
);

/**
 * 把状态机字段镜像进响应式 ref（模板只读 ref）。
 */
const syncFromEngine = (): void => {
    activeTool.value = engine.tool;
    selectionRect.value = engine.currentSelection();
    redoAvailable.value = !engine.redoEmpty;
};

/**
 * 画板坐标 → 屏幕 CSS 像素（文本输入框定位用）。
 *
 * @param point - 画板坐标。
 * @returns 相对画布外框的 CSS 坐标。
 */
const toCssPoint = (point: PaintPoint): PaintPoint => ({
    x: point.x * canvasScale.value,
    y: point.y * canvasScale.value
});

/**
 * 指针事件 → 画板坐标。
 *
 * @param event - 指针事件。
 * @returns 画板坐标；画布未就绪为 null。
 */
const canvasPoint = (event: PointerEvent): PaintPoint | null => {
    const canvas = baseCanvas.value;
    if (canvas === null) {
        return null;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
        return null;
    }
    return {
        x: ((event.clientX - rect.left) / rect.width) * CANVAS_WIDTH,
        y: ((event.clientY - rect.top) / rect.height) * CANVAS_HEIGHT
    };
};

/**
 * 颜色 → 0xRRGGBBAA。
 */
const paintRgba = (): number => {
    const value = Number.parseInt(color.value.replace('#', ''), 16);
    return ((value << 8) | 0xff) >>> 0;
};

/**
 * 把 Rust 画板像素贴到基础画布。
 */
const renderPaint = (): void => {
    const canvas = baseCanvas.value;
    const player = props.getPlayer();
    const pixels = player?.paintPixels();
    if (canvas === null || pixels === null || pixels === undefined) {
        return;
    }
    const context = canvas.getContext('2d');
    if (context === null) {
        return;
    }
    const data = new Uint8ClampedArray(pixels.data.length);
    data.set(pixels.data);
    context.putImageData(new ImageData(data, pixels.width, pixels.height), 0, 0);
};

/**
 * 清空画板（旧弹窗的清空能力，保留在画布右上角）。
 */
const clearCanvas = (): void => {
    const player = props.getPlayer();
    if (player === null) {
        return;
    }
    engine.clearSelection();
    player.paintMark();
    player.paintClear();
    syncFromEngine();
    finishStroke();
};

/**
 * 重绘覆盖层（形状预览 / 选区虚线框）。
 */
const drawOverlay = (): void => {
    const overlay = overlayCanvas.value;
    if (overlay === null) {
        return;
    }
    const context = overlay.getContext('2d');
    if (context === null) {
        return;
    }
    context.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    // 形状工具拖拽预览：半透明示意，松手由 Rust 落笔。
    if (engine.dragKind === 'draw' && SHAPE_TOOLS.includes(engine.tool as ShapeTool)) {
        const from = engine.dragFrom;
        const to = engine.dragTo;
        context.globalAlpha = 0.6;
        context.fillStyle = color.value;
        context.strokeStyle = color.value;
        context.lineWidth = size.value;
        context.lineCap = 'round';
        if (engine.tool === 'line') {
            context.beginPath();
            context.moveTo(from.x, from.y);
            context.lineTo(to.x, to.y);
            context.stroke();
        } else if (engine.tool === 'rect') {
            context.fillRect(
                Math.min(from.x, to.x),
                Math.min(from.y, to.y),
                Math.abs(to.x - from.x),
                Math.abs(to.y - from.y)
            );
        } else {
            context.beginPath();
            context.ellipse(
                (from.x + to.x) / 2,
                (from.y + to.y) / 2,
                Math.abs(to.x - from.x) / 2,
                Math.abs(to.y - from.y) / 2,
                0,
                0,
                Math.PI * 2
            );
            context.fill();
        }
        context.globalAlpha = 1;
    }
    // 选区虚线框：黑白双虚线模拟蚂蚁线。
    const selection = engine.dragKind === 'marquee' ? engine.activeMarquee() : selectionRect.value;
    if (selection !== null) {
        context.lineWidth = 1;
        for (const phase of [0, 4]) {
            context.setLineDash([4, 4]);
            context.lineDashOffset = -phase;
            context.strokeStyle = phase === 0 ? '#ffffff' : '#575e75';
            context.strokeRect(
                selection.x + 0.5,
                selection.y + 0.5,
                selection.width,
                selection.height
            );
        }
        context.setLineDash([]);
    }
};

/**
 * 按舞台尺寸缩放画布（保持 4:3，居中）。
 */
const fitCanvas = (): void => {
    const stage = stageBox.value;
    if (stage === null) {
        return;
    }
    const rect = stage.getBoundingClientRect();
    const availableWidth = Math.max(120, rect.width * CANVAS_INSET);
    const availableHeight = Math.max(90, rect.height - PROPS_RESERVED);
    const scale = Math.min(
        CANVAS_MAX_SCALE,
        availableWidth / CANVAS_WIDTH,
        availableHeight / CANVAS_HEIGHT
    );
    canvasScale.value = Math.max(0.2, scale);
};

/**
 * 落定一笔：作废重做、刷新画布并排程应用。
 */
const finishStroke = (): void => {
    engine.clearRedo();
    syncFromEngine();
    renderPaint();
    scheduleApply();
};

/**
 * 画板撤销：Rust 快照回退，撤销前像素压入 TS 重做栈。
 */
const undoPaint = (): void => {
    const player = props.getPlayer();
    if (player === null) {
        return;
    }
    const snapshot = player.paintPixels()?.data;
    if (snapshot === undefined) {
        return;
    }
    if (player.paintUndo()) {
        engine.pushRedo(snapshot);
        syncFromEngine();
        renderPaint();
        scheduleApply();
    }
};

/**
 * 画板重做：TS 栈弹快照写回（paintLoad 会在 Rust 侧记一次快照）。
 */
const redoPaint = (): void => {
    const player = props.getPlayer();
    if (player === null) {
        return;
    }
    const snapshot = engine.popRedo();
    if (snapshot !== null && player.paintLoad(snapshot)) {
        syncFromEngine();
        renderPaint();
        scheduleApply();
    }
};

/**
 * 导出画板 PNG 并交给宿主（覆盖原素材或追加新造型）。
 */
const exportAndEmit = async (): Promise<void> => {
    const canvas = baseCanvas.value;
    if (canvas === null || props.writeAsset === undefined) {
        return;
    }
    renderPaint();
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (blob === null) {
        status.value = '导出 PNG 失败';
        return;
    }
    emit('apply', {
        bytes: await blob.arrayBuffer(),
        overwrite: source.kind === 'png',
        md5ext: source.kind === 'png' ? source.md5ext : undefined
    });
};

/**
 * 排程延迟应用（合并连续笔触）。
 */
const scheduleApply = (): void => {
    if (applyTimer !== null) {
        window.clearTimeout(applyTimer);
    }
    applyTimer = window.setTimeout(() => {
        applyTimer = null;
        void exportAndEmit();
    }, APPLY_DELAY);
};

/**
 * 立即应用未落盘的笔迹（切换造型/卸载前调用）。
 */
const flushApply = async (): Promise<void> => {
    if (applyTimer === null) {
        return;
    }
    window.clearTimeout(applyTimer);
    applyTimer = null;
    await exportAndEmit();
};

/**
 * 初始化一次画板会话：按当前造型回填像素。
 */
const initSession = async (): Promise<void> => {
    const token = ++initToken;
    await flushApply();
    if (token !== initToken) {
        return;
    }
    const player = props.getPlayer();
    if (player === null) {
        status.value = '运行时未就绪';
        return;
    }
    player.paintNew(CANVAS_WIDTH, CANVAS_HEIGHT);
    engine.clearSelection();
    engine.clearRedo();
    status.value = '';
    textEdit.value = null;
    source = {kind: 'derived'};
    syncFromEngine();
    const costume = props.costumes[props.currentIndex];
    if (costume === undefined) {
        renderPaint();
        return;
    }
    try {
        const bytes = await props.assets.get(costume.md5ext);
        if (token !== initToken) {
            return;
        }
        if (costume.md5ext.toLowerCase().endsWith('.png')) {
            await loadPngIntoPaint(player, bytes);
            source = {kind: 'png', md5ext: costume.md5ext};
        } else if (costume.md5ext.toLowerCase().endsWith('.svg')) {
            // SVG 无位图语义：进画板先栅格化，保存时成为新 PNG 造型。
            const raster = player.rasterizeSvg(new Uint8Array(bytes), CANVAS_WIDTH, CANVAS_HEIGHT);
            if (raster !== null && raster !== undefined) {
                player.paintLoad(raster.data);
            }
            source = {kind: 'derived'};
        } else {
            await loadPngIntoPaint(player, bytes);
            source = {kind: 'png', md5ext: costume.md5ext};
        }
    } catch (cause) {
        status.value = `回填造型失败：${cause instanceof Error ? cause.message : String(cause)}`;
    }
    if (token !== initToken) {
        return;
    }
    renderPaint();
    drawOverlay();
};

/**
 * 把 PNG 字节按比例居中载入画板。
 *
 * @param player - 运行时。
 * @param bytes - PNG 字节。
 */
const loadPngIntoPaint = async (player: Player, bytes: ArrayBuffer): Promise<void> => {
    const url = URL.createObjectURL(new Blob([bytes], {type: 'image/png'}));
    try {
        const image = new Image();
        await new Promise<void>((resolve, reject) => {
            image.addEventListener('load', () => resolve());
            image.addEventListener('error', () => reject(new Error('造型图片加载失败')));
            image.src = url;
        });
        const temp = document.createElement('canvas');
        temp.width = CANVAS_WIDTH;
        temp.height = CANVAS_HEIGHT;
        const context = temp.getContext('2d');
        if (context === null) {
            return;
        }
        const ratio = Math.min(
            CANVAS_WIDTH / image.naturalWidth,
            CANVAS_HEIGHT / image.naturalHeight
        );
        const width = image.naturalWidth * ratio;
        const height = image.naturalHeight * ratio;
        context.drawImage(
            image,
            (CANVAS_WIDTH - width) / 2,
            (CANVAS_HEIGHT - height) / 2,
            width,
            height
        );
        player.paintLoad(context.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT).data);
    } finally {
        URL.revokeObjectURL(url);
    }
};

/**
 * 提交文本：Canvas 2D fillText 渲染到位图后写回画板。
 *
 * Rust 侧没有字体栅格化能力，文本渲染留在 TS（注释即分工说明）。
 */
const commitText = (): void => {
    const editing = textEdit.value;
    textEdit.value = null;
    if (editing === null || editing.value.trim() === '') {
        return;
    }
    const player = props.getPlayer();
    if (player === null) {
        return;
    }
    const pixels = player.paintPixels();
    if (pixels === null) {
        return;
    }
    const temp = document.createElement('canvas');
    temp.width = CANVAS_WIDTH;
    temp.height = CANVAS_HEIGHT;
    const context = temp.getContext('2d');
    if (context === null) {
        return;
    }
    context.putImageData(
        new ImageData(new Uint8ClampedArray(pixels.data), CANVAS_WIDTH, CANVAS_HEIGHT),
        0,
        0
    );
    context.font = `${TEXT_FONT_SIZE}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    context.fillStyle = color.value;
    context.textBaseline = 'alphabetic';
    // 点击点作为文本左上角，基线下移一个字号。
    context.fillText(editing.value, editing.x, editing.y + TEXT_FONT_SIZE);
    player.paintLoad(context.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT).data);
    finishStroke();
};

/**
 * 吸管取色并切回上一个工具。
 *
 * @param point - 画板坐标。
 */
const pickColor = (point: PaintPoint): void => {
    const player = props.getPlayer();
    if (player === null) {
        return;
    }
    const rgba = player.paintPixel(Math.round(point.x), Math.round(point.y));
    if ((rgba & 0xff) !== 0) {
        const value = rgba >>> 8;
        color.value = `#${value.toString(16).padStart(6, '0')}`;
    }
    engine.finishEyedropper();
    syncFromEngine();
};

/**
 * 删除选区内容。
 */
const deleteSelection = (): void => {
    const selection = selectionRect.value;
    const player = props.getPlayer();
    if (selection === null || player === null) {
        return;
    }
    player.paintMark();
    player.paintEraseRegion(selection.x, selection.y, selection.width, selection.height);
    engine.clearSelection();
    syncFromEngine();
    finishStroke();
};

/**
 * 工具条点击。
 *
 * @param tool - 目标工具。
 */
const selectTool = (tool: PaintTool): void => {
    if (textEdit.value !== null) {
        commitText();
    }
    engine.setTool(tool);
    syncFromEngine();
    drawOverlay();
};

/**
 * 画板按下。
 *
 * @param event - 指针事件。
 */
const onPointerDown = (event: PointerEvent): void => {
    const player = props.getPlayer();
    const point = canvasPoint(event);
    if (player === null || point === null) {
        return;
    }
    stageBox.value?.focus();
    if (textEdit.value !== null) {
        commitText();
        // 点击处继续开启下一次输入（文本工具连点连写）。
        if (engine.tool !== 'text') {
            return;
        }
    }
    const kind = engine.beginDrag(point);
    if (kind === 'none') {
        if (engine.tool === 'fill') {
            player.paintMark();
            player.paintFill(Math.round(point.x), Math.round(point.y), paintRgba());
            finishStroke();
        } else if (engine.tool === 'eyedropper') {
            pickColor(point);
        } else if (engine.tool === 'text') {
            // 阻止这次按下的默认聚焦：否则点击引发的焦点迁移会立刻
            // 抢走新输入框的焦点（blur 即提交，文本框一闪而没）。
            event.preventDefault();
            textEdit.value = {x: point.x, y: point.y, value: ''};
            void nextTick(() => textInput.value?.focus());
        } else if (engine.tool === 'select') {
            // 点击选区外部：取消选区。
            engine.clearSelection();
            syncFromEngine();
            drawOverlay();
        }
        return;
    }
    moveMarked = false;
    // 画笔/橡皮按下即落点；形状工具抬起才落笔（无变动不打撤销快照）。
    if (kind === 'draw' && (engine.tool === 'brush' || engine.tool === 'eraser')) {
        player.paintMark();
        const radius = size.value / 2;
        if (engine.tool === 'brush') {
            player.paintLine(point.x, point.y, point.x, point.y, radius, paintRgba());
        } else {
            player.paintEraseLine(point.x, point.y, point.x, point.y, radius);
        }
        renderPaint();
    }
    drawOverlay();
    const stack = canvasStack.value;
    if (stack !== null) {
        stack.setPointerCapture(event.pointerId);
    }
};

/**
 * 画板拖动。
 *
 * @param event - 指针事件。
 */
const onPointerMove = (event: PointerEvent): void => {
    const player = props.getPlayer();
    const point = canvasPoint(event);
    if (player === null || point === null || engine.dragKind === 'none') {
        return;
    }
    if (engine.dragKind === 'draw') {
        if (engine.tool === 'brush' || engine.tool === 'eraser') {
            const last = engine.dragTo;
            const radius = size.value / 2;
            if (engine.tool === 'brush') {
                player.paintLine(last.x, last.y, point.x, point.y, radius, paintRgba());
            } else {
                player.paintEraseLine(last.x, last.y, point.x, point.y, radius);
            }
            engine.updateDrag(point);
            renderPaint();
        } else {
            engine.updateDrag(point);
            drawOverlay();
        }
        return;
    }
    if (engine.dragKind === 'move') {
        const step = engine.updateDrag(point);
        const selection = selectionRect.value;
        if (step !== null && (step.x !== 0 || step.y !== 0) && selection !== null) {
            // 第一像素真正移动时才打撤销快照，点击不产生空撤销步。
            if (!moveMarked) {
                player.paintMark();
                moveMarked = true;
            }
            player.paintMoveRegion(
                selection.x,
                selection.y,
                selection.width,
                selection.height,
                step.x,
                step.y
            );
            renderPaint();
        }
        drawOverlay();
        return;
    }
    engine.updateDrag(point);
    drawOverlay();
};

/**
 * 画板抬起：形状落笔 / 会话收尾。
 */
const onPointerUp = (): void => {
    const result = engine.endDrag();
    if (result === null) {
        return;
    }
    const player = props.getPlayer();
    if (
        result.kind === 'draw' &&
        result.changed &&
        player !== null &&
        SHAPE_TOOLS.includes(engine.tool as ShapeTool)
    ) {
        // 形状落笔前才打快照：拖拽期间只在覆盖层预览。
        player.paintMark();
        const radius = size.value / 2;
        const from = result.from;
        const to = result.to;
        if (engine.tool === 'line') {
            player.paintLine(from.x, from.y, to.x, to.y, radius, paintRgba());
        } else if (engine.tool === 'rect') {
            player.paintRect(
                Math.min(from.x, to.x),
                Math.min(from.y, to.y),
                Math.abs(to.x - from.x),
                Math.abs(to.y - from.y),
                paintRgba()
            );
        } else {
            player.paintEllipse(
                (from.x + to.x) / 2,
                (from.y + to.y) / 2,
                Math.abs(to.x - from.x) / 2,
                Math.abs(to.y - from.y) / 2,
                paintRgba()
            );
        }
        finishStroke();
    } else if (result.kind === 'draw' && result.changed) {
        finishStroke();
    } else if (result.kind === 'move' && result.changed) {
        engine.clearRedo();
        syncFromEngine();
        renderPaint();
        scheduleApply();
    } else {
        syncFromEngine();
        drawOverlay();
    }
    drawOverlay();
};

/**
 * 画板键盘：Esc 取消文本/选区，删除清选区，Ctrl/Cmd+Z 走画板撤销。
 *
 * @param event - 键盘事件。
 */
const onPaintKey = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    const inInput =
        target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
    if (event.key === 'Escape') {
        if (textEdit.value !== null) {
            textEdit.value = null;
            event.preventDefault();
            event.stopPropagation();
        } else if (selectionRect.value !== null && !inInput) {
            engine.clearSelection();
            syncFromEngine();
            drawOverlay();
            event.preventDefault();
            event.stopPropagation();
        }
        return;
    }
    if (inInput) {
        return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selectionRect.value !== null) {
            event.preventDefault();
            deleteSelection();
        }
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        // 画布聚焦时快捷键归画板，编辑器积木撤销不再接收。
        event.stopPropagation();
        if (event.shiftKey) {
            redoPaint();
        } else {
            undoPaint();
        }
    }
};

/**
 * 造型行点击：先落盘未保存笔迹再切换。
 *
 * @param index - 目标造型下标。
 */
const onRowClick = async (index: number): Promise<void> => {
    await flushApply();
    emit('select-costume', index);
};

/**
 * 列表缩略图（md5ext → objectURL）。
 */
const thumbOf = (md5ext: string): string => thumbs.value[md5ext] ?? '';

/**
 * 重建造型缩略图（assets 缓存命中，开销小）。
 */
const refreshThumbs = async (): Promise<void> => {
    const built: Record<string, string> = {};
    const urls: string[] = [];
    for (const costume of props.costumes) {
        if (built[costume.md5ext] !== undefined) {
            continue;
        }
        try {
            const bytes = await props.assets.get(costume.md5ext);
            // MIME 按扩展名决定：示例造型多为 SVG，硬编码 PNG 会破图。
            const url = URL.createObjectURL(new Blob([bytes], {type: mimeOf(costume.md5ext)}));
            built[costume.md5ext] = url;
            urls.push(url);
        } catch {
            // 缺素材时不写入 built：行内退化为首字符占位。
        }
    }
    for (const url of thumbUrls) {
        URL.revokeObjectURL(url);
    }
    thumbUrls = urls;
    thumbs.value = built;
};

watch(
    () => props.costumes,
    () => {
        void refreshThumbs();
    }
);

watch(
    () => props.currentIndex,
    () => {
        void initSession();
    }
);

watch(
    () => props.toolRequest,
    request => {
        if (request === null) {
            return;
        }
        engine.setTool(request.tool);
        syncFromEngine();
        stageBox.value?.focus();
    }
);

onMounted(() => {
    void refreshThumbs();
    void initSession();
    if (typeof ResizeObserver !== 'undefined') {
        stageObserver = new ResizeObserver(() => fitCanvas());
        if (stageBox.value !== null) {
            stageObserver.observe(stageBox.value);
        }
    }
    fitCanvas();
});

onBeforeUnmount(() => {
    void flushApply();
    stageObserver?.disconnect();
    stageObserver = null;
    for (const url of thumbUrls) {
        URL.revokeObjectURL(url);
    }
    thumbUrls = [];
});
</script>

<template>
    <section class="paint-editor-root">
        <aside class="scratch-asset-list paint-list">
            <header>
                <span>{{ isStage ? '背景' : '造型' }}</span>
                <button
                    type="button"
                    class="scratch-round-button"
                    :title="isStage ? '添加背景' : '添加造型'"
                    @click="emit('add-costume')"
                >
                    ＋
                </button>
            </header>
            <div
                v-for="(costume, index) in costumes"
                :key="`${costume.md5ext}-${index}`"
                class="scratch-asset-row"
            >
                <button
                    type="button"
                    :class="[
                        'scratch-asset-item',
                        {'scratch-asset-item--active': index === currentIndex}
                    ]"
                    @click="onRowClick(index)"
                >
                    <span>{{ index + 1 }}</span>
                    <img
                        v-if="thumbOf(costume.md5ext) !== ''"
                        class="paint-list__thumb"
                        :src="thumbOf(costume.md5ext)"
                        :alt="costume.name"
                    />
                    <span v-else class="paint-list__thumb paint-list__thumb--empty">{{
                        costume.name.slice(0, 1)
                    }}</span>
                    <span class="paint-list__name">{{ costume.name }}</span>
                </button>
                <button
                    type="button"
                    class="scratch-asset-duplicate"
                    title="复制造型"
                    @click="emit('duplicate-costume', index)"
                >
                    ⧉
                </button>
                <button
                    type="button"
                    class="scratch-asset-delete"
                    :disabled="costumes.length <= 1"
                    title="删除造型"
                    @click="emit('delete-costume', index)"
                >
                    ×
                </button>
            </div>
            <div class="paint-list__foot">
                {{ costumeCount }}
            </div>
        </aside>
        <div class="paint-workspace">
            <div class="scratch-paint-tools">
                <button
                    v-for="tool in TOOLS"
                    :key="tool.id"
                    type="button"
                    :class="[
                        'scratch-paint-tool',
                        {'scratch-paint-tool--active': activeTool === tool.id}
                    ]"
                    :title="tool.label"
                    :aria-label="tool.label"
                    @click="selectTool(tool.id)"
                >
                    <img class="scratch-paint-tool__icon" :src="iconUrl(tool.icon)" alt="" />
                </button>
            </div>
            <div ref="stageBox" class="paint-stage" tabindex="0" @keydown="onPaintKey">
                <div class="paint-history">
                    <button
                        type="button"
                        class="scratch-paint-tool"
                        title="撤销"
                        aria-label="撤销"
                        @click="undoPaint"
                    >
                        <img class="scratch-paint-tool__icon" :src="iconUrl('undo.svg')" alt="" />
                    </button>
                    <button
                        type="button"
                        class="scratch-paint-tool"
                        title="重做"
                        aria-label="重做"
                        :disabled="!redoAvailable"
                        @click="redoPaint"
                    >
                        <img class="scratch-paint-tool__icon" :src="iconUrl('redo.svg')" alt="" />
                    </button>
                    <button
                        type="button"
                        class="paint-history__clear"
                        title="清空画板"
                        @click="clearCanvas"
                    >
                        清空
                    </button>
                </div>
                <div
                    ref="canvasStack"
                    class="paint-canvas-stack"
                    :style="{
                        width: `${CANVAS_WIDTH * canvasScale}px`,
                        height: `${CANVAS_HEIGHT * canvasScale}px`
                    }"
                    @pointerdown="onPointerDown"
                    @pointermove="onPointerMove"
                    @pointerup="onPointerUp"
                    @pointercancel="onPointerUp"
                >
                    <canvas
                        ref="baseCanvas"
                        class="paint-stage__canvas"
                        :width="CANVAS_WIDTH"
                        :height="CANVAS_HEIGHT"
                    />
                    <canvas
                        ref="overlayCanvas"
                        class="paint-stage__overlay"
                        :width="CANVAS_WIDTH"
                        :height="CANVAS_HEIGHT"
                    />
                    <input
                        v-if="textEdit !== null"
                        ref="textInput"
                        v-model="textEdit.value"
                        class="paint-text-input"
                        type="text"
                        :style="{
                            left: `${toCssPoint({x: textEdit.x, y: textEdit.y}).x}px`,
                            top: `${toCssPoint({x: textEdit.x, y: textEdit.y}).y}px`
                        }"
                        @keydown.enter.prevent="commitText"
                        @keydown.esc.stop="textEdit = null"
                        @blur="commitText"
                    />
                </div>
                <div class="paint-props">
                    <label class="paint-props__field">
                        颜色
                        <input v-model="color" class="paint-props__color" type="color" />
                    </label>
                    <label class="paint-props__field">
                        粗细
                        <input
                            v-model.number="size"
                            class="paint-props__size"
                            type="range"
                            min="1"
                            max="40"
                        />
                    </label>
                </div>
                <p v-if="status !== ''" class="paint-stage__status">
                    {{ status }}
                </p>
            </div>
        </div>
    </section>
</template>
