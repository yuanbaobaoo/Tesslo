<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch} from 'vue';

import {useI18n, type MessageKey} from '@/i18n';
import AlertDialog from '../../components/AlertDialog.vue';
import AssetSelector from '../asset-panel/AssetSelector.vue';
import type {AssetSelectorAddItem, AssetSelectorEntry} from '../asset-panel/AssetSelector.vue';
import type {AnchorRect} from '../fields/anchor.ts';
import type {Player} from '../../stage/player.ts';
import {mimeOf, type AssetCache} from '../../stage/assets.ts';
import {loadLibraryAsset, loadMediaLibrary} from '../../stage/media-library.ts';
import {readTokenColor} from '../../styles/token-color.ts';
import ColorSlider from './ColorSlider.vue';
import fillSolidIcon from '../../assets/icons/fill-solid-enabled.svg?inline';
import fillHorizontalIcon from '../../assets/icons/fill-horz-gradient-enabled.svg?inline';
import fillVerticalIcon from '../../assets/icons/fill-vert-gradient-enabled.svg?inline';
import fillRadialIcon from '../../assets/icons/fill-radial-enabled.svg?inline';
import swapIcon from '../../assets/icons/swap.svg?inline';
import mixedFillIcon from '../../assets/icons/mixed-fill.svg?inline';
import {
    GRADIENT_MIXED,
    applyGradientColorToElement,
    applyGradientToElement,
    applyGradientTypeToElement,
    generateSecondaryColor,
    lineStrokeGradientColors,
    mergeGradientStates,
    readGradientState,
    strokePanelDisplayState,
    swapGradientColorsInElement,
    type ElementGradientState,
    type GradientType
} from './vector/gradient.ts';
import {
    bitmapGradientGeometry,
    bitmapSelectionItems,
    canvasAlphaBounds,
    createMaskCanvas,
    createMaskedGradientCanvas,
    drawMaskedGradient,
    floodFillMask,
    readBitmapColorState,
    sampleBitmapSelectionColors
} from './bitmap/gradient.ts';
import {
    DOCUMENT_HEIGHT,
    DOCUMENT_WIDTH,
    UndoStack,
    createVectorDocument,
    exportArtboardDocument,
    exportDocument,
    parseSvgIntoDocument,
    Selection,
    type VectorDocument
} from './vector/document.ts';
import VectorCanvas from './vector/VectorCanvas.vue';
import {
    bringForward,
    bringToFront,
    canBringForward as canBringForwardOrder,
    canSendBackward as canSendBackwardOrder,
    sendBackward,
    sendToBack
} from './vector/order.ts';
import {VECTOR_TOOLS, vectorToolOf, type VectorToolId} from './vector/tools/index.ts';
import {RESHAPE_MODES, reshapeTool, type ReshapeMode} from './vector/tools/reshape-tool.ts';
import {bboxIsEmpty, bboxSize, type Vec2} from './vector/geometry.ts';
import {
    canCopySelection,
    canFlipSelection,
    canGroupSelection,
    canPasteSelection,
    canUngroupSelection,
    clearClipboard,
    copySelection as copyVectorSelection,
    deleteSelectionItems,
    flipSelection,
    groupSelection,
    pasteSelection,
    ungroupSelection
} from './vector/selection-ops.ts';
import {
    BITMAP_RASTER_SCALE,
    CONVERT_ARTBOARD_HEIGHT,
    CONVERT_ARTBOARD_WIDTH,
    VECTOR_BITMAP_RESOLUTION,
    buildBitmapConvertPayload,
    buildEmptyVectorSvg,
    buildVectorConvertPayload,
    encodeBytesToBase64,
    wrapBitmapAsSvg
} from './convert.ts';
import {rasterizeSvgToCanvas, canvasToPngBytes} from './rasterize.ts';
import {sampleHexAt} from './pixel-sample.ts';
import {
    PaintEngine,
    PAINT_FONT_OPTIONS,
    ZOOM_MAX,
    ZOOM_MIN,
    ZOOM_STEP,
    ZOOM_STEP_FROM_MIN,
    ZOOM_WHEEL_STEP,
    hexToHsv,
    hsvToHex,
    isPaintClipboardEmpty,
    paintFontOptionOf,
    eraseFloodFillPixels,
    type PaintApplyPayload,
    type PaintMode,
    type PaintPoint,
    type PaintRect,
    type PaintTool,
    type ShapeTool
} from './paint-engine.ts';

/**
 * 画板位图尺寸（Scratch 位图默认边界）。
 */
const CANVAS_WIDTH = 480;
const CANVAS_HEIGHT = 360;
/**
 * 位图文本字号（官方文本工具 40 paper 单位，画板按 2x 位图边界折半）。
 */
const TEXT_FONT_SIZE = 20;
/**
 * 笔迹落定后延迟应用（合并连续笔触，避免频繁重载运行时）。
 */
const APPLY_DELAY = 900;
/**
 * 适应画布时相对舞台的留白比例。
 */
const CANVAS_INSET = 0.86;
/**
 * 初始/适应画布的最大放大倍数。
 */
const FIT_MAX_SCALE = 2.2;
/**
 * 吸管放大镜的取样半径（画板单位；master LOUPE_RADIUS = 20）。
 */
const LOUPE_RADIUS = 20;
/**
 * 吸管放大镜的放大倍数（master ZOOM_SCALE = 3）。
 */
const LOUPE_SCALE = 3;
/**
 * 位图模式工具条（集合与顺序照官方 paint-editor.jsx 的 bit-* 工具表； 官方位图工具条没有独立吸管——取色在颜色面板底部）。
 */
const TOOLS: ReadonlyArray<{id: PaintTool; icon: string; labelKey: MessageKey}> = [
    {id: 'brush', icon: 'brush.svg', labelKey: 'paint.tools.brush'},
    {id: 'line', icon: 'line.svg', labelKey: 'paint.tools.line'},
    {id: 'ellipse', icon: 'oval.svg', labelKey: 'paint.tools.oval'},
    {id: 'rect', icon: 'rectangle.svg', labelKey: 'paint.tools.rect'},
    {id: 'text', icon: 'text.svg', labelKey: 'paint.tools.text'},
    {id: 'fill', icon: 'fill.svg', labelKey: 'paint.tools.fill'},
    {id: 'eraser', icon: 'eraser.svg', labelKey: 'paint.tools.eraser'},
    {id: 'select', icon: 'marquee.svg', labelKey: 'paint.tools.select'}
];

/**
 * 变形工具的三个头部子模式（FILL 为默认态；再点当前子模式回到整件拖动）。
 */
const RESHAPE_SUB_MODES: ReadonlyArray<{mode: ReshapeMode; labelKey: MessageKey}> = [
    {mode: RESHAPE_MODES.POINT, labelKey: 'paint.reshape.point'},
    {mode: RESHAPE_MODES.HANDLE, labelKey: 'paint.reshape.handle'},
    {mode: RESHAPE_MODES.SELECTION_BOX, labelKey: 'paint.reshape.box'}
];

const {t} = useI18n();

/**
 * 矢量描边宽度默认值（官方 stroke-width reducer initialState）。
 */
const VECTOR_STROKE_WIDTH_DEFAULT = 4;

/**
 * 描边宽度上限（官方 MAX_STROKE_WIDTH）。
 */
const VECTOR_STROKE_WIDTH_MAX = 100;

/**
 * 可直写 fill/stroke 的叶级绘制元素标签（master style-path.js 只落叶子；组合 `<g>` 靠继承）。
 */
const COLORABLE_TAGS: ReadonlySet<string> = new Set([
    'path',
    'rect',
    'circle',
    'ellipse',
    'line',
    'polyline',
    'polygon',
    'text',
    'tspan'
]);

/**
 * 纯色渐变类型（面板与落色分支的判别值；避免魔法字符串）。
 */
const SOLID_GRADIENT_TYPE = 'solid';

/**
 * 色块透明/多值时的白色底（模板与渐变预览共用的令牌引用）。
 */
const WHITE_SWATCH_BACKGROUND = 'var(--t-ui-white)';

/**
 * 显示渐变类型按钮的矢量工具（master `GradientToolsModes` 的矢量集合）。
 */
const GRADIENT_TOOL_IDS: ReadonlySet<VectorToolId> = new Set<VectorToolId>([
    'fill',
    'select',
    'reshape',
    'oval',
    'rect',
    'line'
]);

/**
 * 显示渐变类型按钮的位图工具（master `GradientToolsModes` 的 BIT_SELECT / BIT_FILL / BIT_OVAL / BIT_RECT）。
 */
const BITMAP_GRADIENT_TOOLS: ReadonlySet<PaintTool> = new Set<PaintTool>([
    'select',
    'fill',
    'ellipse',
    'rect'
]);

/**
 * 位图选区读回时最多区分的颜色种数（超过即 MIXED：位图端不保留渐变元数据）。
 */
const BITMAP_SAMPLE_COLOR_CAP = 2;

/**
 * 渐变四类型按钮（图标取 master color-picker/icons 原图）。
 */
const GRADIENT_TYPE_OPTIONS: ReadonlyArray<{
    type: GradientType;
    icon: string;
    labelKey: MessageKey;
}> = [
    {type: 'solid', icon: fillSolidIcon, labelKey: 'paint.colorPicker.gradientSolid'},
    {
        type: 'horizontal',
        icon: fillHorizontalIcon,
        labelKey: 'paint.colorPicker.gradientHorizontal'
    },
    {type: 'vertical', icon: fillVerticalIcon, labelKey: 'paint.colorPicker.gradientVertical'},
    {type: 'radial', icon: fillRadialIcon, labelKey: 'paint.colorPicker.gradientRadial'}
];

/**
 * 矢量图层的四种顺序操作（官方 fixed-tools 矢量分支的按钮集）。
 */
type OrderAction = 'front' | 'back' | 'forward' | 'backward';

/**
 * 「更多」下拉的菜单项：master fixed-tools 只在窄屏把「最前 / 最后」两项收进 More （前移/最前共用 shouldShowBringForward
 * 口径的可用性镜像，后移/最后共用 shouldShowSendBackward）。
 */
const MORE_ORDER_ITEMS: ReadonlyArray<{
    action: OrderAction;
    icon: string;
    labelKey: MessageKey;
    can: () => boolean;
}> = [
    {
        action: 'front',
        icon: 'vector-send-front.svg',
        labelKey: 'paint.actions.front',
        can: () => canBringForwardFlag.value
    },
    {
        action: 'back',
        icon: 'vector-send-back.svg',
        labelKey: 'paint.actions.back',
        can: () => canSendBackwardFlag.value
    }
];

/**
 * 需要抬起落笔的形状工具。
 */
const SHAPE_TOOLS: ReadonlyArray<ShapeTool> = ['line', 'rect', 'ellipse'];
/**
 * 有「实心/轮廓」切换的形状工具（PM-K15）。
 */
const OUTLINE_TOOLS: ReadonlyArray<PaintTool> = ['rect', 'ellipse'];
/**
 * 位图模式下颜色面板隐藏「透明色块」的工具（照官方 color-picker 位图分支）。
 */
const NO_TRANSPARENT_SWATCH_TOOLS: ReadonlyArray<PaintTool> = ['line', 'rect', 'ellipse', 'text'];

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
    /**
     * 旋转中心 X（图片像素；缺省按素材固有尺寸一半兜底，渲染端同款）。
     */
    rotationCenterX?: number;
    /**
     * 旋转中心 Y（图片像素）。
     */
    rotationCenterY?: number;
    /**
     * 位图分辨率（官方 2x 素材为 2）。
     */
    bitmapResolution?: number;
    /**
     * 素材原始宽（像素；卡片「宽 × 高」行用，缺字段不渲染该行）。
     */
    width?: number;
    /**
     * 素材原始高（像素）。
     */
    height?: number;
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
    /**
     * 请求删除造型/背景（确认气泡由 EditorView 统一弹出；origin 为删除钮 视口矩形，菜单路径缺省时 EditorView 回退查卡片矩形）。
     */
    'delete-costume': [index: number, origin?: AnchorRect];
    /**
     * 改造型名（EditorView 接线后写入工程 JSON；接线前仅 UI 态）。
     */
    'rename-costume': [index: number, name: string];
    /**
     * 拖拽排序（EditorView 接线后 reorderCostume；接线前仅 UI 态）。
     */
    'reorder-costume': [from: number, to: number];
    /**
     * 设定造型旋转中心（画板坐标；EditorView 接线后写 costume.rotationCenter）。
     */
    'set-rotation-center': [x: number, y: number];
    'add-costume': [];
    apply: [payload: PaintApplyPayload];
}>();

// 状态机（非响应式；模板用的字段在 syncFromEngine 里镜像成 ref）
const engine = new PaintEngine();
// 编辑模式：当前造型是 SVG 时为矢量（dataFormat 驱动），否则位图
const mode = ref<PaintMode>('bitmap');
// 矢量会话文档（shallowRef：类实例不做深响应式解包；null = 未就绪/位图模式）
const vectorDoc = shallowRef<VectorDocument | null>(null);
// 矢量撤销栈（快照 = content 序列化串；切造型/切格式清空）
const vectorUndo = new UndoStack();
// 矢量选中集（顶层图元 id）
const vectorSelection = new Selection();
// 当前矢量工具 id（官方矢量默认选择工具）
const vectorToolId = ref<VectorToolId>('select');
// 矢量轮廓色（null = 无描边；官方 stroke-style 默认黑）
const strokeColor = ref<string | null>(readTokenColor('--t-paint-stroke-default') || null);
// 轮廓次色（null = 透明；仅 strokeGradientType 非 solid 时参与落色）
const strokeColor2 = ref<string | null>(null);
// 当前轮廓渐变类型（选中集读回或用户显式选择）
const strokeGradientType = ref<GradientType>(SOLID_GRADIENT_TYPE);
// 轮廓两色是否多值（MIXED：选中集颜色不一致或渐变 stop 数不受支持）
const strokeMixed = ref(false);
// 矢量描边宽度（官方 stroke-width 默认 4）
const strokeWidth = ref(VECTOR_STROKE_WIDTH_DEFAULT);
// 颜色面板当前目标（矢量有填充/轮廓两个色块；位图恒为填充）
const colorTarget = ref<'fill' | 'stroke'>('fill');
// 图层钮可用性（order 语义依赖非响应式选中集，commit 后手动刷新镜像）
const canBringForwardFlag = ref(false);
const canSendBackwardFlag = ref(false);
// 矢量头部钮可用性镜像（组合/拆散/复制/粘贴/翻转/删除；随选中集与剪贴板刷新）
const canGroupFlag = ref(false);
const canUngroupFlag = ref(false);
const canCopyFlag = ref(false);
const canPasteFlag = ref(false);
const canFlipFlag = ref(false);
const canDeleteFlag = ref(false);
// 矢量重做可用性镜像（UndoStack 非响应式，undo/redo/commit 后刷新）
const vectorRedoAvailable = ref(false);
// 转换确认弹层的目标模式（'bitmap'/'vector'；null = 关闭）
const convertTarget = ref<PaintMode | null>(null);
// 转换执行中（异步栅格化期间禁用转换钮，防重复提交）
const converting = ref(false);
// 矢量会话旋转中心（画板坐标；拖动画布内的 SVG 十字标记后由 VectorCanvas 上报）
const vectorCenter = ref({x: DOCUMENT_WIDTH / 2, y: DOCUMENT_HEIGHT / 2});
// 矢量中心被拖动过（未拖动时导出走内容 bbox 默认中心，与官方 exportSVG 口径一致）
const vectorCenterDragged = ref(false);
// 变形工具当前子模式（非响应式工具实例的镜像；点/柄/框选高亮用）
const reshapeMode = ref<ReshapeMode>(RESHAPE_MODES.FILL);
// 传给 VectorCanvas 的旋转中心（画板坐标二元组；拖动后回填以保持十字位置一致）
const vectorCenterPoint = computed<Vec2>(() => [vectorCenter.value.x, vectorCenter.value.y]);
// 当前工具镜像
const activeTool = ref<PaintTool>('brush');
// 填充色（null = 透明/无填充；默认官方填充紫）
const fillColor = ref<string | null>(readTokenColor('--t-paint-fill-default') || null);
// 渐变次色（null = 透明；仅 fillGradientType 非 solid 时参与落色）
const fillColor2 = ref<string | null>(null);
// 当前填充渐变类型（选中集读回或用户显式选择）
const fillGradientType = ref<GradientType>(SOLID_GRADIENT_TYPE);
// 用户最后一次显式选择的渐变类型（master fill-mode-gradient-type 记忆；null = 尚未选择）
const fillModeGradientType = ref<GradientType | null>(null);
// 面板激活色块（0 主色 / 1 次色；仅渐变态参与）
const colorIndex = ref<0 | 1>(0);
// 面板两色是否多值（MIXED：选中集颜色不一致或渐变 stop 数不受支持）
const fillMixed = ref(false);
// 颜色滑杆拖拽的撤销合并键（每次按下生成新键，同一次拖拽的连续 input 合并为一步）
let colorDragMergeKey: string | null = null;
// 合并键序号（防止两次拖拽被 UndoStack 的连续同键合并规则串成一步）
let colorDragSequence = 0;
// 颜色面板 HSV（官方 0..100 刻度）
const hue = ref(72);
const saturation = ref(60);
const brightness = ref(100);
// 颜色面板展开态
const colorPanelOpen = ref(false);
// 画笔/线段/轮廓粗细（官方 bitBrushSize 默认 10，上限 100）
const brushSize = ref(10);
// 橡皮擦大小（官方 bitEraserSize 默认 40）
const eraserSize = ref(40);
// 形状实心/轮廓（官方 fillBitmapShapes 默认实心）
const fillShapes = ref(true);
// 当前字体 ID（官方 font reducer 默认 Sans Serif）
const fontId = ref('SANS_SERIF');
// 字体下拉展开态
const fontMenuOpen = ref(false);
// 「更多」图层下拉展开态（矢量头部；点外部/选项后关闭）
const moreMenuOpen = ref(false);
// 卡片右键/长按菜单；null 表示关闭
const cardMenu = ref<{index: number; x: number; y: number} | null>(null);
// 名称输入草稿（实时改名）
const nameDraft = ref('');
// 是否可重做
const redoAvailable = ref(false);
// 文本输入状态；null 表示未编辑
const textEdit = ref<{x: number; y: number; value: string} | null>(null);
// 状态提示（回填/保存失败等）
const status = ref('');
// 选区镜像（覆盖层重绘用）
const selectionRect = ref<PaintRect | null>(null);
// 造型旋转中心（画板坐标；新造型默认画布中心）
const rotationCenter = ref({x: CANVAS_WIDTH / 2, y: CANVAS_HEIGHT / 2});
// 中心标记拖拽中
const centerDragging = ref(false);

// 基础画布与覆盖层
const baseCanvas = ref<HTMLCanvasElement | null>(null);
const overlayCanvas = ref<HTMLCanvasElement | null>(null);
// 矢量画布组件（选中框刷新入口）
const vectorCanvasRef = ref<InstanceType<typeof VectorCanvas> | null>(null);
// 画布外框（缩放适配的定位容器）
const canvasStack = ref<HTMLDivElement | null>(null);
// 画布舞台（滚动容器，量尺寸用）
const stageBox = ref<HTMLDivElement | null>(null);
// 画布缩放（CSS 尺寸 / 位图尺寸；不进工程）
const zoom = ref(1);
// 画布外框内边距（内容小于视口时居中用）
const stackInset = ref({x: 0, y: 0});
// 文本输入 DOM
const textInput = ref<HTMLInputElement | null>(null);
// 上传造型文件输入 DOM
const fileInput = ref<HTMLInputElement | null>(null);
// 吸管放大镜画布与可见态（跟随指针显示取样区域）
const loupeCanvas = ref<HTMLCanvasElement | null>(null);
const loupeVisible = ref(false);
const loupePosition = ref({x: 0, y: 0});
// 矢量模式吸管激活态（PM-K07：颜色面板吸管钮点亮的临时取色态）
const vectorEyedropper = ref(false);

// 会话来源：编辑原 PNG / 原 SVG（覆盖）还是导出新造型
type PaintSource =
    | {kind: 'png'; md5ext: string}
    | {kind: 'vector'; md5ext: string}
    | {kind: 'derived'};
// 当前会话来源
let source: PaintSource = {kind: 'derived'};
// 初始化令牌（造型切换竞态保护）
let initToken = 0;
// 应用防抖定时器
let applyTimer: number | null = null;
// 舞台尺寸观察器
let stageObserver: ResizeObserver | null = null;
// 矢量选中集变化退订函数（onMounted 订阅，onBeforeUnmount 退订）
let unsubscribeSelectionChange: (() => void) | null = null;
// 矢量吸管的整板栅格（激活时栅格化一次；取样与放大镜共用，离屏画布非响应式）
let vectorEyedropperRaster: HTMLCanvasElement | null = null;
// 矢量吸管的像素快照（Image.data；避免每次取样都走 getImageData）
let vectorEyedropperData: ImageData | null = null;
// 画笔渐变的当前笔触遮罩（非响应式；仅渐变态使用，松手落笔后释放）
let brushGradientMask: HTMLCanvasElement | null = null;
// 列表缩略图 objectURL（卸载/重建时回收）
const thumbs = ref<Record<string, string>>({});
let thumbUrls: string[] = [];

/**
 * 官方画板图标地址。
 */
const iconUrl = (name: string): string => new URL(`icons/paint/${name}`, document.baseURI).href;

/**
 * 矢量工具图标地址（icons/ 根；注册表 icon 已带 vector- 前缀防撞名）。
 *
 * @param name - 注册表里的图标文件名（vector-*.svg）。
 * @returns 图标 URL。
 */
const vectorIconUrl = (name: string): string => new URL(`icons/${name}`, document.baseURI).href;

/**
 * 当前标签（背景 tab 显示「背景」，官方语义按 tab 正确切换）。
 */
const assetLabel = computed(() =>
    t(props.isStage ? 'paint.asset.backdrop' : 'paint.asset.costume')
);

/**
 * 卡列新建主按钮的无障碍标题（按页签切换）。
 */
const assetAddKey = computed<MessageKey>(() =>
    props.isStage ? 'assetPanel.add.backdrop' : 'assetPanel.add.costume'
);

/**
 * 当前页签的新建菜单文案键（上传 / 选择一个）。
 */
const assetUploadKey = computed<MessageKey>(() =>
    props.isStage ? 'paint.addMenu.uploadBackdrop' : 'paint.addMenu.uploadCostume'
);
const assetChooseKey = computed<MessageKey>(() =>
    props.isStage ? 'paint.addMenu.chooseBackdrop' : 'paint.addMenu.chooseCostume'
);

/**
 * 卡片「宽 × 高」文本：素材像素按 bitmapResolution 折算成舞台单位并向上取整 （官方 costume-tab.jsx formatCostumeDetails）。缺尺寸字段返回
 * null（不渲染该行）。
 *
 * @param costume - 造型条目。
 * @returns 「宽 x 高」文本；数据缺失为 null。
 */
const costumeDetails = (costume: CostumeEntry): string | null => {
    if (typeof costume.width !== 'number' || typeof costume.height !== 'number') {
        return null;
    }
    const resolution = costume.bitmapResolution ?? 1;
    return `${Math.ceil(costume.width / resolution)} x ${Math.ceil(costume.height / resolution)}`;
};

/**
 * 卡列条目投影：名称/素材键/缩略图 objectURL/「宽 x 高」第二行。
 */
const selectorEntries = computed<AssetSelectorEntry[]>(() =>
    props.costumes.map(costume => ({
        name: costume.name,
        md5ext: costume.md5ext,
        thumbUrl: thumbs.value[costume.md5ext] ?? '',
        details: costumeDetails(costume)
    }))
);

/**
 * 新建弹层菜单图标（master action-menu / asset-panel 原图，icons/paint/ 下同名）。
 */
const ADD_MENU_ICONS: Readonly<Record<'upload' | 'surprise' | 'paint', string>> = {
    upload: 'file-upload.svg',
    surprise: 'surprise.svg',
    paint: 'paint.svg'
};

/**
 * 左下新建主按钮的页签图标（master action-menu / stage-selector 原图在 icons/ 根； 造型=画笔、背景=背景图标；声音由 SoundEditor 传
 * sound/icon--sound.svg）。
 */
const addMainIcon = computed(() =>
    vectorIconUrl(props.isStage ? 'icon--backdrop.svg' : 'icon--paint.svg')
);

/**
 * 新建菜单项：文案与顺序照 master zh-cn（上传 / 随机 / 绘制 / 选择一个），带官方图标。
 */
const selectorAddItems = computed<AssetSelectorAddItem[]>(() => [
    {mode: 'upload', label: t(assetUploadKey.value), icon: iconUrl(ADD_MENU_ICONS.upload)},
    {mode: 'random', label: t('paint.addMenu.random'), icon: iconUrl(ADD_MENU_ICONS.surprise)},
    {mode: 'paint', label: t('paint.addMenu.paint'), icon: iconUrl(ADD_MENU_ICONS.paint)},
    {
        mode: 'library',
        label: t(assetChooseKey.value),
        icon: iconUrl(props.isStage ? 'add-backdrop-lib.svg' : 'add-costume-lib.svg')
    }
]);

/**
 * 新建菜单动作分发（共享卡列 emit add → 各既有入口）。
 *
 * @param action - 菜单动作标识。
 */
const handleSelectorAdd = (action: string): void => {
    if (action === 'paint') {
        void addBlankCostume();
    } else if (action === 'upload') {
        fileInput.value?.click();
    } else if (action === 'random') {
        void addRandomCostume();
    } else {
        emit('add-costume');
    }
};

/**
 * 拖拽排序落定（共享卡列 → 编辑器列表重排事件）。
 *
 * @param from - 来源下标。
 * @param to - 目标下标。
 */
const handleSelectorReorder = (from: number, to: number): void => {
    emit('reorder-costume', from, to);
};

/**
 * 当前字体选项。
 */
const activeFont = computed(() => paintFontOptionOf(fontId.value));

/**
 * 当前激活的矢量工具（未知 id 防御性退回注册表首项）。
 */
const activeVectorTool = computed(() => vectorToolOf(vectorToolId.value) ?? VECTOR_TOOLS[0]!);

/**
 * 矢量模式下颜色面板是否显示「透明色块」（填充与轮廓都可无色，恒显示）。
 */
const vectorShowTransparentSwatch = computed(() => mode.value === 'vector');

/**
 * 是否显示渐变工具区（master `GradientToolsModes`：矢量 FILL/SELECT/RESHAPE/OVAL/RECT/LINE + 位图
 * BIT_SELECT/BIT_FILL/BIT_OVAL/BIT_RECT）。
 */
const showGradientTools = computed(() =>
    mode.value === 'vector'
        ? GRADIENT_TOOL_IDS.has(vectorToolId.value)
        : BITMAP_GRADIENT_TOOLS.has(activeTool.value)
);

/**
 * 面板当前实际编辑的颜色目标：线工具下填充区作用于轮廓，其余按 colorTarget。
 */
const effectiveColorTarget = computed<'fill' | 'stroke'>(() => {
    if (mode.value !== 'vector') {
        return 'fill';
    }
    return vectorToolId.value === 'line' ? 'stroke' : colorTarget.value;
});

/**
 * 轮廓面板显示状态：描边宽 0 时回落纯色并隐藏次色（master getColorsFromSelection 口径）。
 */
const strokeDisplay = computed(() =>
    strokePanelDisplayState(
        strokeColor.value,
        strokeColor2.value,
        strokeGradientType.value,
        strokeWidth.value
    )
);

/**
 * 面板当前渐变类型（轮廓按 0 宽规则回落）。
 */
const panelGradientType = computed<GradientType>(() =>
    effectiveColorTarget.value === 'stroke' ? strokeDisplay.value.type : fillGradientType.value
);

/**
 * 面板当前主色。
 */
const panelColor1 = computed<string | null>(() =>
    effectiveColorTarget.value === 'stroke' ? strokeDisplay.value.color1 : fillColor.value
);

/**
 * 面板当前次色。
 */
const panelColor2 = computed<string | null>(() =>
    effectiveColorTarget.value === 'stroke' ? strokeDisplay.value.color2 : fillColor2.value
);

/**
 * 面板当前两色是否多值。
 */
const panelMixed = computed(() =>
    effectiveColorTarget.value === 'stroke' ? strokeMixed.value : fillMixed.value
);

/**
 * 线工具下填充区映射到轮廓（头部填充块显示轮廓状态）。
 */
const lineMapsToStroke = computed(() => mode.value === 'vector' && vectorToolId.value === 'line');

/**
 * 头部填充色块背景：线工具下填充区映射到轮廓，其余始终按填充状态（MIXED 用白底 + 混色图标）。
 */
const fillSwatchBackground = computed(() => {
    if (lineMapsToStroke.value) {
        return gradientPreviewBackground(
            panelGradientType.value,
            panelColor1.value,
            panelColor2.value,
            panelMixed.value
        );
    }
    return gradientPreviewBackground(
        fillGradientType.value,
        fillColor.value,
        fillColor2.value,
        fillMixed.value
    );
});

/**
 * 头部填充色块的图标形态（混色 / 无填充 / 纯色无图标）。
 */
const fillSwatchIcon = computed<'mixed' | 'noFill' | null>(() => {
    const mixed = lineMapsToStroke.value ? panelMixed.value : fillMixed.value;
    const color1 = lineMapsToStroke.value ? panelColor1.value : fillColor.value;
    const color2 = lineMapsToStroke.value ? panelColor2.value : fillColor2.value;
    const type = lineMapsToStroke.value ? panelGradientType.value : fillGradientType.value;
    if (mixed) {
        return 'mixed';
    }
    if (color1 !== null) {
        return null;
    }
    if (type === SOLID_GRADIENT_TYPE || color2 === null) {
        return 'noFill';
    }
    return null;
});

/**
 * 头部轮廓色块背景：按轮廓渐变生成预览（0 宽时按纯色显示主色、隐藏次色）。
 */
const strokeSwatchBackground = computed(() => {
    const display = strokeDisplay.value;
    if (display.color1 === null) {
        return WHITE_SWATCH_BACKGROUND;
    }
    return display.type === SOLID_GRADIENT_TYPE || display.color2 === null
        ? display.color1
        : gradientPreviewBackground(
              display.type,
              display.color1,
              display.color2,
              strokeMixed.value
          );
});

/**
 * 头部轮廓色块的图标形态（混色 / 无描边 / 纯色无图标）。
 */
const strokeSwatchIcon = computed<'mixed' | 'noFill' | null>(() => {
    if (strokeMixed.value) {
        return 'mixed';
    }
    return strokeDisplay.value.color1 === null ? 'noFill' : null;
});

/**
 * 颜色面板「透明色块」是否处于激活态（当前激活色块为空）。
 */
const transparentSwatchActive = computed(() => !panelMixed.value && activePanelColor() === null);

/**
 * 透明色块是否禁用（渐变态只允许清空主色，次色保持原有语义）。
 */
const transparentSwatchDisabled = computed(
    () =>
        mode.value === 'vector' &&
        effectiveColorTarget.value === 'fill' &&
        panelGradientType.value !== SOLID_GRADIENT_TYPE &&
        colorIndex.value === 1
);

/**
 * 打开/收起颜色面板并锁定目标色块（位图恒为填充目标）。
 *
 * @param target - 目标色（填充/轮廓）。
 */
const openColorPanel = (target: 'fill' | 'stroke'): void => {
    const bitmapTarget = mode.value === 'vector' ? target : 'fill';
    // 线工具只有轮廓：填充区实际编辑 stroke（master 线模式显示轮廓色板的口径）。
    const effective =
        mode.value === 'vector' && vectorToolId.value === 'line' ? 'stroke' : bitmapTarget;
    if (colorPanelOpen.value && colorTarget.value === effective) {
        colorPanelOpen.value = false;
        return;
    }
    colorTarget.value = effective;
    colorPanelOpen.value = true;
};

/**
 * 面板透明色块：清空当前目标色（矢量轮廓为空 = 无描边，K07/K08）； 有选中集时同步置 none（master applyColorToSelection 语义）。
 * 渐变态只允许清空主色（次色透明通过取色/滑杆语义保留）。
 */
const clearColorTarget = (): void => {
    if (mode.value === 'vector' && effectiveColorTarget.value === 'stroke') {
        strokeMixed.value = false;
        if (strokeGradientType.value !== SOLID_GRADIENT_TYPE) {
            if (colorIndex.value === 1) {
                strokeColor2.value = null;
            } else {
                strokeColor.value = null;
            }
        } else {
            strokeColor.value = null;
        }
        applyStrokeColorToVectorSelection(null);
        return;
    }
    if (mode.value === 'vector' && fillGradientType.value !== SOLID_GRADIENT_TYPE) {
        if (colorIndex.value === 1) {
            fillColor2.value = null;
        } else {
            fillColor.value = null;
        }
        fillMixed.value = false;
        applyFillColorToVectorSelection(null);
        return;
    }
    if (mode.value === 'bitmap' && fillGradientType.value !== SOLID_GRADIENT_TYPE) {
        // 位图渐变态：清空当前激活色块（主/次色都可透明），油漆桶落透明渐变。
        if (colorIndex.value === 1) {
            fillColor2.value = null;
        } else {
            fillColor.value = null;
        }
        fillMixed.value = false;
        return;
    }
    fillColor.value = null;
    fillMixed.value = false;
    if (mode.value === 'vector') {
        applyFillColorToVectorSelection(null);
    }
};

/**
 * 颜色滑杆渐变（官方 color-picker 的 10 段线性渐变；运行时数值合成，无字面量）。
 *
 * @param channel - 变化的通道。
 * @returns CSS 渐变串。
 */
const sliderGradient = (channel: 'hue' | 'saturation' | 'brightness'): string => {
    const stops: string[] = [];
    for (let step = 100; step >= 0; step -= 10) {
        if (channel === 'hue') {
            stops.push(hsvToHex(step, saturation.value, brightness.value));
        } else if (channel === 'saturation') {
            stops.push(hsvToHex(hue.value, step, brightness.value));
        } else {
            stops.push(hsvToHex(hue.value, saturation.value, step));
        }
    }
    return `linear-gradient(to left, ${stops.join(',')})`;
};

// 三条滑杆的渐变（面板展开时由模板引用）
const hueGradient = computed(() => sliderGradient('hue'));
const saturationGradient = computed(() => sliderGradient('saturation'));
const brightnessGradient = computed(() => sliderGradient('brightness'));

/**
 * 位图模式下是否显示「透明色块」（官方：线段/矩形/圆/文本隐藏）。
 */
const showTransparentSwatch = computed(
    () => !NO_TRANSPARENT_SWATCH_TOOLS.includes(activeTool.value)
);

/**
 * 剪贴板是否为空（粘贴按钮禁用态；模块状态非响应式，随状态镜像刷新）。
 */
const clipboardEmpty = ref(true);

/**
 * 把状态机字段镜像进响应式 ref（模板只读 ref）。
 */
const syncFromEngine = (): void => {
    activeTool.value = engine.tool;
    selectionRect.value = engine.currentSelection();
    redoAvailable.value = !engine.redoEmpty;
    clipboardEmpty.value = isPaintClipboardEmpty();
};

/**
 * 画板坐标 → 屏幕 CSS 像素（文本输入/中心标记定位用）。
 *
 * @param point - 画板坐标。
 * @returns 相对画布外框的 CSS 坐标。
 */
const toCssPoint = (point: PaintPoint): PaintPoint => ({
    x: point.x * zoom.value,
    y: point.y * zoom.value
});

/**
 * 指针事件 → 画板坐标（任意缩放下自动换算正确）。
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
 * 颜色 → 0xRRGGBBAA；透明填充返回全 0（Rust 侧 alpha 0 不落笔）。
 */
const paintRgba = (): number => {
    if (fillColor.value === null) {
        return 0;
    }
    const value = Number.parseInt(fillColor.value.replace('#', ''), 16);
    return ((value << 8) | 0xff) >>> 0;
};

/**
 * 把遮罩内的渐变合成进画板像素（一次 paintLoad = 一次撤销快照）。
 *
 * @param player - 运行时。
 * @param maskCanvas - 遮罩画布（alpha 决定保留范围）。
 * @param bounds - 渐变几何包围盒（命中区域或形状包围盒）。
 * @param type - 渐变类型（非 solid）。
 * @param color1 - 主色。
 * @param color2 - 次色。
 * @param radialCenter - 径向圆心；null 用包围盒中心。
 * @param minSize - 最小渐变长度。
 * @param eraseExisting - 是否先擦除命中区域（油漆桶替换原色）。
 */
function compositeBitmapGradient(
    player: Player,
    maskCanvas: HTMLCanvasElement,
    bounds: PaintRect,
    type: Exclude<GradientType, 'solid'>,
    color1: string | null,
    color2: string | null,
    radialCenter: PaintPoint | null,
    minSize: number | undefined,
    eraseExisting: boolean
): void {
    const geometry = bitmapGradientGeometry(type, bounds, radialCenter, minSize);
    const gradientCanvas = createMaskedGradientCanvas(
        maskCanvas,
        CANVAS_WIDTH,
        CANVAS_HEIGHT,
        geometry,
        color1,
        color2
    );
    withPaintCanvas(player, context => {
        drawMaskedGradient(context, gradientCanvas, maskCanvas, eraseExisting);
    });
}

/**
 * 位图油漆桶：纯色走 Rust 填充；渐变态先洪水填充取遮罩，再按命中区域生成渐变并以 source-in 蒙版合成。 透明纯色在像素副本上洪水擦除后整体回写（官方 scratch-paint
 * 透明填充语义）。
 *
 * @param player - 运行时。
 * @param point - 画板坐标。
 */
function applyFillAt(player: Player, point: PaintPoint): void {
    const type = fillGradientType.value;
    if (type !== SOLID_GRADIENT_TYPE) {
        const pixels = player.paintPixels();
        if (pixels === null) {
            return;
        }
        const {mask, bounds} = floodFillMask(
            pixels.data,
            pixels.width,
            pixels.height,
            point.x,
            point.y
        );
        if (bounds === null) {
            return;
        }
        const maskCanvas = createMaskCanvas(mask, pixels.width, pixels.height);
        // 径向圆心取点击点（master 位图油漆桶口径），线性端点取命中 bbox。
        compositeBitmapGradient(
            player,
            maskCanvas,
            bounds,
            type,
            fillColor.value,
            fillColor2.value,
            point,
            undefined,
            true
        );
        return;
    }
    const color = paintRgba();
    if (color !== 0) {
        player.paintMark();
        player.paintFill(Math.round(point.x), Math.round(point.y), color);
        return;
    }
    const pixels = player.paintPixels();
    if (pixels === null) {
        return;
    }
    const data = new Uint8ClampedArray(pixels.data);
    if (!eraseFloodFillPixels(data, pixels.width, pixels.height, point.x, point.y)) {
        return;
    }
    player.paintLoad(data);
}

/**
 * 画笔渐变的笔触遮罩上下文（不存在时新建整幅画布）。
 *
 * @returns 2D 上下文；不支持的画布返回 null。
 */
function brushGradientContext(): CanvasRenderingContext2D | null {
    if (brushGradientMask === null) {
        const canvas = document.createElement('canvas');
        canvas.width = CANVAS_WIDTH;
        canvas.height = CANVAS_HEIGHT;
        brushGradientMask = canvas;
    }
    const context = brushGradientMask.getContext('2d');
    if (context === null) {
        return null;
    }
    context.lineCap = 'round';
    context.lineJoin = 'round';
    const color = fillColor.value ?? readTokenColor('--t-text-primary');
    context.strokeStyle = color;
    context.fillStyle = color;
    return context;
}

/**
 * 开始一笔渐变的画笔笔触：遮罩上落一个圆点。
 *
 * @param point - 画板坐标。
 */
function beginBrushGradientStroke(point: PaintPoint): void {
    resetBrushGradientMask();
    const context = brushGradientContext();
    if (context === null) {
        return;
    }
    context.lineWidth = brushSize.value;
    context.beginPath();
    context.arc(point.x, point.y, brushSize.value / 2, 0, Math.PI * 2);
    context.fill();
}

/**
 * 延续渐变画笔笔触（遮罩上画线段；颜色只用于拖拽预览，最终由渐变蒙版覆盖）。
 *
 * @param from - 起点。
 * @param to - 终点。
 */
function extendBrushGradientStroke(from: PaintPoint, to: PaintPoint): void {
    const context = brushGradientContext();
    if (context === null) {
        return;
    }
    context.lineWidth = brushSize.value;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
}

/**
 * 释放画笔渐变遮罩（落笔、切工具、换会话时调用）。
 */
function resetBrushGradientMask(): void {
    brushGradientMask = null;
}

/**
 * 落定渐变的画笔笔触：按笔触包围盒生成渐变并蒙版合成（source-over 叠加，不擦除原有像素）。
 *
 * @param player - 运行时。
 */
function commitBrushGradientStroke(player: Player): void {
    const maskCanvas = brushGradientMask;
    resetBrushGradientMask();
    if (maskCanvas === null) {
        return;
    }
    const type = fillGradientType.value;
    if (type === SOLID_GRADIENT_TYPE) {
        return;
    }
    const bounds = canvasAlphaBounds(maskCanvas);
    if (bounds === null) {
        return;
    }
    // 径向圆心取笔触包围盒中心；线性端点取包围盒两边；minSize 取画笔粗细。
    compositeBitmapGradient(
        player,
        maskCanvas,
        bounds,
        type,
        fillColor.value,
        fillColor2.value,
        {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2},
        brushSize.value,
        false
    );
}

/**
 * 位图矩形/椭圆的渐变落色：形状画进遮罩，再按形状包围盒生成渐变蒙版（避免在带透明度的 形状上渐变穿黑）。
 *
 * @param player - 运行时。
 * @param tool - 形状工具（矩形/椭圆）。
 * @param from - 拖拽起点。
 * @param to - 拖拽终点。
 */
function applyBitmapShapeGradient(
    player: Player,
    tool: 'rect' | 'ellipse',
    from: PaintPoint,
    to: PaintPoint
): void {
    const type = fillGradientType.value;
    if (type === SOLID_GRADIENT_TYPE) {
        return;
    }
    const x = Math.min(from.x, to.x);
    const y = Math.min(from.y, to.y);
    const width = Math.max(1, Math.abs(to.x - from.x));
    const height = Math.max(1, Math.abs(to.y - from.y));
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = CANVAS_WIDTH;
    maskCanvas.height = CANVAS_HEIGHT;
    const context = maskCanvas.getContext('2d');
    if (context === null) {
        return;
    }
    const color = fillColor.value ?? readTokenColor('--t-text-primary');
    context.fillStyle = color;
    context.strokeStyle = color;
    context.lineWidth = brushSize.value;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    if (tool === 'rect') {
        if (fillShapes.value) {
            context.fillRect(x, y, width, height);
        } else {
            context.strokeRect(
                x + brushSize.value / 2,
                y + brushSize.value / 2,
                Math.max(1, width - brushSize.value),
                Math.max(1, height - brushSize.value)
            );
        }
    } else {
        context.beginPath();
        context.ellipse(
            x + width / 2,
            y + height / 2,
            Math.max(1, width / 2 - (fillShapes.value ? 0 : brushSize.value / 2)),
            Math.max(1, height / 2 - (fillShapes.value ? 0 : brushSize.value / 2)),
            0,
            0,
            Math.PI * 2
        );
        if (fillShapes.value) {
            context.fill();
        } else {
            context.stroke();
        }
    }
    // 轮廓形状的渐变范围含描边带宽（paper item.bounds 含 stroke）；填充形状用拖拽包围盒。
    const pad = fillShapes.value ? 0 : brushSize.value / 2;
    const bounds: PaintRect = {
        x: x - pad,
        y: y - pad,
        width: width + pad * 2,
        height: height + pad * 2
    };
    compositeBitmapGradient(
        player,
        maskCanvas,
        bounds,
        type,
        fillColor.value,
        fillColor2.value,
        {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2},
        fillShapes.value ? undefined : brushSize.value,
        false
    );
}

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
 * 读画板像素到临时画布 → 回调绘制 → 整体写回（paintLoad 记一次撤销快照）。
 *
 * Player 尚未接线新的 wasm 出口（stage/player.ts 由并行任务持有），翻转/ 粘贴/轮廓形状先走这条与文本提交相同的 TS 栅格化链路。
 *
 * @param player - 运行时。
 * @param draw - 在画板像素副本上绘制。
 * @returns 是否成功。
 */
const withPaintCanvas = (
    player: Player,
    draw: (context: CanvasRenderingContext2D) => void
): boolean => {
    const pixels = player.paintPixels();
    if (pixels === null) {
        return false;
    }
    const temp = document.createElement('canvas');
    temp.width = CANVAS_WIDTH;
    temp.height = CANVAS_HEIGHT;
    const context = temp.getContext('2d');
    if (context === null) {
        return false;
    }
    context.putImageData(
        new ImageData(new Uint8ClampedArray(pixels.data), CANVAS_WIDTH, CANVAS_HEIGHT),
        0,
        0
    );
    draw(context);
    return player.paintLoad(context.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT).data);
};

/**
 * 从整张画板像素里切出一块矩形（越界补透明）。
 *
 * @param data - 整张画布 RGBA。
 * @param bounds - 画板坐标矩形。
 * @returns 区域像素。
 */
const sliceRegionPixels = (
    data: Uint8ClampedArray,
    bounds: PaintRect
): Uint8ClampedArray<ArrayBuffer> => {
    const output = new Uint8ClampedArray(bounds.width * bounds.height * 4);
    for (let y = 0; y < bounds.height; y += 1) {
        const sourceY = bounds.y + y;
        if (sourceY < 0 || sourceY >= CANVAS_HEIGHT) {
            continue;
        }
        for (let x = 0; x < bounds.width; x += 1) {
            const sourceX = bounds.x + x;
            if (sourceX < 0 || sourceX >= CANVAS_WIDTH) {
                continue;
            }
            const from = (sourceY * CANVAS_WIDTH + sourceX) * 4;
            const to = (y * bounds.width + x) * 4;
            for (let channel = 0; channel < 4; channel += 1) {
                output[to + channel] = data[from + channel] ?? 0;
            }
        }
    }
    return output;
};

/**
 * 重绘覆盖层（形状预览 / 浮动选区像素 / 虚线框）。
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
    // 浮动选区像素贴在覆盖层：拖动期间底图保持已擦除状态，落定才写回。
    const floating = engine.floating;
    if (floating !== null) {
        context.putImageData(
            new ImageData(new Uint8ClampedArray(floating.pixels), floating.width, floating.height),
            floating.x,
            floating.y
        );
    }
    // 形状工具拖拽预览：半透明示意，松手由 Rust 落笔。
    if (brushGradientMask !== null && engine.tool === 'brush' && engine.dragKind === 'draw') {
        // 渐变画笔的笔触遮罩预览（颜色取主色；松手后由渐变蒙版覆盖）。
        context.save();
        context.globalAlpha = 0.75;
        context.drawImage(brushGradientMask, 0, 0);
        context.restore();
    }
    if (
        engine.dragKind === 'draw' &&
        SHAPE_TOOLS.includes(engine.tool as ShapeTool) &&
        fillColor.value !== null
    ) {
        const from = engine.dragFrom;
        const to = engine.dragTo;
        context.globalAlpha = 0.6;
        context.fillStyle = fillColor.value;
        context.strokeStyle = fillColor.value;
        context.lineWidth = brushSize.value;
        context.lineCap = 'round';
        if (engine.tool === 'line') {
            context.beginPath();
            context.moveTo(from.x, from.y);
            context.lineTo(to.x, to.y);
            context.stroke();
        } else if (engine.tool === 'rect') {
            if (fillShapes.value) {
                context.fillRect(
                    Math.min(from.x, to.x),
                    Math.min(from.y, to.y),
                    Math.abs(to.x - from.x),
                    Math.abs(to.y - from.y)
                );
            } else {
                context.strokeRect(
                    Math.min(from.x, to.x) + brushSize.value / 2,
                    Math.min(from.y, to.y) + brushSize.value / 2,
                    Math.max(1, Math.abs(to.x - from.x) - brushSize.value),
                    Math.max(1, Math.abs(to.y - from.y) - brushSize.value)
                );
            }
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
            if (fillShapes.value) {
                context.fill();
            } else {
                context.stroke();
            }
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
            context.strokeStyle =
                phase === 0 ? readTokenColor('--t-ui-white') : readTokenColor('--t-text-primary');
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
 * 按舞台视口与缩放布局画布外框（小于视口时居中，大于时出现滚动条）。
 */
const layoutStack = (): void => {
    const stage = stageBox.value;
    if (stage === null) {
        return;
    }
    const rect = stage.getBoundingClientRect();
    const width = CANVAS_WIDTH * zoom.value;
    const height = CANVAS_HEIGHT * zoom.value;
    stackInset.value = {
        x: Math.max(0, (rect.width - width) / 2 - 1),
        y: Math.max(0, (rect.height - height) / 2 - 1)
    };
};

/**
 * 适应画布：按舞台视口算初始/重置缩放（保持 4:3，居中）。
 */
const fitCanvas = (): void => {
    const stage = stageBox.value;
    if (stage === null) {
        return;
    }
    const rect = stage.getBoundingClientRect();
    const availableWidth = Math.max(120, rect.width * CANVAS_INSET);
    const availableHeight = Math.max(90, rect.height * CANVAS_INSET);
    const scale = Math.min(
        FIT_MAX_SCALE,
        availableWidth / CANVAS_WIDTH,
        availableHeight / CANVAS_HEIGHT
    );
    zoom.value = Math.max(0.2, scale);
    layoutStack();
};

/**
 * 应用一个缩放档位，并把指针下的内容点保持原位（滚轮以指针为中心）。
 *
 * @param nextScale - 目标缩放。
 * @param anchor - 锚点（相对舞台视口的 CSS 坐标）；缺省按视口中心。
 */
const applyZoom = (nextScale: number, anchor?: PaintPoint): void => {
    const stage = stageBox.value;
    if (stage === null) {
        return;
    }
    const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nextScale));
    const rect = stage.getBoundingClientRect();
    const ox = anchor === undefined ? rect.width / 2 : anchor.x;
    const oy = anchor === undefined ? rect.height / 2 : anchor.y;
    const ratio = clamped / zoom.value;
    zoom.value = clamped;
    void nextTick(() => {
        layoutStack();
        // 以锚点为中心修正滚动：锚点下的内容点缩放前后保持屏幕位置。
        stage.scrollLeft = (stage.scrollLeft + ox) * ratio - ox;
        stage.scrollTop = (stage.scrollTop + oy) * ratio - oy;
    });
};

/**
 * 放大一档（官方 ZOOM_INCREMENT：位图口径一步翻倍；最小档走补偿步长）。
 */
const zoomIn = (): void => {
    applyZoom(zoom.value === ZOOM_MIN ? zoom.value + ZOOM_STEP_FROM_MIN : zoom.value + ZOOM_STEP);
};

/**
 * 缩小一档。
 */
const zoomOut = (): void => {
    applyZoom(zoom.value - ZOOM_STEP);
};

/**
 * 滚轮缩放：以指针为中心，小步进。
 *
 * @param event - 滚轮事件。
 */
const onStageWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = stageBox.value?.getBoundingClientRect();
    const anchor =
        rect === undefined
            ? undefined
            : {x: event.clientX - rect.left, y: event.clientY - rect.top};
    const direction = event.deltaY > 0 ? -1 : 1;
    applyZoom(zoom.value + direction * ZOOM_WHEEL_STEP, anchor);
};

/**
 * 落定一笔：作废重做、刷新画布并排程应用。
 */
const finishStroke = (): void => {
    engine.clearRedo();
    syncFromEngine();
    renderPaint();
    drawOverlay();
    scheduleApply();
};

/**
 * 把浮动选区贴回底图（source-over 一次写入；无浮块为空操作）。
 */
const commitFloatingToPlayer = (): void => {
    const floating = engine.commitFloating();
    if (floating === null) {
        return;
    }
    const player = props.getPlayer();
    if (player === null) {
        return;
    }
    withPaintCanvas(player, context => {
        const patch = document.createElement('canvas');
        patch.width = floating.width;
        patch.height = floating.height;
        const patchContext = patch.getContext('2d');
        if (patchContext === null) {
            return;
        }
        patchContext.putImageData(
            new ImageData(new Uint8ClampedArray(floating.pixels), floating.width, floating.height),
            0,
            0
        );
        context.drawImage(patch, Math.round(floating.x), Math.round(floating.y));
    });
    finishStroke();
};

/**
 * 画板撤销：Rust 快照回退，撤销前像素压入 TS 重做栈。
 */
const undoPaint = (): void => {
    const player = props.getPlayer();
    if (player === null) {
        return;
    }
    // 浮动选区尚未落盘：撤销前先丢弃，保证像素状态与底图一致。
    engine.discardFloating();
    resetBrushGradientMask();
    const snapshot = player.paintPixels()?.data;
    if (snapshot === undefined) {
        return;
    }
    if (player.paintUndo()) {
        engine.pushRedo(snapshot);
        syncFromEngine();
        renderPaint();
        drawOverlay();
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
    engine.discardFloating();
    resetBrushGradientMask();
    const snapshot = engine.popRedo();
    if (snapshot !== null && player.paintLoad(snapshot)) {
        syncFromEngine();
        renderPaint();
        drawOverlay();
        scheduleApply();
    }
};

/**
 * 矢量撤销：回退 content 快照并清选中（撤销后选择失效，官方同样清）。
 */
const undoVector = (): void => {
    const doc = vectorDoc.value;
    const snapshot = vectorUndo.undo();
    if (doc === null || snapshot === null) {
        return;
    }
    doc.restoreContent(snapshot);
    vectorSelection.clear();
    vectorRedoAvailable.value = vectorUndo.canRedo;
    refreshVectorFlags();
    renderVector();
    scheduleApply();
};

/**
 * 矢量重做：前进 content 快照。
 */
const redoVector = (): void => {
    const doc = vectorDoc.value;
    const snapshot = vectorUndo.redo();
    if (doc === null || snapshot === null) {
        return;
    }
    doc.restoreContent(snapshot);
    vectorSelection.clear();
    vectorRedoAvailable.value = vectorUndo.canRedo;
    refreshVectorFlags();
    renderVector();
    scheduleApply();
};

/**
 * 重绘矢量叠加层（选中框；画布未挂载为空操作）。
 */
const renderVector = (): void => {
    vectorCanvasRef.value?.render();
};

/**
 * 矢量画布 commit 回调：工具改动已入撤销栈，这里刷新镜像并排程自动提交。
 */
const handleVectorCommit = (): void => {
    vectorRedoAvailable.value = vectorUndo.canRedo;
    refreshVectorFlags();
    scheduleApply();
};

/**
 * 刷新矢量头部钮可用性镜像（order/组合/拆散/复制/翻转/删除/空画板都基于 非响应式选中集与文档，选中集变化（Selection.onChange）、undo/commit 后统一调用）。
 */
const refreshVectorFlags = (): void => {
    const doc = vectorDoc.value;
    const hasDoc = doc !== null;
    canBringForwardFlag.value = hasDoc && canBringForwardOrder(doc, vectorSelection);
    canSendBackwardFlag.value = hasDoc && canSendBackwardOrder(doc, vectorSelection);
    canGroupFlag.value = hasDoc && canGroupSelection(vectorSelection);
    canUngroupFlag.value = hasDoc && canUngroupSelection(doc, vectorSelection);
    canCopyFlag.value = hasDoc && canCopySelection(vectorSelection);
    canPasteFlag.value = canPasteSelection();
    canFlipFlag.value = hasDoc && canFlipSelection(vectorSelection);
    canDeleteFlag.value = hasDoc && !vectorSelection.isEmpty;
};

/**
 * 切到油漆桶时采用「最后一次显式选择的渐变类型」记忆（master fill-mode 激活口径）： 记忆与面板当前类型不同则切换；纯色 → 渐变且次色为空时补生成。
 */
function adoptFillModeGradientType(): void {
    const remembered = fillModeGradientType.value;
    if (remembered === null || remembered === fillGradientType.value) {
        return;
    }
    const previous = fillGradientType.value;
    fillGradientType.value = remembered;
    fillMixed.value = false;
    if (
        previous === SOLID_GRADIENT_TYPE &&
        remembered !== SOLID_GRADIENT_TYPE &&
        fillColor2.value === null
    ) {
        fillColor2.value = generateSecondaryColor(fillColor.value, defaultFillColor());
    }
    if (remembered === SOLID_GRADIENT_TYPE) {
        colorIndex.value = 0;
    }
    const active = activeFillColor();
    if (active !== null) {
        syncSlidersFromHex(active);
    }
}

/**
 * 矢量工具切换：不可用工具忽略（工具条禁用态不会触发，防御键盘误触）。
 *
 * @param id - 目标工具 id。
 */
const selectVectorTool = (id: VectorToolId): void => {
    const tool = vectorToolOf(id);
    if (tool === null || !tool.isAvailable()) {
        return;
    }
    // 矢量吸管是颜色面板的临时态：切工具即取消（对齐位图 selectTool 的 hideLoupe 语义）。
    deactivateVectorEyedropper();
    vectorToolId.value = id;
    if (id === 'fill') {
        adoptFillModeGradientType();
    }
    if (id === 'reshape') {
        // 工具实例是无状态单例：切回变形时把子模式镜像对齐实例当前值。
        reshapeMode.value = reshapeTool.getMode();
    }
    // 线工具把面板切到轮廓目标：滑杆同步到当前激活色块。
    const active = activePanelColor();
    if (active !== null) {
        syncSlidersFromHex(active);
    }
    renderVector();
};

/**
 * 变形子模式切换：点当前子模式回到默认整件拖动（FILL）。
 *
 * @param mode - 目标子模式。
 */
const toggleReshapeMode = (mode: ReshapeMode): void => {
    const next = reshapeMode.value === mode ? RESHAPE_MODES.FILL : mode;
    reshapeTool.setMode(next);
    reshapeMode.value = next;
    renderVector();
};

/**
 * 矢量画布中心标记拖动落定：同步本会话中心并上报父组件（与位图同名事件同口径）。
 *
 * @param x - 画板坐标 X（VectorCanvas 已限位取整）。
 * @param y - 画板坐标 Y。
 */
const handleVectorRotationCenter = (x: number, y: number): void => {
    vectorCenter.value = {x, y};
    vectorCenterDragged.value = true;
    emit('set-rotation-center', x, y);
};

/**
 * 图层顺序操作（前置/后置/上移/下移；语义对拍 master helper/order.js）。
 *
 * @param action - 目标操作。
 */
const applyOrder = (action: OrderAction): void => {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return;
    }
    let moved = false;
    if (action === 'front') {
        moved = bringToFront(doc, vectorSelection);
    } else if (action === 'back') {
        moved = sendToBack(doc, vectorSelection);
    } else if (action === 'forward') {
        moved = bringForward(doc, vectorSelection);
    } else {
        moved = sendBackward(doc, vectorSelection);
    }
    if (!moved) {
        return;
    }
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    scheduleApply();
};

/**
 * 「更多」菜单的图层操作：执行顺序调整并收起菜单。
 *
 * @param action - 目标操作。
 */
const applyOrderFromMenu = (action: OrderAction): void => {
    moreMenuOpen.value = false;
    applyOrder(action);
};

/**
 * 删除选中的矢量图元（头部删除钮 / Delete 键共用；selection-ops 的删除语义）。
 */
const deleteVectorSelection = (): void => {
    const doc = vectorDoc.value;
    if (doc === null || !deleteSelectionItems(doc, vectorSelection)) {
        return;
    }
    vectorSelection.clear();
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
};

/**
 * 组合选中图元（官方 group.js 语义：`<g>` 插到首项层序位置、组保持选中）。
 */
const groupSelectedItems = (): void => {
    const doc = vectorDoc.value;
    if (doc === null || !groupSelection(doc, vectorSelection)) {
        return;
    }
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
};

/**
 * 拆散选中的组合（组 transform 下放进子元素、子元素重登记 id 并保持选中）。
 */
const ungroupSelectedItems = (): void => {
    const doc = vectorDoc.value;
    if (doc === null || ungroupSelection(doc, vectorSelection).length === 0) {
        return;
    }
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
};

/**
 * 复制选中图元到矢量剪贴板（内存克隆；只刷新粘贴钮可用性，不改文档）。
 */
const copyVectorItems = (): void => {
    const doc = vectorDoc.value;
    if (doc === null || !copyVectorSelection(doc, vectorSelection)) {
        return;
    }
    refreshVectorFlags();
};

/**
 * 粘贴矢量剪贴板（偏移克隆、新项整体保持选中并走一次撤销与提交）。
 */
const pasteVectorItems = (): void => {
    const doc = vectorDoc.value;
    if (doc === null || !canPasteSelection()) {
        return;
    }
    const ids = pasteSelection(doc);
    if (ids.length === 0) {
        return;
    }
    vectorSelection.replace(ids);
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
};

/**
 * 翻转选中的矢量图元（selection-ops：以选中整体 bbox 中心为轴镜像）。
 *
 * @param vertical - True 垂直翻转，false 水平翻转。
 */
const flipVectorSelection = (vertical: boolean): void => {
    const doc = vectorDoc.value;
    if (doc === null) {
        return;
    }
    const flipped = flipSelection(doc, vectorSelection, vertical ? 'vertical' : 'horizontal');
    if (!flipped) {
        return;
    }
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
};

/**
 * 图元的叶级绘制元素列表（组合下钻到绘制叶子；容器 `<g>` 不直写颜色让无色子元素继承）。
 *
 * @param item - 顶层图元。
 * @returns 可写 fill/stroke 的元素数组。
 */
function colorableLeavesOf(item: Element): Element[] {
    const leaves: Element[] = [];
    for (const node of [item, ...item.querySelectorAll('*')]) {
        if (COLORABLE_TAGS.has(node.localName ?? '')) {
            leaves.push(node);
        }
    }
    return leaves;
}

/**
 * 面板当前激活色块序号（纯色恒为主色）。
 *
 * @returns 0 主色 / 1 次色。
 */
function activeColorIndex(): 0 | 1 {
    return panelGradientType.value === SOLID_GRADIENT_TYPE ? 0 : colorIndex.value;
}

/**
 * 轮廓当前激活色块序号（按轮廓自身渐变类型判断，避免受填充目标影响）。
 *
 * @returns 0 主色 / 1 次色。
 */
function activeStrokeColorIndex(): 0 | 1 {
    return strokeGradientType.value === SOLID_GRADIENT_TYPE ? 0 : colorIndex.value;
}

/**
 * 面板当前激活色块的颜色（纯色恒为主色；按当前目标填充/轮廓取值）。
 *
 * @returns 颜色；null 为透明。
 */
function activePanelColor(): string | null {
    return activeColorIndex() === 1 ? panelColor2.value : panelColor1.value;
}

/**
 * 填充当前激活色块的颜色（填充专用路径：选中集回读/类型切换后的滑杆同步）。
 *
 * @returns 颜色；null 为透明。
 */
function activeFillColor(): string | null {
    const index = fillGradientType.value === SOLID_GRADIENT_TYPE ? 0 : colorIndex.value;
    return index === 1 ? fillColor2.value : fillColor.value;
}

/**
 * 默认填充色（master DEFAULT_COLOR 的令牌来源；次色生成与黑白兜底用）。
 *
 * @returns 令牌色；非浏览器环境为空串转 null。
 */
function defaultFillColor(): string | null {
    return readTokenColor('--t-paint-fill-default') || null;
}

/**
 * 色块/头部填充按钮的背景串：纯色原样，渐变换成对应方向的 CSS 渐变。
 *
 * @param type - 渐变类型。
 * @param color1 - 主色。
 * @param color2 - 次色。
 * @param mixed - 两色是否多值（白底，由调用方叠混色图标）。
 * @returns CSS background 值。
 */
function gradientPreviewBackground(
    type: GradientType,
    color1: string | null,
    color2: string | null,
    mixed: boolean
): string {
    if (mixed) {
        return WHITE_SWATCH_BACKGROUND;
    }
    const first = color1 ?? WHITE_SWATCH_BACKGROUND;
    const second = color2 ?? WHITE_SWATCH_BACKGROUND;
    if (type === 'horizontal') {
        return `linear-gradient(to right, ${first}, ${second})`;
    }
    if (type === 'vertical') {
        return `linear-gradient(${first}, ${second})`;
    }
    if (type === 'radial') {
        return `radial-gradient(${first}, ${second})`;
    }
    return first;
}

/**
 * 面板大色块背景（透明/多值用白底）。
 *
 * @param color - 色块颜色。
 * @returns CSS background 值。
 */
function swatchBackground(color: string | null): string {
    return color ?? WHITE_SWATCH_BACKGROUND;
}

/**
 * 从选中集回读填充状态（master `getColorsFromSelection` 的填充部分）： 逐叶级图元读渐变，颜色/类型不一致按 MIXED 规则合并；油漆桶保持工具色不回读。
 */
function syncFillStateFromSelection(): void {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return;
    }
    if (vectorToolId.value === 'fill') {
        // 油漆桶保持「工具当前色」，不被点击目标反写（master fill 模式清选中同义）。
        return;
    }
    const states: ElementGradientState[] = [];
    for (const id of vectorSelection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        for (const leaf of colorableLeavesOf(item)) {
            states.push(readGradientState(leaf));
        }
    }
    if (states.length === 0) {
        return;
    }
    const merged = mergeGradientStates(states);
    fillGradientType.value = merged.type;
    if (merged.color1 === GRADIENT_MIXED || merged.color2 === GRADIENT_MIXED) {
        fillMixed.value = true;
        return;
    }
    fillMixed.value = false;
    fillColor.value = merged.color1;
    fillColor2.value = merged.color2;
    const active = activeFillColor();
    if (active !== null) {
        syncSlidersFromHex(active);
    }
}

/**
 * 把填充色写进选中集（纯色走 solid，渐变态只改当前激活 stop）；一次动作入一步撤销。
 *
 * @param hex - 颜色；null 表示透明。
 * @param mergeKey - 可选撤销合并键（滑杆连续拖动合并为一步）。
 * @returns 是否有实际改动。
 */
function applyFillColorToVectorSelection(hex: string | null, mergeKey?: string): boolean {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return false;
    }
    const type = fillGradientType.value;
    const index = fillGradientType.value === SOLID_GRADIENT_TYPE ? 0 : colorIndex.value;
    let changed = false;
    for (const id of vectorSelection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        for (const leaf of colorableLeavesOf(item)) {
            if (type === SOLID_GRADIENT_TYPE) {
                changed =
                    applyGradientToElement(leaf, {
                        type: SOLID_GRADIENT_TYPE,
                        color1: hex,
                        color2: null
                    }) || changed;
            } else {
                changed = applyGradientColorToElement(leaf, index, hex) || changed;
            }
        }
    }
    if (!changed) {
        return false;
    }
    vectorUndo.push(doc.snapshotContent(), mergeKey);
    refreshVectorFlags();
    renderVector();
    scheduleApply();
    return true;
}

/**
 * 把渐变类型写进选中集（master `applyGradientTypeToSelection` 的批量入口）。
 *
 * @param type - 目标渐变类型。
 * @returns 是否有实际改动。
 */
function applyFillGradientTypeToVectorSelection(type: GradientType): boolean {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return false;
    }
    const fallback = defaultFillColor();
    let changed = false;
    for (const id of vectorSelection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        for (const leaf of colorableLeavesOf(item)) {
            changed = applyGradientTypeToElement(leaf, type, fallback) || changed;
        }
    }
    if (!changed) {
        return false;
    }
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
    return true;
}

/**
 * 交换选中集里各图元已有 2-stop 渐变的两色（master `swapColorsInSelection`）。
 *
 * @returns 是否有实际改动。
 */
function swapFillGradientInVectorSelection(): boolean {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return false;
    }
    let changed = false;
    for (const id of vectorSelection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        for (const leaf of colorableLeavesOf(item)) {
            changed = swapGradientColorsInElement(leaf) || changed;
        }
    }
    if (!changed) {
        return false;
    }
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
    return true;
}

/**
 * 单个叶级图元的轮廓读回（0 宽描边按 master 语义回落：主色透明、类型 solid、次色保留）。
 *
 * @param leaf - 叶级绘制元素。
 * @returns 轮廓读回状态。
 */
function readStrokeStateOf(leaf: Element): ElementGradientState {
    const state = readGradientState(leaf, undefined, 'stroke');
    const rawWidth = leaf.getAttribute('stroke-width');
    const width = rawWidth === null ? 1 : Number(rawWidth);
    if (!Number.isFinite(width) || width > 0) {
        return state;
    }
    return {type: 'solid', color1: null, color2: state.color2, vertical: false};
}

/**
 * 从选中集回读轮廓状态（master `getColorsFromSelection` 的轮廓部分）： 逐叶级图元读 stroke 渐变，颜色/类型不一致按 MIXED 规则合并；0 宽描边回落
 * solid。
 */
function syncStrokeStateFromSelection(): void {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return;
    }
    if (vectorToolId.value === 'fill') {
        // 油漆桶保持「工具当前色」，不被点击目标反写。
        return;
    }
    const states: ElementGradientState[] = [];
    for (const id of vectorSelection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        for (const leaf of colorableLeavesOf(item)) {
            states.push(readStrokeStateOf(leaf));
        }
    }
    if (states.length === 0) {
        return;
    }
    const merged = mergeGradientStates(states);
    strokeGradientType.value = merged.type;
    if (merged.color1 === GRADIENT_MIXED || merged.color2 === GRADIENT_MIXED) {
        strokeMixed.value = true;
        return;
    }
    strokeMixed.value = false;
    strokeColor.value = merged.color1;
    strokeColor2.value = merged.color2;
    if (effectiveColorTarget.value === 'stroke') {
        const active = activePanelColor();
        if (active !== null) {
            syncSlidersFromHex(active);
        }
    }
}

/**
 * 把轮廓色写进选中集（纯色走 solid，渐变态只改当前激活 stop）；一次动作入一步撤销。
 *
 * @param hex - 颜色；null 表示无描边/透明。
 * @param mergeKey - 可选撤销合并键（滑杆连续拖动合并为一步）。
 * @returns 是否有实际改动。
 */
function applyStrokeColorToVectorSelection(hex: string | null, mergeKey?: string): boolean {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return false;
    }
    const type = strokeGradientType.value;
    const index = activeStrokeColorIndex();
    let changed = false;
    for (const id of vectorSelection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        for (const leaf of colorableLeavesOf(item)) {
            if (type === SOLID_GRADIENT_TYPE) {
                changed =
                    applyGradientToElement(
                        leaf,
                        {type: SOLID_GRADIENT_TYPE, color1: hex, color2: null},
                        'stroke'
                    ) || changed;
            } else {
                changed = applyGradientColorToElement(leaf, index, hex, 'stroke') || changed;
            }
        }
    }
    if (!changed) {
        return false;
    }
    vectorUndo.push(doc.snapshotContent(), mergeKey);
    refreshVectorFlags();
    renderVector();
    scheduleApply();
    return true;
}

/**
 * 把轮廓渐变类型写进选中集（master `applyGradientTypeToSelection(..., true)`）。
 *
 * @param type - 目标渐变类型。
 * @returns 是否有实际改动。
 */
function applyStrokeGradientTypeToVectorSelection(type: GradientType): boolean {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return false;
    }
    const fallback = defaultFillColor();
    let changed = false;
    for (const id of vectorSelection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        for (const leaf of colorableLeavesOf(item)) {
            changed =
                applyGradientTypeToElement(leaf, type, fallback, {
                    paint: 'stroke',
                    minSize: strokeWidth.value
                }) || changed;
        }
    }
    if (!changed) {
        return false;
    }
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
    return true;
}

/**
 * 交换选中集里各图元轮廓渐变的两色（master `swapColorsInSelection(..., true)`）。
 *
 * @returns 是否有实际改动。
 */
function swapStrokeGradientInVectorSelection(): boolean {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return false;
    }
    let changed = false;
    for (const id of vectorSelection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        for (const leaf of colorableLeavesOf(item)) {
            changed = swapGradientColorsInElement(leaf, 'stroke') || changed;
        }
    }
    if (!changed) {
        return false;
    }
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
    return true;
}

/**
 * 面板类型按钮：显式选择渐变类型（写入记忆、应用选中集或生成面板次色）。
 *
 * @param type - 目标类型。
 */
function handleGradientTypeChange(type: GradientType): void {
    if (effectiveColorTarget.value === 'stroke') {
        handleStrokeGradientTypeChange(type);
        return;
    }
    const previous = fillGradientType.value;
    // 用户显式选择同时刷新「最后一次选择的类型」记忆（master fill-mode-gradient-type）。
    fillModeGradientType.value = type;
    fillMixed.value = false;
    if (vectorSelection.isEmpty) {
        fillGradientType.value = type;
        if (type === SOLID_GRADIENT_TYPE) {
            colorIndex.value = 0;
            if (fillColor.value !== null) {
                syncSlidersFromHex(fillColor.value);
            }
            return;
        }
        if (previous === SOLID_GRADIENT_TYPE) {
            // solid → 渐变且无选中集：生成次色并切到次色块。
            fillColor2.value = generateSecondaryColor(fillColor.value, defaultFillColor());
            colorIndex.value = 1;
            if (fillColor2.value !== null) {
                syncSlidersFromHex(fillColor2.value);
            }
        }
        return;
    }
    applyFillGradientTypeToVectorSelection(type);
    fillGradientType.value = type;
    // 回读图元真实状态（solid 图元会被补出次色；不受支持的渐变保持原类型）。
    syncFillStateFromSelection();
    if (type === SOLID_GRADIENT_TYPE) {
        colorIndex.value = 0;
    } else if (previous === SOLID_GRADIENT_TYPE) {
        colorIndex.value = 1;
    }
    const active = activeFillColor();
    if (active !== null) {
        syncSlidersFromHex(active);
    }
}

/**
 * 轮廓类型按钮：0 宽描边先补到 1（master addingStroke，避免渐变不可见），再应用类型。
 *
 * @param type - 目标轮廓渐变类型。
 */
function handleStrokeGradientTypeChange(type: GradientType): void {
    const previous = strokeGradientType.value;
    if (strokeWidth.value <= 0) {
        // master applyGradientTypeToSelection：0 宽描边上显式加渐变会把描边补到 1。
        strokeWidth.value = 1;
        if (!vectorSelection.isEmpty) {
            applyStrokeWidthToVectorSelection(1);
        }
    }
    strokeMixed.value = false;
    if (vectorSelection.isEmpty) {
        strokeGradientType.value = type;
        if (type === SOLID_GRADIENT_TYPE) {
            colorIndex.value = 0;
            if (strokeColor.value !== null) {
                syncSlidersFromHex(strokeColor.value);
            }
            return;
        }
        if (previous === SOLID_GRADIENT_TYPE && strokeColor2.value === null) {
            strokeColor2.value = generateSecondaryColor(strokeColor.value, defaultFillColor());
            colorIndex.value = 1;
            if (strokeColor2.value !== null) {
                syncSlidersFromHex(strokeColor2.value);
            }
        }
        return;
    }
    applyStrokeGradientTypeToVectorSelection(type);
    strokeGradientType.value = type;
    syncStrokeStateFromSelection();
    if (type === SOLID_GRADIENT_TYPE) {
        colorIndex.value = 0;
    } else if (previous === SOLID_GRADIENT_TYPE) {
        colorIndex.value = 1;
    }
    const active = activePanelColor();
    if (active !== null) {
        syncSlidersFromHex(active);
    }
}

/**
 * 面板大色块切换激活色块。
 *
 * @param index - 0 主色 / 1 次色。
 */
function handleGradientColorIndex(index: 0 | 1): void {
    colorIndex.value = index;
    const active = activePanelColor();
    if (active !== null) {
        syncSlidersFromHex(active);
    }
}

/**
 * Swap 按钮：有选中集改图元两色，无选中集交换面板两色（master color-indicator 口径）。 线工具/轮廓目标下作用于 stroke。
 */
function handleGradientSwap(): void {
    const target = effectiveColorTarget.value;
    if (mode.value === 'vector' && !vectorSelection.isEmpty) {
        if (target === 'stroke') {
            if (swapStrokeGradientInVectorSelection()) {
                syncStrokeStateFromSelection();
            }
        } else if (swapFillGradientInVectorSelection()) {
            syncFillStateFromSelection();
        }
        return;
    }
    if (target === 'stroke') {
        const first = strokeColor.value;
        strokeColor.value = strokeColor2.value;
        strokeColor2.value = first;
        const active = activePanelColor();
        if (active !== null) {
            syncSlidersFromHex(active);
        }
        return;
    }
    const first = fillColor.value;
    const second = fillColor2.value;
    fillColor.value = second;
    fillColor2.value = first;
    const active = activePanelColor();
    if (active !== null) {
        syncSlidersFromHex(active);
    }
}

/**
 * 把描边宽度写进选中图元（master applyStrokeWidthToSelection 口径：叶子直写 stroke-width）。
 *
 * @param width - 目标宽度（限位 0..100）。
 * @returns 是否有实际改动。
 */
function applyStrokeWidthToVectorSelection(width: number): boolean {
    const doc = vectorDoc.value;
    if (doc === null || vectorSelection.isEmpty) {
        return false;
    }
    const value = String(Math.max(0, Math.min(VECTOR_STROKE_WIDTH_MAX, Math.round(width))));
    let changed = false;
    for (const id of vectorSelection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        for (const leaf of colorableLeavesOf(item)) {
            if (leaf.getAttribute('stroke-width') !== value) {
                leaf.setAttribute('stroke-width', value);
                changed = true;
            }
        }
    }
    if (!changed) {
        return false;
    }
    vectorUndo.push(doc.snapshotContent());
    refreshVectorFlags();
    renderVector();
    scheduleApply();
    return true;
}

/**
 * 导出画板 PNG 并交给宿主（覆盖原素材或追加新造型）；矢量模式导出 SVG 文本。
 */
const exportAndEmit = async (): Promise<void> => {
    if (mode.value === 'vector') {
        exportVectorAndEmit();
        return;
    }
    const canvas = baseCanvas.value;
    if (canvas === null || props.writeAsset === undefined) {
        return;
    }
    commitFloatingToPlayer();
    renderPaint();
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (blob === null) {
        status.value = t('paint.status.exportPngFailed');
        return;
    }
    emit('apply', {
        bytes: await blob.arrayBuffer(),
        overwrite: source.kind === 'png',
        md5ext: source.kind === 'png' ? source.md5ext : undefined
    });
};

/**
 * 矢量导出：exportDocument 产 SVG 文本与旋转中心，走 apply 的 vector 分支 （覆盖原 SVG 造型，same-md5ext 原地覆盖由父组件接线）。
 */
const exportVectorAndEmit = (): void => {
    const doc = vectorDoc.value;
    if (doc === null || props.writeAsset === undefined) {
        return;
    }
    const exported = exportDocument(doc);
    // 拖动过中心标记时按拖动点折算素材中心（画板点 − 内容 bbox 原点）； 未拖动保持 exportDocument 的 bbox 中心（官方 exportSVG 口径）。
    let centerX = exported.rotationCenterX;
    let centerY = exported.rotationCenterY;
    if (vectorCenterDragged.value) {
        const box = doc.contentBBox();
        if (box !== null && !bboxIsEmpty(box)) {
            centerX = vectorCenter.value.x - box.minX;
            centerY = vectorCenter.value.y - box.minY;
        }
    }
    emit('apply', {
        bytes: new ArrayBuffer(0),
        overwrite: source.kind === 'vector',
        md5ext: source.kind === 'vector' ? source.md5ext : undefined,
        format: 'vector',
        svg: exported.svgString,
        rotationCenterX: centerX,
        rotationCenterY: centerY,
        name: source.kind === 'vector' ? undefined : nameDraft.value.trim() || undefined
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
    commitFloatingToPlayer();
    if (applyTimer === null) {
        return;
    }
    window.clearTimeout(applyTimer);
    applyTimer = null;
    await exportAndEmit();
};

/**
 * 作废待应用的导出（转换前调用：转换载荷自身携带全部内容，不能让旧格式定时器再发一次）。
 */
const cancelPendingApply = (): void => {
    if (applyTimer !== null) {
        window.clearTimeout(applyTimer);
        applyTimer = null;
    }
};

/**
 * 请求位图↔矢量转换（左下角转换钮）：打开品牌确认弹层（master 无此弹层，任务书要求防误触）。
 */
const requestConvert = (): void => {
    if (converting.value) {
        return;
    }
    convertTarget.value = mode.value === 'vector' ? 'bitmap' : 'vector';
};

/**
 * 确认弹层取消。
 */
const cancelConvert = (): void => {
    convertTarget.value = null;
};

/**
 * 确认弹层确认：执行转换（异步栅格化 → emit replace 载荷 → 本地切模式重导入）。 EditorView 的 replace 分支落库后，当前条目素材键变化会触发 md5ext
 * watcher 按新格式重导会话。
 */
const confirmConvert = async (): Promise<void> => {
    const target = convertTarget.value;
    convertTarget.value = null;
    if (target === null || target === mode.value || converting.value) {
        return;
    }
    // 转换即换会话：矢量吸管的栅格快照按新文档作废。
    deactivateVectorEyedropper();
    converting.value = true;
    status.value = '';
    try {
        if (target === 'bitmap') {
            await convertToBitmapSession();
        } else {
            await convertToVectorSession();
        }
    } catch (cause) {
        status.value = t('paint.status.convertFailed', {
            message: cause instanceof Error ? cause.message : String(cause)
        });
    } finally {
        converting.value = false;
    }
};

/**
 * 矢量→位图：2x 栅格化当前文档（内容裁剪口径同 master exportSVG），emit replace 载荷， 并把本地会话切到位图（撤销栈清空、画板按栅格重导入）。
 */
const convertToBitmapSession = async (): Promise<void> => {
    const doc = vectorDoc.value;
    const player = props.getPlayer();
    if (doc === null || player === null) {
        return;
    }
    cancelPendingApply();
    vectorSelection.clear();
    // exportDocument 产物：内容裁剪到 origin、旋转中心为素材像素；2x 栅格化即官方 bitmapResolution 2 位图。
    const exported = exportDocument(doc);
    const box = doc.contentBBox();
    const empty = box === null || bboxIsEmpty(box);
    // 空画板特判：exportDocument 返回整块 480x360、中心 (0,0)（画板中心语义）。
    const [contentWidth, contentHeight] = empty
        ? [CONVERT_ARTBOARD_WIDTH, CONVERT_ARTBOARD_HEIGHT]
        : bboxSize(box);
    const originX = empty ? 0 : CONVERT_ARTBOARD_WIDTH / 2 - exported.rotationCenterX;
    const originY = empty ? 0 : CONVERT_ARTBOARD_HEIGHT / 2 - exported.rotationCenterY;
    const image = await rasterizeSvgToCanvas(
        exported.svgString,
        Math.ceil(contentWidth * BITMAP_RASTER_SCALE),
        Math.ceil(contentHeight * BITMAP_RASTER_SCALE)
    );
    if (image === null) {
        status.value = t('paint.status.rasterizeFailed');
        return;
    }
    const bytes = await canvasToPngBytes(image);
    if (bytes === null) {
        status.value = t('paint.status.exportPngFailed');
        return;
    }
    emit(
        'apply',
        buildBitmapConvertPayload({
            bytes,
            rotationCenterX: exported.rotationCenterX,
            rotationCenterY: exported.rotationCenterY
        })
    );
    // 本地切位图：画板引擎按 480x360 逻辑分辨率工作，把 2x 栅格按原位缩放贴入。
    const local = document.createElement('canvas');
    local.width = CANVAS_WIDTH;
    local.height = CANVAS_HEIGHT;
    const localContext = local.getContext('2d');
    if (localContext === null) {
        return;
    }
    localContext.drawImage(image, originX, originY, contentWidth, contentHeight);
    player.paintNew(CANVAS_WIDTH, CANVAS_HEIGHT);
    player.paintLoad(localContext.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT).data);
    // 换格式会话：撤销栈与来源重置（EditorView replace 落库后由 md5ext watcher 按素材权威重导）。
    mode.value = 'bitmap';
    vectorDoc.value = null;
    vectorSelection.clear();
    clearClipboard();
    vectorUndo.clear();
    engine.resetSession();
    resetBrushGradientMask();
    source = {kind: 'derived'};
    syncFromEngine();
    refreshVectorFlags();
    renderPaint();
    drawOverlay();
};

/**
 * 位图→矢量：把位图包成覆盖画板的 SVG（master convertToVector 的包图形态，不做描摹）， emit replace 载荷，并把本地会话切到矢量（撤销栈清空、包图重导入）。
 * 空白位图按 master getTrimmedRaster 的空语义转成空文档（不插图元）。
 */
const convertToVectorSession = async (): Promise<void> => {
    const canvas = baseCanvas.value;
    if (canvas === null) {
        return;
    }
    cancelPendingApply();
    commitFloatingToPlayer();
    renderPaint();
    const hasInk = canvasHasInk(canvas);
    let svg = buildEmptyVectorSvg();
    if (hasInk) {
        const bytes = await canvasToPngBytes(canvas);
        if (bytes === null) {
            status.value = t('paint.status.exportPngFailed');
            return;
        }
        svg = wrapBitmapAsSvg(
            encodeBytesToBase64(bytes),
            CONVERT_ARTBOARD_WIDTH,
            CONVERT_ARTBOARD_HEIGHT
        );
    }
    emit(
        'apply',
        buildVectorConvertPayload({
            svg,
            rotationCenterX: rotationCenter.value.x,
            rotationCenterY: rotationCenter.value.y
        })
    );
    // 本地切矢量：包图按位图中心对位导入（重导入后逐像素与原位图重合）；空白直接空文档。
    const doc = createVectorDocument();
    if (hasInk) {
        parseSvgIntoDocument(
            doc,
            svg,
            rotationCenter.value.x,
            rotationCenter.value.y,
            VECTOR_BITMAP_RESOLUTION
        );
    }
    vectorUndo.clear();
    vectorSelection.clear();
    vectorUndo.push(doc.snapshotContent());
    replaceVectorDoc(doc);
    mode.value = 'vector';
    vectorCenter.value = {x: CONVERT_ARTBOARD_WIDTH / 2, y: CONVERT_ARTBOARD_HEIGHT / 2};
    vectorCenterDragged.value = false;
    clearClipboard();
    source = {kind: 'derived'};
    vectorRedoAvailable.value = vectorUndo.canRedo;
    syncFromEngine();
    refreshVectorFlags();
};

/**
 * 画布是否含非透明像素（空白判定：全透明即无墨迹）。
 *
 * @param canvas - 位图画布。
 * @returns 有墨迹为真。
 */
function canvasHasInk(canvas: HTMLCanvasElement): boolean {
    const context = canvas.getContext('2d');
    if (context === null) {
        return false;
    }
    const {data} = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let index = 3; index < data.length; index += 4) {
        if ((data[index] ?? 0) !== 0) {
            return true;
        }
    }
    return false;
}

/**
 * 初始化一次画板会话：按当前造型回填（SVG 走矢量非破坏加载，PNG 走位图）。
 */
const initSession = async (): Promise<void> => {
    const token = ++initToken;
    await flushApply();
    if (token !== initToken) {
        return;
    }
    // 换造型/换格式重开会话：矢量吸管的栅格快照已过期，一律复位。
    deactivateVectorEyedropper();
    const costume = props.costumes[props.currentIndex];
    if (costume !== undefined && isVectorCostume(costume)) {
        // 矢量会话不依赖 Rust 画板：SVG 原文直接进文档模型（非破坏加载）。
        initVectorSession(costume, token);
        return;
    }
    // 位图会话：退出矢量模式并释放文档引用（矢量→位图造型切换时复位）。
    mode.value = 'bitmap';
    vectorDoc.value = null;
    vectorSelection.clear();
    clearClipboard();
    const player = props.getPlayer();
    if (player === null) {
        status.value = t('paint.status.runtimeNotReady');
        return;
    }
    player.paintNew(CANVAS_WIDTH, CANVAS_HEIGHT);
    engine.resetSession();
    resetBrushGradientMask();
    status.value = '';
    textEdit.value = null;
    source = {kind: 'derived'};
    syncFromEngine();
    if (costume === undefined) {
        renderPaint();
        drawOverlay();
        return;
    }
    nameDraft.value = costume.name;
    try {
        const bytes = await props.assets.get(costume.md5ext);
        if (token !== initToken) {
            return;
        }
        if (costume.md5ext.toLowerCase().endsWith('.png')) {
            await loadPngIntoPaint(player, bytes);
            source = {kind: 'png', md5ext: costume.md5ext};
        } else {
            await loadPngIntoPaint(player, bytes);
            source = {kind: 'png', md5ext: costume.md5ext};
        }
    } catch (cause) {
        status.value = t('paint.status.restoreCostumeFailed', {
            message: cause instanceof Error ? cause.message : String(cause)
        });
    }
    if (token !== initToken) {
        return;
    }
    renderPaint();
    drawOverlay();
};

/**
 * 当前造型是否进矢量模式：dataFormat === 'svg' 优先，扩展名兜底。
 *
 * @param costume - 造型条目。
 * @returns 矢量造型为真。
 */
const isVectorCostume = (costume: CostumeEntry): boolean =>
    costume.dataFormat === 'svg' || costume.md5ext.toLowerCase().endsWith('.svg');

/**
 * 初始化矢量会话：载入 SVG 文本、清撤销栈与选中集（切造型清栈对齐官方 paper-canvas.jsx:138-145 clearUndo）。
 *
 * @param costume - 当前造型条目。
 * @param token - 会话令牌（异步竞态保护）。
 */
const initVectorSession = async (costume: CostumeEntry, token: number): Promise<void> => {
    status.value = '';
    textEdit.value = null;
    source = {kind: 'vector', md5ext: costume.md5ext};
    nameDraft.value = costume.name;
    vectorUndo.clear();
    vectorSelection.clear();
    colorTarget.value = 'fill';
    // 切造型清剪贴板（selection-ops 的模块级状态；官方切 costume 亦不跨保留）。
    clearClipboard();
    vectorCenter.value = {x: DOCUMENT_WIDTH / 2, y: DOCUMENT_HEIGHT / 2};
    vectorCenterDragged.value = false;
    const doc = createVectorDocument();
    try {
        const bytes = await props.assets.get(costume.md5ext);
        if (token !== initToken) {
            return;
        }
        const svgText = new TextDecoder().decode(bytes);
        // rotationCenter 缺省按素材固有尺寸一半兜底（渲染端 project-skins 同款）。
        const fallback = svgIntrinsicCenter(svgText);
        parseSvgIntoDocument(
            doc,
            svgText,
            costume.rotationCenterX ?? fallback.x,
            costume.rotationCenterY ?? fallback.y,
            costume.bitmapResolution ?? 1
        );
        // 载入完成即记初始基线快照（栈含当前态；官方 paper-canvas 加载后 performSnapshot）。
        vectorUndo.push(doc.snapshotContent());
    } catch (cause) {
        status.value = t('paint.status.loadVectorFailed', {
            message: cause instanceof Error ? cause.message : String(cause)
        });
    }
    if (token !== initToken) {
        return;
    }
    replaceVectorDoc(doc);
    mode.value = 'vector';
    vectorRedoAvailable.value = vectorUndo.canRedo;
    refreshVectorFlags();
};

/**
 * 替换矢量会话文档：VectorCanvas 的 doc watch 会先按 mountedDoc 摘掉旧 root 再挂新文档， 换造型不会残留旧 SVG（P3b 已修，无需再强制重挂组件）。
 *
 * @param doc - 新文档。
 */
function replaceVectorDoc(doc: VectorDocument): void {
    vectorDoc.value = doc;
}

/**
 * 解析 SVG 素材的固有尺寸中心（width/height 属性优先，viewBox 兜底）。 仅用于 rotationCenter 缺省：与渲染端「固有尺寸/2」同口径。
 *
 * @param svgText - SVG 文本。
 * @returns 中心 [x, y]；解析失败返回画板中心。
 */
const svgIntrinsicCenter = (svgText: string): PaintPoint => {
    try {
        const parsed = new DOMParser().parseFromString(svgText, 'text/xml');
        const root = parsed.documentElement;
        const width = Number(root.getAttribute('width'));
        const height = Number(root.getAttribute('height'));
        if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
            return {x: width / 2, y: height / 2};
        }
        const parts = root.getAttribute('viewBox')?.match(/\S+/g) ?? null;
        const vx = parts === null ? NaN : Number(parts[2]);
        const vy = parts === null ? NaN : Number(parts[3]);
        if (Number.isFinite(vx) && Number.isFinite(vy)) {
            return {x: vx / 2, y: vy / 2};
        }
    } catch {
        // 解析失败走画板中心兜底。
    }
    return {x: CANVAS_WIDTH / 2, y: CANVAS_HEIGHT / 2};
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
            image.addEventListener('error', () =>
                reject(new Error(t('paint.status.costumeImageLoadFailed')))
            );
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
 * 提交文本：Canvas 2D fillText 按所选字体栅格化到位图后写回画板。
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
    context.font = `${TEXT_FONT_SIZE}px ${activeFont.value.family}`;
    context.fillStyle = fillColor.value ?? readTokenColor('--t-text-primary');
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
        setFillColor(`#${value.toString(16).padStart(6, '0')}`);
    }
    hideLoupe();
    engine.finishEyedropper();
    syncFromEngine();
};

/**
 * 0xRRGGBBAA → #rrggbb；alpha 为 0 时返回 null（吸管放大镜不画透明色环）。
 *
 * @param rgba - Rust 画板像素值。
 * @returns 十六进制颜色或 null。
 */
function rgbaToHexString(rgba: number): string | null {
    if ((rgba & 0xff) === 0) {
        return null;
    }
    return `#${(rgba >>> 8).toString(16).padStart(6, '0')}`;
}

/**
 * 隐藏吸管放大镜（移出画布、取色完成、切工具时调用）。
 */
function hideLoupe(): void {
    loupeVisible.value = false;
}

/**
 * 更新吸管放大镜（位图模式）：源用位图画布，颜色查 Rust 画板像素。
 *
 * @param point - 画板坐标。
 */
function updateLoupe(point: PaintPoint): void {
    const canvas = baseCanvas.value;
    if (canvas === null) {
        return;
    }
    const player = props.getPlayer();
    drawLoupeAt(canvas, point, (sampleX, sampleY) =>
        rgbaToHexString(player?.paintPixel(sampleX, sampleY) ?? 0)
    );
}

/**
 * 更新吸管放大镜：按指针位置放大取样源对应区域，并在中心框/外圈显示当前像素色 （master loupe.jsx 的 3 倍放大 + 中心取样框 + 颜色环）。
 * 位图与矢量吸管共用（源不同：位图画布 / 整板栅格离屏画布）。
 *
 * @param source - 取样源画布（画板像素坐标 1:1）。
 * @param point - 画板坐标。
 * @param sampleColor - 像素 → 十六进制颜色；透明/越界为 null。
 */
function drawLoupeAt(
    source: HTMLCanvasElement,
    point: PaintPoint,
    sampleColor: (sampleX: number, sampleY: number) => string | null
): void {
    const loupe = loupeCanvas.value;
    if (loupe === null) {
        return;
    }
    if (point.x < 0 || point.y < 0 || point.x >= source.width || point.y >= source.height) {
        hideLoupe();
        return;
    }
    const diameter = LOUPE_RADIUS * 2 * LOUPE_SCALE;
    const sourceSize = LOUPE_RADIUS * 2;
    loupeVisible.value = true;
    loupePosition.value = {
        x: point.x * zoom.value - diameter / 2,
        y: point.y * zoom.value - diameter / 2
    };
    if (loupe.width !== diameter || loupe.height !== diameter) {
        loupe.width = diameter;
        loupe.height = diameter;
    }
    const context = loupe.getContext('2d');
    if (context === null) {
        return;
    }
    const sampleX = Math.floor(point.x);
    const sampleY = Math.floor(point.y);
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, diameter, diameter);
    context.drawImage(
        source,
        sampleX - LOUPE_RADIUS,
        sampleY - LOUPE_RADIUS,
        sourceSize,
        sourceSize,
        0,
        0,
        diameter,
        diameter
    );
    const color = sampleColor(sampleX, sampleY);
    const center = diameter / 2;
    const boxSize = 5;
    // 中心取样框：黑描边 + 当前像素填充（master 同款 5px 方框）。
    context.lineWidth = 1;
    context.strokeStyle = readTokenColor('--t-ui-black');
    context.fillStyle = color ?? 'transparent';
    context.fillRect(center - boxSize / 2, center - boxSize / 2, boxSize, boxSize);
    context.strokeRect(center - boxSize / 2, center - boxSize / 2, boxSize, boxSize);
    // 外圈颜色环：环宽 15，与 master colorRingWidth 一致（透明像素不画）。
    if (color !== null) {
        context.strokeStyle = color;
        context.lineWidth = 15;
        context.beginPath();
        context.arc(center, center, center, 0, Math.PI * 2);
        context.stroke();
    }
}

/**
 * 激活矢量吸管：整板栅格化当前文档（480×360，画板坐标与像素一比一）供取样与放大镜。 栅格化失败保持未激活并给出状态提示；位图模式走引擎吸管，不经此路径。
 */
const activateVectorEyedropper = async (): Promise<void> => {
    const doc = vectorDoc.value;
    if (doc === null || mode.value !== 'vector') {
        return;
    }
    const raster = await rasterizeSvgToCanvas(
        exportArtboardDocument(doc),
        DOCUMENT_WIDTH,
        DOCUMENT_HEIGHT
    );
    if (raster === null) {
        status.value = t('paint.status.rasterizeFailed');
        return;
    }
    const context = raster.getContext('2d');
    if (context === null) {
        status.value = t('paint.status.rasterizeFailed');
        return;
    }
    vectorEyedropperRaster = raster;
    vectorEyedropperData = context.getImageData(0, 0, DOCUMENT_WIDTH, DOCUMENT_HEIGHT);
    vectorEyedropper.value = true;
};

/**
 * 关闭矢量吸管：清栅格快照与放大镜（取色完成/切工具/换造型时调用）。
 */
function deactivateVectorEyedropper(): void {
    vectorEyedropper.value = false;
    vectorEyedropperRaster = null;
    vectorEyedropperData = null;
    hideLoupe();
}

/**
 * 矢量吸管取色：按颜色面板当前目标回填（填充/轮廓），透明像素不改色。
 *
 * @param point - 画板坐标。
 */
function pickVectorColor(point: PaintPoint): void {
    const data = vectorEyedropperData;
    if (data === null) {
        return;
    }
    const hex = sampleHexAt(data.data, DOCUMENT_WIDTH, DOCUMENT_HEIGHT, point.x, point.y);
    if (hex !== null) {
        // setFillColor 按 colorTarget 分发填充/轮廓，并同步 HSV 滑杆与选中图元。
        setFillColor(hex);
    }
    deactivateVectorEyedropper();
}

/**
 * 指针事件 → 矢量画板坐标（栈外框尺寸换算，任意缩放下正确）。
 *
 * @param event - 指针事件。
 * @returns 画板坐标；栈未就绪为 null。
 */
const vectorStackPoint = (event: PointerEvent): PaintPoint | null => {
    const stack = canvasStack.value;
    if (stack === null || zoom.value === 0) {
        return null;
    }
    const rect = stack.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
        return null;
    }
    return {
        x: ((event.clientX - rect.left) / rect.width) * DOCUMENT_WIDTH,
        y: ((event.clientY - rect.top) / rect.height) * DOCUMENT_HEIGHT
    };
};

/**
 * 矢量画布按下（捕获阶段）：矢量吸管激活时消费事件并取色，其余放行给工具层。
 *
 * @param event - 指针事件。
 */
const onVectorEyedropperDown = (event: PointerEvent): void => {
    if (!vectorEyedropper.value) {
        return;
    }
    const point = vectorStackPoint(event);
    if (point === null) {
        return;
    }
    event.stopPropagation();
    event.preventDefault();
    pickVectorColor(point);
};

/**
 * 矢量画布悬停（捕获阶段）：矢量吸管激活时显示放大镜，其余放行给工具层。
 *
 * @param event - 指针事件。
 */
const onVectorEyedropperMove = (event: PointerEvent): void => {
    if (!vectorEyedropper.value) {
        return;
    }
    const point = vectorStackPoint(event);
    if (point === null) {
        return;
    }
    event.stopPropagation();
    const raster = vectorEyedropperRaster;
    const data = vectorEyedropperData;
    if (raster === null || data === null) {
        return;
    }
    drawLoupeAt(raster, point, (sampleX, sampleY) =>
        sampleHexAt(data.data, raster.width, raster.height, sampleX, sampleY)
    );
};

/**
 * 复制选区/浮动选区内容到剪贴板（Ctrl/Cmd+C 与选择工具的「复制」共用）。
 */
const copySelection = (): void => {
    const floating = engine.floating;
    if (floating !== null) {
        engine.copySelectionToClipboard(floating.pixels, floating.width, floating.height);
        return;
    }
    const selection = selectionRect.value;
    const player = props.getPlayer();
    if (selection === null || player === null) {
        return;
    }
    const base = player.paintPixels();
    if (base === null) {
        return;
    }
    engine.copySelectionToClipboard(
        sliceRegionPixels(base.data, selection),
        selection.width,
        selection.height
    );
    // 刷新粘贴按钮禁用态（剪贴板是模块状态，需手动镜像）。
    clipboardEmpty.value = isPaintClipboardEmpty();
};

/**
 * 粘贴剪贴板为浮动选区（可拖动，落定才写回底图）。
 */
const pasteClipboard = (): void => {
    commitFloatingToPlayer();
    if (!engine.pasteFromClipboard(CANVAS_WIDTH, CANVAS_HEIGHT)) {
        return;
    }
    syncFromEngine();
    drawOverlay();
};

/**
 * 删除选区：浮动选区直接丢弃（底图已提前擦除），普通选区原地清除。
 */
const deleteSelection = (): void => {
    const player = props.getPlayer();
    if (engine.floating !== null) {
        engine.discardFloating();
        syncFromEngine();
        finishStroke();
        return;
    }
    const selection = selectionRect.value;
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
 * 翻转目标：浮动选区翻浮块，普通选区翻选区内容，无选区翻整张画布（PM-K14）。
 *
 * @param vertical - True 垂直翻转，false 水平翻转。
 */
const flipImage = (vertical: boolean): void => {
    const player = props.getPlayer();
    if (player === null) {
        return;
    }
    const floating = engine.floating;
    if (floating !== null) {
        // 浮块仍在拖拽层：直接镜像像素，保持浮动状态。
        const flipped = flipPixels(floating.pixels, floating.width, floating.height, vertical);
        engine.floating = {...floating, pixels: flipped};
        drawOverlay();
        return;
    }
    const bounds = selectionRect.value;
    if (bounds !== null && bounds.width > 0 && bounds.height > 0) {
        // 选区翻转：取出 → 内存镜像 → 原位回贴。
        const base = player.paintPixels();
        if (base === null) {
            return;
        }
        const flipped = flipPixels(
            sliceRegionPixels(base.data, bounds),
            bounds.width,
            bounds.height,
            vertical
        );
        const patch = document.createElement('canvas');
        patch.width = bounds.width;
        patch.height = bounds.height;
        const patchContext = patch.getContext('2d');
        if (patchContext === null) {
            return;
        }
        patchContext.putImageData(new ImageData(flipped, bounds.width, bounds.height), 0, 0);
        withPaintCanvas(player, context => {
            context.clearRect(bounds.x, bounds.y, bounds.width, bounds.height);
            context.drawImage(patch, bounds.x, bounds.y);
        });
        finishStroke();
        return;
    }
    // 整张翻转：临时画布镜像后整体写回（paintLoad 记撤销快照）。
    withPaintCanvas(player, context => {
        context.save();
        if (vertical) {
            context.translate(0, CANVAS_HEIGHT);
            context.scale(1, -1);
        } else {
            context.translate(CANVAS_WIDTH, 0);
            context.scale(-1, 1);
        }
        context.drawImage(context.canvas, 0, 0);
        context.restore();
    });
    finishStroke();
};

/**
 * 内存中镜像一块 RGBA 像素（水平/垂直）。
 *
 * @param pixels - 源像素。
 * @param width - 像素块宽。
 * @param height - 像素块高。
 * @param vertical - True 垂直镜像。
 * @returns 镜像后的像素副本。
 */
const flipPixels = (
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
    vertical: boolean
): Uint8ClampedArray<ArrayBuffer> => {
    const flipped = new Uint8ClampedArray(pixels.length);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const sourceX = vertical ? x : width - 1 - x;
            const sourceY = vertical ? height - 1 - y : y;
            const from = (sourceY * width + sourceX) * 4;
            const to = (y * width + x) * 4;
            for (let channel = 0; channel < 4; channel += 1) {
                flipped[to + channel] = pixels[from + channel] ?? 0;
            }
        }
    }
    return flipped;
};

/**
 * 卡片菜单：复制。
 */
const menuDuplicate = (): void => {
    const index = cardMenu.value?.index;
    cardMenu.value = null;
    if (index !== undefined) {
        emit('duplicate-costume', index);
    }
};

/**
 * 卡片菜单：导出。
 */
const menuExport = (): void => {
    const index = cardMenu.value?.index;
    cardMenu.value = null;
    if (index !== undefined) {
        void exportCostume(index);
    }
};

/**
 * 卡片菜单：删除（确认气泡由 EditorView 弹出，无删除钮矩形时回退查卡片矩形）。
 */
const menuDelete = (): void => {
    const index = cardMenu.value?.index;
    cardMenu.value = null;
    if (index !== undefined) {
        requestDelete(index);
    }
};

/**
 * 工具条点击：先落定浮动选区与文本，再切工具。
 *
 * @param tool - 目标工具。
 */
const selectTool = (tool: PaintTool): void => {
    if (textEdit.value !== null) {
        commitText();
    }
    commitFloatingToPlayer();
    resetBrushGradientMask();
    if (tool !== 'eyedropper') {
        hideLoupe();
    }
    engine.setTool(tool);
    if (tool === 'fill') {
        // 位图油漆桶同样采用「最后一次显式选择的渐变类型」记忆（master bit-fill-mode）。
        adoptFillModeGradientType();
    }
    syncFromEngine();
    drawOverlay();
};

/**
 * 颜色面板吸管钮（PM-K07）：位图走引擎吸管工具；矢量走整板栅格取色的临时态。
 */
const handleEyedropperClick = (): void => {
    if (mode.value === 'vector') {
        // 重复点击已激活的吸管 = 取消（位图再点工具钮即切走，同款对称语义）。
        if (vectorEyedropper.value) {
            deactivateVectorEyedropper();
            return;
        }
        void activateVectorEyedropper();
        return;
    }
    selectTool('eyedropper');
};

/**
 * 设置颜色面板目标色的取值入口：位图恒为填充色；矢量按当前目标分发到填充/轮廓， 渐变态写入当前激活色块；并把 HSV 滑杆同步到新颜色。 线工具下填充区映射到轮廓。
 *
 * @param hex - 目标颜色。
 */
const setFillColor = (hex: string): void => {
    if (mode.value === 'vector' && effectiveColorTarget.value === 'stroke') {
        setStrokeColor(hex);
        return;
    }
    fillMixed.value = false;
    if (activeColorIndex() === 1) {
        fillColor2.value = hex;
    } else {
        fillColor.value = hex;
    }
    syncSlidersFromHex(hex);
    if (mode.value === 'vector') {
        applyFillColorToVectorSelection(hex);
    }
};

/**
 * 设置矢量轮廓色（渐变态写入当前激活色块；null = 无描边）。 有选中集时同步改写图元描边。
 *
 * @param hex - 目标颜色；null 表示无描边。
 */
const setStrokeColor = (hex: string | null): void => {
    strokeMixed.value = false;
    if (strokeGradientType.value !== SOLID_GRADIENT_TYPE) {
        if (activeStrokeColorIndex() === 1) {
            strokeColor2.value = hex;
        } else {
            strokeColor.value = hex;
        }
    } else {
        strokeColor.value = hex;
    }
    if (mode.value === 'vector') {
        applyStrokeColorToVectorSelection(hex);
    }
    if (hex !== null) {
        syncSlidersFromHex(hex);
    }
};

/**
 * 把 HSV 滑杆同步到指定颜色（填充/轮廓共用）。
 *
 * @param hex - 目标颜色。
 */
const syncSlidersFromHex = (hex: string): void => {
    const hsv = hexToHsv(hex);
    if (hsv !== null) {
        hue.value = hsv.hue;
        saturation.value = hsv.saturation;
        brightness.value = hsv.brightness;
    }
};

/**
 * 颜色滑杆变化：按官方 hsvToHex 重算当前目标色（位图=填充；矢量=填充/轮廓）， 渐变态只写当前激活色块；矢量有选中集时同步改写图元颜色。
 */
const syncColorFromSliders = (): void => {
    const hex = hsvToHex(hue.value, saturation.value, brightness.value);
    const mergeKey = colorDragMergeKey ?? undefined;
    if (mode.value === 'vector' && effectiveColorTarget.value === 'stroke') {
        strokeMixed.value = false;
        if (strokeGradientType.value !== SOLID_GRADIENT_TYPE) {
            if (activeStrokeColorIndex() === 1) {
                strokeColor2.value = hex;
            } else {
                strokeColor.value = hex;
            }
        } else {
            strokeColor.value = hex;
        }
        applyStrokeColorToVectorSelection(hex, mergeKey);
        return;
    }
    fillMixed.value = false;
    if (activeColorIndex() === 1) {
        fillColor2.value = hex;
    } else {
        fillColor.value = hex;
    }
    if (mode.value === 'vector') {
        applyFillColorToVectorSelection(hex, mergeKey);
    }
};

/**
 * 颜色滑杆开始拖拽：生成本次拖拽专用的撤销合并键（连续 input 合并为一步）。
 */
function startColorSliderDrag(): void {
    colorDragSequence += 1;
    colorDragMergeKey = `vector-color-drag-${colorDragSequence}`;
}

/**
 * 颜色滑杆结束拖拽：清除合并键（下一次拖拽重新生成）。
 */
function endColorSliderDrag(): void {
    colorDragMergeKey = null;
}

/**
 * 面板数值输入（0..100 限位）后重算颜色。
 *
 * @param raw - 输入值。
 */
const clampChannel = (raw: number): number => Math.min(100, Math.max(0, Math.round(raw)));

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
    if (engine.tool === 'select' && engine.floating !== null) {
        const bounds = engine.activeBounds();
        if (bounds === null || !pointInBounds(point, bounds)) {
            // 点在浮块外：先落定，再开始新选区会话。
            commitFloatingToPlayer();
        }
    }
    const kind = engine.beginDrag(point);
    if (kind === 'none') {
        if (engine.tool === 'fill') {
            applyFillAt(player, point);
            finishStroke();
        } else if (engine.tool === 'eyedropper') {
            pickColor(point);
        } else if (engine.tool === 'text') {
            // 阻止这次按下的默认聚焦：否则点击引发的焦点迁移会立刻
            // 抢走新输入框的焦点（blur 即提交，文本框一闪而没）。
            event.preventDefault();
            textEdit.value = {x: point.x, y: point.y, value: ''};
            void nextTick(() => textInput.value?.focus());
        }
        return;
    }
    // 画笔/橡皮按下即落点；形状工具抬起才落笔（无变动不打撤销快照）。
    if (kind === 'draw' && (engine.tool === 'brush' || engine.tool === 'eraser')) {
        if (engine.tool === 'brush' && fillGradientType.value !== SOLID_GRADIENT_TYPE) {
            // 渐变画笔：本笔先画进遮罩，松手时按笔触包围盒生成渐变蒙版。
            beginBrushGradientStroke(point);
        } else {
            player.paintMark();
            if (engine.tool === 'brush') {
                player.paintLine(
                    point.x,
                    point.y,
                    point.x,
                    point.y,
                    brushSize.value / 2,
                    paintRgba()
                );
            } else {
                player.paintEraseLine(point.x, point.y, point.x, point.y, eraserSize.value / 2);
            }
            renderPaint();
        }
    }
    drawOverlay();
    const stack = canvasStack.value;
    if (stack !== null) {
        try {
            stack.setPointerCapture(event.pointerId);
        } catch {
            // 合成事件或指针已释放时没有活动指针：捕获失败可安全忽略。
        }
    }
};

/**
 * 点是否在边界内（画板坐标）。
 *
 * @param point - 点。
 * @param bounds - 边界。
 * @returns 是否命中。
 */
const pointInBounds = (point: PaintPoint, bounds: PaintRect): boolean =>
    point.x >= bounds.x &&
    point.x < bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y < bounds.y + bounds.height;

/**
 * 画板拖动。
 *
 * @param event - 指针事件。
 */
const onPointerMove = (event: PointerEvent): void => {
    const player = props.getPlayer();
    const point = canvasPoint(event);
    if (point === null) {
        return;
    }
    // 吸管悬停即显示放大镜（按下才取色）；其余工具走原有拖拽语义。
    if (engine.tool === 'eyedropper') {
        updateLoupe(point);
        return;
    }
    if (player === null || engine.dragKind === 'none') {
        return;
    }
    if (engine.dragKind === 'draw') {
        if (engine.tool === 'brush' || engine.tool === 'eraser') {
            const last = engine.dragTo;
            if (engine.tool === 'brush' && brushGradientMask !== null) {
                // 渐变画笔：只累积遮罩，底图不落笔。
                extendBrushGradientStroke(last, point);
                engine.updateDrag(point);
                drawOverlay();
                return;
            }
            if (engine.tool === 'brush') {
                player.paintLine(
                    last.x,
                    last.y,
                    point.x,
                    point.y,
                    brushSize.value / 2,
                    paintRgba()
                );
            } else {
                player.paintEraseLine(last.x, last.y, point.x, point.y, eraserSize.value / 2);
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
        if (step !== null && (step.x !== 0 || step.y !== 0)) {
            if (engine.floating === null) {
                // 第一像素真正移动时才抬起：取像素 → 打撤销快照 → 擦除原位。
                const bounds = selectionRect.value;
                if (bounds === null) {
                    return;
                }
                const base = player.paintPixels();
                if (base === null) {
                    return;
                }
                player.paintMark();
                player.paintEraseRegion(bounds.x, bounds.y, bounds.width, bounds.height);
                engine.liftSelection(
                    sliceRegionPixels(base.data, bounds),
                    bounds.width,
                    bounds.height
                );
                renderPaint();
            }
            engine.moveFloating(step);
            selectionRect.value = engine.currentSelection();
        }
        drawOverlay();
        return;
    }
    engine.updateDrag(point);
    drawOverlay();
};

/**
 * 位图选区 → 面板读回：逐像素取不透明颜色，按 master「stroke 当 fill」口径映射； 单一颜色 → 纯色，多色 → MIXED（位图端不保留渐变元数据，无法还原
 * stop/类型）。
 *
 * @param bounds - 选区（画板像素）。
 */
function syncFillStateFromBitmapSelection(bounds: PaintRect): void {
    const pixels = props.getPlayer()?.paintPixels();
    if (pixels === null || pixels === undefined) {
        return;
    }
    const sample = sampleBitmapSelectionColors(
        pixels.data,
        pixels.width,
        pixels.height,
        bounds,
        BITMAP_SAMPLE_COLOR_CAP
    );
    const state = readBitmapColorState(bitmapSelectionItems(sample.colors), 1);
    fillGradientType.value = state.fillGradientType;
    const color1 = state.fillColor;
    const color2 = state.fillColor2;
    if (color1 === GRADIENT_MIXED || color2 === GRADIENT_MIXED) {
        fillMixed.value = true;
        return;
    }
    fillMixed.value = false;
    fillColor.value = color1;
    fillColor2.value = color2;
    colorIndex.value = 0;
    const active = activeFillColor();
    if (active !== null) {
        syncSlidersFromHex(active);
    }
}

/**
 * 画板抬起：形状落笔 / 会话收尾。
 */
const onPointerUp = (): void => {
    const result = engine.endDrag();
    if (result === null) {
        return;
    }
    const player = props.getPlayer();
    if (engine.tool === 'brush' && brushGradientMask !== null && result.kind === 'draw') {
        // 渐变画笔：即使只是点一下也要落一个圆点（遮罩非空即有待落笔内容）。
        if (player !== null) {
            commitBrushGradientStroke(player);
        } else {
            resetBrushGradientMask();
        }
        finishStroke();
        drawOverlay();
        return;
    }
    if (result.kind === 'draw' && result.changed) {
        if (player !== null && SHAPE_TOOLS.includes(engine.tool as ShapeTool)) {
            const from = result.from;
            const to = result.to;
            const gradient = fillGradientType.value !== SOLID_GRADIENT_TYPE;
            if (engine.tool === 'line') {
                // 线段走 Rust 线条（粗细=画笔粗细，官方 bit-line 同源）。
                player.paintMark();
                player.paintLine(from.x, from.y, to.x, to.y, brushSize.value / 2, paintRgba());
            } else if (engine.tool === 'rect' && fillShapes.value) {
                if (gradient) {
                    applyBitmapShapeGradient(player, 'rect', from, to);
                } else {
                    player.paintMark();
                    player.paintRect(
                        Math.min(from.x, to.x),
                        Math.min(from.y, to.y),
                        Math.abs(to.x - from.x),
                        Math.abs(to.y - from.y),
                        paintRgba()
                    );
                }
            } else if (engine.tool === 'ellipse' && fillShapes.value) {
                if (gradient) {
                    applyBitmapShapeGradient(player, 'ellipse', from, to);
                } else {
                    player.paintMark();
                    player.paintEllipse(
                        (from.x + to.x) / 2,
                        (from.y + to.y) / 2,
                        Math.abs(to.x - from.x) / 2,
                        Math.abs(to.y - from.y) / 2,
                        paintRgba()
                    );
                }
            } else if (gradient) {
                // 轮廓形状的渐变：形状描边进遮罩后按包围盒蒙版。
                applyBitmapShapeGradient(
                    player,
                    engine.tool === 'rect' ? 'rect' : 'ellipse',
                    from,
                    to
                );
            } else {
                // 轮廓形状：临时画布描边写回（与覆盖层预览同一套 2D 光栅化）。
                withPaintCanvas(player, context => {
                    context.strokeStyle = fillColor.value ?? '';
                    context.lineWidth = brushSize.value;
                    context.lineCap = 'round';
                    if (engine.tool === 'rect') {
                        context.strokeRect(
                            Math.min(from.x, to.x) + brushSize.value / 2,
                            Math.min(from.y, to.y) + brushSize.value / 2,
                            Math.max(1, Math.abs(to.x - from.x) - brushSize.value),
                            Math.max(1, Math.abs(to.y - from.y) - brushSize.value)
                        );
                    } else {
                        context.beginPath();
                        context.ellipse(
                            (from.x + to.x) / 2,
                            (from.y + to.y) / 2,
                            Math.max(1, Math.abs(to.x - from.x) / 2 - brushSize.value / 2),
                            Math.max(1, Math.abs(to.y - from.y) / 2 - brushSize.value / 2),
                            0,
                            0,
                            Math.PI * 2
                        );
                        context.stroke();
                    }
                });
            }
            finishStroke();
        } else {
            finishStroke();
        }
    } else {
        syncFromEngine();
        drawOverlay();
    }
    if (result.kind === 'marquee' && result.rect !== null) {
        // 位图选区读回面板（位图端无渐变元数据：单色可读，多色 MIXED）。
        syncFillStateFromBitmapSelection(result.rect);
    }
    drawOverlay();
};

/**
 * 中心标记按下：开始拖动旋转中心。
 *
 * @param event - 指针事件。
 */
const onCenterPointerDown = (event: PointerEvent): void => {
    const marker = event.currentTarget as HTMLElement;
    try {
        marker.setPointerCapture(event.pointerId);
    } catch {
        // 合成事件或指针已释放时没有活动指针：捕获失败可安全忽略。
    }
    event.stopPropagation();
    event.preventDefault();
    centerDragging.value = true;
};

/**
 * 中心标记拖动：更新旋转中心（画板坐标限位在画布内）。
 *
 * @param event - 指针事件。
 */
const onCenterPointerMove = (event: PointerEvent): void => {
    if (!centerDragging.value) {
        return;
    }
    const point = canvasPoint(event);
    if (point === null) {
        return;
    }
    rotationCenter.value = {
        x: Math.min(CANVAS_WIDTH, Math.max(0, Math.round(point.x))),
        y: Math.min(CANVAS_HEIGHT, Math.max(0, Math.round(point.y)))
    };
};

/**
 * 中心标记抬起：结束拖拽并上报（保存链路由父组件接线）。
 */
const onCenterPointerUp = (): void => {
    if (!centerDragging.value) {
        return;
    }
    centerDragging.value = false;
    emit('set-rotation-center', rotationCenter.value.x, rotationCenter.value.y);
};

/**
 * 画板键盘：矢量模式走选中集语义（Esc 清选择、Delete 删图元、Ctrl+Z 撤销）； 位图保持浮动选区语义。
 *
 * @param event - 键盘事件。
 */
const onPaintKey = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    const inInput =
        target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
    if (mode.value === 'vector') {
        onVectorKey(event, inInput);
        return;
    }
    if (event.key === 'Escape') {
        if (textEdit.value !== null) {
            textEdit.value = null;
            event.preventDefault();
            event.stopPropagation();
        } else if (!inInput && (engine.floating !== null || selectionRect.value !== null)) {
            // Esc 落定浮动选区（对齐官方：取消选择即提交）。
            commitFloatingToPlayer();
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
        if (engine.floating !== null || selectionRect.value !== null) {
            event.preventDefault();
            deleteSelection();
        }
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
        if (engine.floating !== null || selectionRect.value !== null) {
            event.preventDefault();
            event.stopPropagation();
            copySelection();
        }
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
        if (!clipboardEmpty.value) {
            event.preventDefault();
            event.stopPropagation();
            pasteClipboard();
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
 * 矢量模式键盘：Esc 清选中、Delete 删选中图元、Ctrl/Cmd+Z 撤销/重做。
 *
 * @param event - 键盘事件。
 * @param inInput - 焦点是否在输入框内（输入框按键不归画布）。
 */
const onVectorKey = (event: KeyboardEvent, inInput: boolean): void => {
    if (event.key === 'Escape' && !inInput) {
        vectorSelection.clear();
        refreshVectorFlags();
        renderVector();
        event.preventDefault();
        event.stopPropagation();
        return;
    }
    if (inInput) {
        return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
        if (!vectorSelection.isEmpty) {
            event.preventDefault();
            deleteVectorSelection();
        }
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
        if (!vectorSelection.isEmpty) {
            event.preventDefault();
            event.stopPropagation();
            copyVectorItems();
        }
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
        if (canPasteSelection()) {
            event.preventDefault();
            event.stopPropagation();
            pasteVectorItems();
        }
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) {
            redoVector();
        } else {
            undoVector();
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
 * 请求删除：确认气泡由 EditorView 锚删除钮弹出（仅一条时不可删）。
 *
 * @param index - 目标下标。
 * @param origin - 删除钮视口矩形（菜单路径缺省）。
 */
const requestDelete = (index: number, origin?: AnchorRect): void => {
    if (props.costumes.length <= 1) {
        return;
    }
    emit('delete-costume', index, origin);
};

/**
 * 打开卡片菜单（右键 / 触屏长按）。
 *
 * @param index - 卡片下标。
 * @param x - 屏幕 X。
 * @param y - 屏幕 Y。
 */
const openCardMenu = (index: number, x: number, y: number): void => {
    cardMenu.value = {index, x, y};
};

/**
 * 导出造型（下载原始素材字节）。
 *
 * @param index - 造型下标。
 */
const exportCostume = async (index: number): Promise<void> => {
    const costume = props.costumes[index];
    if (costume === undefined) {
        return;
    }
    try {
        const bytes = await props.assets.get(costume.md5ext);
        const extension = costume.md5ext.split('.').pop() ?? costume.dataFormat;
        const blob = new Blob([bytes], {type: mimeOf(costume.md5ext)});
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${costume.name}.${extension}`;
        anchor.click();
        URL.revokeObjectURL(url);
    } catch (cause) {
        status.value = t('paint.status.exportFailed', {
            message: cause instanceof Error ? cause.message : String(cause)
        });
    }
};

/**
 * 处理上传造型文件（PNG/SVG；与作品库导入同思路，系统 picker 是 M6 的事）。
 *
 * @param event - 文件输入变更。
 */
const handleUploadFile = async (event: Event): Promise<void> => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) {
        return;
    }
    await flushApply();
    status.value = '';
    try {
        const bytes = await file.arrayBuffer();
        const isSvg = file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml';
        const png = await normalizeToPng(bytes, isSvg);
        if (png === null) {
            status.value = t('paint.status.unsupportedFile');
            return;
        }
        // 上传命名取文件名去扩展名（官方 handleUpload 行为；接线任务消费 name 字段）。
        emit('apply', {bytes: png, overwrite: false, name: stripExtension(file.name)});
    } catch (cause) {
        status.value = t('paint.status.uploadFailed', {
            message: cause instanceof Error ? cause.message : String(cause)
        });
    }
};

/**
 * 随机添加一个官方库造型（位图分支：栅格化为 480x360 PNG 追加）。
 */
const addRandomCostume = async (): Promise<void> => {
    await flushApply();
    status.value = '';
    try {
        const library = await loadMediaLibrary();
        const list = props.isStage ? library.backdrops : library.costumes;
        const item = list[Math.floor(Math.random() * list.length)];
        if (item === undefined) {
            status.value = t('paint.status.libraryEmpty');
            return;
        }
        const bytes = await loadLibraryAsset(item.md5ext);
        const png = await normalizeToPng(bytes, item.dataFormat === 'svg');
        if (png === null) {
            status.value = t('paint.status.randomRasterizeFailed');
            return;
        }
        // 随机/库素材命名取素材名（官方库导入行为）。
        emit('apply', {bytes: png, overwrite: false, name: item.name});
    } catch (cause) {
        status.value = t('paint.status.randomLoadFailed', {
            message: cause instanceof Error ? cause.message : String(cause)
        });
    }
};

/**
 * 添加空白造型/背景（「绘制」入口：官方空造型为可编辑空白画布）。
 */
const addBlankCostume = async (): Promise<void> => {
    await flushApply();
    status.value = '';
    const temp = document.createElement('canvas');
    temp.width = CANVAS_WIDTH;
    temp.height = CANVAS_HEIGHT;
    const blob = await new Promise<Blob | null>(resolve => temp.toBlob(resolve, 'image/png'));
    if (blob === null) {
        status.value = t('paint.status.createBlankFailed');
        return;
    }
    emit('apply', {bytes: await blob.arrayBuffer(), overwrite: false});
};

/**
 * 去掉文件名扩展名（上传命名的官方口径）。
 *
 * @param fileName - 完整文件名。
 * @returns 去扩展名后的名字。
 */
const stripExtension = (fileName: string): string => fileName.replace(/\.[^.]+$/, '');

/**
 * 把 PNG/SVG 字节栅格化成 480x360 居中 PNG（追加造型的统一入工程格式）。
 *
 * SVG 用运行时栅格化（与画板回填同一条链路）；PNG 直接按比例居中。
 *
 * @param bytes - 原始字节。
 * @param isSvg - 是否 SVG。
 * @returns PNG 字节；失败为 null。
 */
const normalizeToPng = async (bytes: ArrayBuffer, isSvg: boolean): Promise<ArrayBuffer | null> => {
    const player = props.getPlayer();
    const temp = document.createElement('canvas');
    temp.width = CANVAS_WIDTH;
    temp.height = CANVAS_HEIGHT;
    const context = temp.getContext('2d');
    if (context === null) {
        return null;
    }
    if (isSvg && player !== null) {
        const raster = player.rasterizeSvg(new Uint8Array(bytes), CANVAS_WIDTH, CANVAS_HEIGHT);
        if (raster === null || raster === undefined) {
            return null;
        }
        context.putImageData(
            new ImageData(new Uint8ClampedArray(raster.data), CANVAS_WIDTH, CANVAS_HEIGHT),
            0,
            0
        );
    } else {
        const blob = new Blob([bytes], {type: isSvg ? 'image/svg+xml' : 'image/png'});
        const url = URL.createObjectURL(blob);
        try {
            const image = new Image();
            await new Promise<void>((resolve, reject) => {
                image.addEventListener('load', () => resolve());
                image.addEventListener('error', () =>
                    reject(new Error(t('paint.status.imageParseFailed')))
                );
                image.src = url;
            });
            const ratio = Math.min(
                CANVAS_WIDTH / image.naturalWidth,
                CANVAS_HEIGHT / image.naturalHeight,
                1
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
        } finally {
            URL.revokeObjectURL(url);
        }
    }
    const blob = await new Promise<Blob | null>(resolve => temp.toBlob(resolve, 'image/png'));
    return blob === null ? null : await blob.arrayBuffer();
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

/**
 * 文档指针按下：关闭颜色面板 / 字体与添加菜单 / 卡片菜单（点在面板内除外）。
 *
 * @param event - 指针事件。
 */
const onDocumentPointerDown = (event: PointerEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target !== null && target.closest('.paint-color-popover, .paint-color-button') !== null) {
        return;
    }
    colorPanelOpen.value = false;
    fontMenuOpen.value = false;
    // 「更多」菜单只在点击自己内部时保持展开；点其他空白处即收起。
    if (target === null || target.closest('.paint-more-dropdown') === null) {
        moreMenuOpen.value = false;
    }
    if (target !== null && target.closest('.scratch-context-menu') !== null) {
        return;
    }
    cardMenu.value = null;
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
    () => [props.currentIndex, props.costumes] as const,
    () => {
        const costume = props.costumes[props.currentIndex];
        nameDraft.value = costume?.name ?? '';
    }
);

watch(
    () => props.costumes[props.currentIndex]?.md5ext,
    (next, previous) => {
        // 位图↔矢量转换的 replace 落库（EditorView 换 md5ext）后按新 dataFormat 重导会话：
        // currentCostume 不变，currentIndex watcher 不会触发，只能靠素材键感知。
        if (next !== undefined && previous !== undefined && next !== previous) {
            void initSession();
        }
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

watch(strokeWidth, value => {
    // 矢量模式有选中集时，粗细输入同步改写图元 stroke-width（master applyStrokeWidthToSelection）。
    if (mode.value === 'vector') {
        applyStrokeWidthToVectorSelection(value);
    }
});

onMounted(() => {
    void refreshThumbs();
    void initSession();
    // 选中集任何变化（工具点选/框选/Esc/undo/图层钮）都刷新头部钮可用性，
    // 并按 master setSelectedItems 语义回读填充渐变状态（颜色/类型/次色）。
    unsubscribeSelectionChange = vectorSelection.onChange(() => {
        refreshVectorFlags();
        if (mode.value === 'vector') {
            syncFillStateFromSelection();
            syncStrokeStateFromSelection();
        }
    });
    if (typeof ResizeObserver !== 'undefined') {
        // 面板/窗口尺寸变化只重新居中（layoutStack），不重置缩放：
        // 放大出现滚动条本身就会改变 stage 的 content box，若在这里 fit
        // 会把用户刚点出来的缩放立刻打回适配值（反馈回路）。
        stageObserver = new ResizeObserver(() => {
            layoutStack();
        });
        if (stageBox.value !== null) {
            stageObserver.observe(stageBox.value);
        }
    }
    fitCanvas();
    document.addEventListener('pointerdown', onDocumentPointerDown);
});

onBeforeUnmount(() => {
    void flushApply();
    unsubscribeSelectionChange?.();
    unsubscribeSelectionChange = null;
    stageObserver?.disconnect();
    stageObserver = null;
    document.removeEventListener('pointerdown', onDocumentPointerDown);
    for (const url of thumbUrls) {
        URL.revokeObjectURL(url);
    }
    thumbUrls = [];
});
</script>

<template>
    <section class="paint-editor-root">
        <AssetSelector
            class="paint-list"
            :kind="props.isStage ? 'backdrop' : 'costume'"
            :entries="selectorEntries"
            :selected-index="currentIndex"
            :add-button-icon="addMainIcon"
            :add-button-title="t(assetAddKey)"
            :add-items="selectorAddItems"
            @select="onRowClick"
            @delete="requestDelete"
            @context="openCardMenu"
            @reorder="handleSelectorReorder"
            @add="handleSelectorAdd"
        />
        <input
            ref="fileInput"
            class="paint-file-input"
            type="file"
            accept="image/png,image/svg+xml"
            @change="handleUploadFile"
        />
        <div class="paint-editor-container">
            <div class="paint-editor-top">
                <div class="paint-header-row">
                    <label class="paint-header__label">{{ assetLabel }}</label>
                    <input
                        v-model="nameDraft"
                        class="paint-name-input"
                        type="text"
                        :aria-label="t('paint.nameAria', {label: assetLabel})"
                        @change="emit('rename-costume', currentIndex, nameDraft)"
                    />
                    <div
                        class="paint-button-group"
                        role="group"
                        :aria-label="t('paint.aria.undoRedo')"
                    >
                        <button
                            type="button"
                            class="paint-group-button"
                            :title="t('paint.actions.undo')"
                            :aria-label="t('paint.actions.undo')"
                            @click="mode === 'vector' ? undoVector() : undoPaint()"
                        >
                            <img
                                class="paint-group-button__icon"
                                :src="iconUrl('undo.svg')"
                                alt=""
                            />
                        </button>
                        <button
                            type="button"
                            class="paint-group-button"
                            :title="t('paint.actions.redo')"
                            :aria-label="t('paint.actions.redo')"
                            :disabled="mode === 'vector' ? !vectorRedoAvailable : !redoAvailable"
                            @click="mode === 'vector' ? redoVector() : redoPaint()"
                        >
                            <img
                                class="paint-group-button__icon"
                                :src="iconUrl('redo.svg')"
                                alt=""
                            />
                        </button>
                    </div>
                    <template v-if="mode === 'vector'">
                        <div class="paint-header__extras">
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.group')"
                                :aria-label="t('paint.actions.group')"
                                :disabled="!canGroupFlag"
                                @click="groupSelectedItems"
                            >
                                <img :src="vectorIconUrl('vector-group.svg')" alt="" />
                                <span>{{ t('paint.actions.group') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.ungroup')"
                                :aria-label="t('paint.actions.ungroup')"
                                :disabled="!canUngroupFlag"
                                @click="ungroupSelectedItems"
                            >
                                <img :src="vectorIconUrl('vector-ungroup.svg')" alt="" />
                                <span>{{ t('paint.actions.ungroup') }}</span>
                            </button>
                        </div>
                        <!-- 前移/后移始终平铺（master fixed-tools 的虚线分隔组） -->
                        <div class="paint-header__extras">
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.forward')"
                                :aria-label="t('paint.actions.forward')"
                                :disabled="!canBringForwardFlag"
                                @click="applyOrder('forward')"
                            >
                                <img :src="vectorIconUrl('vector-send-forward.svg')" alt="" />
                                <span>{{ t('paint.actions.forward') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.backward')"
                                :aria-label="t('paint.actions.backward')"
                                :disabled="!canSendBackwardFlag"
                                @click="applyOrder('backward')"
                            >
                                <img :src="vectorIconUrl('vector-send-backward.svg')" alt="" />
                                <span>{{ t('paint.actions.backward') }}</span>
                            </button>
                        </div>
                        <!-- 最前/最后：宽屏平铺（master MediaQuery minWidth=1274，此组无虚线分隔） -->
                        <div class="paint-layer-order paint-layer-order--wide">
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.front')"
                                :aria-label="t('paint.actions.front')"
                                :disabled="!canBringForwardFlag"
                                @click="applyOrder('front')"
                            >
                                <img :src="vectorIconUrl('vector-send-front.svg')" alt="" />
                                <span>{{ t('paint.actions.front') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.back')"
                                :aria-label="t('paint.actions.back')"
                                :disabled="!canSendBackwardFlag"
                                @click="applyOrder('back')"
                            >
                                <img :src="vectorIconUrl('vector-send-back.svg')" alt="" />
                                <span>{{ t('paint.actions.back') }}</span>
                            </button>
                        </div>
                        <!-- 最前/最后：窄屏收进「更多」（master MediaQuery maxWidth=1273，菜单仅两项） -->
                        <div class="paint-more-dropdown paint-layer-order--narrow">
                            <button
                                type="button"
                                class="paint-more-dropdown__button"
                                aria-haspopup="menu"
                                :aria-expanded="moreMenuOpen"
                                :title="t('paint.actions.more')"
                                :aria-label="t('paint.actions.more')"
                                @click.stop="moreMenuOpen = !moreMenuOpen"
                            >
                                <span>{{ t('paint.actions.more') }}</span>
                                <span class="paint-more-dropdown__caret">▾</span>
                            </button>
                            <div
                                v-if="moreMenuOpen"
                                class="menu paint-more-dropdown__menu"
                                role="menu"
                                @click.stop
                            >
                                <button
                                    v-for="item in MORE_ORDER_ITEMS"
                                    :key="item.action"
                                    type="button"
                                    class="menu__item"
                                    role="menuitem"
                                    :disabled="!item.can()"
                                    @click="applyOrderFromMenu(item.action)"
                                >
                                    <img
                                        class="menu__icon"
                                        :src="vectorIconUrl(item.icon)"
                                        alt=""
                                    />
                                    <span>{{ t(item.labelKey) }}</span>
                                </button>
                            </div>
                        </div>
                    </template>
                </div>
                <div class="paint-header-row paint-header-row--props">
                    <div class="paint-header__group">
                        <label class="paint-header__label">{{ t('paint.header.fill') }}</label>
                        <button
                            type="button"
                            class="paint-color-button"
                            :aria-label="t('paint.header.fillColor')"
                            :aria-expanded="
                                mode === 'vector'
                                    ? effectiveColorTarget === 'fill' && colorPanelOpen
                                    : colorPanelOpen
                            "
                            @click.stop="openColorPanel('fill')"
                        >
                            <span
                                class="paint-color-button__swatch"
                                :style="{background: fillSwatchBackground}"
                            >
                                <img
                                    v-if="fillSwatchIcon === 'mixed'"
                                    class="paint-color-button__icon"
                                    :src="mixedFillIcon"
                                    :alt="t('paint.colorPicker.mixed')"
                                />
                                <img
                                    v-else-if="fillSwatchIcon === 'noFill'"
                                    class="paint-color-button__icon"
                                    :src="iconUrl('no-fill.svg')"
                                    alt=""
                                />
                            </span>
                            <span class="paint-color-button__caret">▾</span>
                        </button>
                        <template v-if="mode === 'vector'">
                            <label class="paint-header__label paint-header__label--stroke">{{
                                t('paint.header.outline')
                            }}</label>
                            <button
                                type="button"
                                class="paint-color-button"
                                :aria-label="t('paint.header.outlineColor')"
                                :aria-expanded="effectiveColorTarget === 'stroke' && colorPanelOpen"
                                @click.stop="openColorPanel('stroke')"
                            >
                                <span
                                    class="paint-color-button__swatch"
                                    :style="{background: strokeSwatchBackground}"
                                >
                                    <img
                                        v-if="strokeSwatchIcon === 'mixed'"
                                        class="paint-color-button__icon"
                                        :src="mixedFillIcon"
                                        :alt="t('paint.colorPicker.mixed')"
                                    />
                                    <img
                                        v-else-if="strokeSwatchIcon === 'noFill'"
                                        class="paint-color-button__icon"
                                        :src="iconUrl('no-fill.svg')"
                                        alt=""
                                    />
                                </span>
                                <span class="paint-color-button__caret">▾</span>
                            </button>
                            <label class="paint-header__label paint-header__label--stroke">{{
                                t('paint.header.thickness')
                            }}</label>
                            <input
                                v-model.number="strokeWidth"
                                class="paint-size-input"
                                type="number"
                                min="0"
                                :max="VECTOR_STROKE_WIDTH_MAX"
                                :aria-label="t('paint.header.strokeWidth')"
                            />
                        </template>
                    </div>
                    <div v-if="mode === 'vector'" class="paint-mode-tools">
                        <template v-if="vectorToolId === 'select'">
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.copy')"
                                :aria-label="t('paint.actions.copy')"
                                :disabled="!canCopyFlag"
                                @click="copyVectorItems"
                            >
                                <img :src="iconUrl('copy.svg')" alt="" />
                                <span>{{ t('paint.actions.copy') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.paste')"
                                :aria-label="t('paint.actions.paste')"
                                :disabled="!canPasteFlag"
                                @click="pasteVectorItems"
                            >
                                <img :src="iconUrl('paste.svg')" alt="" />
                                <span>{{ t('paint.actions.paste') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.delete')"
                                :aria-label="t('paint.actions.delete')"
                                :disabled="!canDeleteFlag"
                                @click="deleteVectorSelection"
                            >
                                <img :src="iconUrl('delete.svg')" alt="" />
                                <span>{{ t('paint.actions.delete') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.flipHorizontal')"
                                :aria-label="t('paint.actions.flipHorizontal')"
                                :disabled="!canFlipFlag"
                                @click="flipVectorSelection(false)"
                            >
                                <img :src="iconUrl('flip-horizontal.svg')" alt="" />
                                <span>{{ t('paint.actions.flipHorizontal') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.flipVertical')"
                                :aria-label="t('paint.actions.flipVertical')"
                                :disabled="!canFlipFlag"
                                @click="flipVectorSelection(true)"
                            >
                                <img :src="iconUrl('flip-vertical.svg')" alt="" />
                                <span>{{ t('paint.actions.flipVertical') }}</span>
                            </button>
                        </template>
                        <!-- 变形子模式：点/柄/框选；再点当前项回到默认整件拖动（FILL） -->
                        <template v-else-if="vectorToolId === 'reshape'">
                            <button
                                v-for="subMode in RESHAPE_SUB_MODES"
                                :key="subMode.mode"
                                type="button"
                                class="paint-submode-button"
                                :class="{
                                    'paint-submode-button--on': reshapeMode === subMode.mode
                                }"
                                :title="t(subMode.labelKey)"
                                :aria-label="t(subMode.labelKey)"
                                :aria-pressed="reshapeMode === subMode.mode"
                                @click="toggleReshapeMode(subMode.mode)"
                            >
                                {{ t(subMode.labelKey) }}
                            </button>
                        </template>
                    </div>
                    <div v-else class="paint-mode-tools">
                        <template v-if="activeTool === 'brush' || activeTool === 'line'">
                            <img
                                class="paint-mode-tools__icon"
                                :src="iconUrl(activeTool === 'line' ? 'line.svg' : 'brush.svg')"
                                alt=""
                            />
                            <input
                                v-model.number="brushSize"
                                class="paint-size-input"
                                type="number"
                                min="1"
                                max="100"
                                :aria-label="
                                    t(
                                        activeTool === 'line'
                                            ? 'paint.header.thickness'
                                            : 'paint.header.size'
                                    )
                                "
                            />
                        </template>
                        <template v-else-if="activeTool === 'eraser'">
                            <img
                                class="paint-mode-tools__icon"
                                :src="iconUrl('eraser.svg')"
                                alt=""
                            />
                            <input
                                v-model.number="eraserSize"
                                class="paint-size-input"
                                type="number"
                                min="1"
                                max="100"
                                :aria-label="t('paint.header.eraserSize')"
                            />
                        </template>
                        <template v-else-if="activeTool === 'rect' || activeTool === 'ellipse'">
                            <button
                                type="button"
                                class="paint-tool-toggle"
                                :class="{'paint-tool-toggle--on': fillShapes}"
                                :title="t('paint.shapes.filled')"
                                :aria-label="t('paint.shapes.filled')"
                                @click="fillShapes = true"
                            >
                                <img
                                    :src="
                                        iconUrl(
                                            activeTool === 'rect' ? 'rectangle.svg' : 'oval.svg'
                                        )
                                    "
                                    alt=""
                                />
                            </button>
                            <button
                                type="button"
                                class="paint-tool-toggle"
                                :class="{'paint-tool-toggle--on': !fillShapes}"
                                :title="t('paint.shapes.outlined')"
                                :aria-label="t('paint.shapes.outlined')"
                                @click="fillShapes = false"
                            >
                                <img
                                    :src="
                                        iconUrl(
                                            activeTool === 'rect'
                                                ? 'rectangle-outlined.svg'
                                                : 'oval-outlined.svg'
                                        )
                                    "
                                    alt=""
                                />
                            </button>
                            <template v-if="!fillShapes">
                                <label class="paint-mode-tools__label">{{
                                    t('paint.header.thickness')
                                }}</label>
                                <input
                                    v-model.number="brushSize"
                                    class="paint-size-input"
                                    type="number"
                                    min="1"
                                    max="100"
                                    :aria-label="t('paint.header.thickness')"
                                />
                            </template>
                        </template>
                        <template v-else-if="activeTool === 'text'">
                            <div class="paint-font-dropdown">
                                <button
                                    type="button"
                                    class="paint-font-dropdown__button"
                                    :style="{fontFamily: activeFont.family}"
                                    aria-haspopup="menu"
                                    :aria-expanded="fontMenuOpen"
                                    @click.stop="fontMenuOpen = !fontMenuOpen"
                                >
                                    {{ activeFont.label }}
                                </button>
                                <div
                                    v-if="fontMenuOpen"
                                    class="menu paint-font-dropdown__menu"
                                    role="menu"
                                    @click.stop
                                >
                                    <button
                                        v-for="option in PAINT_FONT_OPTIONS"
                                        :key="option.id"
                                        type="button"
                                        class="menu__item"
                                        role="menuitem"
                                        :style="{fontFamily: option.family}"
                                        @click="
                                            fontId = option.id;
                                            fontMenuOpen = false;
                                        "
                                    >
                                        {{ option.label }}
                                    </button>
                                </div>
                            </div>
                        </template>
                        <template v-else-if="activeTool === 'select'">
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.copy')"
                                @click="copySelection"
                            >
                                <img :src="iconUrl('copy.svg')" alt="" />
                                <span>{{ t('paint.actions.copy') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.paste')"
                                :disabled="clipboardEmpty"
                                @click="pasteClipboard"
                            >
                                <img :src="iconUrl('paste.svg')" alt="" />
                                <span>{{ t('paint.actions.paste') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.delete')"
                                :disabled="selectionRect === null"
                                @click="deleteSelection"
                            >
                                <img :src="iconUrl('delete.svg')" alt="" />
                                <span>{{ t('paint.actions.delete') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.flipHorizontal')"
                                @click="flipImage(false)"
                            >
                                <img :src="iconUrl('flip-horizontal.svg')" alt="" />
                                <span>{{ t('paint.actions.flipHorizontal') }}</span>
                            </button>
                            <button
                                type="button"
                                class="paint-labeled-button"
                                :title="t('paint.actions.flipVertical')"
                                @click="flipImage(true)"
                            >
                                <img :src="iconUrl('flip-vertical.svg')" alt="" />
                                <span>{{ t('paint.actions.flipVertical') }}</span>
                            </button>
                        </template>
                    </div>
                </div>
                <div v-if="colorPanelOpen" class="paint-color-popover" @click.stop>
                    <template v-if="showGradientTools">
                        <div class="paint-gradient-types">
                            <button
                                v-for="option in GRADIENT_TYPE_OPTIONS"
                                :key="option.type"
                                type="button"
                                class="paint-gradient-type"
                                :class="{
                                    'paint-gradient-type--inactive':
                                        panelGradientType !== option.type
                                }"
                                :title="t(option.labelKey)"
                                :aria-label="t(option.labelKey)"
                                :aria-pressed="panelGradientType === option.type"
                                @click="handleGradientTypeChange(option.type)"
                            >
                                <img :src="option.icon" alt="" />
                            </button>
                        </div>
                        <div class="paint-gradient-divider" />
                        <div
                            v-if="panelGradientType !== SOLID_GRADIENT_TYPE"
                            class="paint-gradient-swatches"
                        >
                            <button
                                type="button"
                                class="paint-gradient-swatch"
                                :class="{
                                    'paint-gradient-swatch--active': colorIndex === 0
                                }"
                                :style="{
                                    background: panelMixed
                                        ? WHITE_SWATCH_BACKGROUND
                                        : swatchBackground(panelColor1)
                                }"
                                :title="t('paint.colorPicker.primary')"
                                :aria-label="t('paint.colorPicker.primary')"
                                :aria-pressed="colorIndex === 0"
                                @click="handleGradientColorIndex(0)"
                            >
                                <img
                                    v-if="panelMixed"
                                    class="paint-gradient-swatch__icon"
                                    :src="mixedFillIcon"
                                    :alt="t('paint.colorPicker.mixed')"
                                />
                                <img
                                    v-else-if="panelColor1 === null"
                                    class="paint-gradient-swatch__icon"
                                    :src="iconUrl('no-fill.svg')"
                                    alt=""
                                />
                            </button>
                            <button
                                type="button"
                                class="paint-gradient-swap"
                                :title="t('paint.colorPicker.swap')"
                                :aria-label="t('paint.colorPicker.swap')"
                                @click="handleGradientSwap"
                            >
                                <img :src="swapIcon" alt="" />
                            </button>
                            <button
                                type="button"
                                class="paint-gradient-swatch"
                                :class="{
                                    'paint-gradient-swatch--active': colorIndex === 1
                                }"
                                :style="{
                                    background: panelMixed
                                        ? WHITE_SWATCH_BACKGROUND
                                        : swatchBackground(panelColor2)
                                }"
                                :title="t('paint.colorPicker.secondary')"
                                :aria-label="t('paint.colorPicker.secondary')"
                                :aria-pressed="colorIndex === 1"
                                @click="handleGradientColorIndex(1)"
                            >
                                <img
                                    v-if="panelMixed"
                                    class="paint-gradient-swatch__icon"
                                    :src="mixedFillIcon"
                                    :alt="t('paint.colorPicker.mixed')"
                                />
                                <img
                                    v-else-if="panelColor2 === null"
                                    class="paint-gradient-swatch__icon"
                                    :src="iconUrl('no-fill.svg')"
                                    alt=""
                                />
                            </button>
                        </div>
                    </template>
                    <div class="paint-color-row">
                        <div class="paint-color-row__header">
                            <span class="paint-color-row__label">{{ t('paint.color.hue') }}</span>
                            <input
                                class="paint-color-row__readout"
                                type="number"
                                min="0"
                                max="100"
                                :value="Math.round(hue)"
                                :aria-label="t('paint.color.hueValue')"
                                @change="
                                    hue = clampChannel(
                                        Number(($event.target as HTMLInputElement).value)
                                    );
                                    syncColorFromSliders();
                                "
                            />
                        </div>
                        <ColorSlider
                            :value="hue"
                            :background="hueGradient"
                            :label="t('paint.color.hue')"
                            @dragstart="startColorSliderDrag"
                            @dragend="endColorSliderDrag"
                            @input="
                                hue = $event;
                                syncColorFromSliders();
                            "
                        />
                    </div>
                    <div class="paint-color-row">
                        <div class="paint-color-row__header">
                            <span class="paint-color-row__label">{{
                                t('paint.color.saturation')
                            }}</span>
                            <input
                                class="paint-color-row__readout"
                                type="number"
                                min="0"
                                max="100"
                                :value="Math.round(saturation)"
                                :aria-label="t('paint.color.saturationValue')"
                                @change="
                                    saturation = clampChannel(
                                        Number(($event.target as HTMLInputElement).value)
                                    );
                                    syncColorFromSliders();
                                "
                            />
                        </div>
                        <ColorSlider
                            :value="saturation"
                            :background="saturationGradient"
                            :label="t('paint.color.saturation')"
                            @dragstart="startColorSliderDrag"
                            @dragend="endColorSliderDrag"
                            @input="
                                saturation = $event;
                                syncColorFromSliders();
                            "
                        />
                    </div>
                    <div class="paint-color-row">
                        <div class="paint-color-row__header">
                            <span class="paint-color-row__label">{{
                                t('paint.color.brightness')
                            }}</span>
                            <input
                                class="paint-color-row__readout"
                                type="number"
                                min="0"
                                max="100"
                                :value="Math.round(brightness)"
                                :aria-label="t('paint.color.brightnessValue')"
                                @change="
                                    brightness = clampChannel(
                                        Number(($event.target as HTMLInputElement).value)
                                    );
                                    syncColorFromSliders();
                                "
                            />
                        </div>
                        <ColorSlider
                            :value="brightness"
                            :background="brightnessGradient"
                            :label="t('paint.color.brightness')"
                            @dragstart="startColorSliderDrag"
                            @dragend="endColorSliderDrag"
                            @input="
                                brightness = $event;
                                syncColorFromSliders();
                            "
                        />
                    </div>
                    <div class="paint-color-swatch-row">
                        <div
                            v-if="showTransparentSwatch || vectorShowTransparentSwatch"
                            class="paint-color-swatches"
                        >
                            <button
                                type="button"
                                class="paint-color-swatch"
                                :class="{'paint-color-swatch--active': transparentSwatchActive}"
                                :title="t('paint.color.transparent')"
                                :aria-label="t('paint.color.transparent')"
                                :disabled="transparentSwatchDisabled"
                                @click="clearColorTarget"
                            >
                                <img :src="iconUrl('no-fill.svg')" alt="" />
                            </button>
                        </div>
                        <div class="paint-color-swatches">
                            <button
                                type="button"
                                class="paint-color-swatch"
                                :class="{
                                    'paint-color-swatch--active':
                                        activeTool === 'eyedropper' || vectorEyedropper
                                }"
                                :title="t('paint.color.eyedropper')"
                                :aria-label="t('paint.color.eyedropperPick')"
                                :aria-pressed="activeTool === 'eyedropper' || vectorEyedropper"
                                @click="handleEyedropperClick"
                            >
                                <img :src="iconUrl('eye-dropper.svg')" alt="" />
                            </button>
                        </div>
                    </div>
                </div>
            </div>
            <div class="paint-top-align-row">
                <div class="paint-mode-selector">
                    <template v-if="mode === 'vector'">
                        <button
                            v-for="tool in VECTOR_TOOLS"
                            :key="tool.id"
                            type="button"
                            :class="[
                                'paint-tool',
                                {'paint-tool--active': vectorToolId === tool.id}
                            ]"
                            :title="t(tool.labelKey)"
                            :aria-label="t(tool.labelKey)"
                            :disabled="!tool.isAvailable()"
                            @click="selectVectorTool(tool.id)"
                        >
                            <img class="paint-tool__icon" :src="vectorIconUrl(tool.icon)" alt="" />
                        </button>
                    </template>
                    <template v-else>
                        <button
                            v-for="tool in TOOLS"
                            :key="tool.id"
                            type="button"
                            :class="['paint-tool', {'paint-tool--active': activeTool === tool.id}]"
                            :title="t(tool.labelKey)"
                            :aria-label="t(tool.labelKey)"
                            @click="selectTool(tool.id)"
                        >
                            <img class="paint-tool__icon" :src="iconUrl(tool.icon)" alt="" />
                        </button>
                    </template>
                </div>
                <div class="paint-controls-container">
                    <div class="paint-canvas-container">
                        <div
                            ref="stageBox"
                            class="paint-stage"
                            tabindex="0"
                            @keydown="onPaintKey"
                            @wheel="onStageWheel"
                        >
                            <div
                                v-if="mode === 'vector'"
                                ref="canvasStack"
                                class="paint-canvas-stack"
                                :style="{
                                    width: `${DOCUMENT_WIDTH * zoom}px`,
                                    height: `${DOCUMENT_HEIGHT * zoom}px`,
                                    marginLeft: `${stackInset.x}px`,
                                    marginTop: `${stackInset.y}px`
                                }"
                                @pointerdown.capture="onVectorEyedropperDown"
                                @pointermove.capture="onVectorEyedropperMove"
                                @pointerleave.capture="hideLoupe"
                            >
                                <VectorCanvas
                                    v-if="vectorDoc !== null"
                                    ref="vectorCanvasRef"
                                    class="paint-vector-canvas"
                                    :doc="vectorDoc"
                                    :active-tool="activeVectorTool"
                                    :selection="vectorSelection"
                                    :undo="vectorUndo"
                                    :fill-color="fillColor"
                                    :fill-color2="fillColor2"
                                    :fill-gradient-type="fillGradientType"
                                    :stroke-color="strokeColor"
                                    :stroke-color2="strokeColor2"
                                    :stroke-gradient-type="strokeGradientType"
                                    :stroke-width="strokeWidth"
                                    :rotation-center="vectorCenterPoint"
                                    @commit="handleVectorCommit"
                                    @set-rotation-center="handleVectorRotationCenter"
                                />
                                <div
                                    v-show="loupeVisible"
                                    class="paint-loupe"
                                    :style="{
                                        left: `${loupePosition.x}px`,
                                        top: `${loupePosition.y}px`
                                    }"
                                >
                                    <canvas ref="loupeCanvas" class="paint-loupe__canvas" />
                                </div>
                            </div>
                            <div
                                v-else
                                ref="canvasStack"
                                class="paint-canvas-stack"
                                :style="{
                                    width: `${CANVAS_WIDTH * zoom}px`,
                                    height: `${CANVAS_HEIGHT * zoom}px`,
                                    marginLeft: `${stackInset.x}px`,
                                    marginTop: `${stackInset.y}px`
                                }"
                                @pointerdown="onPointerDown"
                                @pointermove="onPointerMove"
                                @pointerup="onPointerUp"
                                @pointercancel="onPointerUp"
                                @pointerleave="hideLoupe"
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
                                <div
                                    v-show="loupeVisible"
                                    class="paint-loupe"
                                    :style="{
                                        left: `${loupePosition.x}px`,
                                        top: `${loupePosition.y}px`
                                    }"
                                >
                                    <canvas ref="loupeCanvas" class="paint-loupe__canvas" />
                                </div>
                                <span
                                    v-if="centerDragging"
                                    class="paint-center-cross paint-center-cross--horizontal"
                                />
                                <span
                                    v-if="centerDragging"
                                    class="paint-center-cross paint-center-cross--vertical"
                                />
                                <button
                                    type="button"
                                    class="paint-center-marker"
                                    :class="{'paint-center-marker--dragging': centerDragging}"
                                    :style="{
                                        left: `${toCssPoint(rotationCenter).x}px`,
                                        top: `${toCssPoint(rotationCenter).y}px`
                                    }"
                                    :title="t('paint.center.title')"
                                    :aria-label="t('paint.center.aria')"
                                    @pointerdown="onCenterPointerDown"
                                    @pointermove="onCenterPointerMove"
                                    @pointerup="onCenterPointerUp"
                                    @pointercancel="onCenterPointerUp"
                                />
                                <input
                                    v-if="textEdit !== null"
                                    ref="textInput"
                                    v-model="textEdit.value"
                                    class="paint-text-input"
                                    type="text"
                                    :style="{
                                        left: `${toCssPoint({x: textEdit.x, y: textEdit.y}).x}px`,
                                        top: `${toCssPoint({x: textEdit.x, y: textEdit.y}).y}px`,
                                        fontFamily: activeFont.family,
                                        fontSize: `${TEXT_FONT_SIZE * zoom}px`
                                    }"
                                    @keydown.enter.prevent="commitText"
                                    @keydown.esc.stop="textEdit = null"
                                    @blur="commitText"
                                />
                            </div>
                        </div>
                    </div>
                    <div class="paint-canvas-controls">
                        <button
                            type="button"
                            class="paint-bitmap-button"
                            :disabled="converting"
                            :title="
                                mode === 'vector'
                                    ? t('paint.convert.toBitmap')
                                    : t('paint.convert.toVector')
                            "
                            @click="requestConvert"
                        >
                            <img
                                class="paint-bitmap-button__icon"
                                :src="vectorIconUrl('vector-bitmap.svg')"
                                alt=""
                            />
                            <span class="paint-bitmap-button__text">
                                {{
                                    mode === 'vector'
                                        ? t('paint.convert.toBitmap')
                                        : t('paint.convert.toVector')
                                }}
                            </span>
                        </button>
                        <div
                            class="paint-button-group"
                            role="group"
                            :aria-label="t('paint.aria.zoom')"
                        >
                            <button
                                type="button"
                                class="paint-group-button"
                                :title="t('paint.zoom.out')"
                                :aria-label="t('paint.zoom.out')"
                                @click="zoomOut"
                            >
                                <img
                                    class="paint-group-button__icon"
                                    :src="iconUrl('zoom-out.svg')"
                                    alt=""
                                />
                            </button>
                            <button
                                type="button"
                                class="paint-group-button"
                                :title="t('paint.zoom.reset')"
                                :aria-label="t('paint.zoom.resetAria')"
                                @click="fitCanvas"
                            >
                                <img
                                    class="paint-group-button__icon"
                                    :src="iconUrl('zoom-reset.svg')"
                                    alt=""
                                />
                            </button>
                            <button
                                type="button"
                                class="paint-group-button"
                                :title="t('paint.zoom.in')"
                                :aria-label="t('paint.zoom.in')"
                                @click="zoomIn"
                            >
                                <img
                                    class="paint-group-button__icon"
                                    :src="iconUrl('zoom-in.svg')"
                                    alt=""
                                />
                            </button>
                        </div>
                    </div>
                    <p v-if="status !== ''" class="paint-stage__status">
                        {{ status }}
                    </p>
                </div>
            </div>
        </div>
        <div
            v-if="cardMenu !== null"
            class="scratch-context-backdrop"
            @pointerdown="cardMenu = null"
        />
        <div
            v-if="cardMenu !== null"
            class="scratch-context-menu menu"
            :style="{left: `${cardMenu.x}px`, top: `${cardMenu.y}px`}"
            @click.stop
        >
            <button type="button" class="menu__item" @click="menuDuplicate">
                {{ t('editor.contextMenu.duplicate') }}
            </button>
            <button type="button" class="menu__item" @click="menuExport">
                {{ t('editor.contextMenu.export') }}
            </button>
            <button type="button" class="menu__item menu__item--danger" @click="menuDelete">
                {{ t('editor.contextMenu.delete') }}
            </button>
        </div>
        <AlertDialog
            :open="convertTarget !== null"
            :title="
                convertTarget === 'bitmap'
                    ? t('paint.convert.toBitmap')
                    : t('paint.convert.toVector')
            "
            :message="
                convertTarget === 'bitmap'
                    ? t('paint.convert.bitmapMessage')
                    : t('paint.convert.vectorMessage')
            "
            :cancel-label="t('common.cancel')"
            :confirm-label="t('paint.convert.confirm')"
            @close="cancelConvert"
            @confirm="confirmConvert"
        />
    </section>
</template>
