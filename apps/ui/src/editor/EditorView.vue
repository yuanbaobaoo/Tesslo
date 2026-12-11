<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import {
    buildSprite3,
    sanitizeExportFileName,
    type BlockElement,
    type BlockInputCheck,
    type BlockToolboxShadow,
    type ListItemValue,
    type MusicMenuOption
} from '@/engine';
import {desktopProjects, type DesktopGitAvailability, type DesktopGitInfo} from '@/platform';

import tessloLogo from '../assets/tesslo-logo.png';
import {Player, type PlayerState} from '../stage/player.ts';
import {rotationCenterUpdate} from '../stage/project-skins.ts';
import {resolveControlState, type ControlState} from '../stage/run-state.ts';
import CodePanel from '../codeview/CodePanel.vue';
import {codeFileNameOf, emitTargetFile, type EmitHints} from '../codeview/emit-ts.ts';
import BlockCanvas from './BlockCanvas.vue';
import BlockPreview from './BlockPreview.vue';
import {randomPaletteColours} from './block-color';
import {markBooleanSlots, type SlotAwareElement} from './block-check';
import {layoutWithTextMetrics} from './block-layout.ts';
import FieldAngle from './fields/FieldAngle.vue';
import FieldColour from './fields/FieldColour.vue';
import FieldDropdown from './fields/FieldDropdown.vue';
import FieldNumberEditor from './fields/FieldNumberEditor.vue';
import FieldTextInput from './fields/FieldTextInput.vue';
import {parseFiniteNumber, parseHex} from './fields/field-model.ts';
import {parseAngleText} from './fields/angle-model.ts';
import type {AnchorRect} from './fields/anchor.ts';
import AlertDialog from '../components/AlertDialog.vue';
import DevicePanel from '../components/DevicePanel.vue';
import QuestionBar from '../components/QuestionBar.vue';
import GitPanelDialog from '../git/GitPanelDialog.vue';
import ProjectFolderDialog from '../git/ProjectFolderDialog.vue';
import PaintEditor from './paint/PaintEditor.vue';
import ProcedureDialog from './ProcedureDialog.vue';
import SoundEditor from './sound/SoundEditor.vue';
import TutorialCards from './TutorialCards.vue';
import TutorialsLibrary from './TutorialsLibrary.vue';
import VariablePrompt from './VariablePrompt.vue';
import DirectionPicker from './DirectionPicker.vue';
import SliderRangeMenu from './monitors/SliderRangeMenu.vue';
import StageMonitors from './monitors/StageMonitors.vue';
import {
    buildStageListItems,
    buildStageMonitorItems,
    opcodeMonitorValue
} from './monitors/monitor-view.ts';
import SpriteDeleteConfirm from './SpriteDeleteConfirm.vue';
import AssetLibraryModal from './library/AssetLibraryModal.vue';
import type {AssetLibraryItem} from './library/library-model.ts';
import type {PaintApplyPayload, PaintTool} from './paint/paint-engine.ts';
import type {SoundApplyPayload} from './sound/sound-engine.ts';
import {
    argumentReporterOpcode,
    procedureMutation,
    procedureName,
    readProcedureInfo,
    type ProcedureInfo
} from './procedure-model.ts';
import {findTutorialDeck} from './tutorials/decks.ts';
import {gitBranchLabel, isGitRepo} from '../library/git-status';
import {
    COMMENT_BLOCK_GAP,
    DUPLICATE_OFFSET_X,
    DUPLICATE_OFFSET_Y,
    ZOOM_BASE,
    cleanUpLayout,
    clientToWorkspace,
    collectSubtreeIds,
    countDeletableBlocks,
    createCommentEntry,
    grabOffsetInWorkspace,
    isTopLevelBlock,
    withoutComment,
    withoutCommentsForBlocks,
    withCommentMinimized,
    withCommentPosition,
    withCommentSize,
    withCommentText,
    type BlockContextPayload,
    type BlankContextPayload,
    type CleanupScript,
    type ConnectorRole,
    type ConnectorTarget,
    type GhostSnapTarget,
    type WorkspaceComment
} from './workspace-model';
import {
    deleteSegment,
    insertSegment,
    isSameConnection,
    restoreSlotShadows,
    shiftedBlockIds,
    splitStackHead
} from './block-tree.ts';
import {HAT_ROLES} from './block-snap.ts';
import {useTouchMode, type TouchModeSetting} from './touch/touch-mode.ts';
import {isDoubleTap, classifyPaletteGesture, type TapPoint} from './touch/gestures.ts';
import {MOUSE_THRESHOLDS, TOUCH_THRESHOLDS} from './touch/thresholds.ts';
import TouchKeypad from './touch/TouchKeypad.vue';
import {mimeOf, type AssetCache} from '../stage/assets.ts';
import {
    loadColorMode,
    loadWorkspaceLayout,
    saveColorMode,
    saveWorkspaceLayout
} from './preferences.ts';
import type {ColorMode, Locale} from './preferences.ts';
import WorkspaceSeparator from './WorkspaceSeparator.vue';
import {
    CODE_MIN_WIDTH,
    MIN_CANVAS_WIDTH,
    PALETTE_MIN_WIDTH,
    codeWidthLimit,
    effectivePaletteWidth,
    isCodeBoundaryShared,
    paletteWidthLimit,
    resolveCodeWidth,
    resolveCurrentCodeWidth,
    resolvePaletteWidth,
    type WorkspaceLayout
} from './workspace-layout.ts';
import {setLocale, useI18n} from '@/i18n';
import type {MessageKey} from '@/i18n';
import {categoryNameMap, filterStopOptions, mergeFieldMenuItems} from './field-menu.ts';
import type {FieldMenuOption} from './field-menu.ts';
import type {SavePhase} from './save-gate.ts';
import {readTokenColor} from '../styles/token-color.ts';
import {
    loadLibraryAsset,
    loadMediaLibrary,
    type LibraryCostume,
    type LibrarySound,
    type LibrarySprite
} from '../stage/media-library.ts';
import {
    ASSET_FIELD_BACKDROP,
    ASSET_FIELD_COSTUME,
    ASSET_FIELD_SOUND,
    unusedName,
    syncAssetNameInBlocks
} from './asset-names.ts';
import {
    initialSliderRangeInputs,
    mergeListSnapshots,
    toggleListMonitor,
    updateListMonitorGeometry,
    type ListCache
} from './monitors/monitor-model.ts';

/**
 * 工程 JSON 里与本页编辑有关的字段。
 */
interface TargetJson {
    [key: string]: unknown;
    id?: string;
    name?: string;
    isStage?: boolean;
    x?: number;
    y?: number;
    direction?: number;
    size?: number;
    visible?: boolean;
    rotationStyle?: string;
    currentCostume?: number;
    costumes?: ReadonlyArray<{name?: string}>;
    sounds?: ReadonlyArray<{name?: string; md5ext?: string}>;
    variables?: Readonly<Record<string, unknown>>;
    lists?: Readonly<Record<string, unknown>>;
    blocks?: Record<string, Record<string, unknown>>;
    /**
     * 工作区注释（官方 sb3 的 target.comments，键为注释 ID）。
     */
    comments?: Record<string, WorkspaceComment>;
}

/**
 * 工程 JSON（其余字段原样保留）。
 */
interface ProjectJson {
    targets: TargetJson[];
    extensions?: string[];
    monitors?: Array<{
        id?: string;
        opcode?: string;
        params?: Readonly<Record<string, unknown>>;
        value?: unknown;
        mode?: string;
        visible?: boolean;
        x?: number;
        y?: number;
        variable?: string;
        spriteName?: string | null;
        sliderMin?: number;
        sliderMax?: number;
        isDiscrete?: boolean;
        width?: number;
        height?: number;
    }>;
    [key: string]: unknown;
}

// 当前打开的作品由父组件装配；组件负责跑、呈现与最小编辑
const props = defineProps<{
    name: string;
    projectJson: string;
    assets: AssetCache;
    paused?: boolean;
    canSave: boolean;
    savePhase: SavePhase;
    writeAsset?: (md5ext: string, bytes: ArrayBuffer) => Promise<void>;
    /**
     * 宿主保存下载产物（声音导出 WAV 等）；缺省时编辑器退回浏览器锚点下载。
     */
    saveDownload?: (fileName: string, bytes: ArrayBuffer, mimeType: string) => Promise<void>;
    /**
     * 作品的 Git 识别结果；null / 缺省表示不是仓库（导航条不显示任何 Git 信息）。
     */
    git?: DesktopGitInfo | null;
    /**
     * 作品 ID（版本面板调用 Git 命令时用）；缺省时「版本」按钮不显示。
     */
    projectId?: string;
    /**
     * 页面级轻提示（复用 App 的 ToastHost）；版本操作成功时使用。
     */
    toast?: (message: string) => void;
    /**
     * 版本面板写操作前的保存钩子：编辑器有未保存修改时先保存并等待完成； 缺省（浏览器示例）视为已保存。
     */
    ensureSaved?: () => Promise<boolean>;
}>();

const emit = defineEmits<{
    back: [];
    save: [];
    export: [];
    about: [];
    ready: [];
    loadError: [];
    update: [projectJson: string];
    /**
     * 请求父组件重新读取 Git 识别结果（版本面板关闭 / 切换分支后刷新徽标）。
     */
    refreshGit: [];
    /**
     * 请求父组件从磁盘重新加载作品（切换 / 拉取 / 合并 / 裁决 / 放弃后）。
     */
    reload: [];
}>();

// 当前界面语言与翻译函数（i18n 是唯一来源，setLocale 同时写偏好存储）
const {locale, t} = useI18n();
// 触屏模式开关（?touch=on|off > localStorage > 媒体查询；关闭时一切与现状一致）
const {touchEnabled, touchSetting, setTouchMode} = useTouchMode();
// 保存按钮文案：四态与父组件的 savePhase 一一对应
const SAVE_BUTTON_KEYS: Readonly<Record<SavePhase, MessageKey>> = {
    idle: 'editor.nav.saveProject',
    saving: 'editor.nav.saving',
    saved: 'editor.nav.saved',
    failed: 'editor.nav.saveFailed'
};
// 设置下拉的颜色模式选项（单选）
const COLOR_MODE_OPTIONS: ReadonlyArray<{value: ColorMode; labelKey: MessageKey}> = [
    {value: 'default', labelKey: 'editor.settings.defaultMode'},
    {value: 'high-contrast', labelKey: 'editor.settings.highContrast'}
];
// 设置下拉的语言选项（单选；语言名用各语言自称，不翻译自身）
const LOCALE_OPTIONS: ReadonlyArray<{value: Locale; label: string}> = [
    {value: 'zh-cn', label: '简体中文'},
    {value: 'en', label: 'English'}
];
// 设置下拉的触屏模式选项（单选；auto 跟随媒体查询，on/off 强制开关并持久化）
const TOUCH_MODE_OPTIONS: ReadonlyArray<{value: TouchModeSetting; labelKey: MessageKey}> = [
    {value: 'auto', labelKey: 'editor.settings.touchAuto'},
    {value: 'on', labelKey: 'editor.settings.touchOn'},
    {value: 'off', labelKey: 'editor.settings.touchOff'}
];
// 画板默认旋转中心（位图导出口径，画板像素单位；与官方 480×360 位图中心一致）
const PAINT_ROTATION_CENTER_X = 240;
const PAINT_ROTATION_CENTER_Y = 180;
// 保存按钮当前文案
const saveLabel = computed(() => t(SAVE_BUTTON_KEYS[props.savePhase]));
// 导航条 Git 徽标：无 .git / 宿主未提供时整块不渲染（静默降级）
const gitVisible = computed(() => isGitRepo(props.git));
// 徽标分支文本：分支名或 detached HEAD 的短 SHA
const gitBranch = computed(() => gitBranchLabel(props.git));
// 徽标悬停提示：有分支时「分支 xxx」，否则只说明是 Git 作品
const gitTitle = computed(() =>
    gitBranch.value === '' ? t('git.badge') : t('git.branch', {branch: gitBranch.value})
);
// 版本面板是否打开
const gitPanelOpen = ref(false);
// 「作品文件夹…」弹窗是否打开（非仓库也可用）
const folderDialogOpen = ref(false);
// 设备面板是否打开（设置菜单「设备…」入口）
const devicePanelOpen = ref(false);
// Git 可用性（打开编辑器时探活；不可用时「版本」按钮置灰）
const gitAvailability = ref<DesktopGitAvailability>({available: false, version: ''});
// 「版本」按钮：有作品 ID 且是仓库才渲染（非仓库不出现，与徽标同口径）
const gitButtonVisible = computed(
    () => props.projectId !== undefined && props.projectId !== '' && gitVisible.value
);
// 按钮禁用：仓库存在但当前环境跑不了 Git
const gitButtonDisabled = computed(() => !gitAvailability.value.available);
// 按钮悬停提示：不可用时说明原因
const gitButtonTitle = computed(() =>
    gitButtonDisabled.value ? t('git.panel.unavailable') : t('git.panel.button')
);

// 舞台画布
const canvas = ref<HTMLCanvasElement | null>(null);
// 编辑列主容器（代码侧栏覆盖模式按它测宽）
const editorMainEl = ref<HTMLElement | null>(null);
// 播放器状态
const state = ref<PlayerState>({
    running: false,
    steps: 0,
    threads: 0,
    targets: [],
    soundsPlayed: 0,
    rustDecoded: 0,
    turbo: false,
    audioError: '',
    ask: '',
    renderer: '',
    penStrokes: 0,
    penLast: '',
    error: '',
    // 演奏速度（BPM）：默认 60，等待播放器首帧回填
    tempo: 60,
    // 列表快照（帧 v12）：加载前无帧，空态与 player.ts 的无帧分支一致
    listsFull: true,
    lists: []
});
// 绿旗/停止按钮的激活态（上游 scratch-gui 口径：存在未结束的脚本线程即为运行中）
const controlState = ref<ControlState>({flagActive: false, stopActive: false});
// 载入错误
const failure = ref('');
// 初始工程；坏 JSON 或缺少 targets 时保留失败标记，save-gate 会拒绝写回
const initialProject = parseProjectJson(props.projectJson);
// 正在编辑的工程副本
const working = ref<ProjectJson>(initialProject ?? {targets: []});
// 当前选中的目标下标
const selectedIndex = ref(0);
// 选择器模式；null 表示关闭（弹层本体是 AssetLibraryModal）
const picker = ref<'sprite' | 'backdrop' | 'costume' | 'sound' | null>(null);
// 教程库弹层是否打开
const tutorialsOpen = ref(false);
// 当前打开的教程 id；null 表示未打开步骤卡
const activeDeckId = ref<string | null>(null);
// 步骤卡当前步骤下标
const activeStep = ref(0);
// 步骤卡是否展开（收起时只留头部）
const cardsExpanded = ref(true);
// 当前步骤卡对应的教程
const activeDeck = computed(() =>
    activeDeckId.value === null ? undefined : findTutorialDeck(activeDeckId.value)
);
// 新角色/造型 ID 的自增序号
let nextTarget = 0;
// 新积木 ID 的自增序号
let nextBlock = 0;
// 左侧视图：舞台 / 积木
// 当前目标的积木显示列表
const blockElements = ref<readonly SlotAwareElement[]>([]);
// 当前选中的积木（点击积木设置）
const selectedBlock = ref<{blockId: string; scriptId: string; x: number; y: number} | null>(null);
// 工作区空白处右键/长按菜单（null 关闭）
const blankMenu = ref<BlankContextPayload | null>(null);
// 积木右键/长按菜单（null 关闭）
const blockMenu = ref<BlockContextPayload | null>(null);
// 紧凑右键菜单的元素（钳位时量菜单的实际尺寸）
const blankMenuEl = ref<HTMLElement | null>(null);
const blockMenuEl = ref<HTMLElement | null>(null);
const commentMenuEl = ref<HTMLElement | null>(null);
// 「删除 N 积木」二次确认；数值为要删除的积木数（null 关闭）
const deleteAllConfirm = ref<number | null>(null);
// 积木画布组件引用（hideChaff 关闭后焦点回工作区）
const blockCanvas = ref<{
    focusWorkspace: () => void;
    workspacePointAt: (clientX: number, clientY: number) => {x: number; y: number} | null;
    viewportContains: (clientX: number, clientY: number) => boolean;
    getScale: () => number;
    snapTargetAt: (
        x: number,
        y: number,
        tailOffset?: {x: number; y: number},
        roles?: ReadonlySet<ConnectorRole>,
        current?: {blockId: string; role: ConnectorRole; input: string} | null
    ) => ConnectorTarget | null;
} | null>(null);
// 撤销历史（工程 JSON 快照）
const history = ref<readonly string[]>([]);
const future = ref<readonly string[]>([]);
// 画板工具请求（角色面板“画/绘制”切到造型 tab 并激活画笔；token 触发 watch）
const paintToolRequest = ref<{tool: PaintTool; token: number} | null>(null);
// 画板工具请求自增序号
let paintToolToken = 0;
// 舞台拖拽角色状态
const stageDrag = ref<{
    id: string;
    name: string;
    x: number;
    y: number;
    moved: boolean;
} | null>(null);
/**
 * 字段编辑器的负载：kind 决定挂哪个组件；isField 标记 FIELD 菜单（提交写 fields）。
 */
interface FieldEditorState {
    kind: 'number' | 'angle' | 'colour' | 'text' | 'dropdown';
    blockId: string;
    input: string;
    text: string;
    inputType: number;
    anchor: AnchorRect;
    accent: string;
    isField: boolean;
    /**
     * 触屏：角度拨盘已切换到数字软键盘（仅改呈现，提交仍走 commitFieldAngle）。
     */
    pad?: boolean;
}
// 当前打开的字段编辑器（数字/角度/颜色/文本/下拉；null 关闭）
const fieldEditor = ref<FieldEditorState | null>(null);
// 正打开下拉面板的槽：下拉编辑器开着时把这个槽的（块 ID, 输入名）交给画布，
// 画布按打开态绘制该槽（底色换成 tertiary，关闭后恢复）。
const openField = computed<{blockId: string; input: string} | null>(() => {
    const editor = fieldEditor.value;
    if (editor === null || editor.kind !== 'dropdown') {
        return null;
    }
    return {blockId: editor.blockId, input: editor.input};
});
// 注释右键菜单（null 关闭）
const commentMenu = ref<{id: string; screenX: number; screenY: number} | null>(null);
// 命名对话框（变量/列表的创建与重命名）
const dataPrompt = ref<{
    kind: 'variable' | 'list';
    mode: 'create' | 'rename';
    initialName: string;
    targetId: string;
} | null>(null);
// 删除变量/列表的确认框
const dataDelete = ref<{
    kind: 'variable' | 'list';
    id: string;
    name: string;
    usages: number;
} | null>(null);
// 变量/列表下拉（工作区块字段或调色板管理按钮）
const dataMenu = ref<{
    kind: 'variable' | 'list';
    x: number;
    y: number;
    blockId: string | null;
    field: string | null;
    id: string;
} | null>(null);
// 自制积木对话框：null 关闭；existing 为空表示新建
const procedureDialog = ref<{
    existing: ProcedureInfo | null;
} | null>(null);
// 删除自制积木的确认框
const procedureDelete = ref<ProcedureInfo | null>(null);
// 调色板当前分类（稳定 id）
const activeGroup = ref('motion');
// 代码/造型/声音页
const activeTab = ref<'code' | 'costume' | 'sound'>('code');
// 播放器实例
let player: Player | null = null;

/**
 * 目标列表（带稳定 key 与原始下标）。
 */
const targets = computed(() =>
    working.value.targets.map((target, index) => ({
        key: target.id ?? `target-${index}`,
        index,
        name: target.name ?? t('editor.defaults.target', {index: index + 1}),
        isStage: target.isStage === true,
        visible: target.visible !== false
    }))
);

/**
 * 角色列表（只列非舞台目标；master SpriteSelector 语义，舞台在右侧舞台选择器）。
 */
const sprites = computed(() => targets.value.filter(target => !target.isStage));

/**
 * 舞台目标（舞台选择器与背景数用）。
 */
const stageTarget = computed(() => targets.value.find(target => target.isStage));

/**
 * 舞台的背景数（舞台选择器 count）。
 */
const backdropCount = computed(
    () => working.value.targets.find(target => target.isStage === true)?.costumes?.length ?? 0
);

/**
 * 导航条打开的下拉（设置/导出/布局）；null 表示全部关闭。
 */
const openNavMenu = ref<'settings' | 'export' | 'layout' | null>(null);
/**
 * 上传角色文件输入。
 */
const spriteUploadInput = ref<HTMLInputElement | null>(null);
/**
 * 设置下拉里保存的颜色模式。
 */
const colorMode = ref<ColorMode>(loadColorMode());

/**
 * 切换导航条下拉。
 *
 * @param menu - 下拉名。
 */
function toggleNavMenu(menu: 'settings' | 'export' | 'layout'): void {
    openNavMenu.value = openNavMenu.value === menu ? null : menu;
}

/**
 * 关闭导航条下拉。
 *
 * @param event - 可选的 pointerdown 事件；点在当前下拉内部时不关。
 */
function closeNavMenu(event?: Event): void {
    // 点在下拉（含触发按钮）内部时不关：全局 pointerdown 比菜单项的 click
    // 先到，先卸载弹层会让“保存/导出”等菜单项永远收不到点击（触摸设备必现）。
    if (
        event !== undefined &&
        event.target instanceof Element &&
        event.target.closest('.editor-nav__dropdown') !== null
    ) {
        return;
    }
    openNavMenu.value = null;
}

/**
 * 切换颜色模式：立即应用并持久化。
 *
 * @param mode - 目标颜色模式。
 */
function selectColorMode(mode: ColorMode): void {
    colorMode.value = mode;
    saveColorMode(mode);
    openNavMenu.value = null;
}

/**
 * 选择界面语言：写 i18n 单一来源（同时持久化并同步 document.lang）。
 *
 * @param next - 目标语言。
 */
function selectLocale(next: Locale): void {
    setLocale(next);
    openNavMenu.value = null;
}

/**
 * 选择触屏模式档位：立即生效并持久化（auto 清除存储、on/off 写入）。
 *
 * @param mode - 目标档位。
 */
function selectTouchMode(mode: TouchModeSetting): void {
    setTouchMode(mode);
    openNavMenu.value = null;
}

/**
 * 从导航条导出 .sb3。
 */
function exportSb3(): void {
    openNavMenu.value = null;
    emit('export');
}

/**
 * 角色右键菜单。
 */
const spriteMenuIndex = ref<number | null>(null);
/**
 * 角色右键菜单位置。
 */
const spriteMenuPos = ref({x: 0, y: 0});
/**
 * 角色删除确认气泡（锚点屏幕坐标 + 目标下标；null 关闭）。
 */
const spriteDeletePrompt = ref<{index: number; x: number; y: number} | null>(null);
/**
 * 造型/背景删除确认气泡（锚点屏幕坐标 + 条目下标；null 关闭）。
 */
const costumeDeletePrompt = ref<{index: number; x: number; y: number} | null>(null);
/**
 * 角色添加菜单展开态（master ActionMenu：悬停/触点展开，移出延迟收起）。
 */
const spriteAddOpen = ref(false);
/**
 * 背景添加菜单展开态。
 */
const backdropAddOpen = ref(false);
/**
 * 上传背景文件输入。
 */
const backdropUploadInput = ref<HTMLInputElement | null>(null);
/**
 * 角色拖拽排序中：拖起下标；null 表示没有进行中的拖拽。
 */
const spriteDragIndex = ref<number | null>(null);
/**
 * 角色拖拽排序中：悬停落点下标（占位高亮）；null 表示没有。
 */
const spriteDragOverIndex = ref<number | null>(null);
/**
 * 添加菜单移出后的收起延迟（master action-menu.jsx CLOSE_DELAY）。
 */
const ACTION_MENU_CLOSE_DELAY = 300;
// 角色添加菜单的收起定时器；null 表示没有待执行的收起
let spriteAddCloseTimer: ReturnType<typeof setTimeout> | null = null;
// 背景添加菜单的收起定时器
let backdropAddCloseTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 打开角色添加菜单（进入主钮或菜单时取消待执行的收起）。
 */
const openSpriteAddMenu = (): void => {
    if (spriteAddCloseTimer !== null) {
        clearTimeout(spriteAddCloseTimer);
        spriteAddCloseTimer = null;
    }
    spriteAddOpen.value = true;
};

/**
 * 延迟收起角色添加菜单（master handleClosePopover）。
 */
const scheduleSpriteAddClose = (): void => {
    if (spriteAddCloseTimer !== null) {
        clearTimeout(spriteAddCloseTimer);
    }
    spriteAddCloseTimer = setTimeout(() => {
        spriteAddOpen.value = false;
        spriteAddCloseTimer = null;
    }, ACTION_MENU_CLOSE_DELAY);
};

/**
 * 打开背景添加菜单。
 */
const openBackdropAddMenu = (): void => {
    if (backdropAddCloseTimer !== null) {
        clearTimeout(backdropAddCloseTimer);
        backdropAddCloseTimer = null;
    }
    backdropAddOpen.value = true;
};

/**
 * 延迟收起背景添加菜单。
 */
const scheduleBackdropAddClose = (): void => {
    if (backdropAddCloseTimer !== null) {
        clearTimeout(backdropAddCloseTimer);
    }
    backdropAddCloseTimer = setTimeout(() => {
        backdropAddOpen.value = false;
        backdropAddCloseTimer = null;
    }, ACTION_MENU_CLOSE_DELAY);
};

/**
 * 打开角色右键菜单。
 *
 * @param event - 鼠标事件。
 * @param index - 角色下标。
 */
const openSpriteMenu = (event: MouseEvent, index: number): void => {
    const target = working.value.targets[index];
    if (target?.isStage === true) {
        return;
    }
    spriteMenuIndex.value = index;
    spriteMenuPos.value = {x: event.clientX, y: event.clientY};
};

/**
 * 复制角色。
 */
const duplicateSprite = (index: number): void => {
    const project = cloneProject();
    const source = project.targets[index];
    if (source === undefined || source.isStage === true) {
        return;
    }
    const copy = JSON.parse(JSON.stringify(source)) as TargetJson;
    copy.id = `sprite-${Date.now().toString(36)}-${nextTarget}`;
    nextTarget += 1;
    copy.name = uniqueName(project, source.name ?? t('editor.defaults.sprite'));
    copy.layerOrder =
        project.targets.reduce((max, target) => Math.max(max, Number(target.layerOrder ?? 0)), 0) +
        1;
    project.targets.push(copy);
    selectedIndex.value = project.targets.length - 1;
    spriteMenuIndex.value = null;
    commit(project);
};

/**
 * 请求删除角色：打开删除确认气泡（锚点取卡片中心，删除钮入口传钮中心）。
 *
 * @param index - 角色下标。
 * @param anchor - 可选锚点坐标（缺省按卡片当前屏幕位置计算）。
 */
const requestDeleteSprite = (index: number, anchor?: {x: number; y: number}): void => {
    const card = document.querySelector(
        `.scratch-sprite-item[data-target-index="${index}"] .scratch-sprite-card`
    );
    const rect = card?.getBoundingClientRect();
    const x =
        anchor?.x ?? (rect !== undefined ? rect.left + rect.width / 2 : window.innerWidth / 2);
    const y =
        anchor?.y ?? (rect !== undefined ? rect.top + rect.height / 2 : window.innerHeight / 2);
    spriteDeletePrompt.value = {index, x, y};
};

/**
 * 确认删除角色（气泡「垃圾桶」按钮）。
 */
const confirmDeleteSprite = (): void => {
    const prompt = spriteDeletePrompt.value;
    spriteDeletePrompt.value = null;
    if (prompt === null) {
        return;
    }
    const project = cloneProject();
    const index = prompt.index;
    const target = project.targets[index];
    if (target === undefined || target.isStage === true) {
        return;
    }
    project.targets.splice(index, 1);
    selectedIndex.value = Math.max(
        0,
        Math.min(
            selectedIndex.value >= index ? selectedIndex.value - 1 : selectedIndex.value,
            project.targets.length - 1
        )
    );
    spriteMenuIndex.value = null;
    commit(project);
};

/**
 * 角色卡删除圆钮点击（仅选中卡显示）：气泡锚在圆钮中心。
 *
 * @param event - 点击事件。
 * @param index - 角色下标。
 */
const onDeleteButtonClick = (event: MouseEvent, index: number): void => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    requestDeleteSprite(index, {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2});
};

/**
 * 导出角色为 .sprite3（master handleExportSprite：组装字节后落盘）。
 *
 * @param index - 角色下标。
 */
const exportSprite = async (index: number): Promise<void> => {
    spriteMenuIndex.value = null;
    const target = working.value.targets[index];
    const name = target?.name ?? t('editor.defaults.sprite');
    try {
        // 只带导出目标引用的素材（buildSprite3 只消费该 target 的 costumes/sounds）。
        const assets = new Map<string, Uint8Array>();
        for (const asset of [...(target?.costumes ?? []), ...(target?.sounds ?? [])]) {
            const md5ext = (asset as {md5ext?: unknown}).md5ext;
            if (typeof md5ext === 'string' && !assets.has(md5ext)) {
                assets.set(md5ext, new Uint8Array(await props.assets.get(md5ext)));
            }
        }
        const bytes = await buildSprite3(working.value, index, assets);
        const fileName = `${sanitizeExportFileName(name)}.sprite3`;
        if (props.saveDownload !== undefined) {
            await props.saveDownload(fileName, bytes, 'application/zip');
        } else {
            // 浏览器模式：退回锚点下载（与声音导出同款兜底）。
            const link = document.createElement('a');
            link.href = URL.createObjectURL(new Blob([bytes], {type: 'application/zip'}));
            link.download = fileName;
            link.click();
            URL.revokeObjectURL(link.href);
        }
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 拖拽排序角色：把 from 位置的卡片移到 to（舞台不参与；官方 SpriteList 拖拽语义）。
 *
 * @param from - 拖起下标。
 * @param to - 落点下标。
 */
const reorderSprites = (from: number, to: number): void => {
    const project = cloneProject();
    const fromTarget = project.targets[from];
    const toTarget = project.targets[to];
    if (
        from === to ||
        fromTarget === undefined ||
        toTarget === undefined ||
        fromTarget.isStage === true ||
        toTarget.isStage === true
    ) {
        return;
    }
    const moved = project.targets.splice(from, 1)[0];
    if (moved === undefined) {
        return;
    }
    project.targets.splice(to, 0, moved);
    // 选中跟随被移动的卡片（移动前下标 → 移动后的新位置）。
    if (selectedIndex.value === from) {
        selectedIndex.value = to;
    } else if (from < selectedIndex.value && to >= selectedIndex.value) {
        selectedIndex.value -= 1;
    } else if (from > selectedIndex.value && to <= selectedIndex.value) {
        selectedIndex.value += 1;
    }
    commit(project);
};

/**
 * 角色卡拖起（HTML5 拖拽；舞台卡不可拖）。
 *
 * @param event - 拖拽事件。
 * @param index - 角色下标。
 */
const onSpriteDragStart = (event: DragEvent, index: number): void => {
    const target = working.value.targets[index];
    if (target?.isStage === true) {
        event.preventDefault();
        return;
    }
    spriteDragIndex.value = index;
    const transfer = event.dataTransfer;
    if (transfer !== null) {
        transfer.setData('text/plain', String(index));
        transfer.effectAllowed = 'move';
    }
};

/**
 * 角色卡拖过：记录占位落点（舞台卡不接收）。
 *
 * @param event - 拖拽事件。
 * @param index - 目标下标。
 */
const onSpriteDragOver = (event: DragEvent, index: number): void => {
    if (spriteDragIndex.value === null || spriteDragIndex.value === index) {
        return;
    }
    if (working.value.targets[index]?.isStage === true) {
        return;
    }
    event.preventDefault();
    const transfer = event.dataTransfer;
    if (transfer !== null) {
        transfer.dropEffect = 'move';
    }
    spriteDragOverIndex.value = index;
};

/**
 * 放下：执行排序并清拖拽态。
 *
 * @param event - 拖拽事件。
 * @param index - 落点下标。
 */
const onSpriteDrop = (event: DragEvent, index: number): void => {
    event.preventDefault();
    const from = spriteDragIndex.value;
    spriteDragIndex.value = null;
    spriteDragOverIndex.value = null;
    if (from === null || from === index) {
        return;
    }
    reorderSprites(from, index);
};

/**
 * 拖拽结束（拖到无效区）：清拖拽态。
 */
const onSpriteDragEnd = (): void => {
    spriteDragIndex.value = null;
    spriteDragOverIndex.value = null;
};

/**
 * 监视器显示名：交给 wasm 按当前语言出文案；引擎未就绪时回退 opcode。
 *
 * @param opcode - 监视器 opcode。
 * @param params - 监视器字段。
 * @returns 当前语言显示名。
 */
function monitorLabelOf(
    opcode: string,
    params: Readonly<Record<string, unknown>> | undefined
): string {
    const session = player?.getCoreSession() ?? null;
    if (session === null) {
        return opcode;
    }
    const strings: Record<string, string> = {};
    for (const [key, value] of Object.entries(params ?? {})) {
        strings[key] = String(value);
    }
    try {
        return session.monitorLabel(opcode, strings, locale.value);
    } catch {
        return opcode;
    }
}

/**
 * 舞台上可见的监视器视图：变量/opcode 报告器共用 monitor-view 的投影， 与导出播放器同一套数值口径。
 */
const visibleMonitors = computed(() =>
    buildStageMonitorItems(working.value, state.value, monitorLabelOf)
);

/**
 * 监视器右键菜单 ID。
 */
const monitorMenuId = ref('');

/* —— 列表监视器（master list-monitor；帧协议带列表快照） —— */
/**
 * 列表内容缓存（(targetId,listId) 组合键 → 快照），随播放器帧合并。
 */
const listCache = ref<ListCache>(new Map());
/**
 * 列表监视器的折叠态（UI 态不落盘；sb3 无折叠字段）。
 */
const minimizedLists = ref<Set<string>>(new Set());
/**
 * 「改变滑块范围」对话框的目标监视器 ID；空串表示关闭。
 */
const sliderRangeTarget = ref('');

// 播放器帧回填时合并列表快照（全量帧整体重建、增量帧按键覆盖）
watch(
    state,
    snapshot => {
        listCache.value = mergeListSnapshots(listCache.value, snapshot.lists, snapshot.listsFull);
    },
    {deep: true}
);

/**
 * 可见的列表监视器视图（monitor-view 投影：记录几何 + 缓存内容 + 折叠态）。
 */
const visibleListMonitors = computed(() =>
    buildStageListItems(working.value.monitors, listCache.value, minimizedLists.value)
);

/**
 * 列表监视器拖动/改尺寸：只更新记录几何并回写工程（监视器几何不进撤销历史，与现有变量监视器一致）。
 *
 * @param id - 监视器 ID。
 * @param geometry - 要覆盖的几何字段。
 */
const applyListMonitorGeometry = (
    id: string,
    geometry: {x?: number; y?: number; width?: number; height?: number}
): void => {
    const project = cloneProject();
    const monitors = project.monitors ?? [];
    if (!monitors.some(item => item.id === id)) {
        return;
    }
    project.monitors = [...updateListMonitorGeometry(monitors, id, geometry)];
    working.value = project;
    emit('update', JSON.stringify(project));
};

/**
 * 就地编辑列表条目 / 追加 / 删除：改回 target.lists[id] 后走 commit 管线重载。
 *
 * @param monitorId - 列表监视器 ID（= 列表 ID）。
 * @param items - 编辑后的完整条目表。
 */
const commitListItems = (monitorId: string, items: readonly string[]): void => {
    const project = cloneProject();
    for (const target of project.targets) {
        const list = (target.lists ?? {})[monitorId];
        if (Array.isArray(list)) {
            list[1] = [...items];
            break;
        }
    }
    commit(project);
};

/**
 * 列表监视器就地编辑提交。
 *
 * @param monitorId - 列表监视器 ID。
 * @param index - 条目下标。
 * @param value - 新文本。
 */
const onListItemUpdate = (monitorId: string, index: number, value: string): void => {
    const view = visibleListMonitors.value.find(monitor => monitor.id === monitorId);
    if (view === undefined) {
        return;
    }
    const items = [...view.items];
    items[index] = value;
    commitListItems(monitorId, items);
};

/**
 * 列表监视器回车提交 + 插空行（master Enter 下插 / Shift+Enter 上插）。
 *
 * 提交与插入必须一次写回：分两次会各自基于同一份旧快照互相覆盖。
 *
 * @param monitorId - 列表监视器 ID。
 * @param index - 被提交行的下标（0 基）。
 * @param value - 提交的文本。
 * @param insertAt - 空行插入位置（0 基）。
 */
const onListCommitInsert = (
    monitorId: string,
    index: number,
    value: string,
    insertAt: number
): void => {
    const view = visibleListMonitors.value.find(monitor => monitor.id === monitorId);
    if (view === undefined) {
        return;
    }
    const items = [...view.items];
    items[index] = value;
    items.splice(insertAt, 0, '');
    commitListItems(monitorId, items);
};

/**
 * 列表监视器追加空条目。
 *
 * @param monitorId - 列表监视器 ID。
 */
const onListItemAdd = (monitorId: string): void => {
    const view = visibleListMonitors.value.find(monitor => monitor.id === monitorId);
    if (view === undefined) {
        return;
    }
    commitListItems(monitorId, [...view.items, '']);
};

/**
 * 列表监视器删除条目。
 *
 * @param monitorId - 列表监视器 ID。
 * @param index - 条目下标。
 */
const onListItemRemove = (monitorId: string, index: number): void => {
    const view = visibleListMonitors.value.find(monitor => monitor.id === monitorId);
    if (view === undefined) {
        return;
    }
    const items = [...view.items];
    items.splice(index, 1);
    commitListItems(monitorId, items);
};

/**
 * 切换列表监视器折叠态（UI 态，不进工程 JSON）。
 *
 * @param monitorId - 列表监视器 ID。
 */
const toggleListMinimized = (monitorId: string): void => {
    const next = new Set(minimizedLists.value);
    if (next.has(monitorId)) {
        next.delete(monitorId);
    } else {
        next.add(monitorId);
    }
    minimizedLists.value = next;
};

/**
 * 打开列表监视器右键菜单（fixed 定位，菜单项只有「隐藏」）。
 *
 * @param id - 监视器 ID。
 * @param x - 屏幕坐标 X。
 * @param y - 屏幕坐标 Y。
 */
const openListMonitorMenu = (id: string, x: number, y: number): void => {
    closeWorkspaceChaff();
    listMonitorMenuId.value = id;
    monitorMenuPos.value = {x, y};
};

/**
 * 列表监视器右键菜单的目标 ID；空串表示关闭。
 */
const listMonitorMenuId = ref('');
/**
 * 列表监视器右键菜单位置（屏幕坐标）。
 */
const monitorMenuPos = ref({x: 0, y: 0});

/**
 * 「改变滑块范围」提交：写 sliderMin/sliderMax/isDiscrete 后回写工程。
 *
 * @param id - 监视器 ID。
 * @param range - 解析后的范围。
 */
const applySliderRange = (
    id: string,
    range: {min: number; max: number; discrete: boolean}
): void => {
    const project = cloneProject();
    const monitor = (project.monitors ?? []).find(item => item.id === id);
    if (monitor === undefined) {
        return;
    }
    monitor.sliderMin = range.min;
    monitor.sliderMax = range.max;
    monitor.isDiscrete = range.discrete;
    sliderRangeTarget.value = '';
    working.value = project;
    emit('update', JSON.stringify(project));
};

/**
 * 当前滑块范围目标监视器（供对话框取初值）。
 */
const sliderRangeMonitor = computed(() =>
    (working.value.monitors ?? []).find(item => item.id === sliderRangeTarget.value)
);

/**
 * 修改监视器显示模式。
 *
 * @param id - 监视器 ID。
 * @param mode - Default / large。
 */
const setMonitorMode = (id: string, mode: 'default' | 'large' | 'slider'): void => {
    const monitor = (working.value.monitors ?? []).find(item => item.id === id);
    if (monitor === undefined) {
        return;
    }
    monitor.mode = mode;
    monitorMenuId.value = '';
    working.value = {...working.value};
    emit('update', JSON.stringify(working.value));
};

/**
 * 拖动监视器滑杆（StageMonitors 的 slider-input 事件）。
 *
 * @param id - 变量 ID。
 * @param value - 滑杆新值。
 */
const setMonitorValue = (id: string, value: number): void => {
    player?.setVariable(id, value);
    const project = cloneProject();
    for (const target of project.targets) {
        const entry = (target.variables ?? {})[id];
        if (Array.isArray(entry)) {
            entry[1] = value;
            break;
        }
    }
    working.value = project;
    emit('update', JSON.stringify(project));
};

/**
 * 隐藏监视器。
 */
const hideMonitor = (id: string): void => {
    const monitor = (working.value.monitors ?? []).find(item => item.id === id);
    if (monitor === undefined) {
        return;
    }
    monitor.visible = false;
    monitorMenuId.value = '';
    working.value = {...working.value};
    emit('update', JSON.stringify(working.value));
};

/**
 * 监视器拖动中：把 StageMonitors 报告的舞台单位坐标写回工程记录（实时重渲）。
 *
 * @param id - 监视器 ID。
 * @param x - 舞台坐标 X。
 * @param y - 舞台坐标 Y。
 */
const onMonitorMove = (id: string, x: number, y: number): void => {
    const target = (working.value.monitors ?? []).find(item => item.id === id);
    if (target === undefined) {
        return;
    }
    target.x = x;
    target.y = y;
    working.value = {...working.value};
};

/**
 * 监视器拖动结束：统一回写宿主（拖动过程不打扰宿主，与原行为一致）。
 */
const onMonitorMoveEnd = (): void => {
    emit('update', JSON.stringify(working.value));
};

/**
 * 双击监视器：在大字 / 默认两态间切换（mode 记录缺省按默认态处理）。
 *
 * @param id - 监视器 ID。
 */
const toggleMonitorMode = (id: string): void => {
    const monitor = (working.value.monitors ?? []).find(item => item.id === id);
    if (monitor === undefined) {
        return;
    }
    setMonitorMode(id, monitor.mode === 'large' ? 'default' : 'large');
};

/**
 * 提交询问回答（QuestionBar 的 answer 事件；空回答也提交）。
 *
 * @param value - 用户输入的回答文本。
 */
const submitAnswerText = (value: string): void => {
    player?.answer(value);
};

/**
 * 角色卡片缩略图（目标 key → blob URL）。
 */
const spriteThumbs = ref<Record<string, string>>({});
/**
 * 已创建的 blob URL，卸载时释放。
 */
const thumbUrls = new Set<string>();
/**
 * 舞台全屏。
 */
const stageFullscreen = ref(false);
/**
 * 小舞台模式。
 */
const stageSmall = ref(false);

/* —— 舞台显示尺寸（master layout-constants + screen-utils） —— */
/**
 * 大舞台降档断点：窗口 ≤1096px 时大舞台用 0.85（master fullSizeMinWidth）。
 */
const FULL_SIZE_MIN_WIDTH = 1096;
/**
 * 舞台后备分辨率宽（舞台单位，dpr 缩放由播放器处理）。
 */
const STAGE_UNIT_WIDTH = 480;
/**
 * 舞台后备分辨率高（舞台单位）。
 */
const STAGE_UNIT_HEIGHT = 360;
/**
 * 显示比例：大舞台（宽窗口）。
 */
const STAGE_SCALE_LARGE = 1;
/**
 * 显示比例：大舞台（窄窗口降档）。
 */
const STAGE_SCALE_LARGE_CONSTRAINED = 0.85;
/**
 * 显示比例：小舞台。
 */
const STAGE_SCALE_SMALL = 0.5;
/**
 * 全屏模式的头部高（master $stage-menu-height）与边框内衬合计（px）。
 */
const FULLSCREEN_HEIGHT_RESERVED = 56;
/**
 * 当前窗口宽度（resize 更新，驱动大舞台降档）。
 */
const windowWidth = ref(typeof window === 'undefined' ? 0 : window.innerWidth);
/**
 * 舞台显示比例：小舞台 0.5；大舞台按窗口宽在 1 / 0.85 间取档（master resolveStageSize）。
 */
const stageScale = computed(() => {
    if (stageSmall.value) {
        return STAGE_SCALE_SMALL;
    }
    return windowWidth.value >= FULL_SIZE_MIN_WIDTH
        ? STAGE_SCALE_LARGE
        : STAGE_SCALE_LARGE_CONSTRAINED;
});
/**
 * 全屏时的舞台 CSS 尺寸（master getStageDimensions：高按窗口扣头部与内衬，宽 4:3，超宽回退）。
 */
const fullscreenStageStyle = computed(() => {
    const height = Math.max(
        STAGE_UNIT_HEIGHT * STAGE_SCALE_SMALL,
        window.innerHeight - FULLSCREEN_HEIGHT_RESERVED
    );
    let width = height + height / 3;
    let finalHeight = height;
    if (width > window.innerWidth) {
        width = window.innerWidth;
        finalHeight = width * 0.75;
    }
    return {
        width: `${Math.round(width)}px`,
        height: `${Math.round(finalHeight)}px`
    };
});
/**
 * 舞台容器样式：非全屏时宽度取缩放档**上限**（不写死高度，列宽被收窄时由 CSS 的 max-width:100% + aspect-ratio:4/3 等比收窄）；全屏时容器由 fixed
 * inset 铺满， 尺寸内联改挂在 canvas 上（否则会覆盖 fixed 的左右拉伸）。
 */
const stageBoxStyle = computed(() => {
    if (stageFullscreen.value) {
        return {};
    }
    return {
        width: `${STAGE_UNIT_WIDTH * stageScale.value}px`
    };
});
/**
 * 画布样式：全屏时用窗口计算的尺寸，非全屏时随容器。
 */
const stageCanvasStyle = computed(() => {
    if (stageFullscreen.value) {
        return fullscreenStageStyle.value;
    }
    return {width: '100%', height: '100%'};
});

/**
 * 窗口尺寸变化：刷新宽度（大舞台降档与全屏尺寸的依据）。
 */
const onWindowResize = (): void => {
    windowWidth.value = window.innerWidth;
};

/**
 * 为每个目标的首个造型生成缩略图。
 */
const refreshSpriteThumbs = async (): Promise<void> => {
    for (const target of targets.value) {
        if (spriteThumbs.value[target.key] !== undefined) {
            continue;
        }
        const source = working.value.targets[target.index];
        const costume =
            (source?.costumes ?? [])[source?.currentCostume ?? 0] ?? (source?.costumes ?? [])[0];
        const md5ext = (costume as {md5ext?: unknown} | undefined)?.md5ext;
        if (typeof md5ext !== 'string') {
            continue;
        }
        try {
            const bytes = await props.assets.get(md5ext);
            const url = URL.createObjectURL(new Blob([bytes], {type: mimeOf(md5ext)}));
            thumbUrls.add(url);
            spriteThumbs.value = {...spriteThumbs.value, [target.key]: url};
        } catch {
            // 素材尚未加载时保持占位
        }
    }
};

const toggleFullscreen = (): void => {
    stageFullscreen.value = !stageFullscreen.value;
};

const onStageKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
        stageFullscreen.value = false;
    }
};

/**
 * 角色列表选择。
 */
const selectSprite = (index: number): void => {
    selectedIndex.value = index;
};

/**
 * 舞台选择器点击：选中舞台目标（信息面板转禁用态、造型页转背景页）。
 */
const selectStage = (): void => {
    const stage = targets.value.find(target => target.isStage);
    if (stage !== undefined) {
        selectedIndex.value = stage.index;
    }
};

/**
 * 舞台选择器缩略图（舞台第一个造型；复用 spriteThumbs 缓存）。
 */
const stageThumbUrl = computed(() =>
    stageTarget.value === undefined ? undefined : spriteThumbs.value[stageTarget.value.key]
);

/**
 * 触屏点主钮：未展开时先展开菜单（master ActionMenu touchstart 语义，吞掉本次点击）。
 *
 * @param event - 触摸事件。
 */
const onSpriteAddTouchStart = (event: TouchEvent): void => {
    if (!spriteAddOpen.value) {
        event.preventDefault();
        openSpriteAddMenu();
    }
};

/**
 * 触屏点背景主钮：未展开时先展开菜单。
 *
 * @param event - 触摸事件。
 */
const onBackdropAddTouchStart = (event: TouchEvent): void => {
    if (!backdropAddOpen.value) {
        event.preventDefault();
        openBackdropAddMenu();
    }
};

/**
 * 当前选中的目标。
 */
const selected = computed<TargetJson | undefined>(() => working.value.targets[selectedIndex.value]);

/**
 * 当前目标的造型名（调色板外观积木与造型槽位菜单用）。
 */
const costumes = computed(() =>
    (selected.value?.costumes ?? []).map(
        (costume, index) => costume.name ?? t('editor.defaults.costume', {index: index + 1})
    )
);

/**
 * 舞台背景名（换背景积木的菜单默认值）。
 */
const backdrops = computed(() => {
    const stage = working.value.targets.find(target => target.isStage === true);
    return (stage?.costumes ?? []).map(
        (costume, index) => costume.name ?? t('editor.defaults.backdrop', {index: index + 1})
    );
});

/**
 * 造型列表条目（带素材键与格式，画板与缩略图用）。 旋转中心与位图分辨率必须随条目下传：矢量导入按它对齐舞台锚点， 缺了会按固有尺寸一半兜底， 导出的裁剪素材会把偏移烘焙进舞台。
 */
const costumeEntries = computed<
    ReadonlyArray<{
        name: string;
        md5ext: string;
        dataFormat: string;
        rotationCenterX?: number;
        rotationCenterY?: number;
        bitmapResolution?: number;
    }>
>(() =>
    ((selected.value?.costumes ?? []) as ReadonlyArray<Record<string, unknown>>).map(
        (costume, index) => ({
            name:
                typeof costume['name'] === 'string'
                    ? costume['name']
                    : t('editor.defaults.costume', {index: index + 1}),
            md5ext: typeof costume['md5ext'] === 'string' ? costume['md5ext'] : '',
            dataFormat: typeof costume['dataFormat'] === 'string' ? costume['dataFormat'] : '',
            rotationCenterX:
                typeof costume['rotationCenterX'] === 'number'
                    ? costume['rotationCenterX']
                    : undefined,
            rotationCenterY:
                typeof costume['rotationCenterY'] === 'number'
                    ? costume['rotationCenterY']
                    : undefined,
            bitmapResolution:
                typeof costume['bitmapResolution'] === 'number'
                    ? costume['bitmapResolution']
                    : undefined
        })
    )
);

/**
 * 当前目标是否舞台。
 */
const isStage = computed(() => selected.value?.isStage === true);

/**
 * 调色板字面量输入：`[1, [4|9|10, 值]]`。
 */
type LiteralInput = readonly [1, readonly [number, string]];

/**
 * 菜单影子块：主积木的输入指向它。
 */
interface PaletteMenu {
    readonly opcode: string;
    readonly input: string;
    readonly field: string;
    readonly value: string;
}

/**
 * 一个可加入工作区的积木。
 */
interface PaletteEntry {
    readonly opcode: string;
    readonly label: string;
    readonly color: string;
    readonly inputs: Readonly<Record<string, LiteralInput>>;
    /**
     * 字段值：工程 JSON 保存官方原始值，布局层负责映射成 zh-cn 文案。
     */
    readonly fields?: Readonly<Record<string, readonly [string, string | null]>>;
    /**
     * 菜单影子块；一个积木可以有多条菜单输入。
     */
    readonly menus?: readonly PaletteMenu[];
    /**
     * 报告器：点击后等待用户选择输入槽插入。
     */
    readonly reporter?: boolean;
    /**
     * 布尔报告器：调色板画成六边形。
     */
    readonly boolean?: boolean;
    /**
     * 帽子块：调色板画成圆顶。
     */
    readonly hat?: boolean;
    /**
     * 变量/列表监视器：报告器旁的复选框。
     */
    readonly dataKind?: 'variable' | 'list';
    readonly dataId?: string;
    /**
     * Opcode 报告器监视器（如 music_getTempo）：复选框写入 project.monitors。
     */
    readonly monitorOpcode?: string;
    /**
     * 数据胶囊（master 13）：橙色圆角胶囊，▾ 内嵌右侧。
     */
    readonly pill?: boolean;
    /**
     * 自制积木签名（定义/调用/参数报告器共用）。
     */
    readonly procedure?: ProcedureInfo;
    /**
     * 定义块：点击进入编辑而不是再插入一个。
     */
    readonly definition?: boolean;
}

/**
 * 分类顶部的创建按钮。
 */
interface PaletteAction {
    readonly kind: 'variable' | 'list' | 'procedure';
    readonly label: string;
}

/**
 * 调色板分类内的一行：创建按钮或一组积木条目。
 */
type PaletteRow =
    | {readonly kind: 'action'; readonly action: PaletteAction}
    | {readonly kind: 'entries'; readonly entries: readonly PaletteEntry[]};

/**
 * 调色板分组。普通分类只填 entries；变量分类用 rows 交错按钮与条目（master 13）。
 */
interface PaletteGroup {
    /**
     * 稳定分类 id（与 core CATEGORY_NAMES 一致；用于配色/图标/滚动定位）。
     */
    readonly id: string;
    /**
     * 当前语言显示名（wasm categories 输出）。
     */
    readonly name: string;
    readonly entries?: readonly PaletteEntry[];
    readonly rows?: readonly PaletteRow[];
    readonly hint?: string;
}

/**
 * 分类的渲染行：未用 rows 描述的普通分类折叠成单行条目。
 *
 * @param group - 调色板分类。
 * @returns 渲染行。
 */
function rowsOf(group: PaletteGroup): readonly PaletteRow[] {
    return group.rows ?? [{kind: 'entries', entries: group.entries ?? []}];
}

/**
 * 官方扩展素材 URL（相对打包根，取自 master 树的 extensions/icons）。
 *
 * @param name - 素材文件名。
 * @returns 绝对 URL。
 */
function extensionAssetUrl(name: string): string {
    return new URL(`extensions/${name}`, document.baseURI).href;
}

/**
 * 九类积木分类色：值只引用 _tokens.scss 的 --t-block-*，避免 JS 里散写色值。
 */
const BLOCK_COLORS = {
    motion: 'var(--t-block-motion)',
    looks: 'var(--t-block-looks)',
    sound: 'var(--t-block-sound)',
    events: 'var(--t-block-events)',
    control: 'var(--t-block-control)',
    sensing: 'var(--t-block-sensing)',
    operators: 'var(--t-block-operators)',
    variables: 'var(--t-block-variables)',
    procedures: 'var(--t-block-procedures)',
    pen: 'var(--t-block-pen)',
    music: 'var(--t-block-music)'
} as const;

/**
 * 未知分类的兜底色（沿用编辑器主紫）。
 */
const CATEGORY_FALLBACK_COLOR = 'var(--t-looks-secondary)';

/**
 * 分类名 i18n 回退键：wasm 会话就绪前占位，就绪后以 session.categories 为准。
 */
const CATEGORY_FALLBACK_KEYS: Readonly<Record<string, MessageKey>> = {
    motion: 'editor.category.motion',
    looks: 'editor.category.looks',
    sound: 'editor.category.sound',
    events: 'editor.category.events',
    control: 'editor.category.control',
    sensing: 'editor.category.sensing',
    operators: 'editor.category.operators',
    variables: 'editor.category.variables',
    lists: 'editor.category.lists',
    'my-blocks': 'editor.category.my-blocks',
    pen: 'editor.category.pen',
    music: 'editor.category.music'
};
/**
 * Wasm 会话是否已就绪（分类名从引擎取；非响应式的 player 靠这个信号驱动重算）。
 */
const engineReady = ref(false);
/**
 * 分类 id → 当前语言显示名（引擎 categories；未就绪时用 i18n 回退）。
 */
const categoryLabels = computed<ReadonlyMap<string, string>>(() => {
    if (engineReady.value) {
        const session = player?.getCoreSession() ?? null;
        if (session !== null) {
            try {
                return categoryNameMap(session.categories(locale.value));
            } catch {
                // 引擎失败时退回 i18n 表，保证调色板可用。
            }
        }
    }
    return new Map(Object.entries(CATEGORY_FALLBACK_KEYS).map(([id, key]) => [id, t(key)]));
});

/**
 * 分类显示名。
 *
 * @param id - 分类稳定 id。
 * @returns 当前语言显示名；未知 id 原样返回。
 */
function categoryName(id: string): string {
    return categoryLabels.value.get(id) ?? id;
}

/**
 * 静态调色板（变量/声音按当前目标动态生成）。
 */
const MOTION_GROUP = (): PaletteGroup => ({
    id: 'motion',
    name: categoryName('motion'),
    entries: [
        {
            opcode: 'motion_movesteps',
            label: t('editor.block.motion_movesteps'),
            color: BLOCK_COLORS.motion,
            inputs: {STEPS: [1, [4, '10']]}
        },
        {
            opcode: 'motion_turnright',
            label: t('editor.block.motion_turnright'),
            color: BLOCK_COLORS.motion,
            inputs: {DEGREES: [1, [4, '15']]}
        },
        {
            opcode: 'motion_turnleft',
            label: t('editor.block.motion_turnleft'),
            color: BLOCK_COLORS.motion,
            inputs: {DEGREES: [1, [4, '15']]}
        },
        {
            opcode: 'motion_goto',
            label: t('editor.block.motion_goto'),
            color: BLOCK_COLORS.motion,
            inputs: {},
            menus: [{opcode: 'motion_goto_menu', input: 'TO', field: 'TO', value: '_random_'}]
        },
        {
            opcode: 'motion_gotoxy',
            label: t('editor.block.motion_gotoxy'),
            color: BLOCK_COLORS.motion,
            inputs: {X: [1, [4, '0']], Y: [1, [4, '0']]}
        },
        {
            opcode: 'motion_glideto',
            label: t('editor.block.motion_glideto'),
            color: BLOCK_COLORS.motion,
            inputs: {SECS: [1, [4, '1']]},
            menus: [{opcode: 'motion_glideto_menu', input: 'TO', field: 'TO', value: '_random_'}]
        },
        {
            opcode: 'motion_glidesecstoxy',
            label: t('editor.block.motion_glidesecstoxy'),
            color: BLOCK_COLORS.motion,
            inputs: {SECS: [1, [4, '1']], X: [1, [4, '0']], Y: [1, [4, '0']]}
        },
        {
            opcode: 'motion_pointindirection',
            label: t('editor.block.motion_pointindirection'),
            color: BLOCK_COLORS.motion,
            // 官方 sb3 的方向输入是 angle 类型（8），槽位点击打开角度拨盘。
            inputs: {DIRECTION: [1, [8, '90']]}
        },
        {
            opcode: 'motion_pointtowards',
            label: t('editor.block.motion_pointtowards'),
            color: BLOCK_COLORS.motion,
            inputs: {},
            menus: [
                {
                    opcode: 'motion_pointtowards_menu',
                    input: 'TOWARDS',
                    field: 'TOWARDS',
                    value: '_mouse_'
                }
            ]
        },
        {
            opcode: 'motion_changexby',
            label: t('editor.block.motion_changexby'),
            color: BLOCK_COLORS.motion,
            inputs: {DX: [1, [4, '10']]}
        },
        {
            opcode: 'motion_setx',
            label: t('editor.block.motion_setx'),
            color: BLOCK_COLORS.motion,
            inputs: {X: [1, [4, '0']]}
        },
        {
            opcode: 'motion_changeyby',
            label: t('editor.block.motion_changeyby'),
            color: BLOCK_COLORS.motion,
            inputs: {DY: [1, [4, '10']]}
        },
        {
            opcode: 'motion_sety',
            label: t('editor.block.motion_sety'),
            color: BLOCK_COLORS.motion,
            inputs: {Y: [1, [4, '0']]}
        },
        {
            opcode: 'motion_ifonedgebounce',
            label: t('editor.block.motion_ifonedgebounce'),
            color: BLOCK_COLORS.motion,
            inputs: {}
        },
        {
            opcode: 'motion_setrotationstyle',
            label: t('editor.block.motion_setrotationstyle'),
            color: BLOCK_COLORS.motion,
            inputs: {},
            fields: {STYLE: ['left-right', null]}
        },
        {
            opcode: 'motion_xposition',
            label: t('editor.block.motion_xposition'),
            color: BLOCK_COLORS.motion,
            inputs: {},
            reporter: true
        },
        {
            opcode: 'motion_yposition',
            label: t('editor.block.motion_yposition'),
            color: BLOCK_COLORS.motion,
            inputs: {},
            reporter: true
        }
    ]
});

/**
 * 静态分类（事件/控制/侦测/运算）；外观、声音、变量按当前目标动态生成。
 */
const STATIC_PALETTE = (): readonly PaletteGroup[] => [
    {
        id: 'events',
        name: categoryName('events'),
        entries: [
            {
                opcode: 'event_whenflagclicked',
                label: t('editor.block.event_whenflagclicked'),
                color: BLOCK_COLORS.events,
                inputs: {},
                hat: true
            },
            {
                opcode: 'event_whenkeypressed',
                label: t('editor.block.event_whenkeypressed'),
                color: BLOCK_COLORS.events,
                inputs: {},
                fields: {KEY_OPTION: ['space', null]},
                hat: true
            },
            {
                opcode: 'event_whenthisspriteclicked',
                label: t('editor.block.event_whenthisspriteclicked'),
                color: BLOCK_COLORS.events,
                inputs: {},
                hat: true
            },
            {
                opcode: 'event_whenbackdropswitchesto',
                label: t('editor.block.event_whenbackdropswitchesto', {
                    backdrop: t('editor.defaults.backdrop1')
                }),
                color: BLOCK_COLORS.events,
                inputs: {},
                fields: {BACKDROP: [t('editor.defaults.backdrop1'), null]},
                hat: true
            },
            {
                opcode: 'event_whengreaterthan',
                label: t('editor.block.event_whengreaterthan'),
                color: BLOCK_COLORS.events,
                inputs: {VALUE: [1, [4, '10']]},
                fields: {WHENGREATERTHANMENU: ['LOUDNESS', null]},
                hat: true
            },
            {
                opcode: 'event_whenbroadcastreceived',
                label: t('editor.block.event_whenbroadcastreceived', {
                    message: t('editor.defaults.message')
                }),
                color: BLOCK_COLORS.events,
                inputs: {},
                fields: {BROADCAST_OPTION: [t('editor.defaults.message'), null]},
                hat: true
            }
        ]
    },
    {
        id: 'control',
        name: categoryName('control'),
        entries: [
            {
                opcode: 'control_wait',
                label: t('editor.block.control_wait'),
                color: BLOCK_COLORS.control,
                inputs: {DURATION: [1, [4, '1']]}
            },
            {
                opcode: 'control_repeat',
                label: t('editor.block.control_repeat'),
                color: BLOCK_COLORS.control,
                inputs: {TIMES: [1, [4, '10']]}
            },
            {
                opcode: 'control_forever',
                label: t('editor.block.control_forever'),
                color: BLOCK_COLORS.control,
                inputs: {}
            },
            {
                opcode: 'control_if',
                label: t('editor.block.control_if'),
                color: BLOCK_COLORS.control,
                inputs: {}
            },
            {
                opcode: 'control_if_else',
                label: t('editor.block.control_if_else'),
                color: BLOCK_COLORS.control,
                inputs: {}
            },
            {
                opcode: 'control_wait_until',
                label: t('editor.block.control_wait_until'),
                color: BLOCK_COLORS.control,
                inputs: {}
            },
            {
                opcode: 'control_repeat_until',
                label: t('editor.block.control_repeat_until'),
                color: BLOCK_COLORS.control,
                inputs: {}
            },
            {
                opcode: 'control_stop',
                label: t('editor.block.control_stop'),
                color: BLOCK_COLORS.control,
                inputs: {},
                fields: {STOP_OPTION: ['all', null]}
            },
            {
                opcode: 'control_start_as_clone',
                label: t('editor.block.control_start_as_clone'),
                color: BLOCK_COLORS.control,
                inputs: {},
                hat: true
            },
            {
                opcode: 'control_create_clone_of',
                label: t('editor.block.control_create_clone_of'),
                color: BLOCK_COLORS.control,
                inputs: {},
                menus: [
                    {
                        opcode: 'control_create_clone_of_menu',
                        input: 'CLONE_OPTION',
                        field: 'CLONE_OPTION',
                        value: '_myself_'
                    }
                ]
            },
            {
                opcode: 'control_delete_this_clone',
                label: t('editor.block.control_delete_this_clone'),
                color: BLOCK_COLORS.control,
                inputs: {}
            }
        ]
    },
    {
        id: 'sensing',
        name: categoryName('sensing'),
        entries: [
            {
                opcode: 'sensing_touchingobject',
                label: t('editor.block.sensing_touchingobject'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                menus: [
                    {
                        opcode: 'sensing_touchingobjectmenu',
                        input: 'TOUCHINGOBJECTMENU',
                        field: 'TOUCHINGOBJECTMENU',
                        value: '_mouse_'
                    }
                ],
                reporter: true,
                boolean: true
            },
            {
                opcode: 'sensing_touchingcolor',
                label: t('editor.block.sensing_touchingcolor'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'sensing_coloristouchingcolor',
                label: t('editor.block.sensing_coloristouchingcolor'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'sensing_distanceto',
                label: t('editor.block.sensing_distanceto'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                menus: [
                    {
                        opcode: 'sensing_distancetomenu',
                        input: 'DISTANCETOMENU',
                        field: 'DISTANCETOMENU',
                        value: '_mouse_'
                    }
                ],
                reporter: true
            },
            {
                opcode: 'sensing_askandwait',
                label: t('editor.block.sensing_askandwait'),
                color: BLOCK_COLORS.sensing,
                inputs: {QUESTION: [1, [10, t('editor.samples.nameQuestion')]]}
            },
            {
                opcode: 'sensing_answer',
                label: t('editor.block.sensing_answer'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true
            },
            {
                opcode: 'sensing_keypressed',
                label: t('editor.block.sensing_keypressed'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                fields: {KEY_OPTION: ['space', null]},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'sensing_mousedown',
                label: t('editor.block.sensing_mousedown'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'sensing_mousex',
                label: t('editor.block.sensing_mousex'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true
            },
            {
                opcode: 'sensing_mousey',
                label: t('editor.block.sensing_mousey'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true
            },
            {
                opcode: 'sensing_setdragmode',
                label: t('editor.block.sensing_setdragmode'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                fields: {DRAG_MODE: ['draggable', null]}
            },
            {
                opcode: 'sensing_loudness',
                label: t('editor.block.sensing_loudness'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true
            },
            {
                opcode: 'sensing_timer',
                label: t('editor.block.sensing_timer'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true
            },
            {
                opcode: 'sensing_resettimer',
                label: t('editor.block.sensing_resettimer'),
                color: BLOCK_COLORS.sensing,
                inputs: {}
            },
            {
                opcode: 'sensing_of',
                label: t('editor.block.sensing_of'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                fields: {PROPERTY: ['background #', null]},
                menus: [
                    {
                        opcode: 'sensing_of_object_menu',
                        input: 'OBJECT',
                        field: 'OBJECT',
                        value: '_stage_'
                    }
                ],
                reporter: true
            },
            {
                opcode: 'sensing_current',
                label: t('editor.block.sensing_current'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                fields: {CURRENTMENU: ['YEAR', null]},
                reporter: true
            },
            {
                opcode: 'sensing_dayssince2000',
                label: t('editor.block.sensing_dayssince2000'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true
            },
            {
                opcode: 'sensing_online',
                label: t('editor.block.sensing_online'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'sensing_username',
                label: t('editor.block.sensing_username'),
                color: BLOCK_COLORS.sensing,
                inputs: {},
                reporter: true
            }
        ]
    },
    {
        id: 'operators',
        name: categoryName('operators'),
        entries: [
            {
                opcode: 'operator_add',
                label: t('editor.block.operator_add'),
                color: BLOCK_COLORS.operators,
                inputs: {NUM1: [1, [4, '']], NUM2: [1, [4, '']]},
                reporter: true
            },
            {
                opcode: 'operator_subtract',
                label: t('editor.block.operator_subtract'),
                color: BLOCK_COLORS.operators,
                inputs: {NUM1: [1, [4, '']], NUM2: [1, [4, '']]},
                reporter: true
            },
            {
                opcode: 'operator_multiply',
                label: t('editor.block.operator_multiply'),
                color: BLOCK_COLORS.operators,
                inputs: {NUM1: [1, [4, '']], NUM2: [1, [4, '']]},
                reporter: true
            },
            {
                opcode: 'operator_divide',
                label: t('editor.block.operator_divide'),
                color: BLOCK_COLORS.operators,
                inputs: {NUM1: [1, [4, '']], NUM2: [1, [4, '']]},
                reporter: true
            },
            {
                opcode: 'operator_random',
                label: t('editor.block.operator_random'),
                color: BLOCK_COLORS.operators,
                inputs: {FROM: [1, [4, '1']], TO: [1, [4, '10']]},
                reporter: true
            },
            {
                opcode: 'operator_gt',
                label: t('editor.block.operator_gt'),
                color: BLOCK_COLORS.operators,
                inputs: {OPERAND1: [1, [10, '50']], OPERAND2: [1, [10, '50']]},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'operator_lt',
                label: t('editor.block.operator_lt'),
                color: BLOCK_COLORS.operators,
                inputs: {OPERAND1: [1, [10, '50']], OPERAND2: [1, [10, '50']]},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'operator_equals',
                label: t('editor.block.operator_equals'),
                color: BLOCK_COLORS.operators,
                inputs: {OPERAND1: [1, [10, '50']], OPERAND2: [1, [10, '50']]},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'operator_and',
                label: t('editor.block.operator_and'),
                color: BLOCK_COLORS.operators,
                inputs: {},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'operator_or',
                label: t('editor.block.operator_or'),
                color: BLOCK_COLORS.operators,
                inputs: {},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'operator_not',
                label: t('editor.block.operator_not'),
                color: BLOCK_COLORS.operators,
                inputs: {},
                reporter: true,
                boolean: true
            },
            {
                opcode: 'operator_join',
                label: t('editor.block.operator_join'),
                color: BLOCK_COLORS.operators,
                inputs: {
                    STRING1: [1, [10, t('editor.samples.apple')]],
                    STRING2: [1, [10, t('editor.samples.banana')]]
                },
                reporter: true
            },
            {
                opcode: 'operator_letter_of',
                label: t('editor.block.operator_letter_of'),
                color: BLOCK_COLORS.operators,
                inputs: {STRING: [1, [10, t('editor.samples.apple')]], LETTER: [1, [4, '1']]},
                reporter: true
            },
            {
                opcode: 'operator_length',
                label: t('editor.block.operator_length'),
                color: BLOCK_COLORS.operators,
                inputs: {STRING: [1, [10, t('editor.samples.apple')]]},
                reporter: true
            },
            {
                opcode: 'operator_contains',
                label: t('editor.block.operator_contains'),
                color: BLOCK_COLORS.operators,
                inputs: {
                    STRING1: [1, [10, t('editor.samples.apple')]],
                    STRING2: [1, [10, t('editor.samples.containsLetter')]]
                },
                reporter: true,
                boolean: true
            },
            {
                opcode: 'operator_mod',
                label: t('editor.block.operator_mod'),
                color: BLOCK_COLORS.operators,
                inputs: {NUM1: [1, [4, '']], NUM2: [1, [4, '']]},
                reporter: true
            },
            {
                opcode: 'operator_round',
                label: t('editor.block.operator_round'),
                color: BLOCK_COLORS.operators,
                inputs: {NUM: [1, [4, '']]},
                reporter: true
            },
            {
                opcode: 'operator_mathop',
                label: t('editor.block.operator_mathop'),
                color: BLOCK_COLORS.operators,
                inputs: {NUM: [1, [4, '']]},
                fields: {OPERATOR: ['abs', null]},
                reporter: true
            }
        ]
    }
];

/**
 * 画笔扩展分类（仅当 project.extensions 含 "pen" 时进入调色板，决策 D3）。
 *
 * 条目顺序取自 master 的画笔扩展 `scratch-vm/src/extensions/scratch3_pen/index.js` 的 `getInfo().blocks`
 * 源码顺序（13 块）：全部擦除、图章、落笔、抬笔、将笔的颜色设为（颜色选择器）、颜色参数增加、颜色参数设为、 粗细增加、粗细设为、亮度设为、亮度增加、色相设为、色相增加。
 *
 * 可见性与上游不同：master 对后 4 块设了 `hideFromPalette: true`（上游调色板只显示前 9 块）， 本仓按
 * `docs/plans/master-parity.md` 的「pen 补齐」决策补齐这 4 块，保持 13 块可见。
 */
const PEN_GROUP = (): PaletteGroup => ({
    id: 'pen',
    name: categoryName('pen'),
    entries: [
        {
            opcode: 'pen_clear',
            label: t('editor.block.pen_clear'),
            color: BLOCK_COLORS.pen,
            inputs: {}
        },
        {
            opcode: 'pen_stamp',
            label: t('editor.block.pen_stamp'),
            color: BLOCK_COLORS.pen,
            inputs: {}
        },
        {
            opcode: 'pen_penDown',
            label: t('editor.block.pen_penDown'),
            color: BLOCK_COLORS.pen,
            inputs: {}
        },
        {
            opcode: 'pen_penUp',
            label: t('editor.block.pen_penUp'),
            color: BLOCK_COLORS.pen,
            inputs: {}
        },
        {
            opcode: 'pen_setPenColorToColor',
            label: t('editor.block.pen_setPenColorToColor'),
            color: BLOCK_COLORS.pen,
            inputs: {}
        },
        {
            opcode: 'pen_changePenColorParamBy',
            label: t('editor.block.pen_changePenColorParamBy'),
            color: BLOCK_COLORS.pen,
            inputs: {VALUE: [1, [4, '10']]},
            fields: {COLOR_PARAM: ['color', null]}
        },
        {
            opcode: 'pen_setPenColorParamTo',
            label: t('editor.block.pen_setPenColorParamTo'),
            color: BLOCK_COLORS.pen,
            inputs: {VALUE: [1, [4, '50']]},
            fields: {COLOR_PARAM: ['color', null]}
        },
        {
            opcode: 'pen_changePenSizeBy',
            label: t('editor.block.pen_changePenSizeBy'),
            color: BLOCK_COLORS.pen,
            inputs: {SIZE: [1, [4, '1']]}
        },
        {
            opcode: 'pen_setPenSizeTo',
            label: t('editor.block.pen_setPenSizeTo'),
            color: BLOCK_COLORS.pen,
            inputs: {SIZE: [1, [4, '4']]}
        },
        {
            opcode: 'pen_setPenShadeToNumber',
            label: t('editor.block.pen_setPenShadeToNumber'),
            color: BLOCK_COLORS.pen,
            inputs: {SHADE: [1, [4, '1']]}
        },
        {
            opcode: 'pen_changePenShadeBy',
            label: t('editor.block.pen_changePenShadeBy'),
            color: BLOCK_COLORS.pen,
            inputs: {SHADE: [1, [4, '1']]}
        },
        {
            opcode: 'pen_setPenHueToNumber',
            label: t('editor.block.pen_setPenHueToNumber'),
            color: BLOCK_COLORS.pen,
            inputs: {HUE: [1, [4, '1']]}
        },
        {
            opcode: 'pen_changePenHueBy',
            label: t('editor.block.pen_changePenHueBy'),
            color: BLOCK_COLORS.pen,
            inputs: {HUE: [1, [4, '1']]}
        }
    ]
});

/**
 * 音乐扩展分类（仅当 project.extensions 含 "music" 时进入调色板）。 顺序与默认值对照真机 16 图；两个隐藏 midi 积木不进调色板（规格已在
 * core，导入工程可显示）。
 */
const MUSIC_GROUP = (): PaletteGroup => ({
    id: 'music',
    name: categoryName('music'),
    entries: [
        {
            opcode: 'music_playDrumForBeats',
            label: t('editor.block.music_playDrumForBeats'),
            color: BLOCK_COLORS.music,
            inputs: {BEATS: [1, [4, '0.25']]},
            menus: [{opcode: 'music_menu_DRUM', input: 'DRUM', field: 'DRUM', value: '1'}]
        },
        {
            opcode: 'music_restForBeats',
            label: t('editor.block.music_restForBeats'),
            color: BLOCK_COLORS.music,
            inputs: {BEATS: [1, [4, '0.25']]}
        },
        {
            opcode: 'music_playNoteForBeats',
            label: t('editor.block.music_playNoteForBeats'),
            color: BLOCK_COLORS.music,
            inputs: {NOTE: [1, [4, '60']], BEATS: [1, [4, '0.25']]}
        },
        {
            opcode: 'music_setInstrument',
            label: t('editor.block.music_setInstrument'),
            color: BLOCK_COLORS.music,
            inputs: {},
            menus: [
                {
                    opcode: 'music_menu_INSTRUMENT',
                    input: 'INSTRUMENT',
                    field: 'INSTRUMENT',
                    value: '1'
                }
            ]
        },
        {
            opcode: 'music_setTempo',
            label: t('editor.block.music_setTempo'),
            color: BLOCK_COLORS.music,
            inputs: {TEMPO: [1, [4, '60']]}
        },
        {
            opcode: 'music_changeTempo',
            label: t('editor.block.music_changeTempo'),
            color: BLOCK_COLORS.music,
            inputs: {TEMPO: [1, [4, '20']]}
        },
        {
            opcode: 'music_getTempo',
            label: t('editor.block.music_getTempo'),
            color: BLOCK_COLORS.music,
            inputs: {},
            reporter: true,
            monitorOpcode: 'music_getTempo'
        }
    ]
});

/**
 * 扩展库卡片（master lib/libraries/extensions；决策 D3 恢复画笔为第 2 张卡）。
 */
interface ExtensionCard {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly image: string;
    readonly icon: string;
    /**
     * 加入后的调色板分类 id（与 core CATEGORY_NAMES 一致）。
     */
    readonly categoryId: string;
}

/**
 * 扩展卡片表：文案按当前语言取 i18n（master gui.extension.*），图片取 master 树。
 */
const EXTENSION_CARDS = (): readonly ExtensionCard[] => [
    {
        id: 'music',
        name: t('editor.extension.music'),
        description: t('editor.extension.musicDescription'),
        image: extensionAssetUrl('music.png'),
        icon: extensionAssetUrl('music-small.svg'),
        categoryId: 'music'
    },
    {
        id: 'pen',
        name: t('editor.extension.pen'),
        description: t('editor.extension.penDescription'),
        image: extensionAssetUrl('pen.png'),
        icon: extensionAssetUrl('pen-small.svg'),
        categoryId: 'pen'
    }
];

/**
 * 调色板扩展分组表：按 extensions 顺序查表插入（make-toolbox-xml：扩展在核心分类之后）。
 */
const EXTENSION_GROUPS: Readonly<Record<string, () => PaletteGroup>> = {
    music: MUSIC_GROUP,
    pen: PEN_GROUP
};

/**
 * 扩展分类栏图标：官方扩展用 menuIconURI 而不是色点（runtime.getBlocksXML 语义）。
 */
const CATEGORY_ICONS: Readonly<Record<string, string>> = {
    music: extensionAssetUrl('music-menu.svg'),
    pen: extensionAssetUrl('pen-small.svg')
};

/**
 * 一个变量/列表的名字、ID 与作用域。
 */
interface DataInfo {
    readonly id: string;
    readonly name: string;
    readonly scope: 'global' | 'local';
    readonly spriteName: string | null;
    readonly value: unknown;
}

/**
 * 读取变量/列表键值对（`{id: [name, value]}`）。
 *
 * @param raw - 目标上的 variables / lists 对象。
 * @param scope - 作用域。
 * @param spriteName - 局部数据所属角色名。
 * @returns 数据项数组。
 */
function dataEntries(
    raw: Readonly<Record<string, unknown>> | undefined,
    scope: 'global' | 'local',
    spriteName: string | null
): DataInfo[] {
    if (raw === undefined) {
        return [];
    }
    const result: DataInfo[] = [];
    for (const [id, value] of Object.entries(raw)) {
        if (Array.isArray(value) && typeof value[0] === 'string') {
            result.push({id, name: value[0], scope, spriteName, value: value[1]});
        }
    }
    return result;
}

/**
 * 当前角色可见的变量：局部变量在前，全局变量在后（与官方下拉顺序一致）。
 */
const variables = computed<DataInfo[]>(() => {
    const stage = working.value.targets.find(target => target.isStage === true);
    const sprite = selected.value;
    const local =
        sprite === undefined || sprite.isStage === true
            ? []
            : dataEntries(sprite.variables, 'local', sprite.name ?? t('editor.defaults.sprite'));
    return [...local, ...dataEntries(stage?.variables, 'global', null)];
});

/**
 * 当前角色可见的列表：局部在前，全局在后。
 */
const lists = computed<DataInfo[]>(() => {
    const stage = working.value.targets.find(target => target.isStage === true);
    const sprite = selected.value;
    const local =
        sprite === undefined || sprite.isStage === true
            ? []
            : dataEntries(sprite.lists, 'local', sprite.name ?? t('editor.defaults.sprite'));
    return [...local, ...dataEntries(stage?.lists, 'global', null)];
});

/**
 * 当前角色可见的自制积木定义（按 blocks 插入顺序）。
 */
const procedures = computed<ProcedureInfo[]>(() => {
    const blocks = selected.value?.blocks ?? {};
    const result: ProcedureInfo[] = [];
    for (const block of Object.values(blocks)) {
        if (block['opcode'] !== 'procedures_definition') {
            continue;
        }
        const inputs = block['inputs'] as Record<string, unknown> | undefined;
        const reference = inputs?.['custom_block'];
        const prototypeId = Array.isArray(reference) ? reference[1] : undefined;
        const prototype = typeof prototypeId === 'string' ? blocks[prototypeId] : undefined;
        const info = readProcedureInfo(prototype);
        if (info !== null) {
            result.push(info);
        }
    }
    return result;
});

/**
 * 当前角色的声音（名称 + 素材键）。
 */
const soundItems = computed(() =>
    (selected.value?.sounds ?? []).map((sound, index) => ({
        name: sound.name ?? t('editor.defaults.sound', {index: index + 1}),
        md5ext: sound.md5ext ?? ''
    }))
);

/**
 * 当前角色的声音名。
 */
const sounds = computed(() => soundItems.value.map(sound => sound.name));

/**
 * 当前编辑的声音下标（声音编辑器回写）。
 */
const selectedSoundIndex = ref(0);

/**
 * 选择声音（声音编辑器列表回调）。
 */
const selectSound = (index: number): void => {
    selectedSoundIndex.value = index;
};

/**
 * 变量积木（每个变量一组，报告器带监视器复选框）。
 */
const variableEntries = computed<PaletteEntry[]>(() =>
    variables.value.flatMap((variable): PaletteEntry[] => [
        {
            opcode: 'data_variable',
            label: variable.name,
            color: BLOCK_COLORS.variables,
            inputs: {},
            fields: {VARIABLE: [variable.name, variable.id]},
            reporter: true,
            dataKind: 'variable',
            dataId: variable.id,
            pill: true
        },
        {
            opcode: 'data_setvariableto',
            label: t('editor.block.data_setvariableto', {name: variable.name}),
            color: BLOCK_COLORS.variables,
            inputs: {VALUE: [1, [10, '0']]},
            fields: {VARIABLE: [variable.name, variable.id]}
        },
        {
            opcode: 'data_changevariableby',
            label: t('editor.block.data_changevariableby', {name: variable.name}),
            color: BLOCK_COLORS.variables,
            inputs: {VALUE: [1, [10, '1']]},
            fields: {VARIABLE: [variable.name, variable.id]}
        },
        {
            opcode: 'data_showvariable',
            label: t('editor.block.data_showvariable', {name: variable.name}),
            color: BLOCK_COLORS.variables,
            inputs: {},
            fields: {VARIABLE: [variable.name, variable.id]}
        },
        {
            opcode: 'data_hidevariable',
            label: t('editor.block.data_hidevariable', {name: variable.name}),
            color: BLOCK_COLORS.variables,
            inputs: {},
            fields: {VARIABLE: [variable.name, variable.id]}
        }
    ])
);

/**
 * 列表积木（每个列表一组，报告器带监视器复选框）。
 */
const listEntries = computed<PaletteEntry[]>(() =>
    lists.value.flatMap((list): PaletteEntry[] => [
        {
            opcode: 'data_listcontents',
            label: list.name,
            color: BLOCK_COLORS.variables,
            inputs: {},
            fields: {LIST: [list.name, list.id]},
            reporter: true,
            dataKind: 'list',
            dataId: list.id,
            pill: true
        },
        {
            opcode: 'data_addtolist',
            label: t('editor.block.data_addtolist', {name: list.name}),
            color: BLOCK_COLORS.variables,
            inputs: {ITEM: [1, [10, t('editor.palette.item')]]},
            fields: {LIST: [list.name, list.id]}
        },
        {
            opcode: 'data_deleteoflist',
            label: t('editor.block.data_deleteoflist', {name: list.name}),
            color: BLOCK_COLORS.variables,
            inputs: {INDEX: [1, [10, '1']]},
            fields: {LIST: [list.name, list.id]}
        },
        {
            opcode: 'data_deletealloflist',
            label: t('editor.block.data_deletealloflist', {name: list.name}),
            color: BLOCK_COLORS.variables,
            inputs: {},
            fields: {LIST: [list.name, list.id]}
        },
        {
            opcode: 'data_insertatlist',
            label: t('editor.block.data_insertatlist', {name: list.name}),
            color: BLOCK_COLORS.variables,
            inputs: {INDEX: [1, [10, '1']], ITEM: [1, [10, t('editor.palette.item')]]},
            fields: {LIST: [list.name, list.id]}
        },
        {
            opcode: 'data_replaceitemoflist',
            label: t('editor.block.data_replaceitemoflist', {name: list.name}),
            color: BLOCK_COLORS.variables,
            inputs: {INDEX: [1, [10, '1']], ITEM: [1, [10, t('editor.palette.item')]]},
            fields: {LIST: [list.name, list.id]}
        },
        {
            opcode: 'data_itemoflist',
            label: t('editor.block.data_itemoflist', {name: list.name}),
            color: BLOCK_COLORS.variables,
            inputs: {INDEX: [1, [10, '1']]},
            fields: {LIST: [list.name, list.id]},
            reporter: true
        },
        {
            opcode: 'data_itemnumoflist',
            label: t('editor.block.data_itemnumoflist', {name: list.name}),
            color: BLOCK_COLORS.variables,
            inputs: {ITEM: [1, [10, t('editor.palette.item')]]},
            fields: {LIST: [list.name, list.id]},
            reporter: true
        },
        {
            opcode: 'data_lengthoflist',
            label: t('editor.block.data_lengthoflist', {name: list.name}),
            color: BLOCK_COLORS.variables,
            inputs: {},
            fields: {LIST: [list.name, list.id]},
            reporter: true
        },
        {
            opcode: 'data_listcontainsitem',
            label: t('editor.block.data_listcontainsitem', {name: list.name}),
            color: BLOCK_COLORS.variables,
            inputs: {ITEM: [1, [10, t('editor.palette.item')]]},
            fields: {LIST: [list.name, list.id]},
            reporter: true,
            boolean: true
        }
    ])
);

/**
 * 自制积木的分类条目：定义、调用与参数报告器。
 */
const procedureEntries = computed<PaletteEntry[]>(() =>
    procedures.value.flatMap((procedure): PaletteEntry[] => {
        const entries: PaletteEntry[] = [
            {
                opcode: 'procedures_definition',
                label: t('editor.block.procedures_definition', {
                    name: procedureName(procedure.proccode)
                }),
                color: BLOCK_COLORS.procedures,
                inputs: {},
                hat: true,
                procedure,
                definition: true
            },
            {
                opcode: 'procedures_call',
                label: procedureName(procedure.proccode),
                color: BLOCK_COLORS.procedures,
                inputs: callInputs(procedure),
                procedure
            }
        ];
        for (const [argument, type] of procedure.argumentTypes.entries()) {
            const name =
                procedure.argumentNames[argument] ??
                t('editor.block.procedures_argument', {index: argument + 1});
            entries.push({
                opcode: argumentReporterOpcode(type),
                label: name,
                color: BLOCK_COLORS.procedures,
                inputs: {},
                fields: {VALUE: [name, null]},
                reporter: true,
                boolean: type === 'boolean',
                procedure
            });
        }
        return entries;
    })
);

/**
 * 调用积木的默认输入值。
 *
 * @param procedure - 签名。
 * @returns 输入表。
 */
function callInputs(procedure: ProcedureInfo): Readonly<Record<string, LiteralInput>> {
    const inputs: Record<string, LiteralInput> = {};
    for (const [index, id] of procedure.argumentIds.entries()) {
        const type = procedure.argumentTypes[index] ?? 'string';
        // 布尔槽留空，等用户插入布尔报告器；数字/文本槽用官方默认值。
        const fallback = type === 'boolean' ? '' : (procedure.argumentDefaults[index] ?? '');
        inputs[id] = [1, [10, fallback]];
    }
    return inputs;
}

/**
 * 外观积木（造型/背景菜单取当前目标与舞台的第一项）。
 */
const looksEntries = computed<PaletteEntry[]>(() => {
    const costumeName = costumes.value[0] ?? 'costume1';
    const backdropName = backdrops.value[0] ?? t('editor.defaults.backdrop1');
    const entries: PaletteEntry[] = [
        {
            opcode: 'looks_sayforsecs',
            label: t('editor.block.looks_sayforsecs'),
            color: BLOCK_COLORS.looks,
            inputs: {TEXT: [1, [10, t('editor.samples.hello')]], SECS: [1, [4, '2']]}
        },
        {
            opcode: 'looks_say',
            label: t('editor.block.looks_say'),
            color: BLOCK_COLORS.looks,
            inputs: {MESSAGE: [1, [10, t('editor.samples.hello')]]}
        },
        {
            opcode: 'looks_thinkforsecs',
            label: t('editor.block.looks_thinkforsecs'),
            color: BLOCK_COLORS.looks,
            inputs: {MESSAGE: [1, [10, t('editor.samples.hmm')]], SECS: [1, [4, '2']]}
        },
        {
            opcode: 'looks_think',
            label: t('editor.block.looks_think'),
            color: BLOCK_COLORS.looks,
            inputs: {MESSAGE: [1, [10, t('editor.samples.hmm')]]}
        },
        {
            opcode: 'looks_switchcostumeto',
            label: t('editor.block.looks_switchcostumeto', {costume: costumeName}),
            color: BLOCK_COLORS.looks,
            inputs: {},
            menus: [
                {
                    opcode: 'looks_costume',
                    input: 'COSTUME',
                    field: 'COSTUME',
                    value: costumeName
                }
            ]
        },
        {
            opcode: 'looks_nextcostume',
            label: t('editor.block.looks_nextcostume'),
            color: BLOCK_COLORS.looks,
            inputs: {}
        },
        {
            opcode: 'looks_switchbackdropto',
            label: t('editor.block.looks_switchbackdropto', {backdrop: backdropName}),
            color: BLOCK_COLORS.looks,
            inputs: {},
            menus: [
                {
                    opcode: 'looks_backdrops',
                    input: 'BACKDROP',
                    field: 'BACKDROP',
                    value: backdropName
                }
            ]
        },
        {
            opcode: 'looks_nextbackdrop',
            label: t('editor.block.looks_nextbackdrop'),
            color: BLOCK_COLORS.looks,
            inputs: {}
        },
        {
            opcode: 'looks_changesizeby',
            label: t('editor.block.looks_changesizeby'),
            color: BLOCK_COLORS.looks,
            inputs: {CHANGE: [1, [4, '10']]}
        },
        {
            opcode: 'looks_setsizeto',
            label: t('editor.block.looks_setsizeto'),
            color: BLOCK_COLORS.looks,
            inputs: {SIZE: [1, [4, '100']]}
        },
        {
            opcode: 'looks_changeeffectby',
            label: t('editor.block.looks_changeeffectby'),
            color: BLOCK_COLORS.looks,
            inputs: {CHANGE: [1, [4, '25']]},
            fields: {EFFECT: ['color', null]}
        },
        {
            opcode: 'looks_seteffectto',
            label: t('editor.block.looks_seteffectto'),
            color: BLOCK_COLORS.looks,
            inputs: {VALUE: [1, [4, '0']]},
            fields: {EFFECT: ['color', null]}
        },
        {
            opcode: 'looks_cleargraphiceffects',
            label: t('editor.block.looks_cleargraphiceffects'),
            color: BLOCK_COLORS.looks,
            inputs: {}
        },
        {
            opcode: 'looks_show',
            label: t('editor.block.looks_show'),
            color: BLOCK_COLORS.looks,
            inputs: {}
        },
        {
            opcode: 'looks_hide',
            label: t('editor.block.looks_hide'),
            color: BLOCK_COLORS.looks,
            inputs: {}
        },
        {
            opcode: 'looks_gotofrontback',
            label: t('editor.block.looks_gotofrontback'),
            color: BLOCK_COLORS.looks,
            inputs: {},
            fields: {FRONT_BACK: ['front', null]}
        },
        {
            opcode: 'looks_goforwardbackwardlayers',
            label: t('editor.block.looks_goforwardbackward'),
            color: BLOCK_COLORS.looks,
            inputs: {NUM: [1, [4, '1']]},
            fields: {FORWARD_BACKWARD: ['forward', null]}
        },
        {
            opcode: 'looks_costumenumbername',
            label: t('editor.block.looks_costumenumbername'),
            color: BLOCK_COLORS.looks,
            inputs: {},
            fields: {NUMBER_NAME: ['number', null]},
            reporter: true
        },
        {
            opcode: 'looks_backdropnumbername',
            label: t('editor.block.looks_backdropnumbername'),
            color: BLOCK_COLORS.looks,
            inputs: {},
            fields: {NUMBER_NAME: ['number', null]},
            reporter: true
        },
        {
            opcode: 'looks_size',
            label: t('editor.block.looks_size'),
            color: BLOCK_COLORS.looks,
            inputs: {},
            reporter: true
        }
    ];
    return entries;
});

/**
 * 声音积木（用角色第一个声音做菜单影子）。
 */
const soundEntries = computed<PaletteEntry[]>(() => {
    const name = sounds.value[0] ?? '';
    const menu: PaletteMenu = {
        opcode: 'sound_sounds_menu',
        input: 'SOUND_MENU',
        field: 'SOUND_MENU',
        value: name
    };
    const entries: PaletteEntry[] = [
        {
            opcode: 'sound_playuntildone',
            label: t('editor.block.sound_playuntildone', {name}),
            color: BLOCK_COLORS.sound,
            inputs: {},
            menus: [menu]
        },
        {
            opcode: 'sound_play',
            label: t('editor.block.sound_play', {name}),
            color: BLOCK_COLORS.sound,
            inputs: {},
            menus: [menu]
        },
        {
            opcode: 'sound_stopallsounds',
            label: t('editor.block.sound_stopallsounds'),
            color: BLOCK_COLORS.sound,
            inputs: {}
        },
        {
            opcode: 'sound_changeeffectby',
            label: t('editor.block.sound_changeeffectby'),
            color: BLOCK_COLORS.sound,
            inputs: {CHANGE: [1, [4, '10']]},
            fields: {EFFECT: ['pitch', null]}
        },
        {
            opcode: 'sound_seteffectto',
            label: t('editor.block.sound_seteffectto'),
            color: BLOCK_COLORS.sound,
            inputs: {VALUE: [1, [4, '100']]},
            fields: {EFFECT: ['pitch', null]}
        },
        {
            opcode: 'sound_cleareffects',
            label: t('editor.block.sound_cleareffects'),
            color: BLOCK_COLORS.sound,
            inputs: {}
        },
        {
            opcode: 'sound_changevolumeby',
            label: t('editor.block.sound_changevolumeby'),
            color: BLOCK_COLORS.sound,
            inputs: {VOLUME: [1, [4, '-10']]}
        },
        {
            opcode: 'sound_setvolumeto',
            label: t('editor.block.sound_setvolumeto'),
            color: BLOCK_COLORS.sound,
            inputs: {VOLUME: [1, [4, '100']]}
        },
        {
            opcode: 'sound_volume',
            label: t('editor.block.sound_volume'),
            color: BLOCK_COLORS.sound,
            inputs: {},
            reporter: true
        }
    ];
    return entries;
});

/**
 * 画笔默认色输入：调色板在挂载后求值，此时 CSS 令牌已注入； 模块初始化阶段读取会早于样式加载，因此延迟到调色板计算时。
 *
 * @returns `pen_setPenColorToColor` 的 COLOR 字面量输入。
 */
function penColorInput(): LiteralInput {
    return [1, [9, readTokenColor('--t-pen-default')]];
}

/**
 * 本次打开编辑器的三个颜色槽默认色。
 *
 * 上游 `colour_picker` 是影子块：每次生成 toolbox XML 时每个影子块实例各 `init()` 一次、 各取一个随机色（master
 * `scratch-blocks/src/blocks/colour.ts` 的 `randomColour()`）， 此后该实例固定。本仓 `palette` 是
 * computed，若在求值里随机，依赖一变色值就跳变 （渲染抖动，且拖出的积木与调色板看到的颜色对不上），所以在编辑器初始化时取一次并固定 —— 对应「每次打开编辑器重新随机、打开之后稳定」。
 */
const paletteColours = randomPaletteColours();

/**
 * 「碰到颜色」的颜色槽默认色。
 *
 * 用随机色而非分类主色：主色是块体色，用作颜色值会把颜色槽画成块色胶囊。
 *
 * @returns 侦测类颜色槽的字面量输入。
 */
function sensingColorInput(): LiteralInput {
    return [1, [9, paletteColours.touching]];
}

/**
 * 「颜色碰到颜色」的第一个颜色槽默认色（上游是独立的影子块实例，取自己的随机色）。
 *
 * @returns 颜色槽的字面量输入。
 */
function sensingColorFirstInput(): LiteralInput {
    return [1, [9, paletteColours.first]];
}

/**
 * 「颜色碰到颜色」的第二个颜色槽默认色（上游是独立的影子块实例，取自己的随机色）。
 *
 * @returns 颜色槽的字面量输入。
 */
function sensingColorSecondInput(): LiteralInput {
    return [1, [9, paletteColours.second]];
}

/**
 * 调色板：按 Scratch 顺序（运动/外观/声音/事件/控制/侦测/运算/变量/自制积木）， 扩展分类（音乐/画笔）按 project.extensions 顺序追加在核心分类之后
 * （master make-toolbox-xml 的 makeToolboxXML 语义）。
 */
const palette = computed<readonly PaletteGroup[]>(() => {
    const looks: PaletteGroup = {
        id: 'looks',
        name: categoryName('looks'),
        entries: looksEntries.value
    };
    const sound: PaletteGroup = {
        id: 'sound',
        name: categoryName('sound'),
        entries: soundEntries.value,
        hint: sounds.value.length === 0 ? t('editor.palette.noSounds') : undefined
    };
    // master 13 的变量分类顺序：建立一个变量 → 变量条目 → 建立一个列表 → 列表条目。
    const variable: PaletteGroup = {
        id: 'variables',
        name: categoryName('variables'),
        rows: [
            {
                kind: 'action',
                action: {kind: 'variable', label: t('editor.palette.createVariable')}
            },
            {kind: 'entries', entries: variableEntries.value},
            {kind: 'action', action: {kind: 'list', label: t('editor.palette.createList')}},
            {kind: 'entries', entries: listEntries.value}
        ],
        hint:
            variableEntries.value.length === 0 && listEntries.value.length === 0
                ? t('editor.palette.noData')
                : undefined
    };
    const procedure: PaletteGroup = {
        id: 'my-blocks',
        name: categoryName('my-blocks'),
        rows: [
            {
                kind: 'action',
                action: {kind: 'procedure', label: t('editor.palette.createBlock')}
            },
            {kind: 'entries', entries: procedureEntries.value}
        ],
        hint: procedureEntries.value.length === 0 ? t('editor.palette.noBlocks') : undefined
    };
    const extensionGroups = (working.value.extensions ?? []).flatMap((id): PaletteGroup[] => {
        const makeGroup = EXTENSION_GROUPS[id];
        if (makeGroup === undefined) {
            return [];
        }
        const group = makeGroup();
        if (group.id === 'pen') {
            return [
                {
                    ...group,
                    entries: (group.entries ?? []).map(entry =>
                        entry.opcode === 'pen_setPenColorToColor'
                            ? {...entry, inputs: {COLOR: penColorInput()}}
                            : entry
                    )
                }
            ];
        }
        return [group];
    });
    const groups = STATIC_PALETTE().map(group => {
        if (group.id === 'events') {
            const backdropName = backdrops.value[0] ?? t('editor.defaults.backdrop1');
            return {
                ...group,
                entries: (group.entries ?? []).map(entry =>
                    entry.opcode === 'event_whenbackdropswitchesto'
                        ? {
                              ...entry,
                              label: t('editor.block.event_whenbackdropswitchesto', {
                                  backdrop: backdropName
                              }),
                              fields: {BACKDROP: [backdropName, null] as const}
                          }
                        : entry
                )
            };
        }
        if (group.id !== 'sensing') {
            return group;
        }
        return {
            ...group,
            entries: (group.entries ?? []).map(entry => {
                if (entry.opcode === 'sensing_touchingcolor') {
                    return {...entry, inputs: {COLOR: sensingColorInput()}};
                }
                if (entry.opcode === 'sensing_coloristouchingcolor') {
                    return {
                        ...entry,
                        inputs: {
                            COLOR: sensingColorFirstInput(),
                            COLOR2: sensingColorSecondInput()
                        }
                    };
                }
                return entry;
            })
        };
    });
    return [MOTION_GROUP(), looks, sound, ...groups, variable, procedure, ...extensionGroups];
});

/**
 * 调色板积木的 Rust 布局预览（key = 分类:opcode）。
 */
const palettePreviews = ref<Record<string, readonly SlotAwareElement[]>>({});

/**
 * 调色板预览键：同一分类里的变量/自制积木可能有相同 opcode，必须带下标。
 *
 * @param groupName - 分类名。
 * @param entry - 条目。
 * @param index - 条目下标。
 * @returns 预览键。
 */
const paletteKey = (groupId: string, entry: PaletteEntry, index: number): string =>
    `${groupId}:${index}:${entry.opcode}`;

/**
 * 为调色板每一项生成真实积木形状的布局。
 */
const refreshPalettePreviews = (): void => {
    if (player === null) {
        return;
    }
    const next: Record<string, readonly SlotAwareElement[]> = {};
    for (const group of palette.value) {
        for (const row of rowsOf(group)) {
            if (row.kind !== 'entries') {
                continue;
            }
            for (const [index, entry] of row.entries.entries()) {
                if (entry.pill === true) {
                    // 数据胶囊由文字样式渲染，不生成 Rust 布局预览。
                    continue;
                }
                buildPalettePreview(next, group.id, entry, index);
            }
        }
    }
    palettePreviews.value = next;
};

/**
 * 影子块 opcode → 字面量类型（sb3 input type）。
 *
 * 只有数值 / 文本影子能套到调色板条目的字面量输入上；菜单影子（`*_menu`）与 造型 / 背景选择器由条目的 `menus` / `fields` 单独处理，不走这条路。
 */
const SHADOW_LITERAL_TYPES: Readonly<Record<string, number>> = {
    math_number: 4,
    math_integer: 4,
    math_whole_number: 4,
    math_positive_number: 4,
    math_angle: 8,
    text: 10
};

/**
 * 取上游 toolbox 的默认影子登记表。
 *
 * @returns 登记表条目；引擎未就绪或核心报错时返回空表（按没有影子处理）。
 */
function toolboxShadows(): readonly BlockToolboxShadow[] {
    const session = player?.getCoreSession() ?? null;
    if (session === null) {
        return [];
    }
    try {
        return session.blockToolboxShadows();
    } catch {
        return [];
    }
}

/**
 * 把上游 toolbox 的默认影子套到调色板条目的输入上。
 *
 * 只改**文字**：输入类型保持条目自己的（影子的字面量类型必须与条目一致， 不一致就跳过这条）。上游 toolbox 给的默认文字才是权威值—— 例如 `operator_add` 的两个
 * `math_number` 影子是空 `<field>`， 被上游 `core/field_number.ts` 的 `doClassValidation_()` 折成 0，显示「0」。
 *
 * @param opcode - 调色板条目的 opcode。
 * @param inputs - 条目声明的输入。
 * @param shadows - 上游 toolbox 影子登记表。
 * @returns 套好默认文字的输入。
 */
function withToolboxShadows(
    opcode: string,
    inputs: Readonly<Record<string, LiteralInput>>,
    shadows: readonly BlockToolboxShadow[]
): Record<string, LiteralInput> {
    const result: Record<string, LiteralInput> = {...inputs};
    for (const shadow of shadows) {
        if (shadow.opcode !== opcode) {
            continue;
        }
        const literalType = SHADOW_LITERAL_TYPES[shadow.shadow];
        const current = result[shadow.input];
        if (literalType === undefined || current === undefined) {
            continue;
        }
        const [, [type, text]] = current;
        if (type !== literalType) {
            continue;
        }
        result[shadow.input] = [1, [type, shadow.text]];
    }
    return result;
}

/**
 * 生成一个条目的布局预览；布局失败时回退到文字按钮。
 *
 * @param next - 预览表（就地写入）。
 * @param groupId - 分类稳定 id。
 * @param entry - 条目。
 * @param index - 条目下标。
 */
function buildPalettePreview(
    next: Record<string, readonly SlotAwareElement[]>,
    groupId: string,
    entry: PaletteEntry,
    index: number
): void {
    if (player === null) {
        return;
    }
    const id = 'preview-block';
    const block: Record<string, unknown> = {
        opcode: entry.opcode,
        next: null,
        parent: null,
        inputs: JSON.parse(
            JSON.stringify(withToolboxShadows(entry.opcode, entry.inputs, toolboxShadows()))
        ) as Record<string, unknown>,
        fields: JSON.parse(JSON.stringify(entry.fields ?? {})) as Record<string, unknown>,
        shadow: false,
        topLevel: true,
        x: 0,
        y: 0
    };
    const blocks: Record<string, unknown> = {[id]: block};
    if (entry.procedure !== undefined) {
        block['mutation'] = procedureMutation(entry.procedure);
        if (entry.opcode === 'procedures_definition') {
            const prototypeId = 'preview-prototype';
            (block['inputs'] as Record<string, unknown>)['custom_block'] = [1, prototypeId];
            blocks[prototypeId] = {
                opcode: 'procedures_prototype',
                next: null,
                parent: id,
                inputs: {},
                fields: {},
                shadow: true,
                topLevel: false,
                mutation: procedureMutation(entry.procedure)
            };
        }
    }
    for (const [menuIndex, menu] of (entry.menus ?? []).entries()) {
        const menuId = `preview-menu-${menuIndex}`;
        (block['inputs'] as Record<string, unknown>)[menu.input] = [1, menuId];
        blocks[menuId] = {
            opcode: menu.opcode,
            next: null,
            parent: id,
            inputs: {},
            fields: {[menu.field]: [menu.value, null]},
            shadow: true
        };
    }
    try {
        const elements = layoutWithTextMetrics(
            metrics => player?.layoutBlocks(JSON.stringify(blocks), locale.value, metrics) ?? []
        );
        // 调色板预览只有一个积木（id 固定为 preview-block），opcode 就是条目的。
        next[paletteKey(groupId, entry, index)] = markBooleanSlots(
            elements,
            () => entry.opcode,
            inputChecks()
        );
    } catch {
        // 布局失败时回退到文字按钮
    }
}

/**
 * 分类颜色（复用 BLOCK_COLORS，供分类栏、标题与回退按钮使用）。
 */
const CATEGORY_COLORS: Readonly<Record<string, string>> = {
    motion: BLOCK_COLORS.motion,
    looks: BLOCK_COLORS.looks,
    sound: BLOCK_COLORS.sound,
    events: BLOCK_COLORS.events,
    control: BLOCK_COLORS.control,
    sensing: BLOCK_COLORS.sensing,
    operators: BLOCK_COLORS.operators,
    variables: BLOCK_COLORS.variables,
    'my-blocks': BLOCK_COLORS.procedures,
    pen: BLOCK_COLORS.pen,
    music: BLOCK_COLORS.music
};

/**
 * 分类栏与积木标题用色。
 *
 * @param id - 分类稳定 id。
 * @returns 分类令牌或兜底色。
 */
function categoryColor(id: string): string {
    return CATEGORY_COLORS[id] ?? CATEGORY_FALLBACK_COLOR;
}

/**
 * 扩展分类的官方图标；核心分类无图标（渲染色点）。
 *
 * @param id - 分类稳定 id。
 * @returns 图标 URL；无图标为 null。
 */
function categoryIcon(id: string): string | null {
    return CATEGORY_ICONS[id] ?? null;
}

/**
 * 官方图标 URL（相对打包根）。
 */
const iconUrl = (name: string): string => new URL(`icons/${name}`, document.baseURI).href;

/**
 * 预览里是否已经有 Rust 布局的文字（C 形积木可能没有）。
 */
const previewHasText = (elements: readonly BlockElement[]): boolean =>
    elements.some(
        element => element.kind === 'text' || (element.kind === 'slot' && element.text !== '')
    );

/**
 * 积木调色板滚动容器。
 */
const paletteScroll = ref<HTMLElement | null>(null);
/**
 * 跳到分类：只滚调色板容器自身。
 *
 * `scrollIntoView` 会把所有可滚祖先（含 window）一起滚，点分类会把整页带走， 顶栏与页签行被滚出视口；这里改成自己算目标分组在调色板内的偏移， 只写调色板的
 * scrollTop，window 的滚动位置不动。
 *
 * @param id - 分类稳定 id。
 */
function jumpToGroup(id: string): void {
    activeGroup.value = id;
    const scroller = paletteScroll.value;
    if (scroller === null) {
        return;
    }
    const target = scroller.querySelector(`[data-group="${id}"]`);
    if (target === null) {
        return;
    }
    const offset = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTop += offset;
}

/**
 * 扩展库页是否打开（全屏覆盖编辑器）。
 */
const extensionLibraryOpen = ref(false);

/**
 * 打开扩展库页（hideChaff：先收起工作区弹层）。
 */
const openExtensionLibrary = (): void => {
    closeWorkspaceChaff();
    extensionLibraryOpen.value = true;
};

/**
 * 关闭扩展库页：焦点回工作区（hideChaff 收尾）。
 */
const closeExtensionLibrary = (): void => {
    extensionLibraryOpen.value = false;
    blockCanvas.value?.focusWorkspace();
};

/**
 * 加入扩展（master extension-library.jsx handleItemSelect → blocks.jsx handleCategorySelected 语义）：写
 * project.extensions（去重），关库页， 切回代码页并选中新分类、调色板滚到该分类。 已添加的扩展再点卡片：master 直接再次
 * onCategorySelected——无副作用， 仅选中并滚到该扩展分类。
 *
 * @param card - 扩展卡片。
 */
function addExtension(card: ExtensionCard): void {
    const project = cloneProject();
    if (!(project.extensions ?? []).includes(card.id)) {
        project.extensions = [...(project.extensions ?? []), card.id];
        // commit 会 reload 播放器，wasm 侧按 extensions 启用扩展。
        commit(project);
    }
    extensionLibraryOpen.value = false;
    activeTab.value = 'code';
    // 等分类随 palette 重算渲染后再滚动。
    void nextTick(() => {
        jumpToGroup(card.categoryId);
    });
}

/**
 * 数据 ID 自增序号。
 */
let nextData = 0;

/**
 * 生成变量/列表 ID。
 *
 * @param prefix - `var` / `list`。
 * @returns 新 ID。
 */
function createDataId(prefix: 'var' | 'list'): string {
    nextData += 1;
    return `${prefix}-${Date.now().toString(36)}-${nextData}`;
}

/**
 * 新监视器的落点：按现有可见监视器数量纵向错开，避免全部叠在左上角。
 *
 * @param project - 工程。
 * @returns 舞台坐标。
 */
function nextMonitorPosition(project: ProjectJson): {x: number; y: number} {
    const count = (project.monitors ?? []).filter(monitor => monitor.visible !== false).length;
    return {x: 5, y: 5 + count * 30};
}

/**
 * 当前数据项是否显示监视器。
 *
 * @param id - 变量/列表 ID。
 * @returns 监视器 visible 不为 false。
 */
function isMonitored(id: string): boolean {
    return (working.value.monitors ?? []).some(
        monitor => monitor.id === id && monitor.visible !== false
    );
}

/**
 * Opcode 报告器监视器是否已勾选（显示按 opcode 匹配，不写死 id）。
 *
 * @param opcode - 报告器 opcode。
 * @returns 存在可见的同 opcode 监视器。
 */
function isOpcodeMonitored(opcode: string): boolean {
    return (working.value.monitors ?? []).some(
        monitor => monitor.opcode === opcode && monitor.visible !== false
    );
}

/**
 * Opcode 报告器监视器的实时值（monitor-view 共享口径）；未知 opcode 报 0。
 *
 * @param opcode - 报告器 opcode。
 * @returns 当前值文本。
 */
function currentOpcodeMonitorValue(opcode: string): string {
    return opcodeMonitorValue(opcode, state.value);
}

/**
 * 勾选/取消勾选 opcode 报告器监视器（id 按 scratch-vm getMonitorId 规则： 无字段报告器 = opcode 本身；显示按 opcode 匹配）。
 *
 * @param opcode - 报告器 opcode。
 * @param checked - 是否勾选。
 */
function toggleOpcodeMonitor(opcode: string, checked: boolean): void {
    const project = cloneProject();
    const monitors = [...(project.monitors ?? [])];
    const existing = monitors.find(monitor => monitor.opcode === opcode);
    if (existing === undefined) {
        const position = nextMonitorPosition(project);
        monitors.push({
            id: opcode,
            opcode,
            params: {},
            value: currentOpcodeMonitorValue(opcode),
            mode: 'default',
            visible: checked,
            x: position.x,
            y: position.y,
            spriteName: null
        });
    } else {
        existing.visible = checked;
    }
    project.monitors = monitors;
    // 监视器显隐不改变运行语义，不重载播放器（避免中断正在运行的脚本）。
    working.value = project;
    emit('update', JSON.stringify(project));
}

/**
 * 勾选/取消勾选监视器：勾选立即新增，取消只写 visible=false。
 *
 * @param kind - 变量或列表。
 * @param id - 数据 ID。
 * @param checked - 是否勾选。
 */
function toggleDataMonitor(kind: 'variable' | 'list', id: string, checked: boolean): void {
    const project = cloneProject();
    const item = (kind === 'variable' ? variables.value : lists.value).find(
        candidate => candidate.id === id
    );
    if (item === undefined) {
        return;
    }
    if (kind === 'list') {
        // 列表监视器走官方记录形状（opcode data_listcontents + params.LIST），存量记录兼容。
        const position = nextMonitorPosition(project);
        project.monitors = [
            ...toggleListMonitor(project.monitors ?? [], {
                listId: id,
                listName: item.name,
                spriteName: item.spriteName,
                checked,
                x: position.x,
                y: position.y
            })
        ];
        // 监视器显隐不改变运行语义，不重载播放器（避免中断正在运行的脚本）。
        working.value = project;
        emit('update', JSON.stringify(project));
        return;
    }
    const monitors = [...(project.monitors ?? [])];
    const existing = monitors.find(monitor => monitor.id === id);
    if (existing === undefined) {
        const position = nextMonitorPosition(project);
        monitors.push({
            id,
            mode: 'default',
            visible: checked,
            x: position.x,
            y: position.y,
            variable: item.name,
            spriteName: item.spriteName
        });
    } else {
        existing.visible = checked;
        existing.variable = item.name;
        existing.spriteName = item.spriteName;
    }
    project.monitors = monitors;
    // 监视器显隐不改变运行语义，不重载播放器（避免中断正在运行的脚本）。
    working.value = project;
    emit('update', JSON.stringify(project));
}

/**
 * 分类创建按钮分派。
 *
 * @param action - 变量/列表/自制积木。
 */
function handlePaletteAction(action: PaletteAction): void {
    if (action.kind === 'procedure') {
        openProcedureDialog();
        return;
    }
    openCreateData(action.kind);
}

/**
 * 复选框切换监视器（变量/列表与 opcode 报告器共用入口）。
 *
 * @param entry - 调色板条目。
 * @param event - 复选框事件。
 */
function toggleMonitorEntry(entry: PaletteEntry, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    if (entry.monitorOpcode !== undefined) {
        toggleOpcodeMonitor(entry.monitorOpcode, checked);
        return;
    }
    if (entry.dataKind === undefined) {
        return;
    }
    toggleDataMonitor(entry.dataKind, entry.dataId ?? '', checked);
}

/**
 * 打开创建变量/列表对话框。
 *
 * @param kind - 变量或列表。
 */
function openCreateData(kind: 'variable' | 'list'): void {
    dataPrompt.value = {
        kind,
        mode: 'create',
        initialName: '',
        targetId: selected.value?.isStage === true ? '' : (selected.value?.id ?? '')
    };
}

/**
 * 打开重命名对话框。
 *
 * @param kind - 变量或列表。
 * @param id - 数据 ID。
 */
function openRenameData(kind: 'variable' | 'list', id: string): void {
    const item = (kind === 'variable' ? variables.value : lists.value).find(
        candidate => candidate.id === id
    );
    if (item === undefined) {
        return;
    }
    dataPrompt.value = {kind, mode: 'rename', initialName: item.name, targetId: id};
}

/**
 * 打开数据下拉菜单。
 *
 * @param event - 点击事件（取锚点位置）。
 * @param kind - 变量或列表。
 * @param blockId - 工作区积木 ID；调色板管理按钮为 null。
 * @param field - 字段名（VARIABLE / LIST）。
 * @param id - 当前数据 ID。
 */
function openDataMenu(
    event: MouseEvent,
    kind: 'variable' | 'list',
    blockId: string | null,
    field: string | null,
    id: string
): void {
    // hideChaff：打开数据菜单时收起工作区其它弹层。
    closeWorkspaceChaff();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    dataMenu.value = {kind, x: rect.left, y: rect.bottom + 4, blockId, field, id};
}

/**
 * 监视器右键菜单（hideChaff：先收起其它弹层）。
 *
 * @param id - 监视器 ID。
 */
const openMonitorMenu = (id: string): void => {
    closeWorkspaceChaff();
    monitorMenuId.value = id;
};

/**
 * 打开「改变滑块范围」对话框（仅滑杆模式入口；hideChaff 先收其它弹层）。
 *
 * @param id - 监视器 ID。
 */
const openSliderRange = (id: string): void => {
    closeWorkspaceChaff();
    monitorMenuId.value = '';
    sliderRangeTarget.value = id;
};

/**
 * 数据下拉里可选的条目。
 */
const dataMenuItems = computed<readonly DataInfo[]>(() =>
    dataMenu.value?.kind === 'list' ? lists.value : variables.value
);

/**
 * 把当前积木的变量/列表字段切换到选中项。
 *
 * @param item - 选中的数据。
 */
function chooseDataField(item: DataInfo): void {
    const menu = dataMenu.value;
    if (menu === null || menu.blockId === null || menu.field === null) {
        return;
    }
    const project = cloneProject();
    const blocks = project.targets[selectedIndex.value]?.blocks;
    const block = blocks?.[menu.blockId];
    if (blocks === undefined || block === undefined) {
        return;
    }
    const fields = (block['fields'] ?? {}) as Record<string, unknown>;
    fields[menu.field] = [item.name, item.id];
    block['fields'] = fields;
    dataMenu.value = null;
    commit(project);
}

/**
 * 从下拉进入重命名。
 */
function renameFromMenu(): void {
    const menu = dataMenu.value;
    if (menu === null) {
        return;
    }
    dataMenu.value = null;
    openRenameData(menu.kind, menu.id);
}

/**
 * 计算一个数据 ID 在所有目标里的使用处数。
 *
 * @param project - 工程。
 * @param field - `VARIABLE` / `LIST`。
 * @param id - 数据 ID。
 * @returns 积木处数。
 */
function countDataUsages(project: ProjectJson, field: string, id: string): number {
    let count = 0;
    for (const target of project.targets) {
        for (const block of Object.values(target.blocks ?? {})) {
            const fields = block['fields'] as Record<string, unknown> | undefined;
            const value = fields?.[field];
            if (Array.isArray(value) && value[1] === id) {
                count += 1;
            }
        }
    }
    return count;
}

/**
 * 从下拉进入删除确认。
 */
function deleteFromMenu(): void {
    const menu = dataMenu.value;
    if (menu === null) {
        return;
    }
    const project = cloneProject();
    const field = menu.kind === 'variable' ? 'VARIABLE' : 'LIST';
    const item = (menu.kind === 'variable' ? variables.value : lists.value).find(
        candidate => candidate.id === menu.id
    );
    if (item === undefined) {
        return;
    }
    dataMenu.value = null;
    dataDelete.value = {
        kind: menu.kind,
        id: menu.id,
        name: item.name,
        usages: countDataUsages(project, field, menu.id)
    };
}

/**
 * 提交创建/重命名。
 *
 * @param payload - 名称与作用域。
 */
function submitDataPrompt(payload: {name: string; scope: 'global' | 'local'}): void {
    const prompt = dataPrompt.value;
    if (prompt === null) {
        return;
    }
    if (prompt.mode === 'rename') {
        renameData(prompt.kind, prompt.targetId, payload.name);
        dataPrompt.value = null;
        return;
    }
    createData(prompt.kind, payload.name, payload.scope);
    dataPrompt.value = null;
}

/**
 * 创建变量/列表并写入对应目标。
 *
 * @param kind - 变量或列表。
 * @param name - 名称。
 * @param scope - 作用域。
 */
function createData(kind: 'variable' | 'list', name: string, scope: 'global' | 'local'): void {
    const project = cloneProject();
    const stage = project.targets.find(target => target.isStage === true);
    const local = scope === 'local' ? project.targets[selectedIndex.value] : undefined;
    const target = local?.isStage === true ? stage : (local ?? stage);
    if (target === undefined) {
        return;
    }
    const id = createDataId(kind === 'variable' ? 'var' : 'list');
    const map = (kind === 'variable' ? target.variables : target.lists) ?? {};
    const value = kind === 'variable' ? 0 : [];
    if (kind === 'variable') {
        target.variables = {...map, [id]: [name, value]};
    } else {
        target.lists = {...map, [id]: [name, value]};
    }
    const monitors = [...(project.monitors ?? [])];
    const position = nextMonitorPosition(project);
    monitors.push({
        id,
        mode: kind === 'list' ? 'list' : 'default',
        // 与 master 真机一致：新建变量默认勾选监视器；列表监视器随 M4 接入。
        visible: kind === 'variable',
        x: position.x,
        y: position.y,
        variable: name,
        spriteName: local === undefined || local.isStage === true ? null : (local.name ?? null)
    });
    project.monitors = monitors;
    activeGroup.value = 'variables';
    commit(project);
}

/**
 * 重命名变量/列表，并同步所有引用与监视器。
 *
 * @param kind - 变量或列表。
 * @param id - 数据 ID。
 * @param name - 新名称。
 */
function renameData(kind: 'variable' | 'list', id: string, name: string): void {
    const project = cloneProject();
    const field = kind === 'variable' ? 'VARIABLE' : 'LIST';
    for (const target of project.targets) {
        const map = kind === 'variable' ? target.variables : target.lists;
        const entry = map?.[id];
        if (Array.isArray(entry)) {
            entry[0] = name;
        }
    }
    for (const target of project.targets) {
        for (const block of Object.values(target.blocks ?? {})) {
            const fields = block['fields'] as Record<string, unknown> | undefined;
            const value = fields?.[field];
            if (Array.isArray(value) && value[1] === id) {
                value[0] = name;
            }
        }
    }
    for (const monitor of project.monitors ?? []) {
        if (monitor.id === id) {
            monitor.variable = name;
        }
    }
    commit(project);
}

/**
 * 删除变量/列表、监视器与所有引用积木。
 */
function confirmDataDelete(): void {
    const pending = dataDelete.value;
    if (pending === null) {
        return;
    }
    const project = cloneProject();
    const field = pending.kind === 'variable' ? 'VARIABLE' : 'LIST';
    for (const target of project.targets) {
        const map = pending.kind === 'variable' ? target.variables : target.lists;
        if (map === undefined || !Object.hasOwn(map, pending.id)) {
            continue;
        }
        const next = {...map};
        delete next[pending.id];
        if (pending.kind === 'variable') {
            target.variables = next;
        } else {
            target.lists = next;
        }
    }
    project.monitors = (project.monitors ?? []).filter(monitor => monitor.id !== pending.id);
    for (const owner of project.targets) {
        removeBlocksReferencing(owner, field, pending.id);
    }
    dataDelete.value = null;
    commit(project);
}

/**
 * 删除自定义积木定义：先收集过程体链条，再从尾部向前删除， 避免过程体被当成独立脚本保留。
 *
 * @param blocks - 积木表。
 * @param definitionId - 定义块 ID。
 */
function removeDefinitionWithBody(
    blocks: Record<string, Record<string, unknown>>,
    definitionId: string
): void {
    const chain: string[] = [];
    let cursor: string | undefined = definitionId;
    while (cursor !== undefined && blocks[cursor] !== undefined && !chain.includes(cursor)) {
        chain.push(cursor);
        const next: unknown = blocks[cursor]?.['next'];
        cursor = typeof next === 'string' ? next : undefined;
    }
    for (const blockId of chain.reverse()) {
        removeBlockWithRepair(blocks, blockId);
    }
}

/**
 * 删除所有引用某变量/列表的积木（含报告器与嵌套块）。
 *
 * @param target - 目标。
 * @param field - `VARIABLE` / `LIST`。
 * @param id - 数据 ID。
 */
function removeBlocksReferencing(target: TargetJson, field: string, id: string): void {
    const blocks = target.blocks;
    if (blocks === undefined) {
        return;
    }
    const doomed = Object.entries(blocks)
        .filter(([, block]) => {
            const fields = block['fields'] as Record<string, unknown> | undefined;
            const value = fields?.[field];
            return Array.isArray(value) && value[1] === id;
        })
        .map(([blockId]) => blockId);
    for (const blockId of doomed) {
        if (blocks[blockId] !== undefined) {
            removeBlockWithRepair(blocks, blockId);
        }
    }
}

/**
 * 删除一块积木并修复父/子链接；后继脚本顶替原位置。
 *
 * @param blocks - 目标积木表。
 * @param id - 要删除的积木。
 */
function removeBlockWithRepair(blocks: Record<string, Record<string, unknown>>, id: string): void {
    const block = blocks[id];
    if (block === undefined) {
        return;
    }
    const nextId = typeof block['next'] === 'string' ? block['next'] : undefined;
    const parentId = typeof block['parent'] === 'string' ? block['parent'] : undefined;
    if (parentId !== undefined) {
        const parent = blocks[parentId];
        if (parent !== undefined && parent['next'] === id) {
            parent['next'] = nextId ?? null;
            if (nextId !== undefined) {
                const nextBlock = blocks[nextId];
                if (nextBlock !== undefined) {
                    nextBlock['parent'] = parentId;
                }
            }
        } else if (parent !== undefined) {
            const inputs = parent['inputs'] as Record<string, unknown> | undefined;
            for (const [name, value] of Object.entries(inputs ?? {})) {
                if (!Array.isArray(value) || value[1] !== id) {
                    continue;
                }
                if (nextId !== undefined) {
                    const replacement = [...value];
                    replacement[1] = nextId;
                    inputs![name] = replacement;
                    const nextBlock = blocks[nextId];
                    if (nextBlock !== undefined) {
                        nextBlock['parent'] = parentId;
                    }
                } else {
                    delete inputs![name];
                }
            }
        }
    } else if (nextId !== undefined) {
        const nextBlock = blocks[nextId];
        if (nextBlock !== undefined) {
            nextBlock['topLevel'] = true;
            nextBlock['parent'] = null;
            nextBlock['x'] = typeof block['x'] === 'number' ? block['x'] : 40;
            nextBlock['y'] = typeof block['y'] === 'number' ? block['y'] : 0;
        }
    }
    const doomed = new Set<string>();
    const collect = (blockId: string): void => {
        if (doomed.has(blockId) || blocks[blockId] === undefined) {
            return;
        }
        doomed.add(blockId);
        const inputs = blocks[blockId]?.['inputs'] as Record<string, unknown> | undefined;
        for (const value of Object.values(inputs ?? {})) {
            if (Array.isArray(value) && typeof value[1] === 'string') {
                collect(value[1]);
            }
        }
    };
    collect(id);
    for (const blockId of doomed) {
        delete blocks[blockId];
    }
}

/**
 * 打开自制积木对话框（新建）。
 */
function openProcedureDialog(): void {
    procedureDialog.value = {existing: null};
}

/**
 * 打开已有自制积木的编辑对话框。
 *
 * @param procedure - 现有签名。
 */
function openProcedureEdit(procedure: ProcedureInfo): void {
    procedureDialog.value = {existing: procedure};
}

/**
 * 所有已有自制积木的过程码（用于重名校验）。
 */
const procedureProccodes = computed<readonly string[]>(() =>
    procedures.value.map(procedure => procedure.proccode)
);

/**
 * 提交自制积木：新建插入定义，编辑同步定义/调用/参数报告器。
 *
 * @param info - 新签名。
 */
function submitProcedure(info: ProcedureInfo): void {
    const dialog = procedureDialog.value;
    if (dialog === null) {
        return;
    }
    if (dialog.existing === null) {
        insertProcedure(info);
    } else {
        updateProcedure(dialog.existing, info);
    }
    procedureDialog.value = null;
    activeGroup.value = 'my-blocks';
}

/**
 * 插入新的定义、原型与参数报告器影子块。
 *
 * @param info - 签名。
 */
function insertProcedure(info: ProcedureInfo): void {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    const blocks = {...(target.blocks ?? {})};
    let nextY = 40;
    for (const block of Object.values(blocks)) {
        if (block['topLevel'] === true && typeof block['y'] === 'number') {
            nextY = Math.max(nextY, (block['y'] as number) + 80);
        }
    }
    const definitionId = `block-${Date.now().toString(36)}-${nextBlock}`;
    nextBlock += 1;
    const prototypeId = `block-${Date.now().toString(36)}-${nextBlock}`;
    nextBlock += 1;
    const prototypeInputs: Record<string, unknown> = {};
    for (const [index, argumentId] of info.argumentIds.entries()) {
        const type = info.argumentTypes[index] ?? 'string';
        const shadowId = `block-${Date.now().toString(36)}-${nextBlock}`;
        nextBlock += 1;
        blocks[shadowId] = {
            opcode: argumentReporterOpcode(type),
            next: null,
            parent: prototypeId,
            inputs: {},
            fields: {VALUE: [info.argumentNames[index] ?? '', null]},
            shadow: true,
            topLevel: false
        };
        prototypeInputs[argumentId] = [1, shadowId];
    }
    blocks[prototypeId] = {
        opcode: 'procedures_prototype',
        next: null,
        parent: definitionId,
        inputs: prototypeInputs,
        fields: {},
        shadow: true,
        topLevel: false,
        mutation: procedureMutation(info)
    };
    blocks[definitionId] = {
        opcode: 'procedures_definition',
        next: null,
        parent: null,
        inputs: {custom_block: [1, prototypeId]},
        fields: {},
        shadow: false,
        topLevel: true,
        x: 40,
        y: nextY
    };
    target.blocks = blocks;
    commit(project);
}

/**
 * 编辑已有定义：更新签名并同步调用与参数报告器。
 *
 * @param previous - 原签名。
 * @param next - 新签名。
 */
function updateProcedure(previous: ProcedureInfo, next: ProcedureInfo): void {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    const blocks = target.blocks ?? {};
    for (const block of Object.values(blocks)) {
        if (block['opcode'] === 'procedures_definition') {
            const inputs = block['inputs'] as Record<string, unknown> | undefined;
            const reference = inputs?.['custom_block'];
            const prototypeId = Array.isArray(reference) ? reference[1] : undefined;
            const prototype = typeof prototypeId === 'string' ? blocks[prototypeId] : undefined;
            const info = readProcedureInfo(prototype);
            if (info !== null && info.proccode === previous.proccode) {
                applyProcedurePrototype(blocks, prototypeId as string, prototype, next);
                syncProcedureCalls(blocks, previous, next);
            }
        }
    }
    target.blocks = blocks;
    commit(project);
}

/**
 * 重建原型的参数影子块与 mutation。
 *
 * @param blocks - 积木表。
 * @param prototypeId - 原型 ID。
 * @param prototype - 原型积木。
 * @param info - 新签名。
 */
function applyProcedurePrototype(
    blocks: Record<string, Record<string, unknown>>,
    prototypeId: string,
    prototype: Record<string, unknown> | undefined,
    info: ProcedureInfo
): void {
    if (prototype === undefined) {
        return;
    }
    const inputs = (prototype['inputs'] ?? {}) as Record<string, unknown>;
    for (const value of Object.values(inputs)) {
        if (Array.isArray(value) && typeof value[1] === 'string') {
            delete blocks[value[1]];
        }
    }
    const nextInputs: Record<string, unknown> = {};
    for (const [index, argumentId] of info.argumentIds.entries()) {
        const type = info.argumentTypes[index] ?? 'string';
        const shadowId = `block-${Date.now().toString(36)}-${nextBlock}`;
        nextBlock += 1;
        blocks[shadowId] = {
            opcode: argumentReporterOpcode(type),
            next: null,
            parent: prototypeId,
            inputs: {},
            fields: {VALUE: [info.argumentNames[index] ?? '', null]},
            shadow: true,
            topLevel: false
        };
        nextInputs[argumentId] = [1, shadowId];
    }
    prototype['inputs'] = nextInputs;
    prototype['mutation'] = procedureMutation(info);
}

/**
 * 同步所有调用块：签名、参数输入与参数报告器名称。
 *
 * @param blocks - 积木表。
 * @param previous - 原签名。
 * @param next - 新签名。
 */
function syncProcedureCalls(
    blocks: Record<string, Record<string, unknown>>,
    previous: ProcedureInfo,
    next: ProcedureInfo
): void {
    for (const block of Object.values(blocks)) {
        if (block['opcode'] === 'procedures_call') {
            const info = readProcedureInfo(block);
            if (info === null || info.proccode !== previous.proccode) {
                continue;
            }
            const inputs = (block['inputs'] ?? {}) as Record<string, unknown>;
            const mapped: Record<string, unknown> = {};
            for (const [index, argumentId] of next.argumentIds.entries()) {
                const oldIndex = previous.argumentIds.indexOf(argumentId);
                const oldId = oldIndex >= 0 ? previous.argumentIds[oldIndex] : undefined;
                const existing = oldId === undefined ? undefined : inputs[oldId];
                mapped[argumentId] = existing ?? [1, [10, next.argumentDefaults[index] ?? '']];
            }
            block['inputs'] = mapped;
            block['mutation'] = procedureMutation(next);
        }
        if (
            block['opcode'] === 'argument_reporter_string_number' ||
            block['opcode'] === 'argument_reporter_boolean'
        ) {
            const fields = (block['fields'] ?? {}) as Record<string, unknown>;
            const value = fields['VALUE'];
            if (!Array.isArray(value)) {
                continue;
            }
            const index = previous.argumentNames.indexOf(String(value[0]));
            if (index < 0 || next.argumentNames[index] === undefined) {
                continue;
            }
            fields['VALUE'] = [next.argumentNames[index], null];
            block['fields'] = fields;
            block['opcode'] = argumentReporterOpcode(next.argumentTypes[index] ?? 'string');
        }
    }
}

/**
 * 删除自制积木定义（连同过程体）并移除全部调用。
 */
function deleteProcedure(): void {
    const info = procedureDialog.value?.existing ?? null;
    if (info === null) {
        return;
    }
    procedureDialog.value = null;
    procedureDelete.value = info;
}

/**
 * 确认删除定义。
 */
function confirmProcedureDelete(): void {
    const info = procedureDelete.value;
    if (info === null) {
        return;
    }
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks;
    if (blocks === undefined) {
        procedureDelete.value = null;
        return;
    }
    const callIds = Object.entries(blocks)
        .filter(([, block]) => {
            const procedureInfo = readProcedureInfo(block);
            return (
                block['opcode'] === 'procedures_call' && procedureInfo?.proccode === info.proccode
            );
        })
        .map(([blockId]) => blockId);
    for (const blockId of callIds) {
        removeBlockWithRepair(blocks, blockId);
    }
    for (const [blockId, block] of Object.entries(blocks)) {
        if (block['opcode'] !== 'procedures_definition') {
            continue;
        }
        const inputs = block['inputs'] as Record<string, unknown> | undefined;
        const reference = inputs?.['custom_block'];
        const prototypeId = Array.isArray(reference) ? reference[1] : undefined;
        const prototype = typeof prototypeId === 'string' ? blocks[prototypeId] : undefined;
        const definitionInfo = readProcedureInfo(prototype);
        if (definitionInfo?.proccode === info.proccode) {
            removeDefinitionWithBody(blocks, blockId);
            break;
        }
    }
    procedureDelete.value = null;
    commit(project);
}

/**
 * 命名对话框的重名候选。
 */
const dataPromptNames = computed<readonly string[]>(() => {
    const prompt = dataPrompt.value;
    if (prompt === null) {
        return [];
    }
    const source = prompt.kind === 'variable' ? variables.value : lists.value;
    return source
        .filter(item => prompt.mode !== 'rename' || item.id !== prompt.targetId)
        .map(item => item.name);
});

/**
 * 删除确认文案。
 */
const dataDeleteMessage = computed(() => {
    const pending = dataDelete.value;
    if (pending === null) {
        return '';
    }
    const noun =
        pending.kind === 'variable'
            ? t('editor.variablePrompt.variable')
            : t('editor.variablePrompt.list');
    return t('editor.dialogs.deleteDataMessage', {
        usages: pending.usages,
        name: pending.name,
        noun
    });
});

/**
 * 自制积木删除确认文案。
 */
const procedureDeleteMessage = computed(() => {
    const info = procedureDelete.value;
    if (info === null) {
        return '';
    }
    return t('editor.dialogs.deleteProcedureMessage', {name: procedureName(info.proccode)});
});

/**
 * 当前目标的积木 JSON（布局输入）。
 */
const selectedBlocksJson = computed(() => JSON.stringify(selected.value?.blocks ?? {}));

/**
 * 当前目标的积木表（拖拽拆开与插入要按它算父子关系）。
 */
const selectedBlocks = computed(
    () => (selected.value?.blocks ?? {}) as Record<string, Record<string, unknown>>
);

/**
 * 帽子积木 ID（事件类，轮廓不画顶部凹槽）。
 */
const hatBlockIds = computed<ReadonlySet<string>>(
    () =>
        new Set(
            Object.entries((selected.value?.blocks ?? {}) as Record<string, {opcode?: unknown}>)
                .filter(
                    ([, block]) =>
                        typeof block.opcode === 'string' && block.opcode.startsWith('event_when')
                )
                .map(([id]) => id)
        )
);

/**
 * 积木实例 id → opcode（工程 JSON 里带着）。
 *
 * 显示列表只有积木实例 id，空槽的 Boolean 检查要靠 opcode 查上游登记表。
 *
 * @param blockId - 积木实例 id。
 * @returns Opcode；查不到时 undefined。
 */
function opcodeOfBlock(blockId: string): string | undefined {
    const blocks = (selected.value?.blocks ?? {}) as Record<string, {opcode?: unknown}>;
    const opcode = blocks[blockId]?.opcode;
    return typeof opcode === 'string' ? opcode : undefined;
}

/**
 * 上游输入槽 check 登记表（wasm ABI 给出）。
 *
 * @returns 登记表条目；引擎未就绪或核心报错时返回空表（按没有 Boolean 检查处理）。
 */
function inputChecks(): readonly BlockInputCheck[] {
    const session = player?.getCoreSession() ?? null;
    if (session === null) {
        return [];
    }
    try {
        return session.blockInputChecks();
    } catch {
        return [];
    }
}

/**
 * 刷新积木显示列表。
 */
const refreshBlocks = (): void => {
    const elements = layoutWithTextMetrics(
        metrics => player?.layoutBlocks(selectedBlocksJson.value, locale.value, metrics) ?? []
    );
    blockElements.value = markBooleanSlots(elements, opcodeOfBlock, inputChecks());
};

watch(selectedBlocksJson, refreshBlocks);
watch(palette, refreshPalettePreviews, {deep: true});

/**
 * 语言切换：工作区按 key 重建（保留 x/y 与脚本结构），调色板滚动位置按像素恢复。
 */
watch(locale, () => {
    const scroller = paletteScroll.value;
    const previousScrollTop = scroller?.scrollTop ?? 0;
    refreshPalettePreviews();
    refreshBlocks();
    // 音乐下拉文案随语言变化：丢弃缓存，打开中的下拉重新拉取。
    musicMenuOptions.value = {DRUM: [], INSTRUMENT: []};
    const editor = fieldEditor.value;
    if (editor !== null && (editor.input === 'DRUM' || editor.input === 'INSTRUMENT')) {
        void fetchMusicMenuOptions(editor.input);
    }
    void nextTick(() => {
        if (scroller !== null) {
            scroller.scrollTop = previousScrollTop;
        }
    });
});

// 切换目标时清掉积木选择。
watch(
    () => working.value.targets,
    () => {
        void refreshSpriteThumbs();
    },
    {deep: true}
);

/* —— 只读代码侧栏（N3-C2）：状态与重算 —— */

// 代码侧栏是否打开
const codeViewOpen = ref(false);
// 编辑列宽不足阈值时切换为覆盖显示
const codeOverlay = ref(false);

/* —— 工作区布局（列宽拖拽 + 列折叠） —— */

// 调色板列宽（px）：用户拖出来的宽度，恒 ≥ 250px（1:1 恒定量）。
const paletteWidth = ref(PALETTE_MIN_WIDTH);
// 代码列宽（px）：null = 用户没拖过，沿用样式表默认（分栏 38%，覆盖模式整块画布区）。
const codeWidth = ref<number | null>(null);
// 调色板列是否收起（整列隐藏）。
const paletteCollapsed = ref(false);
// 舞台列是否收起（整列隐藏）。
const stageCollapsed = ref(false);
// 编辑列宽（px）：夹宽与分栏 / 覆盖判定共用。
const editorMainWidth = ref(0);

// 当前布局（持久化用）。
const workspaceLayout = computed<WorkspaceLayout>(() => ({
    paletteWidth: paletteWidth.value,
    codeWidth: codeWidth.value,
    paletteCollapsed: paletteCollapsed.value,
    stageCollapsed: stageCollapsed.value
}));

// 调色板列实际落下的宽度（px）：用户值按当前编辑列宽夹紧。
const paletteWidthApplied = computed(() =>
    resolvePaletteWidth(paletteWidth.value, editorMainWidth.value)
);

// 调色板列宽上限（px）：编辑列宽的 40%。
const paletteWidthMax = computed(() => paletteWidthLimit(editorMainWidth.value));

// 调色板列参与布局计算的有效宽度（px）：用实际落下的宽度（收起时按 0 算）。
// 不用用户想要的宽度：那可能大于 40% 上限，代码列宽会按不存在的宽度去算。
const paletteWidthEffective = computed(() =>
    effectivePaletteWidth(paletteWidthApplied.value, paletteCollapsed.value)
);

// 代码列实际落下的宽度（px）：用户值按当前编辑列宽夹紧；没拖过时为 null（沿用样式表默认）。
const codeWidthApplied = computed(() =>
    codeWidth.value === null
        ? null
        : resolveCodeWidth(
              codeWidth.value,
              editorMainWidth.value,
              paletteWidthEffective.value,
              codeOverlay.value ? 0 : MIN_CANVAS_WIDTH
          )
);

// 代码列宽上限（px）：调色板收起后不再扣那一列。
const codeWidthMax = computed(() =>
    codeWidthLimit(
        editorMainWidth.value,
        paletteWidthEffective.value,
        codeOverlay.value ? 0 : MIN_CANVAS_WIDTH
    )
);

// 代码列当前宽度（px）：给分隔条的 aria-valuenow / 拖拽起点用。
const codeWidthCurrent = computed(
    () =>
        codeWidthApplied.value ??
        resolveCurrentCodeWidth(
            null,
            editorMainWidth.value,
            paletteWidthEffective.value,
            codeOverlay.value
        )
);

// 覆盖模式下面板盖满画布区时，面板左缘与调色板右缘是同一条边界：只留代码分隔条。
const codeBoundaryShared = computed(() =>
    isCodeBoundaryShared({
        editorWidth: editorMainWidth.value,
        codeWidthCurrent: codeWidthCurrent.value,
        paletteWidth: paletteWidthApplied.value,
        paletteCollapsed: paletteCollapsed.value,
        codeOpen: codeViewOpen.value,
        overlay: codeOverlay.value
    })
);
// 当前角色的生成 TS 文本（防抖重算后更新）
const codeText = ref('');
// 行内提示（块 ID → 引擎布局的本地化文案）
const codeHints = ref<EmitHints>({});
// 运行高亮的块 ID 集合（轮询 glow 线程）
const codeGlowIds = ref<ReadonlySet<string>>(new Set());
// 防抖定时器（积木编辑后 ≤150ms 重算）
let codeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
// 运行高亮轮询定时器
let codeGlowTimer: ReturnType<typeof setInterval> | null = null;
// 编辑列宽度观察器（覆盖模式判定）
let codeWidthObserver: ResizeObserver | null = null;
// 分栏 / 覆盖切换的列宽阈值（px）：分栏模式要把分类栏 60px、调色板 250px、
// 最低可读工作区（约 18rem）与最低可读代码列（工具行一行放得下）一起放下，
// 低于阈值就由覆盖模式接管（代码面板盖住工作区列），不再出现
// 「分栏装不下、覆盖又没接管」的空档。
const CODE_SPLIT_MIN_WIDTH = 960;
// 积木编辑后的重算防抖（毫秒）
const CODE_RECOMPUTE_DEBOUNCE_MS = 150;
// 运行高亮轮询间隔（毫秒）
const CODE_GLOW_POLL_MS = 120;

// 代码文件的显示名：角色名或「舞台」
const codeFileLabel = computed(() =>
    isStage.value ? t('codeView.stageName') : (selected.value?.name ?? '')
);

// 代码文件名（与发射器的命名规则同源，避免两处 slug 漂移）
const codeFileName = computed(() => {
    const target = selected.value;
    if (target === undefined) {
        return 'target.ts';
    }
    return codeFileNameOf(target.name ?? '', target.isStage === true);
});

// 舞台目标的 JSON（发射器取全局变量 / 列表用）
const stageTargetJson = computed(
    () => working.value.targets.find(item => item.isStage === true) ?? null
);

/**
 * 用引擎布局结果建行内提示表（块 ID → 本地化积木文案）。
 *
 * @returns 提示表；引擎未就绪时为空表。
 */
function buildCodeHints(): EmitHints {
    const session = player?.getCoreSession() ?? null;
    if (session === null || selected.value === undefined) {
        return {};
    }
    try {
        const elements = session.layoutBlocks(selectedBlocksJson.value, locale.value);
        const hints: Record<string, string> = {};
        for (const element of elements) {
            if (
                (element.kind !== 'text' && element.kind !== 'slot') ||
                element.blockId === '' ||
                element.text === ''
            ) {
                continue;
            }
            hints[element.blockId] =
                hints[element.blockId] === undefined
                    ? element.text
                    : `${hints[element.blockId]} ${element.text}`;
        }
        return hints;
    } catch {
        // 布局失败不打断面板：没有提示也只少注释文案。
        return {};
    }
}

/**
 * 立即重算当前角色的代码文本（切角色 / 开面板 / 切语言时用）。
 */
function recomputeCodeNow(): void {
    const target = selected.value;
    if (target === undefined) {
        codeText.value = '';
        codeHints.value = {};
        return;
    }
    const stageJson = target.isStage === true ? null : stageTargetJson.value;
    codeHints.value = buildCodeHints();
    codeText.value = emitTargetFile({
        name: target.name ?? '',
        isStage: target.isStage === true,
        blocks: target.blocks ?? {},
        variables: target.variables ?? {},
        lists: target.lists ?? {},
        stage:
            stageJson === null
                ? null
                : {variables: stageJson.variables ?? {}, lists: stageJson.lists ?? {}},
        hints: codeHints.value
    }).text;
}

/**
 * 防抖重算（积木编辑后 ≤150ms 只算一次）。
 */
function scheduleCodeRecompute(): void {
    if (codeDebounceTimer !== null) {
        clearTimeout(codeDebounceTimer);
    }
    codeDebounceTimer = setTimeout(() => {
        codeDebounceTimer = null;
        if (codeViewOpen.value) {
            recomputeCodeNow();
        }
    }, CODE_RECOMPUTE_DEBOUNCE_MS);
}

/**
 * 轮询运行线程，把当前角色的发光块 ID 同步给面板；停止后自动清空。
 */
function pollCodeGlow(): void {
    // 核心用「target.id，缺省回退名字」作线程的目标标识（build.rs build_target），
    // sb3 的 targets[] 通常没有 id，所以这里也必须回退到名字才能对上。
    const targetId = selected.value?.id ?? selected.value?.name ?? '';
    const ids = new Set<string>();
    for (const thread of player?.glowThreads() ?? []) {
        if (thread.targetId === targetId) {
            ids.add(thread.glowBlock);
        }
    }
    // 只在内容变化时替换，避免每拍触发无谓的响应式更新。
    const previous = codeGlowIds.value;
    const changed = ids.size !== previous.size || [...ids].some(id => !previous.has(id));
    if (changed) {
        codeGlowIds.value = ids;
    }
}

// 面板打开时：立即算一次、启动高亮轮询；关闭时清掉定时器。
watch(codeViewOpen, open => {
    if (open) {
        recomputeCodeNow();
        if (codeGlowTimer === null) {
            codeGlowTimer = setInterval(pollCodeGlow, CODE_GLOW_POLL_MS);
        }
    } else {
        if (codeGlowTimer !== null) {
            clearInterval(codeGlowTimer);
            codeGlowTimer = null;
        }
        codeGlowIds.value = new Set<string>();
    }
});

// 编辑中的积木变化 / 语言切换：面板开着才防抖重算。
watch([selectedBlocksJson, locale], () => {
    if (codeViewOpen.value) {
        scheduleCodeRecompute();
    }
});

// 切角色：关闭防抖定时器并立即切文件。
watch(selectedIndex, () => {
    if (codeDebounceTimer !== null) {
        clearTimeout(codeDebounceTimer);
        codeDebounceTimer = null;
    }
    if (codeViewOpen.value) {
        recomputeCodeNow();
    }
});

/**
 * 编辑列宽度变化：低于阈值切覆盖显示（画布 / 代码二选一）。
 *
 * @param width - 编辑列内容宽度（px）。
 */
function onEditorMainResize(width: number): void {
    editorMainWidth.value = width;
    codeOverlay.value = width < CODE_SPLIT_MIN_WIDTH;
    // 窗口尺寸变化只重新落样式：不改用户拖出来的宽度，也不写偏好
    // （临时夹紧的值不该盖掉用户的意图，窗口变宽后要能恢复原宽）。
    applyWorkspaceLayout();
}

/**
 * 把当前布局写进容器的自定义属性：栅格、分隔条与代码面板宽度都跟着变。
 */
function applyWorkspaceLayout(): void {
    const element = editorMainEl.value;
    if (element === null) {
        return;
    }
    element.style.setProperty('--palette-width', `${paletteWidthApplied.value}px`);
    if (codeWidthApplied.value === null) {
        // 没拖过：删掉内联值，回到样式表默认（分栏 38% / 覆盖模式整块画布区）。
        element.style.removeProperty('--code-width');
        return;
    }
    element.style.setProperty('--code-width', `${codeWidthApplied.value}px`);
}

/**
 * 拖拽中：只写容器自定义属性，不落响应式状态（编辑器组件很大，逐帧落状态会卡）。
 *
 * @param width - 新宽度（px）。
 */
function onPaletteResize(width: number): void {
    editorMainEl.value?.style.setProperty('--palette-width', `${width}px`);
}

/**
 * 拖拽结束：状态在这里才落，并持久化。
 *
 * @param width - 最终宽度（px）。
 */
function onPaletteCommit(width: number): void {
    paletteWidth.value = width;
    applyWorkspaceLayout();
    saveWorkspaceLayout(workspaceLayout.value);
}

/**
 * 拖拽中：只写容器自定义属性，不落响应式状态。
 *
 * @param width - 新宽度（px）。
 */
function onCodeResize(width: number): void {
    editorMainEl.value?.style.setProperty('--code-width', `${width}px`);
}

/**
 * 拖拽结束：状态在这里才落，并持久化。
 *
 * @param width - 最终宽度（px）。
 */
function onCodeCommit(width: number): void {
    codeWidth.value = width;
    applyWorkspaceLayout();
    saveWorkspaceLayout(workspaceLayout.value);
}

/**
 * 切换调色板列的收起状态（整列隐藏，展开恢复原宽）。
 */
function togglePaletteCollapsed(): void {
    paletteCollapsed.value = !paletteCollapsed.value;
    openNavMenu.value = null;
    // 收起后代码列上限变大，内联的 --code-width 要跟着重算。
    applyWorkspaceLayout();
    saveWorkspaceLayout(workspaceLayout.value);
}

/**
 * 切换代码列的收起状态（宽度不受影响，收起再展开仍是拖过的宽度）。
 */
function toggleCodeColumn(): void {
    codeViewOpen.value = !codeViewOpen.value;
    openNavMenu.value = null;
}

/**
 * 切换舞台列的收起状态（整列隐藏，展开恢复原宽）。
 */
function toggleStageCollapsed(): void {
    stageCollapsed.value = !stageCollapsed.value;
    openNavMenu.value = null;
    applyWorkspaceLayout();
    saveWorkspaceLayout(workspaceLayout.value);
}

watch(soundItems, items => {
    if (selectedSoundIndex.value >= items.length) {
        selectedSoundIndex.value = Math.max(0, items.length - 1);
    }
});

watch(selectedIndex, () => {
    selectedSoundIndex.value = 0;
});

watch(selectedIndex, () => {
    selectedBlock.value = null;
    fieldEditor.value = null;
});

/**
 * 屏幕坐标 → 舞台坐标。
 */
const stagePoint = (event: PointerEvent): {x: number; y: number} | null => {
    const element = canvas.value;
    if (element === null) {
        return null;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
        return null;
    }
    return {
        x: ((event.clientX - rect.left) / rect.width) * 480 - 240,
        y: 180 - ((event.clientY - rect.top) / rect.height) * 360
    };
};

/**
 * 按下舞台：命中角色则准备拖拽。
 */
const stagePointerDown = (event: PointerEvent): void => {
    const point = stagePoint(event);
    if (point === null) {
        return;
    }
    const id = player?.hitTest(point.x, point.y);
    if (id === null || id === undefined) {
        return;
    }
    const target = working.value.targets.find(item => (item.id ?? item.name) === id);
    if (target === undefined || target.isStage === true) {
        return;
    }
    stageDrag.value = {
        id,
        name: target.name ?? t('editor.defaults.sprite'),
        x: point.x,
        y: point.y,
        moved: false
    };
};

/**
 * 拖动中：更新虚影。
 */
const stagePointerMove = (event: PointerEvent): void => {
    const drag = stageDrag.value;
    const point = stagePoint(event);
    if (drag === null || point === null) {
        return;
    }
    drag.x = point.x;
    drag.y = point.y;
    drag.moved = true;
    player?.setDragOverride(drag.id, drag.x, drag.y);
};

/**
 * 松开：落点写回工程并重载。
 */
const stagePointerUp = (): void => {
    const drag = stageDrag.value;
    stageDrag.value = null;
    player?.setDragOverride(null);
    if (drag === null || !drag.moved) {
        return;
    }
    const project = cloneProject();
    const target = project.targets.find(item => (item.id ?? item.name) === drag.id);
    if (target === undefined) {
        return;
    }
    target.x = Math.max(-240, Math.min(240, Math.round(drag.x)));
    target.y = Math.max(-180, Math.min(180, Math.round(drag.y)));
    // 只改位置：写入工程并原地补丁，不重载运行时（脚本继续跑）。
    history.value = [...history.value.slice(-49), JSON.stringify(working.value)];
    future.value = [];
    working.value = project;
    const text = JSON.stringify(project);
    emit('update', text);
    player?.patchPosition(drag.id, target.x ?? 0, target.y ?? 0);
};

/**
 * 应用画板导出：覆盖原素材或追加为新造型，支持位图 PNG 与矢量 SVG 两种导出。
 *
 * 素材键在入口解析（不依赖后续 currentCostume 变化）；写盘后用最新工程状态提交，随下次手动保存写回。 覆盖路径有意不照官方「写入新
 * md5ext、再把引用换过去」的做法：画板每次笔画的自动提交都会覆盖 一次素材，若每次都换素材键，素材目录里会无限堆积旧文件；这里改为同一 md5ext 原地覆盖 + 刷缓存 +
 * 重载运行时皮肤，工程 JSON 不变。
 *
 * @param payload - 画板导出载荷。
 */
const applyPaint = async (payload: PaintApplyPayload): Promise<void> => {
    if (props.writeAsset === undefined) {
        failure.value = t('editor.errors.hostNoAssetWrite');
        return;
    }
    // 矢量导出把 SVG 文本按 UTF-8 编成素材字节；缺省仍是画板 PNG。
    const isVector = payload.format === 'vector';
    const bytes: ArrayBuffer = isVector
        ? (new TextEncoder().encode(payload.svg ?? '').buffer as ArrayBuffer)
        : payload.bytes;
    // 入口同步解析素材键；追加时名字按现有造型数推导并去重。
    const target = working.value.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    let name = payload.md5ext ?? '';
    let addNew = false;
    if (payload.replace === true) {
        // 「位图↔矢量转换」（P5）：原地替换当前条目——不改名、不增减条目。
        // 写新素材键（转换会改变字节内容，旧键可能仍被撤销历史引用），再整体替换条目字段。
        const index = target.currentCostume ?? 0;
        const costume = ((target.costumes ?? []) as Array<Record<string, unknown>>)[index];
        if (costume === undefined) {
            return;
        }
        const extension = isVector ? 'svg' : 'png';
        const nextKey = `${Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
            byte.toString(16).padStart(2, '0')
        ).join('')}.${extension}`;
        const previousCenterX = costume['rotationCenterX'];
        const previousCenterY = costume['rotationCenterY'];
        try {
            props.assets.put(nextKey, bytes);
            await props.writeAsset(nextKey, bytes);
            const project = cloneProject();
            const fresh = project.targets[selectedIndex.value];
            const freshCostume = ((fresh?.costumes ?? []) as Array<Record<string, unknown>>)[
                fresh?.currentCostume ?? 0
            ];
            if (fresh === undefined || freshCostume === undefined) {
                return;
            }
            freshCostume['md5ext'] = nextKey;
            freshCostume['dataFormat'] = extension;
            freshCostume['bitmapResolution'] = payload.bitmapResolution ?? 1;
            // 旋转中心：矢量取载荷值（缺省沿用旧值）；位图取载荷值，缺省画布中心。
            freshCostume['rotationCenterX'] =
                payload.rotationCenterX ?? (isVector ? previousCenterX : PAINT_ROTATION_CENTER_X);
            freshCostume['rotationCenterY'] =
                payload.rotationCenterY ?? (isVector ? previousCenterY : PAINT_ROTATION_CENTER_Y);
            commit(project);
        } catch (cause) {
            failure.value = cause instanceof Error ? cause.message : String(cause);
        }
        return;
    }
    if (payload.overwrite && name !== '') {
        // 覆盖：确认素材键仍属于当前造型的当前条目，避免写错素材。
        const index = target.currentCostume ?? 0;
        const costume = (target.costumes ?? [])[index] as {md5ext?: unknown} | undefined;
        if (costume?.md5ext !== name) {
            addNew = true;
        }
    } else {
        addNew = true;
    }
    if (addNew) {
        const list = (target.costumes ?? []) as Array<Record<string, unknown>>;
        const names = list.map(item => String(item['name'] ?? ''));
        const base = isStage.value
            ? t('editor.defaults.backdrop', {index: list.length + 1})
            : t('editor.defaults.costume', {index: list.length + 1});
        // 素材键沿用内容寻址约定：随机 md5 + 按导出格式选扩展名。
        name = `${Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
            byte.toString(16).padStart(2, '0')
        ).join('')}.${isVector ? 'svg' : 'png'}`;
        // 上传/随机/库会带显示名（文件名去扩展名或素材名）；与现有条目重名时照官方 unusedName 顺延。
        const desired = (payload.name ?? '').trim();
        const displayName =
            desired === ''
                ? uniqueAssetName(names, base)
                : names.includes(desired)
                  ? uniqueAssetName(names, desired)
                  : desired;
        const entry: Record<string, unknown> = {
            name: displayName,
            md5ext: name,
            dataFormat: isVector ? 'svg' : 'png',
            bitmapResolution: 1,
            rotationCenterX: isVector
                ? (payload.rotationCenterX ?? PAINT_ROTATION_CENTER_X)
                : PAINT_ROTATION_CENTER_X,
            rotationCenterY: isVector
                ? (payload.rotationCenterY ?? PAINT_ROTATION_CENTER_Y)
                : PAINT_ROTATION_CENTER_Y
        };
        // 提交阶段再挂条目：写盘失败就不动工程。
        try {
            props.assets.put(name, bytes);
            await props.writeAsset(name, bytes);
            const project = cloneProject();
            const fresh = project.targets[selectedIndex.value];
            if (fresh === undefined) {
                return;
            }
            const costumes = [...((fresh.costumes ?? []) as Array<Record<string, unknown>>), entry];
            fresh.costumes = costumes;
            fresh.currentCostume = costumes.length - 1;
            commit(project);
        } catch (cause) {
            failure.value = cause instanceof Error ? cause.message : String(cause);
        }
        return;
    }
    // 覆盖：写盘 + 刷缓存后重载运行时皮肤；矢量导出按内容 bbox 裁剪了 viewBox，
    // 旋转中心随载荷写回当前造型条目，否则舞台与画板重进都按旧中心锚定导致内容错位。
    try {
        props.assets.put(name, bytes);
        await props.writeAsset(name, bytes);
        const project = cloneProject();
        const fresh = project.targets[selectedIndex.value];
        const costume = ((fresh?.costumes ?? []) as Array<Record<string, unknown>>)[
            fresh?.currentCostume ?? 0
        ];
        const center =
            isVector && costume !== undefined
                ? rotationCenterUpdate(
                      costume,
                      name,
                      payload.rotationCenterX,
                      payload.rotationCenterY
                  )
                : null;
        if (center !== null && costume !== undefined) {
            costume['rotationCenterX'] = center.rotationCenterX;
            costume['rotationCenterY'] = center.rotationCenterY;
        }
        commit(project);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 切到造型 tab 并激活画板工具（角色面板“画/绘制”入口）。
 *
 * @param tool - 要激活的工具。
 */
const activatePaint = (tool: PaintTool): void => {
    activeTab.value = 'costume';
    paintToolToken += 1;
    paintToolRequest.value = {tool, token: paintToolToken};
};

/**
 * 探活 Git；失败按不可用处理，不打断编辑器。
 */
async function refreshGitAvailability(): Promise<void> {
    try {
        gitAvailability.value = await desktopProjects.gitAvailable();
    } catch {
        // 探活失败与「未安装」同义：按钮置灰，不弹错误
        gitAvailability.value = {available: false, version: ''};
    }
}

/**
 * 打开版本面板（非仓库 / Git 不可用时按钮本身已隐藏或禁用）。
 */
function openGitPanel(): void {
    if (!gitButtonVisible.value || gitButtonDisabled.value) {
        return;
    }
    gitPanelOpen.value = true;
}

/**
 * 关闭版本面板。
 */
function closeGitPanel(): void {
    gitPanelOpen.value = false;
}

/**
 * 打开「作品文件夹…」弹窗（设置菜单项；非仓库也可用）。
 */
function openFolderDialog(): void {
    openNavMenu.value = null;
    folderDialogOpen.value = true;
}

/**
 * 打开设备面板（设置菜单项；打开后立即扫描蓝牙外设）。
 */
function openDevicePanel(): void {
    openNavMenu.value = null;
    devicePanelOpen.value = true;
}

/**
 * 运行时实例访问器（PaintEditor 用 wasm 画板出口）。
 */
const getPlayer = (): Player | null => player;

onMounted(async () => {
    window.addEventListener('keydown', onStageKey);
    window.addEventListener('keydown', onEditorKey);
    window.addEventListener('pointerdown', closeNavMenu);
    window.addEventListener('resize', onWindowResize);
    void refreshGitAvailability();
    // 工作区布局：先读偏好（调色板宽、代码宽与两列的折叠状态）。
    const storedLayout = loadWorkspaceLayout();
    paletteWidth.value = storedLayout.paletteWidth;
    codeWidth.value = storedLayout.codeWidth;
    paletteCollapsed.value = storedLayout.paletteCollapsed;
    stageCollapsed.value = storedLayout.stageCollapsed;
    applyWorkspaceLayout();
    // 代码侧栏：观察编辑列宽度，低于 CODE_SPLIT_MIN_WIDTH(960) 切覆盖显示。
    const editorMain = editorMainEl.value;
    if (editorMain !== null) {
        codeWidthObserver = new ResizeObserver(entries => {
            for (const entry of entries) {
                onEditorMainResize(entry.contentRect.width);
            }
        });
        codeWidthObserver.observe(editorMain);
    }
    if (initialProject === null) {
        failure.value = t('editor.errors.projectLoadFailed');
        emit('loadError');
        return;
    }
    void refreshSpriteThumbs();
    const firstSprite = working.value.targets.findIndex(target => target.isStage !== true);
    selectedIndex.value = firstSprite >= 0 ? firstSprite : 0;
    const element = canvas.value;
    if (element === null) {
        failure.value = t('editor.errors.canvasNotReady');
        emit('loadError');
        return;
    }
    try {
        player = new Player(element, next => {
            state.value = next;
            refreshControlState();
        });
        await player.load(props.projectJson, props.assets);
        player.start();
        engineReady.value = true;
        refreshBlocks();
        refreshPalettePreviews();
        emit('ready');
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
        emit('loadError');
    }
});

watch(
    () => props.paused,
    paused => {
        if (paused === true) {
            player?.stop();
        }
    }
);

/**
 * 撤销/重做快捷键（输入控件内不拦截）。
 */
const onEditorKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
        // Esc 逐层关闭：先步骤卡，再教程库弹层、扩展库页，最后各菜单/选择器
        if (activeDeckId.value !== null) {
            closeCards();
            return;
        }
        if (tutorialsOpen.value) {
            closeTutorials();
            return;
        }
        if (extensionLibraryOpen.value) {
            closeExtensionLibrary();
            return;
        }
        openNavMenu.value = null;
        spriteMenuIndex.value = null;
        spriteDeletePrompt.value = null;
        costumeDeletePrompt.value = null;
        sliderRangeTarget.value = '';
        closeWorkspaceChaff();
        picker.value = null;
        blockCanvas.value?.focusWorkspace();
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        save();
        return;
    }
    // Delete/Backspace 删除选中积木（输入框/文本域里不拦截）。
    if (event.key === 'Delete' || event.key === 'Backspace') {
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
            return;
        }
        if (selectedBlock.value !== null && fieldEditor.value === null) {
            event.preventDefault();
            deleteSelected();
        }
        return;
    }
    if ((event.ctrlKey || event.metaKey) === false || event.key.toLowerCase() !== 'z') {
        return;
    }
    if (activeTab.value === 'sound') {
        // 声音 tab 内撤销归声音编辑器（其窗口监听会处理并 stopPropagation）。
        return;
    }
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return;
    }
    event.preventDefault();
    if (event.shiftKey) {
        redo();
    } else {
        undo();
    }
};

onBeforeUnmount(() => {
    window.removeEventListener('pointerdown', closeNavMenu);
    window.removeEventListener('resize', onWindowResize);
    if (spriteAddCloseTimer !== null) {
        clearTimeout(spriteAddCloseTimer);
    }
    if (backdropAddCloseTimer !== null) {
        clearTimeout(backdropAddCloseTimer);
    }
    // 代码侧栏：清防抖 / 轮询定时器与列宽观察器。
    if (codeDebounceTimer !== null) {
        clearTimeout(codeDebounceTimer);
    }
    if (codeGlowTimer !== null) {
        clearInterval(codeGlowTimer);
    }
    codeWidthObserver?.disconnect();
    codeWidthObserver = null;
    player?.dispose();
    player = null;
});

/**
 * 刷新绿旗/停止按钮的激活态。
 *
 * 判据取核心的实时未结束线程数（core/src/abi/tick.rs 的 tesslo_running_threads），不用帧缓存的 threadCount。
 */
function refreshControlState(): void {
    const session = player?.getCoreSession() ?? null;
    const activeThreads = session === null ? 0 : session.activeThreadCount();
    controlState.value = resolveControlState(activeThreads);
}

/**
 * 绿旗：普通点击启动；Shift+点击切换加速且不启动（master green-flag 容器行为）。
 *
 * @param event - 点击事件。
 */
const start = (event: MouseEvent): void => {
    if (event.shiftKey) {
        toggleTurbo();
        return;
    }
    failure.value = '';
    player?.start();
};

// 上一次绿旗抬起记录（触屏双击判定用）；null 表示无
let lastFlagTap: TapPoint | null = null;

/**
 * 绿旗激活：鼠标保持「点击启动」；触屏加双击切换全屏（等价右上角全屏按钮， 间隔/位移用触屏阈值表）。第一击照常启动运行，第二击只切全屏、不再重启。
 *
 * @param event - 点击事件。
 */
function handleFlagClick(event: MouseEvent): void {
    if (!touchEnabled.value) {
        start(event);
        return;
    }
    const current: TapPoint = {x: event.clientX, y: event.clientY, time: performance.now()};
    const doubled = isDoubleTap(
        lastFlagTap,
        current,
        TOUCH_THRESHOLDS.DOUBLE_TAP_MS,
        TOUCH_THRESHOLDS.DOUBLE_TAP_MAX_PX
    );
    lastFlagTap = current;
    if (doubled) {
        lastFlagTap = null;
        toggleFullscreen();
        return;
    }
    start(event);
}

/**
 * 把运行期列表内容整表写回工程（停止 / 保存时调用）。
 *
 * 运行期列表是存储本体（热改只改运行时），不回写就会在保存后丢失。 只同步已存在的列表项，不重载播放器（允许在停止态继续保留画面）。
 *
 * @returns 是否有列表内容被写回。
 */
const syncRuntimeLists = (): boolean => {
    const session = player?.getCoreSession() ?? null;
    if (session === null) {
        return false;
    }
    const project = cloneProject();
    let changed = false;
    for (const target of project.targets) {
        const lists = target.lists ?? {};
        for (const [id, entry] of Object.entries(lists)) {
            if (!Array.isArray(entry)) {
                continue;
            }
            const items: ListItemValue[] | null = session.listItems(id);
            if (items === null) {
                continue;
            }
            // 值可能被脚本改成数字/布尔，按 JSON 形态比较，避免无谓刷新。
            if (JSON.stringify(entry[1] ?? []) === JSON.stringify(items)) {
                continue;
            }
            entry[1] = items;
            changed = true;
        }
    }
    if (changed) {
        working.value = project;
        emit('update', JSON.stringify(project));
    }
    return changed;
};

/**
 * 停止全部。
 */
const stop = (): void => {
    player?.stop();
    // 停止后把运行期列表回写工程，保存时一并落盘。
    syncRuntimeLists();
    refreshControlState();
};

/**
 * 切换加速模式。
 */
const toggleTurbo = (): void => {
    player?.setTurbo(!state.value.turbo);
};

/**
 * 请求父组件保存当前工程（缩略图由父组件在写回前生成）。
 */
function save(): void {
    emit('save');
}

// 供父组件在保存前取舞台缩略图 / 同步运行期列表
defineExpose({
    thumbnail(): string | null {
        return player?.thumbnail() ?? null;
    },
    /**
     * 保存前同步运行期列表（父组件在 save-gate 通过后调用）。
     *
     * @returns 是否有列表内容被写回。
     */
    syncLists(): boolean {
        return syncRuntimeLists();
    }
});

/**
 * 解析工程 JSON；只接受带 targets 数组的对象。
 *
 * @param text - 工程 JSON 文本。
 * @returns 工程对象；无法解析或结构不符时为 null。
 */
function parseProjectJson(text: string): ProjectJson | null {
    try {
        const value: unknown = JSON.parse(text);
        if (value === null || typeof value !== 'object') {
            return null;
        }
        if (!Array.isArray((value as ProjectJson).targets)) {
            return null;
        }
        return value as ProjectJson;
    } catch {
        return null;
    }
}

/**
 * 深拷贝当前工程（working 是 Vue 代理，不能用 structuredClone）。
 */
const cloneProject = (): ProjectJson => JSON.parse(JSON.stringify(working.value)) as ProjectJson;

/**
 * 应用工程改动：同步父组件、刷新舞台（不记历史）。
 *
 * @param project - 新工程 JSON。
 */
const applyProject = (project: ProjectJson): void => {
    working.value = project;
    const text = JSON.stringify(project);
    emit('update', text);
    void player?.reload(text);
};

/**
 * 提交工程改动：先记一份撤销快照。
 *
 * @param project - 新工程 JSON。
 */
const commit = (project: ProjectJson): void => {
    history.value = [...history.value.slice(-49), JSON.stringify(working.value)];
    future.value = [];
    applyProject(project);
};

/**
 * 撤销上一步编辑。
 */
const undo = (): void => {
    const previous = history.value[history.value.length - 1];
    if (previous === undefined) {
        return;
    }
    history.value = history.value.slice(0, -1);
    future.value = [...future.value.slice(-49), JSON.stringify(working.value)];
    applyProject(JSON.parse(previous) as ProjectJson);
    selectedBlock.value = null;
};

/**
 * 重做上一步编辑。
 */
const redo = (): void => {
    const next = future.value[future.value.length - 1];
    if (next === undefined) {
        return;
    }
    future.value = future.value.slice(0, -1);
    history.value = [...history.value.slice(-49), JSON.stringify(working.value)];
    applyProject(JSON.parse(next) as ProjectJson);
    selectedBlock.value = null;
};

/**
 * 当前选中积木的 ID（传给画布高亮）。
 */
const selectedBlockId = computed(() => selectedBlock.value?.blockId ?? '');

/**
 * 画布点击选中积木。
 *
 * @param blockId - 积木 ID。
 * @param scriptId - 所属脚本。
 * @param x - 工作区 X。
 * @param y - 工作区 Y。
 */
const selectBlock = (blockId: string, scriptId: string, x: number, y: number): void => {
    selectedBlock.value = {blockId, scriptId, x, y};
};

/**
 * 删除选中的积木及其内部嵌套；后续积木重新接上或独立。
 */
const deleteSelected = (): void => {
    const selected = selectedBlock.value;
    if (selected === null) {
        return;
    }
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const block = blocks?.[selected.blockId];
    if (blocks === undefined || block === undefined) {
        return;
    }
    // 递归收集输入里引用的积木（SUBSTACK/报告器/菜单）。
    const subtree = new Set<string>();
    const collect = (id: string): void => {
        if (subtree.has(id) || blocks[id] === undefined) {
            return;
        }
        subtree.add(id);
        const inputs = blocks[id]?.['inputs'] as Record<string, unknown> | undefined;
        for (const value of Object.values(inputs ?? {})) {
            if (Array.isArray(value)) {
                const reference = value[1];
                if (typeof reference === 'string') {
                    collect(reference);
                }
            }
        }
    };
    collect(selected.blockId);
    const parentId = typeof block['parent'] === 'string' ? block['parent'] : undefined;
    const nextId = typeof block['next'] === 'string' ? block['next'] : undefined;
    if (parentId !== undefined) {
        const parent = blocks[parentId];
        if (parent !== undefined && parent['next'] === selected.blockId) {
            parent['next'] = nextId ?? null;
            if (nextId !== undefined) {
                const nextBlock = blocks[nextId];
                if (nextBlock !== undefined) {
                    nextBlock['parent'] = parentId;
                }
            }
        } else if (parent !== undefined) {
            // 父块通过输入（SUBSTACK/报告器）引用：后继直接顶替进同一个输入。
            const inputs = parent['inputs'] as Record<string, unknown> | undefined;
            let spliced = false;
            for (const [name, value] of Object.entries(inputs ?? {})) {
                if (!Array.isArray(value) || value[1] !== selected.blockId) {
                    continue;
                }
                if (nextId !== undefined) {
                    const replacement = [...value];
                    replacement[1] = nextId;
                    inputs![name] = replacement;
                    const nextBlock = blocks[nextId];
                    if (nextBlock !== undefined) {
                        nextBlock['parent'] = parentId;
                    }
                    spliced = true;
                } else {
                    delete inputs?.[name];
                }
            }
            if (nextId !== undefined && !spliced) {
                const nextBlock = blocks[nextId];
                if (nextBlock !== undefined) {
                    nextBlock['topLevel'] = true;
                    nextBlock['parent'] = null;
                    nextBlock['x'] = 40;
                    nextBlock['y'] = 40;
                }
            }
        }
    } else if (nextId !== undefined) {
        const nextBlock = blocks[nextId];
        if (nextBlock !== undefined) {
            nextBlock['topLevel'] = true;
            nextBlock['parent'] = null;
            nextBlock['x'] = typeof block['x'] === 'number' ? block['x'] : 40;
            nextBlock['y'] = (typeof block['y'] === 'number' ? block['y'] : 0) + 40;
        }
    }
    for (const id of subtree) {
        delete blocks[id];
    }
    // 被删积木挂着的注释一并清掉（官方删除积木会带走注释）。
    if (target?.comments !== undefined) {
        target.comments = withoutCommentsForBlocks(target.comments, subtree);
    }
    commit(project);
    selectedBlock.value = null;
};

/* —— 工作区右键/长按菜单、整理积木、注释（M3-A） —— */

/**
 * HideChaff：关掉工作区内的字段编辑器与所有菜单（PM-W12）。
 */
const closeWorkspaceChaff = (): void => {
    fieldEditor.value = null;
    commentMenu.value = null;
    notePicker.value = null;
    dataMenu.value = null;
    monitorMenuId.value = '';
    blankMenu.value = null;
    blockMenu.value = null;
    sliderRangeTarget.value = '';
    spriteDeletePrompt.value = null;
    costumeDeletePrompt.value = null;
};

// 右键/长按菜单的钳位尺寸：面板宽按文案自适应（这里只作量不到时的兜底估算）、
// 高度按最多 5 项估算、距视口边缘的留白
const CONTEXT_MENU_WIDTH_PX = 208;
const CONTEXT_MENU_MAX_HEIGHT_PX = 280;
const CONTEXT_MENU_EDGE_GAP_PX = 8;

/**
 * 菜单位置钳位：菜单整体留在视口内（鼠标与触屏同一口径）。
 *
 * 尺寸按菜单的实际渲染结果算（紧凑菜单宽随文案、高随条目数）， 量不到时才退回估算常量；触发点在视口外时也照常钳进视口。
 *
 * @param element - 已渲染的菜单元素（null 表示还没渲染）。
 * @param screenX - 屏幕坐标 X。
 * @param screenY - 屏幕坐标 Y。
 * @returns 钳位后的屏幕坐标。
 */
function clampMenuPosition(
    element: HTMLElement | null,
    screenX: number,
    screenY: number
): {x: number; y: number} {
    const rect = element?.getBoundingClientRect();
    const width = rect?.width ?? CONTEXT_MENU_WIDTH_PX;
    const height = rect?.height ?? CONTEXT_MENU_MAX_HEIGHT_PX;
    const maxLeft = Math.max(
        CONTEXT_MENU_EDGE_GAP_PX,
        window.innerWidth - width - CONTEXT_MENU_EDGE_GAP_PX
    );
    const maxTop = Math.max(
        CONTEXT_MENU_EDGE_GAP_PX,
        window.innerHeight - height - CONTEXT_MENU_EDGE_GAP_PX
    );
    return {
        x: Math.min(Math.max(CONTEXT_MENU_EDGE_GAP_PX, screenX), maxLeft),
        y: Math.min(Math.max(CONTEXT_MENU_EDGE_GAP_PX, screenY), maxTop)
    };
}

/**
 * 空白处菜单事件：收起其它弹层并打开菜单；位置钳位进视口。
 *
 * @param payload - 工作区坐标与屏幕坐标。
 */
const handleBlankContext = (payload: BlankContextPayload): void => {
    closeWorkspaceChaff();
    blankMenu.value = payload;
    void nextTick(() => {
        if (blankMenu.value === null) {
            return;
        }
        const clamped = clampMenuPosition(blankMenuEl.value, payload.screenX, payload.screenY);
        blankMenu.value = {...blankMenu.value, screenX: clamped.x, screenY: clamped.y};
    });
};

/**
 * 积木菜单事件：先选中该积木，再收起其它弹层并打开菜单；位置钳位进视口。
 *
 * @param payload - 命中积木与位置。
 */
const handleBlockContext = (payload: BlockContextPayload): void => {
    closeWorkspaceChaff();
    selectedBlock.value = {
        blockId: payload.blockId,
        scriptId: payload.scriptId,
        x: payload.blockX,
        y: payload.blockY
    };
    blockMenu.value = payload;
    void nextTick(() => {
        if (blockMenu.value === null) {
            return;
        }
        const clamped = clampMenuPosition(blockMenuEl.value, payload.screenX, payload.screenY);
        blockMenu.value = {...blockMenu.value, screenX: clamped.x, screenY: clamped.y};
    });
};

/**
 * 关空白菜单：焦点回工作区容器（hideChaff 收尾）。
 */
const closeBlankMenu = (): void => {
    blankMenu.value = null;
    blockCanvas.value?.focusWorkspace();
};

/**
 * 关积木菜单：焦点回工作区容器。
 */
const closeBlockMenu = (): void => {
    blockMenu.value = null;
    blockCanvas.value?.focusWorkspace();
};

/**
 * 可撤销（空白菜单「撤销」可用态）。
 */
const canUndo = computed(() => history.value.length > 0);

/**
 * 可重做（空白菜单「重做」可用态）。
 */
const canRedo = computed(() => future.value.length > 0);

/**
 * 当前目标的积木表。
 */
const currentTargetBlocks = computed<Record<string, Record<string, unknown>>>(
    () =>
        (working.value.targets[selectedIndex.value]?.blocks ?? {}) as Record<
            string,
            Record<string, unknown>
        >
);

/**
 * 顶层脚本数；≥2 时「整理积木」可用（真机 18 图单脚本时为灰）。
 */
const topScriptCount = computed(
    () =>
        Object.values(currentTargetBlocks.value).filter(
            block => block['shadow'] !== true && isTopLevelBlock(block)
        ).length
);

/**
 * 工作区可删除积木总数（影子块不计，对齐 Blockly 的删除计数）。
 */
const workspaceBlockCount = computed(() => countDeletableBlocks(currentTargetBlocks.value));

/**
 * 当前目标的注释视图（sb3 字段 + 稳定 ID）。
 */
const currentComments = computed<readonly (WorkspaceComment & {id: string})[]>(() => {
    const comments = working.value.targets[selectedIndex.value]?.comments ?? {};
    return Object.entries(comments).map(([id, entry]) => ({id, ...entry}));
});

/**
 * 空白菜单：撤销。
 */
const blankMenuUndo = (): void => {
    closeBlankMenu();
    undo();
};

/**
 * 空白菜单：重做。
 */
const blankMenuRedo = (): void => {
    closeBlankMenu();
    redo();
};

/**
 * 空白菜单：整理积木。
 */
const blankMenuCleanUp = (): void => {
    closeBlankMenu();
    cleanUpBlocks();
};

/**
 * 空白菜单：删除 N 积木；≥2 先弹确认（master blocks.jsx 的 DELETE_ALL_BLOCKS）。
 */
const blankMenuDeleteAll = (): void => {
    const count = workspaceBlockCount.value;
    closeBlankMenu();
    if (count < 2) {
        deleteAllBlocks();
        return;
    }
    deleteAllConfirm.value = count;
};

/**
 * 空白菜单：在点击处添加注释。
 */
const blankMenuAddComment = (): void => {
    const payload = blankMenu.value;
    closeBlankMenu();
    if (payload === null) {
        return;
    }
    createCommentAt(Math.max(0, Math.round(payload.x)), Math.max(0, Math.round(payload.y)), null);
};

/**
 * 积木菜单：复制该积木及其下级，落到原件右下方（Blockly 粘贴偏移）。
 */
const blockMenuDuplicate = (): void => {
    const payload = blockMenu.value;
    closeBlockMenu();
    if (payload === null) {
        return;
    }
    duplicateBlockScript(payload);
};

/**
 * 积木菜单：在该积木右侧添加注释（记录 blockId）。
 */
const blockMenuAddComment = (): void => {
    const payload = blockMenu.value;
    closeBlockMenu();
    if (payload === null) {
        return;
    }
    createCommentAt(
        Math.max(0, Math.round(payload.blockX + payload.blockW + COMMENT_BLOCK_GAP)),
        Math.max(0, Math.round(payload.blockY)),
        payload.blockId
    );
};

/**
 * 积木菜单：删除（与画布选中删除走同一原语 deleteSelected）。
 */
const blockMenuDelete = (): void => {
    const payload = blockMenu.value;
    closeBlockMenu();
    if (payload === null) {
        return;
    }
    // 右键时已选中；兜底再设一次后走现有删除。
    selectedBlock.value = {
        blockId: payload.blockId,
        scriptId: payload.scriptId,
        x: payload.blockX,
        y: payload.blockY
    };
    deleteSelected();
    blockCanvas.value?.focusWorkspace();
};

/**
 * 「删除 N 积木」确认：执行删除。
 */
const confirmDeleteAll = (): void => {
    deleteAllConfirm.value = null;
    deleteAllBlocks();
};

/**
 * 整理积木：顶层脚本按 Y 排序排成单列（Blockly cleanUp），一次撤销。
 */
const cleanUpBlocks = (): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    if (target === undefined || blocks === undefined) {
        return;
    }
    // 脚本高度取当前布局的外接框（blockElements 与 blocks 同源，整理前采集）。
    const boxes = new Map<string, {minY: number; maxY: number}>();
    for (const element of blockElements.value) {
        const box = boxes.get(element.scriptId);
        if (box === undefined) {
            boxes.set(element.scriptId, {minY: element.y, maxY: element.y + element.h});
            continue;
        }
        box.minY = Math.min(box.minY, element.y);
        box.maxY = Math.max(box.maxY, element.y + element.h);
    }
    const scripts: CleanupScript[] = [];
    for (const [id, block] of Object.entries(blocks)) {
        if (block['shadow'] === true || !isTopLevelBlock(block)) {
            continue;
        }
        const box = boxes.get(id);
        scripts.push({
            id,
            x: typeof block['x'] === 'number' ? block['x'] : 0,
            y: typeof block['y'] === 'number' ? block['y'] : 0,
            height: box === undefined ? 40 : box.maxY - box.minY
        });
    }
    if (scripts.length === 0) {
        return;
    }
    for (const [id, position] of cleanUpLayout(scripts)) {
        const block = blocks[id];
        if (block === undefined) {
            continue;
        }
        block['x'] = position.x;
        block['y'] = position.y;
    }
    commit(project);
    blockCanvas.value?.focusWorkspace();
};

/**
 * 删除工作区全部积木与挂靠注释（Blockly 删除 N 积木语义），一次撤销。
 */
const deleteAllBlocks = (): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    if (target === undefined || blocks === undefined) {
        return;
    }
    const allIds = new Set(Object.keys(blocks));
    target.blocks = {};
    if (target.comments !== undefined) {
        target.comments = withoutCommentsForBlocks(target.comments, allIds);
    }
    selectedBlock.value = null;
    fieldEditor.value = null;
    commit(project);
    blockCanvas.value?.focusWorkspace();
};

/**
 * 复制积木及其下级（next 链 + 输入子树），落点在原件右下方。
 *
 * @param payload - 积木菜单负载（含命中积木的位置）。
 */
const duplicateBlockScript = (payload: BlockContextPayload): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    if (target === undefined || blocks === undefined || blocks[payload.blockId] === undefined) {
        return;
    }
    // 源 ID → 新 ID；一条链一条链地克隆，链上每个积木的输入子树递归。
    const idMap = new Map<string, string>();
    /**
     * 克隆一条链，返回链头新 ID。
     *
     * @param sourceId - 源链头。
     * @param parentId - 克隆后的父积木 ID（链头为 null）。
     * @returns 链头新 ID；源不存在时为 null。
     */
    const cloneChain = (sourceId: string, parentId: string | null): string | null => {
        let cursor: string | null = sourceId;
        let parentCopyId: string | null = parentId;
        let headId: string | null = null;
        while (cursor !== null && blocks[cursor] !== undefined && !idMap.has(cursor)) {
            // 循环条件已判定存在；noUncheckedIndexedAccess 需要显式收窄。
            const source: Record<string, unknown> = blocks[cursor]!;
            const newId = `block-${Date.now().toString(36)}-${nextBlock}`;
            nextBlock += 1;
            idMap.set(cursor, newId);
            const copy = JSON.parse(JSON.stringify(source)) as Record<string, unknown>;
            copy['parent'] = parentCopyId;
            // 链接先置空，克隆出下一节后回填。
            copy['next'] = null;
            const inputs = (copy['inputs'] ?? {}) as Record<string, unknown>;
            for (const [name, value] of Object.entries(inputs)) {
                if (!Array.isArray(value) || typeof value[1] !== 'string') {
                    continue;
                }
                const childRoot = cloneChain(value[1], newId);
                if (childRoot !== null) {
                    const replacement = [...value];
                    replacement[1] = childRoot;
                    inputs[name] = replacement;
                }
            }
            copy['inputs'] = inputs;
            blocks[newId] = copy;
            if (parentCopyId !== null) {
                const parentCopy = blocks[parentCopyId];
                if (parentCopy !== undefined) {
                    parentCopy['next'] = newId;
                }
            }
            if (headId === null) {
                headId = newId;
            }
            parentCopyId = newId;
            cursor = typeof source['next'] === 'string' ? source['next'] : null;
        }
        return headId;
    };
    const headId = cloneChain(payload.blockId, null);
    const head = headId === null ? undefined : blocks[headId];
    if (headId === null || head === undefined) {
        return;
    }
    head['topLevel'] = true;
    head['parent'] = null;
    head['x'] = Math.max(0, Math.round(payload.blockX + DUPLICATE_OFFSET_X));
    head['y'] = Math.max(0, Math.round(payload.blockY + DUPLICATE_OFFSET_Y));
    commit(project);
    blockCanvas.value?.focusWorkspace();
};

/**
 * 创建注释并提交（空白处点击点 / 积木右侧锚点）。
 *
 * @param x - 工作区 X。
 * @param y - 工作区 Y。
 * @param blockId - 挂靠积木；独立注释为 null。
 */
const createCommentAt = (x: number, y: number, blockId: string | null): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    const id = `comment-${Date.now().toString(36)}-${nextBlock}`;
    nextBlock += 1;
    const comments: Record<string, WorkspaceComment> = {...(target.comments ?? {})};
    comments[id] = createCommentEntry(x, y, blockId);
    target.comments = comments;
    commit(project);
};

/**
 * 注释文本提交（失焦/回车触发一次撤销）。
 *
 * @param id - 注释 ID。
 * @param text - 新文本。
 */
const handleCommentText = (id: string, text: string): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target?.comments === undefined) {
        return;
    }
    target.comments = withCommentText(target.comments, id, text);
    commit(project);
};

/**
 * 注释移动提交。
 *
 * @param id - 注释 ID。
 * @param x - 新 X。
 * @param y - 新 Y。
 */
const handleCommentMove = (id: string, x: number, y: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target?.comments === undefined) {
        return;
    }
    target.comments = withCommentPosition(target.comments, id, x, y);
    commit(project);
};

/**
 * 注释删除提交。
 *
 * @param id - 注释 ID。
 */
const handleCommentDelete = (id: string): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target?.comments === undefined) {
        return;
    }
    target.comments = withoutComment(target.comments, id);
    commit(project);
};

/**
 * 修改当前目标并刷新舞台。
 *
 * @param mutate - 对目标 JSON 的修改。
 */
const apply = (mutate: (target: TargetJson) => void): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    mutate(target);
    commit(project);
};

/**
 * 修改当前目标并原地补丁运行时（不重载，脚本继续）。
 *
 * @param mutate - 对目标 JSON 的修改。
 * @param field - 运行时属性名。
 * @param value - 运行时值。
 */
const applyLive = (mutate: (target: TargetJson) => void, field: string, value: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    mutate(target);
    history.value = [...history.value.slice(-49), JSON.stringify(working.value)];
    future.value = [];
    working.value = project;
    emit('update', JSON.stringify(project));
    const id = target.id ?? target.name;
    if (id !== undefined) {
        player?.patchTarget(id, field, value);
    }
};

/**
 * 生成不与现有目标重名的名字。
 *
 * @param project - 工程。
 * @param base - 原始名字。
 * @returns 唯一名字。
 */
const uniqueName = (project: ProjectJson, base: string): string => {
    let name = base;
    let suffix = 2;
    while (project.targets.some(target => target.name === name)) {
        name = `${base} ${suffix}`;
        suffix += 1;
    }
    return name;
};

/**
 * 把媒体库素材写进项目并放进缓存。
 *
 * @param names - 素材名列表。
 */
const writeAssets = async (names: readonly string[]): Promise<void> => {
    for (const md5ext of names) {
        const bytes = await loadLibraryAsset(md5ext);
        props.assets.put(md5ext, bytes);
        await props.writeAsset?.(md5ext, bytes);
    }
};

/**
 * 打开素材库弹层（清单由 AssetLibraryModal 自行加载并展示错误）。
 */
const openPicker = (mode: 'sprite' | 'backdrop' | 'costume' | 'sound'): void => {
    failure.value = '';
    picker.value = mode;
};

/**
 * 打开教程库弹层。
 */
const openTutorials = (): void => {
    tutorialsOpen.value = true;
};

/**
 * 步骤卡“全部教程”：打开教程库并关闭步骤卡（对齐官方 onShowAll）。
 */
const showAll = (): void => {
    closeCards();
    openTutorials();
};

/**
 * 从教程库选中教程：关闭弹层并打开步骤卡。
 *
 * @param deckId - 官方 deck id。
 */
const activateDeck = (deckId: string): void => {
    tutorialsOpen.value = false;
    activeDeckId.value = deckId;
    activeStep.value = 0;
    cardsExpanded.value = true;
};

/**
 * 关闭教程库弹层（不影响已打开的步骤卡）。
 */
const closeTutorials = (): void => {
    tutorialsOpen.value = false;
};

/**
 * 关闭步骤卡。
 */
const closeCards = (): void => {
    activeDeckId.value = null;
};

/**
 * 步骤卡：下一步。
 */
const nextStep = (): void => {
    const deck = activeDeck.value;
    if (deck === undefined) {
        return;
    }
    activeStep.value = Math.min(activeStep.value + 1, deck.steps.length - 1);
};

/**
 * 步骤卡：上一步。
 */
const prevStep = (): void => {
    activeStep.value = Math.max(activeStep.value - 1, 0);
};

/**
 * 添加角色。
 */
/**
 * 读取图片尺寸（上传角色用）。
 */
const imageSize = async (
    bytes: ArrayBuffer,
    mime: string
): Promise<{width: number; height: number}> => {
    const url = URL.createObjectURL(new Blob([bytes], {type: mime}));
    try {
        return await new Promise((resolve, reject) => {
            const image = new Image();
            image.addEventListener('load', () =>
                resolve({
                    width: image.naturalWidth || 32,
                    height: image.naturalHeight || 32
                })
            );
            image.addEventListener('error', () =>
                reject(new Error(t('editor.errors.imageReadFailed')))
            );
            image.src = url;
        });
    } finally {
        URL.revokeObjectURL(url);
    }
};

/**
 * 追加一个单造型角色。
 */
const pushSprite = (project: ProjectJson, name: string, costume: Record<string, unknown>): void => {
    const layer =
        project.targets.reduce((max, target) => Math.max(max, Number(target.layerOrder ?? 0)), 0) +
        1;
    project.targets.push({
        isStage: false,
        id: `sprite-${Date.now().toString(36)}-${nextTarget}`,
        name: uniqueName(project, name),
        variables: {},
        lists: {},
        broadcasts: {},
        blocks: {},
        comments: {},
        currentCostume: 0,
        costumes: [costume],
        sounds: [],
        volume: 100,
        layerOrder: layer,
        x: 0,
        y: 0,
        direction: 90,
        size: 100,
        visible: true,
        draggable: false,
        rotationStyle: 'all around'
    });
    nextTarget += 1;
};

/**
 * 新建空白角色并切到造型 tab 激活画笔。
 */
const addBlankSprite = async (): Promise<void> => {
    const random = new Uint8Array(16);
    crypto.getRandomValues(random);
    const name = `${Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('')}.svg`;
    const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2">' +
        `<rect width="2" height="2" fill="${readTokenColor('--t-ui-white')}"/></svg>`;
    const bytes = new TextEncoder().encode(svg).buffer;
    const project = cloneProject();
    pushSprite(project, t('editor.defaults.sprite'), {
        name: t('editor.defaults.costume1'),
        md5ext: name,
        dataFormat: 'svg',
        bitmapResolution: 1,
        rotationCenterX: 1,
        rotationCenterY: 1
    });
    try {
        props.assets.put(name, bytes);
        await props.writeAsset?.(name, bytes);
        selectedIndex.value = project.targets.length - 1;
        commit(project);
        await nextTick();
        activatePaint('brush');
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 随机添加一个素材库角色。
 */
const addRandomSprite = async (): Promise<void> => {
    try {
        const libraryData = await loadMediaLibrary();
        const sprite = libraryData.sprites[Math.floor(Math.random() * libraryData.sprites.length)];
        if (sprite !== undefined) {
            await addSprite(sprite);
        }
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 随机添加一个素材库背景。
 */
const addRandomBackdrop = async (): Promise<void> => {
    try {
        const libraryData = await loadMediaLibrary();
        const costume =
            libraryData.backdrops[Math.floor(Math.random() * libraryData.backdrops.length)];
        if (costume !== undefined) {
            await addBackdrop(costume);
        }
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 新建一个空白背景并进入画板（master onEmptyBackdropClick 的 480×360 空白幕）。
 */
const addBlankBackdrop = async (): Promise<void> => {
    const random = new Uint8Array(16);
    crypto.getRandomValues(random);
    const name = `${Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('')}.svg`;
    const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360">' +
        `<rect width="480" height="360" fill="${readTokenColor('--t-ui-white')}"/></svg>`;
    const bytes = new TextEncoder().encode(svg).buffer;
    const project = cloneProject();
    const stage = project.targets.find(target => target.isStage === true);
    if (stage === undefined) {
        return;
    }
    const costumes = [
        ...((stage.costumes ?? []) as Array<Record<string, unknown>>),
        {
            name: uniqueAssetName(
                ((stage.costumes ?? []) as Array<Record<string, unknown>>).map(item =>
                    String(item['name'] ?? '')
                ),
                t('editor.defaults.backdrop1')
            ),
            md5ext: name,
            dataFormat: 'svg',
            bitmapResolution: 1,
            rotationCenterX: PAINT_ROTATION_CENTER_X,
            rotationCenterY: PAINT_ROTATION_CENTER_Y
        }
    ];
    stage.costumes = costumes;
    stage.currentCostume = costumes.length - 1;
    try {
        props.assets.put(name, bytes);
        await props.writeAsset?.(name, bytes);
        commit(project);
        await nextTick();
        activatePaint('brush');
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 把一张本地图片读成造型条目（读字节 → 量尺寸 → 随机素材键）。
 *
 * @param file - 用户选择的图片文件（svg / png / jpg）。
 * @returns 素材键、原始字节与 costume 条目（入工程用）。
 */
async function buildUploadedCostume(
    file: File
): Promise<{md5ext: string; bytes: ArrayBuffer; entry: Record<string, unknown>}> {
    const extension = file.name.toLowerCase().endsWith('.svg')
        ? '.svg'
        : file.name.toLowerCase().endsWith('.jpg') || file.name.toLowerCase().endsWith('.jpeg')
          ? '.jpg'
          : '.png';
    const mime =
        extension === '.svg' ? 'image/svg+xml' : extension === '.jpg' ? 'image/jpeg' : 'image/png';
    const bytes = await file.arrayBuffer();
    const size = await imageSize(bytes, mime);
    const random = new Uint8Array(16);
    crypto.getRandomValues(random);
    const md5ext = `${Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('')}${extension}`;
    return {
        md5ext,
        bytes,
        entry: {
            name: file.name,
            md5ext,
            dataFormat: extension.slice(1),
            bitmapResolution: 1,
            rotationCenterX: size.width / 2,
            rotationCenterY: size.height / 2
        }
    };
}

/**
 * 从本地上传背景（支持一次多选：逐个加入后一次性提交）。
 */
const uploadBackdrop = async (event: Event): Promise<void> => {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 0) {
        return;
    }
    try {
        const project = cloneProject();
        const stage = project.targets.find(target => target.isStage === true);
        if (stage === undefined) {
            return;
        }
        let lastCostumeIndex = -1;
        for (const file of files) {
            const uploaded = await buildUploadedCostume(file);
            const costumes = [
                ...((stage.costumes ?? []) as Array<Record<string, unknown>>),
                uploaded.entry
            ];
            stage.costumes = costumes;
            lastCostumeIndex = costumes.length - 1;
            props.assets.put(uploaded.md5ext, uploaded.bytes);
            await props.writeAsset?.(uploaded.md5ext, uploaded.bytes);
        }
        if (lastCostumeIndex >= 0) {
            stage.currentCostume = lastCostumeIndex;
        }
        commit(project);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 从本地上传角色（支持一次多选：每个文件新建一个角色，选中最后一个）。
 */
const uploadSprite = async (event: Event): Promise<void> => {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 0) {
        return;
    }
    try {
        const project = cloneProject();
        let lastTargetIndex = -1;
        for (const file of files) {
            const uploaded = await buildUploadedCostume(file);
            pushSprite(
                project,
                file.name.replace(/\.[^.]+$/, '') || t('editor.defaults.sprite'),
                uploaded.entry
            );
            props.assets.put(uploaded.md5ext, uploaded.bytes);
            await props.writeAsset?.(uploaded.md5ext, uploaded.bytes);
            lastTargetIndex = project.targets.length - 1;
        }
        if (lastTargetIndex >= 0) {
            selectedIndex.value = lastTargetIndex;
        }
        commit(project);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

const addSprite = async (sprite: LibrarySprite): Promise<void> => {
    const project = cloneProject();
    const costumes = sprite.costumes.map(costume => ({...costume}));
    const layer =
        project.targets.reduce((max, target) => Math.max(max, Number(target.layerOrder ?? 0)), 0) +
        1;
    project.targets.push({
        isStage: false,
        id: `sprite-${Date.now().toString(36)}-${nextTarget}`,
        name: uniqueName(project, sprite.name),
        variables: {},
        lists: {},
        broadcasts: {},
        blocks: {},
        comments: {},
        currentCostume: 0,
        costumes,
        sounds: [],
        volume: 100,
        layerOrder: layer,
        x: 0,
        y: 0,
        direction: 90,
        size: 100,
        visible: true,
        draggable: false,
        rotationStyle: 'all around'
    });
    nextTarget += 1;
    try {
        await writeAssets(costumes.map(costume => costume.md5ext));
        selectedIndex.value = project.targets.length - 1;
        picker.value = null;
        commit(project);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 添加背景（舞台）。
 */
const addBackdrop = async (costume: LibraryCostume): Promise<void> => {
    const project = cloneProject();
    const stage = project.targets.find(target => target.isStage === true);
    if (stage === undefined) {
        return;
    }
    const costumes = [...(stage.costumes ?? []), {...costume}];
    stage.costumes = costumes;
    stage.currentCostume = costumes.length - 1;
    try {
        await writeAssets([costume.md5ext]);
        picker.value = null;
        commit(project);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 给当前角色添加造型。
 */
const addCostume = async (costume: LibraryCostume): Promise<void> => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    const costumes = [...(target.costumes ?? []), {...costume}];
    target.costumes = costumes;
    target.currentCostume = costumes.length - 1;
    try {
        await writeAssets([costume.md5ext]);
        picker.value = null;
        commit(project);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 添加声音素材。
 *
 * @param sound - 媒体库声音。
 */
const addSound = async (sound: LibrarySound): Promise<void> => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    target.sounds = [...(target.sounds ?? []), {...sound}];
    try {
        await writeAssets([sound.md5ext]);
        picker.value = null;
        commit(project);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 在指定工作区坐标插入一个调色板积木（含菜单影子块与扩展声明）。
 *
 * @param entry - 调色板条目。
 * @param x - 顶层块 X。
 * @param y - 顶层块 Y。
 * @param snap - 吸附目标；给了就把新块插进目标位置，与建块同一次提交（单步撤销）。
 */
const addBlockAt = (
    entry: PaletteEntry,
    x: number,
    y: number,
    snap: GhostSnapTarget | null = null
): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    if (entry.opcode.startsWith('pen_')) {
        project.extensions = [...new Set([...(project.extensions ?? []), 'pen'])];
    }
    // 音乐积木同样自动补扩展 id（与 pen 一致；与官方 loadExtension 语义对齐）。
    if (entry.opcode.startsWith('music_')) {
        project.extensions = [...new Set([...(project.extensions ?? []), 'music'])];
    }
    const blocks = (target.blocks ?? {}) as Record<string, Record<string, unknown>>;
    const id = `block-${Date.now().toString(36)}-${nextBlock}`;
    nextBlock += 1;
    const inputs = JSON.parse(JSON.stringify(entry.inputs)) as Record<string, unknown>;
    for (const [index, menu] of (entry.menus ?? []).entries()) {
        const menuId = `menu-${Date.now().toString(36)}-${nextBlock}-${index}`;
        nextBlock += 1;
        inputs[menu.input] = [1, menuId];
        blocks[menuId] = {
            opcode: menu.opcode,
            next: null,
            parent: id,
            inputs: {},
            fields: {[menu.field]: [menu.value, null]},
            shadow: true
        };
    }
    const block: Record<string, unknown> = {
        opcode: entry.opcode,
        next: null,
        parent: null,
        inputs,
        fields: JSON.parse(JSON.stringify(entry.fields ?? {})) as Record<string, unknown>,
        shadow: false,
        topLevel: true,
        x: Math.max(0, Math.round(x)),
        y: Math.max(0, Math.round(y))
    };
    if (entry.procedure !== undefined) {
        block['mutation'] = procedureMutation(entry.procedure);
    }
    blocks[id] = block;
    target.blocks = blocks;
    if (snap !== null) {
        applyInsertScript(project, id, snap);
    }
    commit(project);
};

/**
 * 从调色板添加一个积木（放到已有脚本下方）。
 *
 * @param entry - 调色板条目。
 */
const addBlock = (entry: PaletteEntry): void => {
    // 已定义的帽子块只进入编辑，避免重复定义同一积木。
    if (entry.definition === true && entry.procedure !== undefined) {
        openProcedureEdit(entry.procedure);
        return;
    }
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = (target?.blocks ?? {}) as Record<string, Record<string, unknown>>;
    let nextY = 40;
    for (const block of Object.values(blocks)) {
        if (block['topLevel'] === true && typeof block['y'] === 'number') {
            nextY = Math.max(nextY, (block['y'] as number) + 80);
        }
    }
    // 当前画布最低点再往下放，避免新积木压在已有脚本上。
    const bottom = blockElements.value.reduce(
        (max, element) =>
            element.kind === 'block' || element.kind === 'c-open-foot'
                ? Math.max(max, element.y + element.h)
                : max,
        0
    );
    addBlockAt(entry, 40, Math.max(nextY, bottom + 40));
};

/* —— 调色板拖出（M3-BC）：按下生成拖影，落到工作区建脚本；
   触屏（N2-A）：按下先「待决」，纵向位移占主导交给原生滚动、横向占主导或长按才拖出 —— */

/**
 * 调色板拖出状态；null 表示没在拖。
 */
interface PaletteDragState {
    entry: PaletteEntry;
    preview: readonly SlotAwareElement[];
    hat: boolean;
    reporter: boolean;
    boolean: boolean;
    /**
     * 抓取点相对积木左上角的内在偏移（÷ZOOM_BASE 折算）。
     */
    offsetX: number;
    offsetY: number;
    startX: number;
    startY: number;
    clientX: number;
    clientY: number;
    moved: boolean;
    /**
     * 触屏手势待决：还没判定「滚动 vs 拖出」；鼠标路径恒为 false。
     */
    pending: boolean;
    /**
     * 触屏长按判定计时器；0 表示无（鼠标路径恒为 0）。
     */
    longPressTimer: number;
    /**
     * 拖影当前命中的吸附目标（连接点 / 替换目标）；null 表示没有。
     */
    snap: GhostSnapTarget | null;
}

// 调色板拖出状态；null 表示没在拖
const paletteDrag = ref<PaletteDragState | null>(null);

// 拖出结束后的 click 抑制标记（本次手势不再走点击添加）
let suppressPaletteClick = false;

/**
 * 拖影的定位样式：跟随指针并按工作区缩放（预览按 ZOOM_BASE 渲染， 差值用 transform 补齐），带 master 的拖拽 drop-shadow。
 */
const paletteDragStyle = computed<Record<string, string>>(() => {
    const drag = paletteDrag.value;
    const scale = drag === null ? ZOOM_BASE : (blockCanvas.value?.getScale() ?? ZOOM_BASE);
    const ratio = scale / ZOOM_BASE;
    if (drag === null) {
        return {left: '0px', top: '0px', transform: 'none'};
    }
    return {
        left: `${drag.clientX - drag.offsetX * scale}px`,
        top: `${drag.clientY - drag.offsetY * scale}px`,
        transform: ratio === 1 ? 'none' : `scale(${ratio})`
    };
});

/**
 * 拖出判定为拖积木后拦截窗口级 touchmove 默认滚动（长按/横向判拖后， 纵向位移不再交给原生滚动）；非被动监听才能 preventDefault。
 *
 * @param event - 触摸事件。
 */
function blockPaletteTouchScroll(event: TouchEvent): void {
    event.preventDefault();
}

/**
 * 启停 touchmove 滚动拦截。
 *
 * @param enable - True 安装，false 卸载。
 */
function setPaletteTouchScrollBlock(enable: boolean): void {
    if (enable) {
        window.addEventListener('touchmove', blockPaletteTouchScroll, {passive: false});
    } else {
        window.removeEventListener('touchmove', blockPaletteTouchScroll);
    }
}

/**
 * 清掉触屏长按判定计时器（若有）。
 *
 * @param drag - 当前拖出状态（可为 null）。
 */
function clearPaletteLongPressTimer(drag: PaletteDragState | null): void {
    if (drag !== null && drag.longPressTimer !== 0) {
        window.clearTimeout(drag.longPressTimer);
        drag.longPressTimer = 0;
    }
}

/**
 * 把待决手势判成拖出（横向占主导或长按成立）：生成拖影并接管滚动。
 *
 * @param drag - 当前拖出状态。
 */
function claimPaletteDrag(drag: PaletteDragState): void {
    drag.pending = false;
    drag.moved = true;
    setPaletteTouchScrollBlock(true);
}

/**
 * 调色板长按到点：按住积木不动即判拖出（触屏路径）。
 */
function claimPaletteLongPress(): void {
    const drag = paletteDrag.value;
    if (drag === null || drag.pending !== true) {
        return;
    }
    claimPaletteDrag(drag);
}

/**
 * 调色板积木按下：记下条目与抓取偏移，挂窗口级移动/抬起监听（移动超阈值才生成拖影）。 触屏路径进入「待决」：等方向判定或长按成立才真正拖出。
 *
 * @param entry - 调色板条目。
 * @param key - 预览键（paletteKey）。
 * @param event - 指针事件。
 */
function startPaletteDrag(entry: PaletteEntry, key: string, event: PointerEvent): void {
    if (event.button !== 0) {
        return;
    }
    // 定义块点击进编辑，不拖出。
    if (entry.definition === true && entry.procedure !== undefined) {
        return;
    }
    const button = event.currentTarget as HTMLElement;
    const box = button.getBoundingClientRect();
    const offset = grabOffsetInWorkspace(
        event.clientX - box.left,
        event.clientY - box.top,
        ZOOM_BASE
    );
    const touchGesture = touchEnabled.value && event.pointerType === 'touch';
    paletteDrag.value = {
        entry,
        preview: palettePreviews.value[key] ?? [],
        hat: entry.hat === true,
        reporter: entry.reporter === true,
        boolean: entry.boolean === true,
        offsetX: offset.x,
        offsetY: offset.y,
        startX: event.clientX,
        startY: event.clientY,
        clientX: event.clientX,
        clientY: event.clientY,
        moved: false,
        pending: touchGesture,
        longPressTimer: 0,
        snap: null
    };
    if (touchGesture) {
        // 长按成立（容差内未动）直接判拖出
        paletteDrag.value.longPressTimer = window.setTimeout(
            claimPaletteLongPress,
            TOUCH_THRESHOLDS.LONG_PRESS_MS
        );
    }
    window.addEventListener('pointermove', onPaletteDragMove);
    window.addEventListener('pointerup', endPaletteDrag, {once: true});
    window.addEventListener('pointercancel', cancelPaletteDrag, {once: true});
    event.preventDefault();
}

/**
 * 调色板拖出移动：更新指针位置，超过拖拽阈值后显示拖影。 触屏待决期按方向判定：纵向占主导交给原生滚动（取消拖出），横向占主导判拖出。
 *
 * @param event - 指针事件。
 */
function onPaletteDragMove(event: PointerEvent): void {
    const drag = paletteDrag.value;
    if (drag === null) {
        return;
    }
    drag.clientX = event.clientX;
    drag.clientY = event.clientY;
    if (drag.pending === true) {
        const verdict = classifyPaletteGesture(
            event.clientX - drag.startX,
            event.clientY - drag.startY,
            TOUCH_THRESHOLDS.PALETTE_DRAG_RADIUS_PX
        );
        if (verdict === 'scroll') {
            cancelPaletteDrag();
        } else if (verdict === 'drag') {
            claimPaletteDrag(drag);
        }
        return;
    }
    if (drag.moved !== true) {
        drag.moved =
            Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >
            MOUSE_THRESHOLDS.PALETTE_DRAG_RADIUS_PX;
    }
    drag.snap = paletteSnapTarget(drag);
}

/**
 * 调色板拖影当前的吸附目标：按拖影的连接点找最近的连接点。
 *
 * 报告器与布尔块只进槽位，不参与堆叠吸附；帽子块只找「接到别人脚本头上」 的落点（Scratch 的帽子带一串）。
 *
 * @param drag - 调色板拖出状态。
 * @returns 吸附目标；不参与吸附或阈值内没有为 null。
 */
function paletteSnapTarget(drag: PaletteDragState): GhostSnapTarget | null {
    if (drag.moved !== true || drag.reporter || drag.boolean) {
        return null;
    }
    const canvas = blockCanvas.value;
    if (canvas === null) {
        return null;
    }
    const scale = canvas.getScale();
    const point = canvas.workspacePointAt(
        drag.clientX - drag.offsetX * scale,
        drag.clientY - drag.offsetY * scale
    );
    if (point === null) {
        return null;
    }
    // 拖影尾块左下角相对头块左上角的偏移（顶部候选用它比距离）。
    const preview = drag.preview.filter(element => element.kind === 'block');
    const tail = preview.reduce<SlotAwareElement | null>(
        (lowest, element) =>
            lowest === null || element.y + element.h > lowest.y + lowest.h ? element : lowest,
        null
    );
    const tailOffset = tail === null ? {x: 0, y: 0} : {x: tail.x, y: tail.y + tail.h};
    // 帽子块只找「接到别人脚本头上」的落点。
    const target = canvas.snapTargetAt(
        point.x,
        point.y,
        tailOffset,
        drag.hat ? HAT_ROLES : undefined,
        // 上一帧命中的候选：候选切换带粘滞，两个候选等距时不会每帧来回跳。
        drag.snap === null
            ? null
            : {blockId: drag.snap.blockId, role: drag.snap.role, input: drag.snap.input}
    );
    if (target === null) {
        return null;
    }
    // 剪影宽度取拖影头部块宽，指示图形与落下后的块等宽。
    const head = drag.preview.find(element => element.kind === 'block');
    const blocks = (selected.value?.blocks ?? {}) as Record<string, Record<string, unknown>>;
    return {
        ...target,
        width: head?.w ?? target.width,
        height: head?.h ?? 0,
        shiftIds: shiftedBlockIds(blocks, target)
    };
}

/**
 * 调色板拖出抬起：落在工作区就按落点建脚本（抓取点保持相对位置）， 否则取消（master：拖回调色板/舞台不建块）。
 *
 * @param event - 指针事件。
 */
function endPaletteDrag(event: PointerEvent): void {
    const drag = paletteDrag.value;
    clearPaletteLongPressTimer(drag);
    paletteDrag.value = null;
    setPaletteTouchScrollBlock(false);
    window.removeEventListener('pointermove', onPaletteDragMove);
    window.removeEventListener('pointercancel', cancelPaletteDrag);
    if (drag === null || drag.moved !== true) {
        return;
    }
    suppressPaletteClick = true;
    window.setTimeout(() => {
        suppressPaletteClick = false;
    }, 0);
    // 只落进工作区视口才建块；调色板/舞台/其它区域取消。
    const inside = blockCanvas.value?.viewportContains(event.clientX, event.clientY) === true;
    const point = blockCanvas.value?.workspacePointAt(event.clientX, event.clientY) ?? null;
    if (!inside || point === null) {
        return;
    }
    addBlockAt(drag.entry, point.x - drag.offsetX, point.y - drag.offsetY, drag.snap);
}

/**
 * 调色板拖出取消（pointercancel / 触屏判滚）。
 */
function cancelPaletteDrag(): void {
    clearPaletteLongPressTimer(paletteDrag.value);
    paletteDrag.value = null;
    setPaletteTouchScrollBlock(false);
    window.removeEventListener('pointermove', onPaletteDragMove);
}

/**
 * 调色板积木点击：拖出过就跳过本次 click（保留 master 点击即添加）。
 *
 * @param entry - 调色板条目。
 */
function paletteEntryClick(entry: PaletteEntry): void {
    if (suppressPaletteClick) {
        return;
    }
    addBlock(entry);
}

/**
 * 菜单输入对应的影子块 opcode 与字段名。/** 菜单输入对应的影子块 opcode 与字段名。
 */
const MENU_META: Readonly<Record<string, {opcode: string; field: string}>> = {
    SOUND_MENU: {opcode: 'sound_sounds_menu', field: 'SOUND_MENU'},
    COSTUME_MENU: {opcode: 'looks_costume', field: 'COSTUME'},
    BROADCAST_OPTION: {opcode: 'event_broadcast_menu', field: 'BROADCAST_OPTION'},
    DRUM: {opcode: 'music_menu_DRUM', field: 'DRUM'},
    INSTRUMENT: {opcode: 'music_menu_INSTRUMENT', field: 'INSTRUMENT'}
};

/**
 * 音乐下拉的选项缓存（0 鼓 / 1 乐器；官方下拉没有任何预览，选择只写值）。
 */
const musicMenuOptions = ref<Readonly<Record<'DRUM' | 'INSTRUMENT', readonly MusicMenuOption[]>>>({
    DRUM: [],
    INSTRUMENT: []
});

/**
 * 拉取音乐下拉选项（取过一次后缓存）。
 *
 * @param input - DRUM 或 INSTRUMENT。
 */
async function fetchMusicMenuOptions(input: 'DRUM' | 'INSTRUMENT'): Promise<void> {
    if (musicMenuOptions.value[input].length > 0 || player === null) {
        return;
    }
    const session = player.getCoreSession();
    if (session === null) {
        return;
    }
    // kind：0 = 鼓 18 项 / 1 = 乐器 21 项（core tesslo_music_menu）。
    musicMenuOptions.value = {
        ...musicMenuOptions.value,
        [input]: await session.musicMenu(input === 'DRUM' ? 0 : 1, locale.value)
    };
}

/**
 * 数字字面量输入的最小 inputType（4 数学数字）。
 */
const INPUT_TYPE_NUMBER_MIN = 4;

/**
 * 数字字面量输入的最大 inputType（7 整数）。
 */
const INPUT_TYPE_NUMBER_MAX = 7;

/**
 * 角度字面量的 inputType（8）。
 */
const INPUT_TYPE_ANGLE = 8;

/**
 * 颜色字面量的 inputType（9）。
 */
const INPUT_TYPE_COLOUR = 9;

/**
 * FIELD 菜单的静态选项：值与顺序由 wasm 出（官方口径），文案随当前语言。
 *
 * @param input - Sb3 字段名（如 `KEY_OPTION`）。
 * @returns 静态选项；引擎未就绪或未知字段为空数组。
 */
function staticFieldOptions(input: string): readonly FieldMenuOption[] {
    const session = player?.getCoreSession() ?? null;
    if (session === null) {
        return [];
    }
    try {
        return session.fieldOptions(input, locale.value);
    } catch {
        return [];
    }
}

/**
 * 槽位点击的负载（BlockCanvas select-slot 事件）。
 */
interface SlotPayload {
    blockId: string;
    input: string;
    kind: 'literal' | 'colour' | 'menu' | 'reporter' | 'dropdown' | 'getter' | '';
    text: string;
    inputType: number;
    childBlockId: string;
    rect: AnchorRect;
    accent: string;
}

/**
 * 槽位要打开的编辑器类别：FIELD 字段 / 菜单 / 字段型下拉走下拉，字面量按 inputType 分派。
 *
 * @param slot - 槽位负载。
 * @param isFieldMenu - 是否 FIELD 字段（值写在宿主块的 fields 里）。
 * @returns 编辑器类别。
 */
function slotEditorKind(slot: SlotPayload, isFieldMenu: boolean): FieldEditorState['kind'] {
    if (isFieldMenu || slot.kind === 'menu' || slot.kind === 'dropdown') {
        return 'dropdown';
    }
    if (slot.inputType >= INPUT_TYPE_NUMBER_MIN && slot.inputType <= INPUT_TYPE_NUMBER_MAX) {
        return 'number';
    }
    if (slot.inputType === INPUT_TYPE_ANGLE) {
        return 'angle';
    }
    if (slot.inputType === INPUT_TYPE_COLOUR) {
        return 'colour';
    }
    return 'text';
}

// 全工程的广播表（ID → 名称；与引擎口径一致：broadcasts 聚合在所有目标上，舞台通常持全部）
const broadcastTable = computed<Readonly<Record<string, string>>>(() => {
    const merged: Record<string, string> = {};
    for (const target of working.value.targets) {
        Object.assign(merged, (target.broadcasts ?? {}) as Record<string, string>);
    }
    return merged;
});

// 当前工程的广播名（BROADCAST_OPTION 字段菜单；值用名称，写回时补 ID）
const broadcasts = computed<readonly string[]>(() => Object.values(broadcastTable.value));

/**
 * 其它角色的名字（碰到/距离/克隆等动态菜单；不含舞台与自身）。
 */
const otherSpriteNames = computed<readonly string[]>(() =>
    working.value.targets
        .filter(target => target.isStage !== true && target !== selected.value)
        .map(target => target.name ?? '')
);

/**
 * 当前编辑器的下拉选项：FIELD 菜单与影子菜单输入统一为 {value, label}。
 */
const fieldMenuOptions = computed<readonly {value: string; label: string}[]>(() => {
    const editor = fieldEditor.value;
    if (editor === null) {
        return [];
    }
    if (editor.isField) {
        if (editor.input === 'VARIABLE') {
            return variables.value.map(item => ({value: item.name, label: item.name}));
        }
        if (editor.input === 'LIST') {
            return lists.value.map(item => ({value: item.name, label: item.name}));
        }
        if (editor.input === 'BROADCAST_OPTION') {
            return broadcasts.value.map(name => ({value: name, label: name}));
        }
        if (editor.input === 'BACKDROP') {
            // 「当背景换成」字段只列当前舞台背景名（官方不含下一个/随机）。
            return backdrops.value.map(name => ({value: name, label: name}));
        }
        const staticItems = staticFieldOptions(editor.input);
        if (editor.input === 'STOP_OPTION') {
            // 官方：积木接了下一段时只允许 other scripts（否者会截断后续脚本）。
            const block = currentBlocks()?.[editor.blockId];
            const nextId = block?.['next'];
            const hasNext = typeof nextId === 'string' && nextId !== '';
            return filterStopOptions(staticItems, hasNext);
        }
        return staticItems;
    }
    if (editor.input === 'SOUND_MENU') {
        return sounds.value.map(name => ({value: name, label: name}));
    }
    if (editor.input === 'COSTUME') {
        // 造型菜单（looks_costume）：当前角色造型名在前，官方「下一个造型」在后。
        return mergeFieldMenuItems(
            [],
            [
                ...costumes.value.map(name => ({value: name, label: name})),
                ...staticFieldOptions(editor.input)
            ]
        );
    }
    if (editor.input === 'COSTUME_MENU') {
        return costumes.value.map(name => ({value: name, label: name}));
    }
    const musicKey = editor.input;
    if (musicKey === 'DRUM' || musicKey === 'INSTRUMENT') {
        return musicMenuOptions.value[musicKey];
    }
    // 背景菜单（looks_backdrops）：当前舞台背景名在前，官方「下一个/随机」在后。
    if (editor.input === 'BACKDROP') {
        return mergeFieldMenuItems(
            [],
            [
                ...backdrops.value.map(name => ({value: name, label: name})),
                {value: 'next backdrop', label: t('editor.palette.nextBackdrop')},
                {value: 'random backdrop', label: t('editor.palette.randomBackdrop')}
            ]
        );
    }
    if (editor.input === 'TOUCHINGOBJECTMENU' || editor.input === 'DISTANCETOMENU') {
        return mergeFieldMenuItems(
            staticFieldOptions(editor.input),
            otherSpriteNames.value.map(name => ({value: name, label: name}))
        );
    }
    if (editor.input === 'OBJECT') {
        return mergeFieldMenuItems(
            staticFieldOptions(editor.input),
            otherSpriteNames.value.map(name => ({value: name, label: name}))
        );
    }
    return staticFieldOptions(editor.input);
});

/**
 * 数字编辑器的最小值约束：5 正数 / 6 正整数 ≥ 0。
 */
const fieldEditorMin = computed<number | undefined>(() => {
    const editor = fieldEditor.value;
    if (editor === null || editor.kind !== 'number') {
        return undefined;
    }
    return editor.inputType === 5 || editor.inputType === 6 ? 0 : undefined;
});

/**
 * 数字编辑器的步进约束：6 正整数 / 7 整数取整。
 */
const fieldEditorPrecision = computed<number | undefined>(() => {
    const editor = fieldEditor.value;
    if (editor === null || editor.kind !== 'number') {
        return undefined;
    }
    return editor.inputType === 6 || editor.inputType === 7 ? 1 : undefined;
});

/**
 * 当前目标的积木表。
 */
const currentBlocks = (): Record<string, Record<string, unknown>> | undefined => {
    const target = working.value.targets[selectedIndex.value];
    return target?.blocks as Record<string, Record<string, unknown>> | undefined;
};

/**
 * 打开槽位的字段编辑器（数字/角度/颜色/文本/下拉；音符槽走钢琴弹层）。
 *
 * @param slot - 槽位负载（含视口矩形与分类色）。
 */
const openSlot = (slot: SlotPayload): void => {
    // hideChaff：打开字段编辑器时收起工作区其它弹层。
    closeWorkspaceChaff();
    // 槽位里的报告器交给拖拽/选中，不弹编辑器；菜单槽的影子块正常打开下拉。
    if (slot.kind === 'reporter') {
        return;
    }
    // 音符槽走官方 FieldNote 钢琴弹层（文本输入 + 八度键盘）。
    if (slot.kind === 'literal' && slot.input === 'NOTE') {
        const ownerOpcode = String(currentBlocks()?.[slot.blockId]?.['opcode'] ?? '');
        if (ownerOpcode === 'music_playNoteForBeats') {
            openNotePicker(slot);
            return;
        }
    }
    const fields = (currentBlocks()?.[slot.blockId]?.['fields'] ?? {}) as Record<string, unknown>;
    // 值写在宿主块的 fields 里就是字段（字段型下拉 / getter / 菜单型字段）；
    // 值在输入槽的影子块里才是影子菜单（写回时要建影子块而不是改字段）。
    const isFieldMenu = fields[slot.input] !== undefined;
    // 变量/列表字段走数据下拉（带重命名/删除）。
    if (isFieldMenu && (slot.input === 'VARIABLE' || slot.input === 'LIST')) {
        const entry = fields[slot.input] as readonly [string, string | null];
        dataMenu.value = {
            kind: slot.input === 'VARIABLE' ? 'variable' : 'list',
            x: slot.rect.left,
            y: slot.rect.top + slot.rect.height + 4,
            blockId: slot.blockId,
            field: slot.input,
            id: entry[1] ?? ''
        };
        return;
    }
    const kind = slotEditorKind(slot, isFieldMenu);
    // 音乐菜单槽：先确保选项已取（0 鼓 / 1 乐器）。
    if (kind === 'dropdown' && (slot.input === 'DRUM' || slot.input === 'INSTRUMENT')) {
        void fetchMusicMenuOptions(slot.input);
    }
    fieldEditor.value = {
        kind,
        blockId: slot.blockId,
        input: slot.input,
        text: slot.text,
        inputType: slot.inputType,
        anchor: slot.rect,
        accent: slot.accent,
        isField: isFieldMenu
    };
};

/**
 * 关闭字段编辑器：焦点回工作区（hideChaff 收尾）。
 */
function closeFieldEditor(): void {
    fieldEditor.value = null;
    blockCanvas.value?.focusWorkspace();
}

/**
 * 数字槽提交：空串回退 0，走 setLiteral 管线并刷新显示列表。
 *
 * @param value - 编辑器提交的文本。
 */
function commitFieldNumber(value: string): void {
    const editor = fieldEditor.value;
    if (editor === null) {
        return;
    }
    const parsed = parseFiniteNumber(value.trim());
    setLiteral(editor.blockId, editor.input, parsed === null ? '0' : String(parsed), 4);
    closeFieldEditor();
}

/**
 * 角度槽提交：按 master scratch_field_angle 的 doClassValidation_ 口径 （mod 360 → 负角 +360 → 大于 180 减 360，落在
 * (-180, 180]）；非数字回退旧值不写。写回必须保持 angle 影子类型（8）， 否则下一次点同一槽位会退化成普通数字输入框（master 始终是 math_angle）。
 *
 * @param value - 编辑器提交的文本。
 */
function commitFieldAngle(value: string): void {
    const editor = fieldEditor.value;
    if (editor === null) {
        return;
    }
    const normalized = parseAngleText(value);
    if (normalized === null) {
        closeFieldEditor();
        return;
    }
    setLiteral(editor.blockId, editor.input, String(normalized), INPUT_TYPE_ANGLE);
    closeFieldEditor();
}

/**
 * 触屏：角度拨盘切换到数字软键盘（保留块/槽位与会话，只换呈现；草稿随事件带入）。
 *
 * @param value - 拨盘当前的草稿文本。
 */
function openAngleKeypad(value: string): void {
    const editor = fieldEditor.value;
    if (editor === null || editor.kind !== 'angle') {
        return;
    }
    fieldEditor.value = {...editor, text: value, pad: true};
}

/**
 * 颜色槽提交：小写 #rrggbb（inputType 9）。
 *
 * 命名色（如 `red`）先归一化成十六进制再写进工程数据，避免工程里留下 引擎与界面都要额外解释的写法（core 的 engine/primitives/color.rs 同表）。
 *
 * @param hex - 编辑器提交的颜色。
 */
function commitFieldColour(hex: string): void {
    const editor = fieldEditor.value;
    if (editor === null) {
        return;
    }
    const normalized = parseHex(hex) ?? hex.toLowerCase();
    setLiteral(editor.blockId, editor.input, normalized, INPUT_TYPE_COLOUR);
    closeFieldEditor();
}

/**
 * 文本槽提交（inputType 10）。
 *
 * @param text - 编辑器提交的文本。
 */
function commitFieldText(text: string): void {
    const editor = fieldEditor.value;
    if (editor === null) {
        return;
    }
    setLiteral(editor.blockId, editor.input, text, 10);
    closeFieldEditor();
}

/**
 * 下拉槽提交：FIELD 菜单写 fields，影子菜单输入写影子块。
 *
 * @param value - 选中值（官方原始值）。
 */
function commitFieldMenu(value: string): void {
    const editor = fieldEditor.value;
    if (editor === null) {
        return;
    }
    if (editor.isField) {
        setField(editor.blockId, editor.input, value);
    } else {
        setMenu(editor.blockId, editor.input, value);
    }
    closeFieldEditor();
}

/**
 * 取色器吸管：用浏览器 EyeDropper 取屏上颜色并回填（不支持时忽略）。
 */
async function onFieldEyedropper(): Promise<void> {
    const pickerCtor = (
        window as unknown as {EyeDropper?: new () => {open: () => Promise<{sRGBHex: string}>}}
    ).EyeDropper;
    if (pickerCtor === undefined || fieldEditor.value === null) {
        return;
    }
    try {
        const picked = await new pickerCtor().open();
        const editor = fieldEditor.value;
        if (editor === null) {
            return;
        }
        fieldEditor.value = {...editor, text: picked.sRGBHex.toLowerCase()};
    } catch {
        // 用户取消取色：保持面板打开。
    }
}

/**
 * 写 FIELD 字段（fields 表；广播字段保 ID）。
 */
const setField = (blockId: string, field: string, value: string): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const block = blocks?.[blockId];
    if (blocks === undefined || block === undefined) {
        return;
    }
    const fields = (block['fields'] ?? {}) as Record<string, unknown>;
    if (field === 'BROADCAST_OPTION') {
        // 广播字段值用名称、第二项补 ID（官方 broadcasts 是 ID → 名称）。
        const table = broadcastTable.value;
        const id = Object.keys(table).find(key => table[key] === value) ?? null;
        block['fields'] = {...fields, [field]: [value, id]};
    } else {
        block['fields'] = {...fields, [field]: [value, null]};
    }
    commit(project);
};

/**
 * 把槽位写成字面量。
 */
const setLiteral = (blockId: string, input: string, value: string, type: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const block = blocks?.[blockId];
    if (blocks === undefined || block === undefined) {
        return;
    }
    const inputs = (block['inputs'] ?? {}) as Record<string, unknown>;
    const existing = inputs[input];
    if (Array.isArray(existing) && typeof existing[1] === 'string') {
        const child = blocks[existing[1]];
        if (child?.['shadow'] === true) {
            delete blocks[existing[1]];
        }
    }
    inputs[input] = [1, [type, value]];
    block['inputs'] = inputs;
    commit(project);
};

/**
 * 把菜单槽写成影子菜单块。
 */
const setMenu = (blockId: string, input: string, value: string): void => {
    const meta = MENU_META[input];
    if (meta === undefined) {
        return;
    }
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const block = blocks?.[blockId];
    if (blocks === undefined || block === undefined) {
        return;
    }
    const inputs = (block['inputs'] ?? {}) as Record<string, unknown>;
    const existing = inputs[input];
    let menuId: string | undefined;
    if (Array.isArray(existing) && typeof existing[1] === 'string') {
        const child = blocks[existing[1]];
        if (child !== undefined) {
            menuId = existing[1];
            child['fields'] = {
                ...((child['fields'] as Record<string, unknown> | undefined) ?? {}),
                [meta.field]: [value, null]
            };
        }
    }
    if (menuId === undefined) {
        menuId = `menu-${Date.now().toString(36)}-${nextBlock}`;
        nextBlock += 1;
        blocks[menuId] = {
            opcode: meta.opcode,
            next: null,
            parent: blockId,
            inputs: {},
            fields: {[meta.field]: [value, null]},
            shadow: true
        };
        inputs[input] = [1, menuId];
    }
    block['inputs'] = inputs;
    commit(project);
};

/* —— 工作区拖拽补全（M3-BC）：拖回调色板删除、报告器入槽/拖出 —— */

/**
 * 拖回调色板删除：整段脚本或槽位子块连同子树一次删除（可撤销）。
 *
 * @param blockId - 顶层脚本 ID 或槽位子块 ID。
 */
const deleteScriptByDrag = (blockId: string): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    if (blocks === undefined || blocks[blockId] === undefined) {
        return;
    }
    // 堆叠中段：先把它从上方摘下来（上方那段原地保留），再删掉被拖的这一段。
    const segment = deleteSegment(blocks, blockId);
    // 槽位子块：脱钩不了，先把宿主输入回退成影子再删（否则宿主会指向已删的积木）。
    const removed = segment ?? collectSubtreeIds(blocks, blockId, true);
    if (segment === null) {
        restoreSlotShadows(blocks, blockId);
        for (const id of removed) {
            delete blocks[id];
        }
    }
    // 被删积木挂着的注释一并清掉（与右键删除同口径）。
    if (target?.comments !== undefined) {
        target.comments = withoutCommentsForBlocks(target.comments, removed);
    }
    if (selectedBlock.value !== null && removed.has(selectedBlock.value.blockId)) {
        selectedBlock.value = null;
    }
    commit(project);
    blockCanvas.value?.focusWorkspace();
};

/**
 * 找到引用某个子块的全部输入（宿主积木 ID + 输入名 + 原输入值）。
 *
 * @param blocks - 积木表。
 * @param childId - 子块 ID。
 * @returns 引用列表。
 */
function referencesOfChild(
    blocks: Record<string, Record<string, unknown>>,
    childId: string
): Array<{ownerId: string; input: string; value: unknown[]}> {
    const found: Array<{ownerId: string; input: string; value: unknown[]}> = [];
    for (const [ownerId, block] of Object.entries(blocks)) {
        const inputs = (block['inputs'] ?? {}) as Record<string, unknown>;
        for (const [input, value] of Object.entries(inputs)) {
            if (Array.isArray(value) && value[1] === childId) {
                found.push({ownerId, input, value});
            }
        }
    }
    return found;
}

/**
 * 报告器松手嵌入槽位：旧宿主槽位回退（有影子则还原影子），新宿主挂上子块并保留影子。
 *
 * @param ownerBlockId - 新宿主积木 ID。
 * @param input - 输入名。
 * @param childId - 报告器子块 ID。
 * @param shadowType - 新槽位的字面量类型（影子默认值用；0 表示未知）。
 */
const embedReporterInSlot = (
    ownerBlockId: string,
    input: string,
    childId: string,
    shadowType: number
): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const child = blocks?.[childId];
    const owner = blocks?.[ownerBlockId];
    if (blocks === undefined || child === undefined || owner === undefined) {
        return;
    }
    // 旧宿主槽位回退：sb3 三元输入里带着影子就直接还原影子，否则写默认字面量。
    for (const reference of referencesOfChild(blocks, childId)) {
        const ownerInputs = (blocks[reference.ownerId]?.['inputs'] ?? {}) as Record<
            string,
            unknown
        >;
        const shadow = reference.value[2];
        ownerInputs[reference.input] = Array.isArray(shadow) ? shadow : [1, [4, '0']];
        blocks[reference.ownerId]!['inputs'] = ownerInputs;
    }
    // 新槽位：[3, 子块, 影子] 三元结构，拖出时可还原。
    const ownerInputs = (owner['inputs'] ?? {}) as Record<string, unknown>;
    // 颜色槽的影子默认值用随机色（颜色值不能取分类主色，否则颜色槽会变成块色胶囊）。
    const shadowDefault =
        shadowType >= INPUT_TYPE_NUMBER_MIN && shadowType <= INPUT_TYPE_NUMBER_MAX
            ? [shadowType, '0']
            : shadowType === INPUT_TYPE_COLOUR
              ? [INPUT_TYPE_COLOUR, paletteColours.touching]
              : [10, ''];
    ownerInputs[input] = [3, childId, shadowDefault];
    owner['inputs'] = ownerInputs;
    // 子块脱离顶层：跟随宿主。
    child['topLevel'] = false;
    child['parent'] = ownerBlockId;
    delete child['x'];
    delete child['y'];
    commit(project);
    blockCanvas.value?.focusWorkspace();
};

/**
 * 槽位子块拖出到工作区：成为顶层独立积木，来源槽位回退字面量/影子。
 *
 * @param childId - 子块 ID。
 * @param x - 落点 X（工作区坐标）。
 * @param y - 落点 Y。
 */
const detachSlotChild = (childId: string, x: number, y: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const child = blocks?.[childId];
    if (blocks === undefined || child === undefined) {
        return;
    }
    // 来源槽位回退：三元输入里带影子则还原影子，否则删输入（槽位消失与旧编辑器口径一致）。
    for (const reference of referencesOfChild(blocks, childId)) {
        const ownerInputs = (blocks[reference.ownerId]?.['inputs'] ?? {}) as Record<
            string,
            unknown
        >;
        const shadow = reference.value[2];
        if (Array.isArray(shadow)) {
            ownerInputs[reference.input] = shadow;
        } else {
            delete ownerInputs[reference.input];
        }
        blocks[reference.ownerId]!['inputs'] = ownerInputs;
    }
    child['topLevel'] = true;
    child['parent'] = null;
    child['x'] = Math.max(0, Math.round(x));
    child['y'] = Math.max(0, Math.round(y));
    commit(project);
    blockCanvas.value?.focusWorkspace();
};

/* —— 注释完整形态（M3-BC）：缩放 / 折叠 / 右键菜单 —— */

/**
 * 注释缩放提交。
 *
 * @param id - 注释 ID。
 * @param width - 新宽度（工作区单位）。
 * @param height - 新高度（工作区单位）。
 */
const handleCommentResize = (id: string, width: number, height: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target?.comments === undefined) {
        return;
    }
    target.comments = withCommentSize(target.comments, id, width, height);
    commit(project);
};

/**
 * 注释折叠/展开提交。
 *
 * @param id - 注释 ID。
 * @param minimized - 折叠为 true。
 */
const handleCommentMinimize = (id: string, minimized: boolean): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target?.comments === undefined) {
        return;
    }
    target.comments = withCommentMinimized(target.comments, id, minimized);
    commit(project);
};

/**
 * 注释右键菜单事件（hideChaff：先收其它弹层）。
 *
 * @param payload - 注释 ID 与屏幕坐标。
 */
const handleCommentContext = (payload: {id: string; screenX: number; screenY: number}): void => {
    closeWorkspaceChaff();
    commentMenu.value = payload;
    void nextTick(() => {
        if (commentMenu.value === null) {
            return;
        }
        const clamped = clampMenuPosition(commentMenuEl.value, payload.screenX, payload.screenY);
        commentMenu.value = {...commentMenu.value, screenX: clamped.x, screenY: clamped.y};
    });
};

/**
 * 关注释右键菜单。
 */
const closeCommentMenu = (): void => {
    commentMenu.value = null;
};

/**
 * 注释菜单：删除注释（真机右键注释的「删除注释」项）。
 */
const commentMenuDelete = (): void => {
    const payload = commentMenu.value;
    closeCommentMenu();
    if (payload === null) {
        return;
    }
    handleCommentDelete(payload.id);
};

/* —— 音符钢琴弹层（scratch-blocks FieldNote） —— */

/**
 * 音符号上限（FieldNote.MAX_NOTE，范围 0..130）。
 */
const NOTE_MAX = 130;

/**
 * 八度上限（FieldNote：floor(MAX_NOTE / 12)）。
 */
const NOTE_MAX_OCTAVE = Math.floor(NOTE_MAX / 12);

/**
 * 一个八度的键位表（FieldNote.KEY_INFO：8 白 5 黑，黑键带 isBlack）。
 */
const PIANO_KEYS: readonly {name: string; pitch: number; isBlack?: boolean}[] = [
    {name: 'C', pitch: 0},
    {name: 'C♯', pitch: 1, isBlack: true},
    {name: 'D', pitch: 2},
    {name: 'E♭', pitch: 3, isBlack: true},
    {name: 'E', pitch: 4},
    {name: 'F', pitch: 5},
    {name: 'F♯', pitch: 6, isBlack: true},
    {name: 'G', pitch: 7},
    {name: 'G♯', pitch: 8, isBlack: true},
    {name: 'A', pitch: 9},
    {name: 'B♭', pitch: 10, isBlack: true},
    {name: 'B', pitch: 11},
    {name: 'C', pitch: 12}
];

/**
 * 白键（8 个，含高八度 C）。
 */
const PIANO_WHITE_KEYS = PIANO_KEYS.filter(key => !key.isBlack);

/**
 * 黑键（5 个）。left 按左邻白键的下标定位（FieldNote 逐键排布的等效坐标： 黑键后移半键宽 → 左邻白键下标 × 40 − 16px）。
 */
const PIANO_BLACK_KEYS = PIANO_KEYS.filter(key => key.isBlack === true).map(key => ({
    ...key,
    /**
     * 黑键左缘：左邻白键下标（= 音高更低的白键数）× 40 − 16。
     */
    left: PIANO_WHITE_KEYS.filter(white => white.pitch < key.pitch).length * 40 - 16
}));

/**
 * 音名（C..B）取模表，用于顶部「C (60)」显示。
 */
const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];

/**
 * 钢琴弹层状态：目标槽位 + 当前音符号 + 显示八度。
 */
const notePicker = ref<{blockId: string; input: string; note: number; octave: number} | null>(null);

/**
 * 音符号的音名显示（FieldNote.updateSelection_：`C (60)`）。
 *
 * @param note - MIDI 音符号。
 * @returns `音名 (号码)`。
 */
function noteLabel(note: number): string {
    const index = ((Math.floor(note) % 12) + 12) % 12;
    return `${NOTE_NAMES[index]} (${Math.floor(note)})`;
}

/**
 * 音符号到调色板（FieldNote.updateSelection_ 语义）。
 *
 * @param note - MIDI 音符号。
 * @param octave - 当前显示八度。
 * @returns 选中键的 pitch；不在当前八度为 null。
 */
function selectedKeyPitch(note: number, octave: number): number | null {
    const index = Math.floor(note) - octave * 12;
    if (index < 0 || index > 12) {
        return null;
    }
    return index;
}

/**
 * 打开音符钢琴弹层（hideChaff 由 openSlot 统一收口）。
 *
 * @param slot - NOTE 数字槽。
 */
function openNotePicker(slot: {blockId: string; input: string; text: string}): void {
    const parsed = Number.parseFloat(slot.text);
    const note = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), NOTE_MAX) : 60;
    notePicker.value = {
        blockId: slot.blockId,
        input: slot.input,
        note,
        octave: Math.floor(note / 12)
    };
}

/**
 * 关闭钢琴弹层：焦点回工作区（hideChaff 收尾）。
 */
const closeNotePicker = (): void => {
    notePicker.value = null;
    blockCanvas.value?.focusWorkspace();
};

/**
 * 写回音符值（数字影子 [note]，与官方 sb3 的 "NOTE": [60] 一致）。
 *
 * @param note - 新音符号（夹 0..130）。
 */
function commitNote(note: number): void {
    const picker = notePicker.value;
    if (picker === null) {
        return;
    }
    const clamped = Math.min(Math.max(Math.round(note), 0), NOTE_MAX);
    setLiteral(picker.blockId, picker.input, String(clamped), 4);
    notePicker.value = {...picker, note: clamped, octave: Math.floor(clamped / 12)};
}

/**
 * 切换八度（FieldNote.changeOctaveBy_：0..10，随切换把音符号 ±12）。
 *
 * @param delta - ±1。
 */
function changeOctave(delta: number): void {
    const picker = notePicker.value;
    if (picker === null) {
        return;
    }
    const octave = Math.min(Math.max(picker.octave + delta, 0), NOTE_MAX_OCTAVE);
    if (octave === picker.octave) {
        return;
    }
    commitNote(picker.note + delta * 12);
}

/**
 * 点击钢琴键：写值（八度×12 + 键位，夹 0..130）并试听 250ms（FieldNote.playNote_ → music 扩展 _playNoteForPicker(note,
 * 0.25)）。
 *
 * @param pitch - 键位 0..12。
 */
function pressPianoKey(pitch: number): void {
    const picker = notePicker.value;
    if (picker === null) {
        return;
    }
    commitNote(picker.octave * 12 + pitch);
    const targetId = working.value.targets[selectedIndex.value]?.id ?? '';
    void previewMusicCommand(targetId, 0, picker.note);
}

/**
 * 试听一条 music 预览命令（session.musicPreview → player.previewMusic，250ms 固定）。
 *
 * @param targetId - 发起预览的目标 ID。
 * @param kind - 0 音符 / 1 鼓 / 2 乐器。
 * @param value - 音符号或 1 基鼓/乐器号。
 */
async function previewMusicCommand(targetId: string, kind: number, value: number): Promise<void> {
    if (player === null) {
        return;
    }
    const session = player.getCoreSession();
    if (session === null) {
        return;
    }
    const command = await session.musicPreview(targetId, kind, value);
    if (command !== null) {
        player.previewMusic(command);
    }
}

/**
 * 拖动松手在空白处：被拖的那一段（头块 + 它的下家链）脱钩成独立顶层脚本并落坐标。
 *
 * 上方的部分原地保留成一段独立脚本；从头块拖时整段脚本一起走（现状不变）。
 *
 * @param headId - 被拖段的头块 ID。
 * @param x - 新 X。
 * @param y - 新 Y。
 */
const moveDraggedSegment = (headId: string, x: number, y: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const block = blocks?.[headId];
    if (blocks === undefined || block === undefined) {
        return;
    }
    // 先脱钩：上方的部分原地保留成一段独立脚本。
    if (!splitStackHead(blocks, headId)) {
        return;
    }
    block['topLevel'] = true;
    block['parent'] = null;
    block['x'] = Math.max(0, x);
    block['y'] = Math.max(0, y);
    commit(project);
};

/**
 * 把一个脚本插到目标积木的连接位置（原地改工程，不提交）。
 *
 * @param project - 待改的工程 JSON。
 * @param scriptId - 被插脚本的顶层块 ID。
 * @param connector - 目标连接点。
 * @returns 改动是否成立（帽子块、成环、目标不存在都不成立）。
 */
function applyInsertScript(
    project: ProjectJson,
    scriptId: string,
    connector: ConnectorTarget
): boolean {
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    if (blocks === undefined) {
        return false;
    }
    return insertSegment(blocks, scriptId, {
        blockId: connector.blockId,
        role: connector.role,
        input: connector.input
    });
}

/**
 * 拖动松手吸附到连接点：先拆开、再插入（一次提交 = 一步撤销）。
 *
 * @param headId - 被拖段的头块 ID。
 * @param connector - 目标连接点。
 */
const insertDraggedSegment = (headId: string, connector: ConnectorTarget): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    if (blocks === undefined) {
        return;
    }
    const drop = {
        blockId: connector.blockId,
        role: connector.role,
        input: connector.input
    };
    // 拖回原处：不产生任何变化，别在撤销栈里多出一步空操作。
    if (isSameConnection(blocks, headId, drop)) {
        return;
    }
    // 先拆开：上方的部分原地保留成一段独立脚本，再把被拖段插到连接点上。
    // 拆不开就不插（否则可能留下两个父引用）。
    if (!splitStackHead(blocks, headId)) {
        return;
    }
    const inserted = insertSegment(blocks, headId, drop);
    if (!inserted) {
        return;
    }
    if (connector.role === 'before') {
        selectedBlock.value = null;
    }
    commit(project);
};

/**
 * 素材库弹层选中：按当前弹层模式分发到添加函数（载荷已由组件剥掉 tags）。
 *
 * @param item - 选中条目（含对应形状的载荷）。
 */
const onAssetSelect = (item: AssetLibraryItem): void => {
    const mode = picker.value;
    if (mode === 'sound' && item.sound !== undefined) {
        void addSound(item.sound);
        return;
    }
    if (mode === 'sprite' && item.sprite !== undefined) {
        void addSprite(item.sprite);
        return;
    }
    if (mode === 'backdrop' && item.costume !== undefined) {
        void addBackdrop(item.costume);
        return;
    }
    if (mode === 'costume' && item.costume !== undefined) {
        void addCostume(item.costume);
    }
};

/**
 * 读数输入（非法/空值忽略）。
 */
const readNumber = (event: Event): number | null => {
    const value = Number((event.target as HTMLInputElement).value);
    return Number.isFinite(value) ? value : null;
};

/**
 * 改名。
 */
const rename = (event: Event): void => {
    const value = (event.target as HTMLInputElement).value.trim();
    if (value === '') {
        return;
    }
    apply(target => {
        target.name = value;
    });
};

/**
 * 改坐标。
 */
const moveTo = (axis: 'x' | 'y', event: Event): void => {
    const value = readNumber(event);
    if (value === null) {
        return;
    }
    applyLive(
        target => {
            target[axis] = value;
        },
        axis,
        value
    );
};

/**
 * 改方向（信息面板输入与方向拨盘共用入口）。
 *
 * @param direction - 新方向（度）。
 */
const changeDirection = (direction: number): void => {
    if (!Number.isFinite(direction)) {
        return;
    }
    applyLive(
        target => {
            target.direction = direction;
        },
        'direction',
        direction
    );
};

/**
 * 改大小。
 */
const resizeTo = (event: Event): void => {
    const value = readNumber(event);
    if (value === null) {
        return;
    }
    const size = Math.min(1000, Math.max(1, value));
    applyLive(
        target => {
            target.size = size;
        },
        'size',
        size
    );
};

/**
 * 显示 / 隐藏（信息面板双态开关）。
 *
 * @param visible - 是否显示。
 */
const setVisibleTo = (visible: boolean): void => {
    applyLive(
        target => {
            target.visible = visible;
        },
        'visible',
        visible ? 1 : 0
    );
};

/**
 * 切换造型 / 背景。
 */
/**
 * 选中某个造型。
 *
 * @param index - 造型下标。
 */
const selectCostume = (index: number): void => {
    applyLive(
        target => {
            target.currentCostume = index;
        },
        'costume',
        index
    );
};

/**
 * 计算造型/背景删除气泡的锚点：优先删除钮矩形（AssetSelector 透传）， 菜单路径回退查列表卡片矩形，都没有时落视口中央（与角色卡同一套中心点算法）。
 *
 * @param index - 条目下标。
 * @param origin - 删除钮视口矩形。
 * @returns 气泡锚点（视口坐标）。
 */
function costumeDeleteAnchor(index: number, origin?: AnchorRect): {x: number; y: number} {
    const rect =
        origin ??
        document
            .querySelector(`.paint-list .asset-selector__card[data-index="${index}"]`)
            ?.getBoundingClientRect();
    if (rect == null) {
        return {x: window.innerWidth / 2, y: window.innerHeight / 2};
    }
    return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
}

/**
 * 请求删除造型/背景：先弹删除确认气泡（仅一条时不可删的规则保留）。
 *
 * @param index - 条目下标。
 * @param origin - 删除钮视口矩形（菜单路径缺省）。
 */
const requestDeleteCostume = (index: number, origin?: AnchorRect): void => {
    const list = selected.value?.costumes ?? [];
    if (list.length <= 1) {
        return;
    }
    const anchor = costumeDeleteAnchor(index, origin);
    costumeDeletePrompt.value = {index, x: anchor.x, y: anchor.y};
};

/**
 * 确认删除造型/背景（气泡「垃圾桶」按钮）。
 */
const confirmDeleteCostume = (): void => {
    const prompt = costumeDeletePrompt.value;
    costumeDeletePrompt.value = null;
    if (prompt === null) {
        return;
    }
    const index = prompt.index;
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const list = [...(target?.costumes ?? [])];
    if (target === undefined || list.length <= 1) {
        return;
    }
    list.splice(index, 1);
    target.costumes = list;
    const current = target.currentCostume ?? 0;
    target.currentCostume = Math.min(current >= index ? current - 1 : current, list.length - 1);
    commit(project);
};

/**
 * 复制一个造型。
 *
 * @param index - 造型下标。
 */
const duplicateCostume = (index: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const list = [...(target?.costumes ?? [])];
    const source = list[index] as Record<string, unknown> | undefined;
    if (target === undefined || source === undefined) {
        return;
    }
    const name = typeof source['name'] === 'string' ? source['name'] : t('editor.tabs.costumes');
    list.splice(index + 1, 0, {
        ...source,
        name: uniqueAssetName(
            list.map(item => String(item['name'] ?? '')),
            name
        )
    });
    target.costumes = list;
    target.currentCostume = index + 1;
    commit(project);
};

/**
 * 重命名一个造型/背景（官方 renameCostume：trim → 空串忽略 → 与其它条目重名时 按 unusedName 顺延 → 同步积木引用；舞台同步全部目标的 BACKDROP
 * 字段， 角色只同步当前目标的 COSTUME 字段）。
 *
 * @param index - 条目下标。
 * @param nextName - 新名字（去首尾空白后写入）。
 */
const renameCostume = (index: number, nextName: string): void => {
    const trimmed = nextName.trim();
    if (trimmed === '') {
        return;
    }
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const list = (target?.costumes ?? []) as Array<Record<string, unknown>>;
    const costume = list[index];
    if (target === undefined || costume === undefined) {
        return;
    }
    const oldName = String(costume['name'] ?? '');
    const usedNames = list
        .filter((item, itemIndex) => itemIndex !== index)
        .map(item => String(item['name'] ?? ''));
    const newName = unusedName(trimmed, usedNames);
    if (oldName === newName) {
        return;
    }
    costume['name'] = newName;
    const fieldName = target.isStage === true ? ASSET_FIELD_BACKDROP : ASSET_FIELD_COSTUME;
    const scope = target.isStage === true ? project.targets : [target];
    for (const scopeTarget of scope) {
        syncAssetNameInBlocks(
            scopeTarget.blocks as Record<string, Record<string, unknown>> | undefined,
            oldName,
            newName,
            [fieldName]
        );
    }
    commit(project);
};

/**
 * 重排造型顺序（官方 reorderCostume 语义：夹取下标、删除再插入、currentCostume 跟随当前选中条目）。
 *
 * @param from - 拖起下标。
 * @param to - 落点下标。
 */
const reorderCostume = (from: number, to: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const list = [...(target?.costumes ?? [])] as Array<Record<string, unknown>>;
    if (target === undefined || list.length === 0) {
        return;
    }
    const source = Math.max(0, Math.min(from, list.length - 1));
    const destination = Math.max(0, Math.min(to, list.length - 1));
    if (source === destination) {
        return;
    }
    // 官方按「重排前选中条目的名字」在新列表里找回下标，保证选中跟着条目走。
    const currentName = String(list[target.currentCostume ?? 0]?.['name'] ?? '');
    const moved = list.splice(source, 1)[0];
    if (moved === undefined) {
        return;
    }
    list.splice(destination, 0, moved);
    target.costumes = list;
    const currentIndex = list.findIndex(item => String(item['name'] ?? '') === currentName);
    target.currentCostume = currentIndex >= 0 ? currentIndex : 0;
    commit(project);
};

/**
 * 设置当前造型的旋转中心（画板像素单位；舞台随后按新中心重渲染）。
 *
 * @param x - 中心 X。
 * @param y - 中心 Y。
 */
const setRotationCenter = (x: number, y: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const costume = ((target?.costumes ?? []) as Array<Record<string, unknown>>)[
        target?.currentCostume ?? 0
    ];
    if (target === undefined || costume === undefined) {
        return;
    }
    costume['rotationCenterX'] = x;
    costume['rotationCenterY'] = y;
    commit(project);
};

/**
 * 删除一个声音。
 *
 * @param index - 声音下标。
 */
const deleteSound = (index: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const list = [...(target?.sounds ?? [])];
    if (target === undefined) {
        return;
    }
    list.splice(index, 1);
    target.sounds = list;
    selectedSoundIndex.value = Math.min(selectedSoundIndex.value, Math.max(0, list.length - 1));
    commit(project);
};

/**
 * 生成不与现有素材重名的名字（官方 StringUtil.unusedName 顺延口径）。
 *
 * @param names - 已有名字。
 * @param base - 原名。
 * @returns 唯一名字。
 */
const uniqueAssetName = (names: readonly string[], base: string): string => unusedName(base, names);

/**
 * 复制一个声音。
 *
 * @param index - 声音下标。
 */
const duplicateSound = (index: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const list = [...(target?.sounds ?? [])];
    const source = list[index] as Record<string, unknown> | undefined;
    if (target === undefined || source === undefined) {
        return;
    }
    const name = typeof source['name'] === 'string' ? source['name'] : t('editor.tabs.sounds');
    list.splice(index + 1, 0, {
        ...source,
        name: uniqueAssetName(
            list.map(item => String(item['name'] ?? '')),
            name
        )
    });
    target.sounds = list;
    selectedSoundIndex.value = index + 1;
    commit(project);
};

/**
 * 重命名一个声音（官方 renameSound：trim → 空串忽略 → 与其它声音重名时 按 unusedName 顺延 → 同步该目标积木里引用旧名的 SOUND_MENU 字段）。
 *
 * @param index - 声音下标。
 * @param nextName - 新名字（去首尾空白后写入）。
 */
const renameSound = (index: number, nextName: string): void => {
    const trimmed = nextName.trim();
    if (trimmed === '') {
        return;
    }
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const list = (target?.sounds ?? []) as Array<Record<string, unknown>>;
    const sound = list[index];
    if (target === undefined || sound === undefined) {
        return;
    }
    const oldName = String(sound['name'] ?? '');
    const usedNames = list
        .filter((item, itemIndex) => itemIndex !== index)
        .map(item => String(item['name'] ?? ''));
    const newName = unusedName(trimmed, usedNames);
    if (oldName === newName) {
        return;
    }
    sound['name'] = newName;
    // sb3 的字段值是 [文本, id] 数组；官方内存态改 field.value，这里对应改第 0 项。
    syncAssetNameInBlocks(
        target.blocks as Record<string, Record<string, unknown>> | undefined,
        oldName,
        newName,
        [ASSET_FIELD_SOUND]
    );
    commit(project);
};

/**
 * 重排声音顺序（官方 reorderSound 语义：夹取下标、删除再插入；列表选中跟随被移动条目）。
 *
 * @param from - 拖起下标。
 * @param to - 落点下标。
 */
const reorderSound = (from: number, to: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const list = [...(target?.sounds ?? [])] as Array<Record<string, unknown>>;
    if (target === undefined || list.length === 0) {
        return;
    }
    const source = Math.max(0, Math.min(from, list.length - 1));
    const destination = Math.max(0, Math.min(to, list.length - 1));
    if (source === destination) {
        return;
    }
    const moved = list.splice(source, 1)[0];
    if (moved === undefined) {
        return;
    }
    list.splice(destination, 0, moved);
    target.sounds = list;
    // 列表选中态跟随被移动的条目（官方 vm 不追踪声音选中，这是 GUI 侧状态）。
    selectedSoundIndex.value = destination;
    commit(project);
};

/**
 * 应用声音编辑：重编码的 WAV 按内容寻址写盘，并更新声音条目。
 *
 * 编辑后的声音按官方行为落成 WAV；条目名不变，`md5ext` / `rate` / `sampleCount` 指向新素材，随下次手动保存写回。
 *
 * @param payload - 声音编辑落盘载荷。
 */
const applySound = async (payload: SoundApplyPayload): Promise<void> => {
    if (props.writeAsset === undefined) {
        failure.value = t('editor.errors.hostNoAssetWrite');
        return;
    }
    const target = working.value.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    // 覆盖前确认素材键仍属于当前条目，避免把编辑写错条目。
    const entry = (target.sounds ?? [])[payload.index] as {md5ext?: unknown} | undefined;
    if (entry === undefined || entry.md5ext !== payload.overwrite) {
        return;
    }
    try {
        await props.writeAsset(payload.md5ext, payload.bytes);
        const project = cloneProject();
        const fresh = project.targets[selectedIndex.value];
        const sound = (fresh?.sounds ?? [])[payload.index] as Record<string, unknown> | undefined;
        if (fresh === undefined || sound === undefined || sound['md5ext'] !== payload.overwrite) {
            return;
        }
        sound['md5ext'] = payload.md5ext;
        sound['dataFormat'] = 'wav';
        sound['rate'] = payload.rate;
        sound['sampleCount'] = payload.sampleCount;
        commit(project);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 旋转方式（方向拨盘里的三选项）。
 *
 * @param style - 目标旋转方式。
 */
const changeRotationStyle = (style: string): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    target.rotationStyle = style;
    history.value = [...history.value.slice(-49), JSON.stringify(working.value)];
    future.value = [];
    working.value = project;
    emit('update', JSON.stringify(project));
    const id = target.id ?? target.name;
    if (id !== undefined) {
        player?.patchRotationStyle(id, style);
    }
};
</script>

<template>
    <!-- 触屏模式：所有触屏新样式挂 .editor--touch 根类下（N2-A） -->
    <main :class="['scratch-shell', {'editor--touch': touchEnabled}]">
        <header class="editor-nav">
            <button
                type="button"
                class="editor-nav__logo"
                :title="t('editor.nav.back')"
                :aria-label="t('editor.nav.back')"
                @click="emit('back')"
            >
                <img :src="tessloLogo" alt="TESSLO" />
            </button>
            <h1 class="editor-nav__title" :title="props.name">
                {{ props.name }}
            </h1>
            <div class="editor-nav__actions">
                <span v-if="gitVisible" class="editor-nav__git" :title="gitTitle">
                    <span class="editor-nav__git-label">{{ t('git.badge') }}</span>
                    <span v-if="gitBranch !== ''" class="editor-nav__git-branch">
                        {{ gitBranch }}
                    </span>
                </span>
                <button
                    v-if="gitButtonVisible"
                    type="button"
                    class="editor-nav__item"
                    data-testid="git-panel-button"
                    :disabled="gitButtonDisabled"
                    :title="gitButtonTitle"
                    :aria-label="gitButtonTitle"
                    @click="openGitPanel"
                >
                    {{ t('git.panel.button') }}
                </button>
                <!-- 工作区布局（列折叠）：入口必须留在被折叠的列之外，
                     否则收起的列自己也找不回来 -->
                <!-- data-nav-menu：测试按菜单身份定位下拉，不依赖 DOM 顺序或文案语言 -->
                <div class="editor-nav__dropdown" data-nav-menu="layout">
                    <button
                        type="button"
                        class="editor-nav__item"
                        aria-haspopup="menu"
                        :aria-expanded="openNavMenu === 'layout'"
                        @click.stop="toggleNavMenu('layout')"
                    >
                        {{ t('workspaceLayout.menu') }}
                    </button>
                    <div
                        v-if="openNavMenu === 'layout'"
                        class="menu editor-nav__menu"
                        role="menu"
                        @click.stop
                    >
                        <p class="editor-nav__group" role="presentation">
                            {{ t('workspaceLayout.menu') }}
                        </p>
                        <button
                            type="button"
                            class="menu__item editor-nav__option"
                            role="menuitemcheckbox"
                            :aria-checked="!paletteCollapsed"
                            @click="togglePaletteCollapsed"
                        >
                            <span class="editor-nav__check" aria-hidden="true">
                                {{ paletteCollapsed ? '' : '✓' }}
                            </span>
                            <span>{{ t('workspaceLayout.palette') }}</span>
                        </button>
                        <button
                            type="button"
                            class="menu__item editor-nav__option"
                            role="menuitemcheckbox"
                            :aria-checked="codeViewOpen"
                            @click="toggleCodeColumn"
                        >
                            <span class="editor-nav__check" aria-hidden="true">
                                {{ codeViewOpen ? '✓' : '' }}
                            </span>
                            <span>{{ t('workspaceLayout.code') }}</span>
                        </button>
                        <button
                            type="button"
                            class="menu__item editor-nav__option"
                            role="menuitemcheckbox"
                            :aria-checked="!stageCollapsed"
                            @click="toggleStageCollapsed"
                        >
                            <span class="editor-nav__check" aria-hidden="true">
                                {{ stageCollapsed ? '' : '✓' }}
                            </span>
                            <span>{{ t('workspaceLayout.stage') }}</span>
                        </button>
                    </div>
                </div>
                <div class="editor-nav__dropdown" data-nav-menu="settings">
                    <button
                        type="button"
                        class="editor-nav__item"
                        aria-haspopup="menu"
                        :aria-expanded="openNavMenu === 'settings'"
                        @click.stop="toggleNavMenu('settings')"
                    >
                        <img class="editor-nav__icon" :src="iconUrl('icon--settings.svg')" alt="" />
                        {{ t('editor.nav.settings') }}
                    </button>
                    <div
                        v-if="openNavMenu === 'settings'"
                        class="menu editor-nav__menu"
                        role="menu"
                        @click.stop
                    >
                        <p class="editor-nav__group" role="presentation">
                            {{ t('editor.settings.colorMode') }}
                        </p>
                        <button
                            v-for="option in COLOR_MODE_OPTIONS"
                            :key="option.value"
                            type="button"
                            class="menu__item editor-nav__option"
                            role="menuitemradio"
                            :aria-checked="colorMode === option.value"
                            @click="selectColorMode(option.value)"
                        >
                            <span class="editor-nav__check" aria-hidden="true">
                                {{ colorMode === option.value ? '✓' : '' }}
                            </span>
                            <span>{{ t(option.labelKey) }}</span>
                        </button>
                        <p class="editor-nav__group" role="presentation">
                            {{ t('editor.settings.language') }}
                        </p>
                        <button
                            v-for="option in LOCALE_OPTIONS"
                            :key="option.value"
                            type="button"
                            class="menu__item editor-nav__option"
                            role="menuitemradio"
                            :aria-checked="locale === option.value"
                            @click="selectLocale(option.value)"
                        >
                            <span class="editor-nav__check" aria-hidden="true">
                                {{ locale === option.value ? '✓' : '' }}
                            </span>
                            <span>{{ option.label }}</span>
                        </button>
                        <p class="editor-nav__group" role="presentation">
                            {{ t('editor.settings.touchMode') }}
                        </p>
                        <button
                            v-for="option in TOUCH_MODE_OPTIONS"
                            :key="option.value"
                            type="button"
                            class="menu__item editor-nav__option"
                            role="menuitemradio"
                            :aria-checked="touchSetting === option.value"
                            @click="selectTouchMode(option.value)"
                        >
                            <span class="editor-nav__check" aria-hidden="true">
                                {{ touchSetting === option.value ? '✓' : '' }}
                            </span>
                            <span>{{ t(option.labelKey) }}</span>
                        </button>
                        <button
                            type="button"
                            class="menu__item editor-nav__option"
                            data-testid="project-folder-menu"
                            role="menuitem"
                            @click="openFolderDialog"
                        >
                            <span class="editor-nav__check" aria-hidden="true"></span>
                            <span>{{ t('git.folder.menu') }}</span>
                        </button>
                        <button
                            type="button"
                            class="menu__item editor-nav__option"
                            data-testid="device-panel-menu"
                            role="menuitem"
                            @click="openDevicePanel"
                        >
                            <span class="editor-nav__check" aria-hidden="true"></span>
                            <span>{{ t('editor.settings.devices') }}</span>
                        </button>
                        <p class="editor-nav__hint">{{ t('editor.settings.partialHint') }}</p>
                    </div>
                </div>
                <button
                    type="button"
                    class="editor-nav__item editor-nav__item--save"
                    :disabled="!props.canSave || props.savePhase === 'saving'"
                    @click="emit('save')"
                >
                    {{ saveLabel }}
                </button>
                <!-- master workbench-nav：单个「导出项目」按钮直接打开导出对话框 -->
                <button
                    type="button"
                    class="editor-nav__item"
                    :disabled="!props.canSave"
                    @click="exportSb3"
                >
                    {{ t('editor.nav.exportProject') }}
                </button>
                <button type="button" class="editor-nav__item" @click="emit('about')">
                    {{ t('editor.nav.about') }}
                </button>
            </div>
        </header>

        <div class="scratch-body">
            <section class="scratch-editor">
                <div class="scratch-tabs">
                    <button
                        type="button"
                        :class="['scratch-tab', {'scratch-tab--active': activeTab === 'code'}]"
                        @click="activeTab = 'code'"
                    >
                        <img class="scratch-tab__icon" :src="iconUrl('code.svg')" alt="" />
                        {{ t('editor.tabs.code') }}
                    </button>
                    <button
                        type="button"
                        :class="['scratch-tab', {'scratch-tab--active': activeTab === 'costume'}]"
                        @click="activeTab = 'costume'"
                    >
                        <img class="scratch-tab__icon" :src="iconUrl('costumes.svg')" alt="" />
                        {{ isStage ? t('editor.tabs.backdrops') : t('editor.tabs.costumes') }}
                    </button>
                    <button
                        type="button"
                        :class="['scratch-tab', {'scratch-tab--active': activeTab === 'sound'}]"
                        @click="activeTab = 'sound'"
                    >
                        <img class="scratch-tab__icon" :src="iconUrl('sounds.svg')" alt="" />
                        {{ t('editor.tabs.sounds') }}
                    </button>
                </div>

                <div
                    ref="editorMainEl"
                    v-show="activeTab === 'code'"
                    :class="[
                        'scratch-editor__main',
                        'scratch-editor__main--resizable',
                        {
                            'scratch-editor__main--code': codeViewOpen && !codeOverlay,
                            'scratch-editor__main--code-overlay': codeViewOpen && codeOverlay,
                            'scratch-editor__main--palette-collapsed': paletteCollapsed
                        }
                    ]"
                >
                    <div class="scratch-categories">
                        <nav
                            class="scratch-categories__list"
                            :aria-label="t('editor.palette.categoriesAria')"
                        >
                            <button
                                v-for="group in palette"
                                :key="group.id"
                                type="button"
                                :class="[
                                    'scratch-category',
                                    {'scratch-category--active': group.id === activeGroup}
                                ]"
                                :style="{'--category-color': categoryColor(group.id)}"
                                @click="jumpToGroup(group.id)"
                            >
                                <img
                                    v-if="categoryIcon(group.id) !== null"
                                    class="scratch-category__icon"
                                    :src="categoryIcon(group.id) ?? ''"
                                    alt=""
                                />
                                <span v-else class="scratch-category__dot" />
                                <span>{{ group.name }}</span>
                            </button>
                        </nav>
                        <button
                            type="button"
                            class="scratch-add-extension"
                            :title="t('editor.palette.addExtension')"
                            :aria-label="t('editor.palette.addExtension')"
                            @click="openExtensionLibrary"
                        >
                            <img
                                class="scratch-add-extension__icon"
                                :src="iconUrl('icon--extensions.svg')"
                                alt=""
                            />
                        </button>
                    </div>

                    <div
                        ref="paletteScroll"
                        class="scratch-palette"
                        :class="{'scratch-palette--collapsed': paletteCollapsed}"
                    >
                        <section
                            v-for="group in palette"
                            :key="group.id"
                            class="scratch-palette__group"
                            :data-group="group.id"
                        >
                            <h3>{{ group.name }}</h3>
                            <template
                                v-for="(row, rowIndex) in rowsOf(group)"
                                :key="`${group.id}-row-${rowIndex}`"
                            >
                                <button
                                    v-if="row.kind === 'action'"
                                    type="button"
                                    class="scratch-palette__add"
                                    @click="handlePaletteAction(row.action)"
                                >
                                    {{ row.action.label }}
                                </button>
                                <template v-else>
                                    <div
                                        v-for="(entry, index) in row.entries"
                                        :key="paletteKey(group.id, entry, index)"
                                        class="scratch-palette__entry"
                                    >
                                        <input
                                            v-if="
                                                entry.dataKind !== undefined ||
                                                entry.monitorOpcode !== undefined
                                            "
                                            type="checkbox"
                                            class="scratch-palette__monitor"
                                            :checked="
                                                entry.monitorOpcode !== undefined
                                                    ? isOpcodeMonitored(entry.monitorOpcode)
                                                    : isMonitored(entry.dataId ?? '')
                                            "
                                            :aria-label="
                                                t('editor.palette.showMonitor', {
                                                    label: entry.label
                                                })
                                            "
                                            "
                                            @change="toggleMonitorEntry(entry, $event)"
                                        />
                                        <div
                                            v-if="entry.pill === true"
                                            class="scratch-palette__pill"
                                        >
                                            <button
                                                type="button"
                                                class="scratch-palette__pill-main"
                                                @pointerdown="
                                                    startPaletteDrag(
                                                        entry,
                                                        paletteKey(group.id, entry, index),
                                                        $event
                                                    )
                                                "
                                                @click="paletteEntryClick(entry)"
                                            >
                                                {{ entry.label }}
                                            </button>
                                            <button
                                                type="button"
                                                class="scratch-palette__pill-caret"
                                                :aria-label="t('editor.palette.dataManagement')"
                                                @click.stop="
                                                    openDataMenu(
                                                        $event,
                                                        entry.dataKind ?? 'variable',
                                                        null,
                                                        null,
                                                        entry.dataId ?? ''
                                                    )
                                                "
                                            >
                                                ▾
                                            </button>
                                        </div>
                                        <button
                                            v-else
                                            type="button"
                                            :class="[
                                                'scratch-block',
                                                {
                                                    'scratch-block--preview':
                                                        palettePreviews[
                                                            paletteKey(group.id, entry, index)
                                                        ] !== undefined
                                                }
                                            ]"
                                            :style="
                                                palettePreviews[
                                                    paletteKey(group.id, entry, index)
                                                ] === undefined
                                                    ? {backgroundColor: entry.color}
                                                    : undefined
                                            "
                                            @pointerdown="
                                                startPaletteDrag(
                                                    entry,
                                                    paletteKey(group.id, entry, index),
                                                    $event
                                                )
                                            "
                                            @click="paletteEntryClick(entry)"
                                        >
                                            <BlockPreview
                                                v-if="
                                                    palettePreviews[
                                                        paletteKey(group.id, entry, index)
                                                    ] !== undefined
                                                "
                                                :elements="
                                                    palettePreviews[
                                                        paletteKey(group.id, entry, index)
                                                    ] ?? []
                                                "
                                                :hat="entry.hat === true"
                                                :reporter="entry.reporter === true"
                                                :boolean="entry.boolean === true"
                                            />
                                            <span
                                                v-if="
                                                    palettePreviews[
                                                        paletteKey(group.id, entry, index)
                                                    ] !== undefined &&
                                                    !previewHasText(
                                                        palettePreviews[
                                                            paletteKey(group.id, entry, index)
                                                        ] ?? []
                                                    )
                                                "
                                                class="scratch-block__label"
                                            >
                                                {{ entry.label }}
                                            </span>
                                            <template
                                                v-else-if="
                                                    palettePreviews[
                                                        paletteKey(group.id, entry, index)
                                                    ] === undefined
                                                "
                                            >
                                                {{ entry.label }}
                                            </template>
                                        </button>
                                    </div>
                                </template>
                            </template>
                            <p v-if="group.hint" class="scratch-palette__hint">
                                {{ group.hint }}
                            </p>
                        </section>
                    </div>

                    <!-- 调色板 ↔ 积木画布的可拖拽分割条 -->
                    <WorkspaceSeparator
                        v-if="!paletteCollapsed && !codeBoundaryShared"
                        placement="palette"
                        :label="t('workspaceLayout.paletteSeparator')"
                        :value="paletteWidthApplied"
                        :min="PALETTE_MIN_WIDTH"
                        :max="paletteWidthMax"
                        @resize="onPaletteResize"
                        @commit="onPaletteCommit"
                    />

                    <div class="scratch-workspace">
                        <!-- 字段编辑器（数字/角度/颜色/文本/下拉；Teleport 到 body，位置由槽位锚点决定） -->
                        <!-- 触屏数字参数：屏上数字软键盘（不聚焦任何输入框，确认走同一提交通道） -->
                        <TouchKeypad
                            v-if="
                                fieldEditor !== null &&
                                fieldEditor.kind === 'number' &&
                                touchEnabled
                            "
                            :key="`${fieldEditor.blockId}:${fieldEditor.input}`"
                            :value="fieldEditor.text"
                            :anchor="fieldEditor.anchor"
                            :min="fieldEditorMin"
                            :precision="fieldEditorPrecision"
                            @commit="commitFieldNumber"
                            @cancel="closeFieldEditor"
                        />
                        <FieldNumberEditor
                            v-if="
                                fieldEditor !== null &&
                                fieldEditor.kind === 'number' &&
                                !touchEnabled
                            "
                            :key="`${fieldEditor.blockId}:${fieldEditor.input}`"
                            :value="fieldEditor.text"
                            :anchor="fieldEditor.anchor"
                            :min="fieldEditorMin"
                            :precision="fieldEditorPrecision"
                            @commit="commitFieldNumber"
                            @cancel="closeFieldEditor"
                        />
                        <!-- 触屏角度：拨盘可换成数字软键盘（pad 标记），提交都走 commitFieldAngle -->
                        <TouchKeypad
                            v-if="
                                fieldEditor !== null &&
                                fieldEditor.kind === 'angle' &&
                                fieldEditor.pad === true
                            "
                            :key="`${fieldEditor.blockId}:${fieldEditor.input}:pad`"
                            :value="fieldEditor.text"
                            :anchor="fieldEditor.anchor"
                            mode="angle"
                            @commit="commitFieldAngle"
                            @cancel="closeFieldEditor"
                        />
                        <FieldAngle
                            v-if="
                                fieldEditor !== null &&
                                fieldEditor.kind === 'angle' &&
                                fieldEditor.pad !== true
                            "
                            :key="`${fieldEditor.blockId}:${fieldEditor.input}`"
                            :value="fieldEditor.text"
                            :anchor="fieldEditor.anchor"
                            :accent="fieldEditor.accent"
                            :touch="touchEnabled"
                            @commit="commitFieldAngle"
                            @cancel="closeFieldEditor"
                            @open-keypad="openAngleKeypad"
                        />
                        <FieldColour
                            v-if="fieldEditor !== null && fieldEditor.kind === 'colour'"
                            :key="`${fieldEditor.blockId}:${fieldEditor.input}`"
                            :value="fieldEditor.text"
                            :anchor="fieldEditor.anchor"
                            :touch="touchEnabled"
                            @commit="commitFieldColour"
                            @cancel="closeFieldEditor"
                            @eyedropper="onFieldEyedropper"
                        />
                        <FieldTextInput
                            v-if="fieldEditor !== null && fieldEditor.kind === 'text'"
                            :key="`${fieldEditor.blockId}:${fieldEditor.input}`"
                            :value="fieldEditor.text"
                            :anchor="fieldEditor.anchor"
                            @commit="commitFieldText"
                            @cancel="closeFieldEditor"
                        />
                        <FieldDropdown
                            v-if="fieldEditor !== null && fieldEditor.kind === 'dropdown'"
                            :key="`${fieldEditor.blockId}:${fieldEditor.input}`"
                            :options="fieldMenuOptions"
                            :value="fieldEditor.text"
                            :anchor="fieldEditor.anchor"
                            :accent="fieldEditor.accent"
                            @select="commitFieldMenu"
                            @close="closeFieldEditor"
                        />

                        <!-- 音符钢琴弹层（scratch-blocks FieldNote 下拉：八度头 + 8 白 5 黑琴键；点击外部/Esc 关闭） -->
                        <div
                            v-if="notePicker !== null"
                            class="scratch-context-backdrop"
                            @pointerdown="closeNotePicker()"
                        />
                        <div v-if="notePicker !== null" class="note-picker">
                            <div class="note-picker__menu">
                                <button
                                    type="button"
                                    class="note-picker__octave"
                                    :aria-label="t('editor.piano.octaveDown')"
                                    @click="changeOctave(-1)"
                                >
                                    <img
                                        class="note-picker__arrow note-picker__arrow--down"
                                        :src="iconUrl('arrow_button.svg')"
                                        alt=""
                                    />
                                </button>
                                <span class="note-picker__name">
                                    {{ noteLabel(notePicker.note) }}
                                </span>
                                <button
                                    type="button"
                                    class="note-picker__octave"
                                    :aria-label="t('editor.piano.octaveUp')"
                                    @click="changeOctave(1)"
                                >
                                    <img
                                        class="note-picker__arrow"
                                        :src="iconUrl('arrow_button.svg')"
                                        alt=""
                                    />
                                </button>
                            </div>
                            <div class="note-picker__keys">
                                <button
                                    v-for="(key, keyIndex) in PIANO_WHITE_KEYS"
                                    :key="`w-${key.pitch}`"
                                    type="button"
                                    :class="[
                                        'note-picker__key',
                                        {
                                            'note-picker__key--selected':
                                                selectedKeyPitch(
                                                    notePicker.note,
                                                    notePicker.octave
                                                ) === key.pitch
                                        }
                                    ]"
                                    :style="{left: `${keyIndex * 40}px`}"
                                    :aria-label="t('editor.piano.key', {name: key.name})"
                                    @pointerdown="pressPianoKey(key.pitch)"
                                >
                                    <span
                                        v-if="key.pitch === 0 || key.pitch === 12"
                                        class="note-picker__key-label"
                                    >
                                        C({{ notePicker.octave * 12 + key.pitch }})
                                    </span>
                                </button>
                                <button
                                    v-for="key in PIANO_BLACK_KEYS"
                                    :key="`b-${key.pitch}`"
                                    type="button"
                                    :class="[
                                        'note-picker__key',
                                        'note-picker__key--black',
                                        {
                                            'note-picker__key--selected':
                                                selectedKeyPitch(
                                                    notePicker.note,
                                                    notePicker.octave
                                                ) === key.pitch
                                        }
                                    ]"
                                    :style="{left: `${key.left}px`}"
                                    :aria-label="t('editor.piano.key', {name: key.name})"
                                    @pointerdown="pressPianoKey(key.pitch)"
                                />
                            </div>
                        </div>

                        <BlockCanvas
                            ref="blockCanvas"
                            :elements="blockElements"
                            :blocks="selectedBlocks"
                            :selected-block-id="selectedBlockId"
                            :hat-block-ids="hatBlockIds"
                            :comments="currentComments"
                            :open-field="openField"
                            :ghost-snap="paletteDrag?.snap ?? null"
                            @drag-move="moveDraggedSegment"
                            @drag-insert="insertDraggedSegment"
                            @select-block="selectBlock"
                            @select-slot="openSlot"
                            @clear-selection="selectedBlock = null"
                            @blank-context="handleBlankContext"
                            @block-context="handleBlockContext"
                            @drag-delete="deleteScriptByDrag"
                            @detach-block="detachSlotChild"
                            @embed-slot="embedReporterInSlot"
                            @comment-text="handleCommentText"
                            @comment-move="handleCommentMove"
                            @comment-resize="handleCommentResize"
                            @comment-minimize="handleCommentMinimize"
                            @comment-delete="handleCommentDelete"
                            @comment-context="handleCommentContext"
                        />
                        <!-- 调色板拖影：跟随指针、按工作区缩放、master 拖拽 drop-shadow -->
                        <div
                            v-if="paletteDrag !== null"
                            class="palette-drag-ghost"
                            :style="paletteDragStyle"
                        >
                            <BlockPreview
                                v-if="paletteDrag.preview.length > 0"
                                :elements="paletteDrag.preview"
                                :hat="paletteDrag.hat"
                                :reporter="paletteDrag.reporter"
                                :boolean="paletteDrag.boolean"
                            />
                            <span v-else class="palette-drag-ghost__pill">
                                {{ paletteDrag.entry.label }}
                            </span>
                        </div>
                        <!-- 触屏悬浮撤销/重做：右下角、缩放控件左侧；仅触屏模式渲染（N2-A） -->
                        <div v-if="touchEnabled" class="editor-touch-undo">
                            <button
                                type="button"
                                class="editor-touch-undo__btn"
                                :aria-label="t('touch.undo')"
                                :disabled="!canUndo"
                                @pointerdown.stop
                                @click="undo"
                            >
                                <img :src="iconUrl('undo.svg')" alt="" />
                            </button>
                            <button
                                type="button"
                                class="editor-touch-undo__btn"
                                :aria-label="t('touch.redo')"
                                :disabled="!canRedo"
                                @pointerdown.stop
                                @click="redo"
                            >
                                <img :src="iconUrl('redo.svg')" alt="" />
                            </button>
                        </div>
                    </div>
                    <!-- 积木画布 ↔ 代码面板的可拖拽分割条（分栏与覆盖模式共用同一条边界） -->
                    <WorkspaceSeparator
                        v-if="codeViewOpen"
                        placement="code"
                        :shared="codeBoundaryShared"
                        :label="t('workspaceLayout.codeSeparator')"
                        :value="codeWidthCurrent"
                        :min="CODE_MIN_WIDTH"
                        :max="codeWidthMax"
                        @resize="onCodeResize"
                        @commit="onCodeCommit"
                    />
                    <!-- 只读代码侧栏：与积木画布并排（画布左、代码右）；窄列覆盖显示 -->
                    <CodePanel
                        v-if="codeViewOpen"
                        :file-label="codeFileLabel"
                        :file-name="codeFileName"
                        :code="codeText"
                        :glow-block-ids="codeGlowIds"
                        :overlay="codeOverlay"
                        @collapse="codeViewOpen = false"
                    />
                </div>
                <PaintEditor
                    v-if="activeTab === 'costume'"
                    class="scratch-asset-page"
                    :get-player="getPlayer"
                    :assets="assets"
                    :write-asset="writeAsset"
                    :costumes="costumeEntries"
                    :current-index="selected?.currentCostume ?? 0"
                    :is-stage="isStage"
                    :tool-request="paintToolRequest"
                    @select-costume="selectCostume"
                    @duplicate-costume="duplicateCostume"
                    @delete-costume="requestDeleteCostume"
                    @rename-costume="renameCostume"
                    @reorder-costume="reorderCostume"
                    @set-rotation-center="setRotationCenter"
                    @add-costume="openPicker(isStage ? 'backdrop' : 'costume')"
                    @apply="applyPaint"
                />

                <SoundEditor
                    v-if="activeTab === 'sound'"
                    :sounds="soundItems"
                    :current-index="selectedSoundIndex"
                    :assets="assets"
                    :get-player="getPlayer"
                    :write-asset="writeAsset"
                    :save-download="props.saveDownload"
                    @select-sound="selectSound"
                    @duplicate-sound="duplicateSound"
                    @delete-sound="deleteSound"
                    @rename-sound="renameSound"
                    @reorder-sound="reorderSound"
                    @add-sound="openPicker('sound')"
                    @apply="applySound"
                />
            </section>

            <div
                v-if="spriteMenuIndex !== null"
                class="scratch-context-backdrop"
                @pointerdown="spriteMenuIndex = null"
            />
            <div
                v-if="spriteMenuIndex !== null"
                class="scratch-context-menu menu"
                :style="{left: `${spriteMenuPos.x}px`, top: `${spriteMenuPos.y}px`}"
                @click.stop
            >
                <button type="button" class="menu__item" @click="duplicateSprite(spriteMenuIndex)">
                    {{ t('editor.contextMenu.duplicate') }}
                </button>
                <button type="button" class="menu__item" @click="exportSprite(spriteMenuIndex)">
                    {{ t('editor.contextMenu.export') }}
                </button>
                <button
                    type="button"
                    class="menu__item menu__item--danger"
                    @click="requestDeleteSprite(spriteMenuIndex)"
                >
                    {{ t('editor.contextMenu.delete') }}
                </button>
            </div>
            <!-- 工作区空白处右键/长按菜单（PM-W03；真机 18 图五项） -->
            <div
                v-if="blankMenu !== null"
                class="scratch-context-backdrop"
                @pointerdown="closeBlankMenu()"
            />
            <div
                v-if="blankMenu !== null"
                ref="blankMenuEl"
                class="scratch-context-menu menu menu--compact"
                :style="{left: `${blankMenu.screenX}px`, top: `${blankMenu.screenY}px`}"
                @click.stop
            >
                <button
                    type="button"
                    class="menu__item"
                    :disabled="!canUndo"
                    @click="blankMenuUndo"
                >
                    {{ t('editor.contextMenu.undo') }}
                </button>
                <button
                    type="button"
                    class="menu__item"
                    :disabled="!canRedo"
                    @click="blankMenuRedo"
                >
                    {{ t('editor.contextMenu.redo') }}
                </button>
                <button
                    type="button"
                    class="menu__item"
                    :disabled="topScriptCount < 2"
                    @click="blankMenuCleanUp"
                >
                    {{ t('editor.contextMenu.cleanup') }}
                </button>
                <button
                    v-if="workspaceBlockCount > 0"
                    type="button"
                    class="menu__item"
                    @click="blankMenuDeleteAll"
                >
                    {{ t('editor.contextMenu.deleteBlocks', {count: workspaceBlockCount}) }}
                </button>
                <button type="button" class="menu__item" @click="blankMenuAddComment">
                    {{ t('editor.contextMenu.addComment') }}
                </button>
            </div>
            <!-- 积木右键/长按菜单（PM-W02；真机无「帮助」不做） -->
            <div
                v-if="blockMenu !== null"
                class="scratch-context-backdrop"
                @pointerdown="closeBlockMenu()"
            />
            <div
                v-if="blockMenu !== null"
                ref="blockMenuEl"
                class="scratch-context-menu menu menu--compact"
                :style="{left: `${blockMenu.screenX}px`, top: `${blockMenu.screenY}px`}"
                @click.stop
            >
                <button type="button" class="menu__item" @click="blockMenuDuplicate">
                    {{ t('editor.contextMenu.duplicate') }}
                </button>
                <button type="button" class="menu__item" @click="blockMenuAddComment">
                    {{ t('editor.contextMenu.addComment') }}
                </button>
                <button
                    type="button"
                    class="menu__item menu__item--danger"
                    @click="blockMenuDelete"
                >
                    {{ t('editor.contextMenu.delete') }}
                </button>
            </div>
            <!-- 注释右键菜单（真机：删除注释） -->
            <div
                v-if="commentMenu !== null"
                class="scratch-context-backdrop"
                @pointerdown="closeCommentMenu()"
            />
            <div
                v-if="commentMenu !== null"
                ref="commentMenuEl"
                class="scratch-context-menu menu menu--compact"
                :style="{left: `${commentMenu.screenX}px`, top: `${commentMenu.screenY}px`}"
                @click.stop
            >
                <button
                    type="button"
                    class="menu__item menu__item--danger"
                    @click="commentMenuDelete"
                >
                    {{ t('editor.contextMenu.deleteComment') }}
                </button>
            </div>
            <!-- 收起用 v-show 内联隐藏：.scratch-stage-column--collapsed 的 display:none
                 在 _editor.scss，而 _stage.scss 引入更晚（同优先级后写者胜），
                 单靠 class 会被 display:flex 盖回去。 -->
            <section
                v-show="!stageCollapsed"
                :class="[
                    'scratch-stage-column',
                    {'scratch-stage-column--small': stageSmall},
                    {'scratch-stage-column--collapsed': stageCollapsed}
                ]"
            >
                <!-- 全屏时头部变顶部 overlay（stage-wrapper.css .full-screen 形态） -->
                <div
                    :class="[
                        'scratch-stage-header',
                        {'scratch-stage-header--fullscreen': stageFullscreen}
                    ]"
                >
                    <div class="scratch-stage-header__left">
                        <button
                            type="button"
                            class="scratch-flag"
                            :class="{'scratch-flag--active': controlState.flagActive}"
                            :aria-pressed="controlState.flagActive"
                            :aria-label="t('editor.stageControls.greenFlag')"
                            @click="handleFlagClick"
                        >
                            <img
                                class="scratch-flag__icon"
                                :src="iconUrl('green-flag.svg')"
                                alt=""
                            />
                        </button>
                        <button
                            type="button"
                            class="scratch-stop"
                            :class="{'scratch-stop--active': controlState.stopActive}"
                            :aria-label="t('editor.stageControls.stop')"
                            @click="stop"
                        >
                            <span class="scratch-stop__glyph" />
                        </button>
                        <!-- 加速徽标（master TurboMode：加速时出现在停止按钮后） -->
                        <div v-if="state.turbo" class="scratch-turbo-badge">
                            <img :src="iconUrl('turbo.svg')" alt="" />
                            <span>{{ t('editor.stageControls.turbo') }}</span>
                        </div>
                    </div>
                    <div class="scratch-stage-header__right">
                        <!-- 只读代码侧栏开关（N3-C2）：与布局按钮同风格，带按下态 -->
                        <button
                            type="button"
                            class="scratch-stage-size-button scratch-code-toggle"
                            :aria-label="t('codeView.button')"
                            :title="t('codeView.button')"
                            :aria-pressed="codeViewOpen"
                            @click="codeViewOpen = !codeViewOpen"
                        >
                            <img :src="iconUrl('code.svg')" alt="" />
                        </button>
                        <!-- 小/大舞台切换（stage-header.css 的 ToggleButtons 组） -->
                        <div class="scratch-stage-size-group">
                            <button
                                type="button"
                                class="scratch-stage-size-button"
                                :aria-label="t('editor.stageControls.smallStage')"
                                :aria-pressed="stageSmall"
                                @click="stageSmall = true"
                            >
                                <img :src="iconUrl('small-stage.svg')" alt="" />
                            </button>
                            <button
                                type="button"
                                class="scratch-stage-size-button"
                                :aria-label="t('editor.stageControls.largeStage')"
                                :aria-pressed="!stageSmall"
                                @click="stageSmall = false"
                            >
                                <img :src="iconUrl('large-stage.svg')" alt="" />
                            </button>
                        </div>
                        <button
                            type="button"
                            class="scratch-stage-fullscreen-button"
                            :aria-pressed="stageFullscreen"
                            :aria-label="t('editor.stageControls.fullscreen')"
                            @click="toggleFullscreen"
                        >
                            <img :src="iconUrl('fullscreen.svg')" alt="" />
                        </button>
                    </div>
                </div>

                <div
                    :class="[
                        'scratch-stage',
                        {
                            'scratch-stage--fullscreen': stageFullscreen,
                            'scratch-stage--small': stageSmall
                        }
                    ]"
                    :style="stageBoxStyle"
                >
                    <canvas
                        ref="canvas"
                        :style="stageCanvasStyle"
                        @pointerdown="stagePointerDown"
                        @pointermove="stagePointerMove"
                        @pointerup="stagePointerUp"
                        @pointercancel="stagePointerUp"
                    />
                    <!-- 舞台底部覆盖层（master stage.css .stage-bottom-wrapper）：问答条贴底、不拦指针 -->
                    <div class="stage-bottom-wrapper">
                        <div v-if="state.ask" class="scratch-question">
                            <QuestionBar :question="state.ask" @answer="submitAnswerText" />
                        </div>
                    </div>
                    <!-- 监视器层（共享组件，编辑器/播放器同源） -->
                    <StageMonitors
                        :monitors="visibleMonitors"
                        :list-monitors="visibleListMonitors"
                        :scale="stageScale"
                        :open-menu-id="monitorMenuId"
                        @monitor-move="onMonitorMove"
                        @monitor-move-end="onMonitorMoveEnd"
                        @monitor-dblclick="toggleMonitorMode"
                        @monitor-menu="openMonitorMenu"
                        @slider-input="setMonitorValue"
                        @menu-mode="setMonitorMode"
                        @menu-range="openSliderRange"
                        @menu-hide="hideMonitor"
                        @list-geometry="applyListMonitorGeometry"
                        @list-toggle-minimized="toggleListMinimized"
                        @list-update-item="onListItemUpdate"
                        @list-commit-insert="onListCommitInsert"
                        @list-remove-item="onListItemRemove"
                        @list-add="onListItemAdd"
                        @list-menu="openListMonitorMenu"
                    />
                    <button
                        v-if="stageFullscreen"
                        type="button"
                        class="scratch-stage__exit"
                        :aria-label="t('editor.stageControls.exitFullscreen')"
                        @click="toggleFullscreen"
                    >
                        <img :src="iconUrl('unfullscreen.svg')" alt="" />
                    </button>
                </div>

                <!-- 工程/宿主错误提示（在舞台与底部区之间，占一行） -->
                <p v-if="failure" class="scratch-error">
                    {{ failure }}
                </p>
                <p v-if="state.error" class="scratch-error">
                    {{ state.error }}
                </p>
                <p v-if="state.audioError" class="scratch-error">
                    {{ state.audioError }}
                </p>

                <!-- 底部区（gui.css .target-wrapper）：左角色选择器 + 右舞台选择器 -->
                <div class="scratch-target-pane">
                    <div class="scratch-sprite-selector">
                        <!-- 信息面板（master sprite-info：舞台选中时只读） -->
                        <div class="scratch-sprite-info">
                            <div class="scratch-sprite-info__row scratch-sprite-info__row--primary">
                                <div class="scratch-sprite-info__group">
                                    <span class="scratch-sprite-info__label">
                                        {{
                                            isStage
                                                ? t('editor.spriteInfo.stage')
                                                : t('editor.spriteInfo.sprite')
                                        }}
                                    </span>
                                    <input
                                        class="scratch-sprite-info__name-input"
                                        type="text"
                                        maxlength="120"
                                        :placeholder="t('editor.spriteInfo.namePlaceholder')"
                                        :disabled="isStage"
                                        :value="isStage ? '' : (selected?.name ?? '')"
                                        @change="rename"
                                    />
                                </div>
                                <template v-if="!stageSmall">
                                    <div class="scratch-sprite-info__group">
                                        <div class="scratch-sprite-info__icon">
                                            <img :src="iconUrl('icon--position-x.svg')" alt="" />
                                        </div>
                                        <input
                                            class="scratch-sprite-info__small-input"
                                            type="text"
                                            placeholder="x"
                                            :disabled="isStage"
                                            :value="
                                                isStage ? '' : String(Math.round(selected?.x ?? 0))
                                            "
                                            @change="moveTo('x', $event)"
                                        />
                                    </div>
                                    <div class="scratch-sprite-info__group">
                                        <div class="scratch-sprite-info__icon">
                                            <img :src="iconUrl('icon--position-y.svg')" alt="" />
                                        </div>
                                        <input
                                            class="scratch-sprite-info__small-input"
                                            type="text"
                                            placeholder="y"
                                            :disabled="isStage"
                                            :value="
                                                isStage ? '' : String(Math.round(selected?.y ?? 0))
                                            "
                                            @change="moveTo('y', $event)"
                                        />
                                    </div>
                                </template>
                                <template v-else>
                                    <input
                                        class="scratch-sprite-info__small-input"
                                        type="text"
                                        placeholder="x"
                                        :disabled="isStage"
                                        :value="isStage ? '' : String(Math.round(selected?.x ?? 0))"
                                        @change="moveTo('x', $event)"
                                    />
                                    <input
                                        class="scratch-sprite-info__small-input"
                                        type="text"
                                        placeholder="y"
                                        :disabled="isStage"
                                        :value="isStage ? '' : String(Math.round(selected?.y ?? 0))"
                                        @change="moveTo('y', $event)"
                                    />
                                </template>
                            </div>
                            <!-- master sprite-info 小舞台变体：仅 名称 + x + y -->
                            <div v-if="!stageSmall" class="scratch-sprite-info__row">
                                <div class="scratch-sprite-info__group">
                                    <span class="scratch-sprite-info__label">{{
                                        t('editor.spriteInfo.show')
                                    }}</span>
                                    <div class="scratch-toggle-buttons">
                                        <button
                                            type="button"
                                            class="scratch-toggle-button"
                                            :aria-label="t('editor.spriteInfo.show')"
                                            :aria-pressed="!isStage && selected?.visible !== false"
                                            :disabled="isStage"
                                            @click="setVisibleTo(true)"
                                        >
                                            <img :src="iconUrl('icon--show.svg')" alt="" />
                                        </button>
                                        <button
                                            type="button"
                                            class="scratch-toggle-button"
                                            :aria-label="t('editor.spriteInfo.hide')"
                                            :aria-pressed="!isStage && selected?.visible === false"
                                            :disabled="isStage"
                                            @click="setVisibleTo(false)"
                                        >
                                            <img :src="iconUrl('icon--hide.svg')" alt="" />
                                        </button>
                                    </div>
                                </div>
                                <div class="scratch-sprite-info__group">
                                    <span class="scratch-sprite-info__label">{{
                                        t('editor.spriteInfo.size')
                                    }}</span>
                                    <input
                                        class="scratch-sprite-info__small-input"
                                        type="text"
                                        :placeholder="t('editor.spriteInfo.sizePlaceholder')"
                                        :disabled="isStage"
                                        :value="
                                            isStage ? '' : String(Math.round(selected?.size ?? 100))
                                        "
                                        @change="resizeTo"
                                    />
                                </div>
                                <DirectionPicker
                                    :direction="Math.round(selected?.direction ?? 90)"
                                    :disabled="isStage"
                                    :rotation-style="selected?.rotationStyle ?? 'all around'"
                                    @change-direction="changeDirection"
                                    @change-rotation-style="changeRotationStyle"
                                />
                            </div>
                        </div>

                        <!-- 角色列表（master SpriteSelector：只列角色，可拖拽排序） -->
                        <ul class="scratch-sprite-list">
                            <li
                                v-for="(target, spriteIndex) in sprites"
                                :key="target.key"
                                class="scratch-sprite-item"
                                :data-target-index="target.index"
                                :class="{
                                    'scratch-sprite-item--placeholder':
                                        spriteDragOverIndex === spriteIndex
                                }"
                                @dragover="onSpriteDragOver($event, target.index)"
                                @drop="onSpriteDrop($event, target.index)"
                            >
                                <div
                                    role="button"
                                    tabindex="0"
                                    draggable="true"
                                    :class="[
                                        'scratch-sprite-card',
                                        {'is-selected': target.index === selectedIndex}
                                    ]"
                                    @click="selectSprite(target.index)"
                                    @keydown.enter="selectSprite(target.index)"
                                    @dragstart="onSpriteDragStart($event, target.index)"
                                    @dragend="onSpriteDragEnd"
                                    @contextmenu.prevent.stop="openSpriteMenu($event, target.index)"
                                >
                                    <span
                                        v-if="target.index === selectedIndex"
                                        class="scratch-sprite-card__number"
                                    >
                                        {{ spriteIndex + 1 }}
                                    </span>
                                    <span class="scratch-sprite-card__image">
                                        <img
                                            v-if="spriteThumbs[target.key]"
                                            :src="spriteThumbs[target.key]"
                                            :alt="target.name"
                                            draggable="false"
                                        />
                                    </span>
                                    <span class="scratch-sprite-card__info">
                                        <span class="scratch-sprite-card__name">
                                            {{ target.name }}
                                        </span>
                                    </span>
                                    <button
                                        v-if="target.index === selectedIndex"
                                        type="button"
                                        class="scratch-sprite-card__delete"
                                        :aria-label="t('editor.spriteList.deleteSprite')"
                                        @click.stop="onDeleteButtonClick($event, target.index)"
                                    >
                                        <img :src="iconUrl('icon--delete.svg')" alt="" />
                                    </button>
                                </div>
                            </li>
                        </ul>

                        <!-- 添加圆钮（master ActionMenu：主钮开库，悬停上方展开上传/随机/绘制） -->
                        <div
                            :class="[
                                'scratch-action-menu',
                                {'scratch-action-menu--expanded': spriteAddOpen}
                            ]"
                            @mouseenter="openSpriteAddMenu"
                            @mouseleave="scheduleSpriteAddClose"
                            @touchstart="onSpriteAddTouchStart"
                        >
                            <div class="scratch-action-menu__more-outer">
                                <ul class="scratch-action-menu__more">
                                    <li>
                                        <button
                                            type="button"
                                            class="scratch-action-menu__button scratch-action-menu__more-button"
                                            :aria-label="t('editor.spriteList.uploadSprite')"
                                            :title="t('editor.spriteList.uploadSprite')"
                                            @click="spriteUploadInput?.click()"
                                        >
                                            <img :src="iconUrl('icon--file-upload.svg')" alt="" />
                                        </button>
                                    </li>
                                    <li>
                                        <button
                                            type="button"
                                            class="scratch-action-menu__button scratch-action-menu__more-button"
                                            :aria-label="t('editor.spriteList.surprise')"
                                            :title="t('editor.spriteList.surprise')"
                                            @click="addRandomSprite"
                                        >
                                            <img :src="iconUrl('icon--surprise.svg')" alt="" />
                                        </button>
                                    </li>
                                    <li>
                                        <button
                                            type="button"
                                            class="scratch-action-menu__button scratch-action-menu__more-button"
                                            :aria-label="t('editor.spriteList.paint')"
                                            :title="t('editor.spriteList.paint')"
                                            @click="addBlankSprite"
                                        >
                                            <img :src="iconUrl('icon--paint.svg')" alt="" />
                                        </button>
                                    </li>
                                </ul>
                            </div>
                            <button
                                type="button"
                                class="scratch-action-menu__button scratch-action-menu__main"
                                :aria-label="t('editor.spriteList.chooseSprite')"
                                :title="t('editor.spriteList.chooseSprite')"
                                @click="openPicker('sprite')"
                            >
                                <img :src="iconUrl('icon--sprite.svg')" alt="" />
                            </button>
                        </div>
                        <input
                            ref="spriteUploadInput"
                            type="file"
                            multiple
                            accept=".svg,.png,.jpg,.jpeg,image/svg+xml,image/png,image/jpeg"
                            hidden
                            @change="uploadSprite"
                        />
                    </div>

                    <!-- 舞台选择器（master StageSelector：窄列、标题高亮、背景数） -->
                    <div
                        :class="['scratch-stage-selector', {'is-selected': isStage}]"
                        @click="selectStage"
                    >
                        <div class="scratch-stage-selector__header">
                            <span class="scratch-stage-selector__title">{{
                                t('editor.stageSelector.stage')
                            }}</span>
                        </div>
                        <img
                            v-if="stageThumbUrl"
                            class="scratch-stage-selector__costume"
                            :src="stageThumbUrl"
                            alt=""
                        />
                        <div class="scratch-stage-selector__label">
                            {{ t('editor.stageSelector.backdrops') }}
                        </div>
                        <div class="scratch-stage-selector__count">{{ backdropCount }}</div>
                        <div
                            :class="[
                                'scratch-action-menu',
                                {'scratch-action-menu--expanded': backdropAddOpen}
                            ]"
                            @mouseenter="openBackdropAddMenu"
                            @mouseleave="scheduleBackdropAddClose"
                            @touchstart="onBackdropAddTouchStart"
                        >
                            <div class="scratch-action-menu__more-outer">
                                <ul class="scratch-action-menu__more">
                                    <li>
                                        <button
                                            type="button"
                                            class="scratch-action-menu__button scratch-action-menu__more-button"
                                            :aria-label="t('editor.stageSelector.uploadBackdrop')"
                                            :title="t('editor.stageSelector.uploadBackdrop')"
                                            @click="backdropUploadInput?.click()"
                                        >
                                            <img :src="iconUrl('icon--file-upload.svg')" alt="" />
                                        </button>
                                    </li>
                                    <li>
                                        <button
                                            type="button"
                                            class="scratch-action-menu__button scratch-action-menu__more-button"
                                            :aria-label="t('editor.spriteList.surprise')"
                                            :title="t('editor.spriteList.surprise')"
                                            @click="addRandomBackdrop"
                                        >
                                            <img :src="iconUrl('icon--surprise.svg')" alt="" />
                                        </button>
                                    </li>
                                    <li>
                                        <button
                                            type="button"
                                            class="scratch-action-menu__button scratch-action-menu__more-button"
                                            :aria-label="t('editor.spriteList.paint')"
                                            :title="t('editor.spriteList.paint')"
                                            @click="addBlankBackdrop"
                                        >
                                            <img :src="iconUrl('icon--paint.svg')" alt="" />
                                        </button>
                                    </li>
                                </ul>
                            </div>
                            <button
                                type="button"
                                class="scratch-action-menu__button scratch-action-menu__main"
                                :aria-label="t('editor.stageSelector.chooseBackdrop')"
                                :title="t('editor.stageSelector.chooseBackdrop')"
                                @click="openPicker('backdrop')"
                            >
                                <img :src="iconUrl('icon--backdrop.svg')" alt="" />
                            </button>
                        </div>
                        <input
                            ref="backdropUploadInput"
                            type="file"
                            multiple
                            accept=".svg,.png,.jpg,.jpeg,image/svg+xml,image/png,image/jpeg"
                            hidden
                            @change="uploadBackdrop"
                        />
                    </div>
                </div>
            </section>
        </div>

        <!-- 素材库弹层（master library 全屏形态：角色/造型/背景/声音四类） -->
        <AssetLibraryModal
            v-if="picker !== null"
            :kind="picker"
            @select="onAssetSelect"
            @close="picker = null"
        />

        <!-- 角色删除确认气泡（master delete-confirmation-prompt） -->
        <SpriteDeleteConfirm
            v-if="spriteDeletePrompt !== null"
            :x="spriteDeletePrompt.x"
            :y="spriteDeletePrompt.y"
            :name="working.targets[spriteDeletePrompt.index]?.name ?? t('editor.defaults.sprite')"
            @confirm="confirmDeleteSprite"
            @cancel="spriteDeletePrompt = null"
        />
        <!-- 造型/背景删除确认气泡（文案随舞台目标切换） -->
        <SpriteDeleteConfirm
            v-if="costumeDeletePrompt !== null"
            :x="costumeDeletePrompt.x"
            :y="costumeDeletePrompt.y"
            :name="String(costumeDeletePrompt.index + 1)"
            :title="
                isStage
                    ? t('editor.deletePrompt.backdropTitle')
                    : t('editor.deletePrompt.costumeTitle')
            "
            :message="
                isStage ? t('editor.deletePrompt.backdrop') : t('editor.deletePrompt.costume')
            "
            @confirm="confirmDeleteCostume"
            @cancel="costumeDeletePrompt = null"
        />
        <!-- 滑杆监视器的「改变滑块范围」对话框（master slider-prompt） -->
        <SliderRangeMenu
            v-if="sliderRangeTarget !== '' && sliderRangeMonitor !== undefined"
            :slider-min="sliderRangeMonitor.sliderMin ?? 0"
            :slider-max="sliderRangeMonitor.sliderMax ?? 100"
            :is-discrete="sliderRangeMonitor.isDiscrete ?? true"
            @submit="range => applySliderRange(sliderRangeTarget, range)"
            @cancel="sliderRangeTarget = ''"
        />
        <!-- 列表监视器右键菜单（master 列表菜单仅剩「隐藏」；导入/导出不可达不实现） -->
        <div
            v-if="listMonitorMenuId !== ''"
            class="scratch-context-backdrop"
            @pointerdown="listMonitorMenuId = ''"
        />
        <div
            v-if="listMonitorMenuId !== ''"
            class="scratch-context-menu menu"
            :style="{left: `${monitorMenuPos.x}px`, top: `${monitorMenuPos.y}px`}"
            @click.stop
        >
            <button
                type="button"
                class="menu__item"
                @click="
                    hideMonitor(listMonitorMenuId);
                    listMonitorMenuId = '';
                "
            >
                {{ t('editor.monitorMenu.hide') }}
            </button>
        </div>

        <!-- 变量/列表数据下拉：工作区块字段切换与重命名/删除入口 -->
        <div
            v-if="dataMenu !== null"
            class="scratch-context-backdrop"
            @pointerdown="dataMenu = null"
        />
        <div
            v-if="dataMenu !== null"
            class="scratch-context-menu menu"
            :style="{left: `${dataMenu.x}px`, top: `${dataMenu.y}px`}"
            @click.stop
        >
            <span class="scratch-context-menu__title">
                {{
                    dataMenu.kind === 'variable'
                        ? t('editor.dataMenu.variable')
                        : t('editor.dataMenu.list')
                }}
            </span>
            <template v-if="dataMenu.blockId !== null">
                <button
                    v-for="item in dataMenuItems"
                    :key="item.id"
                    type="button"
                    class="menu__item"
                    @click="chooseDataField(item)"
                >
                    {{ item.name }}
                    <span v-if="item.scope === 'local'" class="menu__item-hint">{{
                        t('editor.dataMenu.currentOnly')
                    }}</span>
                </button>
                <div class="scratch-context-menu__divider" />
            </template>
            <button type="button" class="menu__item" @click="renameFromMenu">
                {{
                    dataMenu.kind === 'variable'
                        ? t('editor.dataMenu.renameVariable')
                        : t('editor.dataMenu.renameList')
                }}
            </button>
            <button type="button" class="menu__item menu__item--danger" @click="deleteFromMenu">
                {{
                    dataMenu.kind === 'variable'
                        ? t('editor.dataMenu.deleteVariable')
                        : t('editor.dataMenu.deleteList')
                }}
            </button>
        </div>

        <VariablePrompt
            v-if="dataPrompt !== null"
            :kind="dataPrompt.kind"
            :mode="dataPrompt.mode"
            :initial-name="dataPrompt.initialName"
            :is-stage="isStage"
            :existing-names="dataPromptNames"
            @cancel="dataPrompt = null"
            @submit="submitDataPrompt"
        />
        <AlertDialog
            :open="dataDelete !== null"
            :title="t('editor.dialogs.deleteDataTitle')"
            :message="dataDeleteMessage"
            :cancel-label="t('common.cancel')"
            :confirm-label="t('common.delete')"
            danger
            @close="dataDelete = null"
            @confirm="confirmDataDelete"
        />
        <ProcedureDialog
            v-if="procedureDialog !== null"
            :existing="procedureDialog.existing"
            :existing-proccodes="procedureProccodes"
            @cancel="procedureDialog = null"
            @ok="submitProcedure"
            @delete="deleteProcedure"
        />
        <AlertDialog
            :open="procedureDelete !== null"
            :title="t('editor.dialogs.deleteProcedureTitle')"
            :message="procedureDeleteMessage"
            :cancel-label="t('common.cancel')"
            :confirm-label="t('common.delete')"
            danger
            @close="procedureDelete = null"
            @confirm="confirmProcedureDelete"
        />
        <!-- 「删除 N 积木」二次确认（master blocks.jsx 的 DELETE_ALL_BLOCKS，≥2 才弹） -->
        <AlertDialog
            :open="deleteAllConfirm !== null"
            :title="t('editor.dialogs.deleteBlocksTitle')"
            :message="t('editor.dialogs.deleteBlocksMessage', {count: deleteAllConfirm ?? 0})"
            :cancel-label="t('common.cancel')"
            :confirm-label="t('common.delete')"
            danger
            @close="deleteAllConfirm = null"
            @confirm="confirmDeleteAll"
        />

        <!-- 版本面板（Git 状态 / 历史 / 提交 / 远端） -->
        <GitPanelDialog
            :open="gitPanelOpen"
            :project-id="props.projectId ?? ''"
            :notify="props.toast"
            :ensure-saved="props.ensureSaved"
            @close="closeGitPanel"
            @refresh="emit('refreshGit')"
            @reload="emit('reload')"
        />
        <!-- 作品文件夹指引（设置菜单；非仓库也可用） -->
        <ProjectFolderDialog
            :open="folderDialogOpen"
            :project-id="props.projectId ?? ''"
            @close="folderDialogOpen = false"
        />
        <!-- 设备面板（设置菜单「设备…」；打开即扫描蓝牙外设） -->
        <DevicePanel v-if="devicePanelOpen" @close="devicePanelOpen = false" />

        <!-- 教程库弹层与步骤卡（fixed 定位，Esc 逐层关闭） -->
        <TutorialsLibrary v-if="tutorialsOpen" @select="activateDeck" @close="closeTutorials" />
        <TutorialCards
            v-if="activeDeck"
            :deck="activeDeck"
            :step="activeStep"
            :expanded="cardsExpanded"
            @close="closeCards"
            @shrink-expand="cardsExpanded = !cardsExpanded"
            @show-all="showAll"
            @next="nextStep"
            @prev="prevStep"
            @activate="activateDeck"
        />

        <!-- 扩展库页（master Library 全屏弹层：紫顶栏「◀ 返回」+「选择一个扩展」+ 卡片网格） -->
        <section v-if="extensionLibraryOpen" class="extension-library">
            <header class="extension-library__header">
                <button
                    type="button"
                    class="extension-library__back"
                    @click="closeExtensionLibrary"
                >
                    <img :src="iconUrl('icon--back.svg')" alt="" />
                    <span>{{ t('editor.library.back') }}</span>
                </button>
                <h2 class="extension-library__title">{{ t('editor.library.chooseExtension') }}</h2>
            </header>
            <div class="extension-library__grid">
                <button
                    v-for="card in EXTENSION_CARDS()"
                    :key="card.id"
                    type="button"
                    class="extension-card"
                    @click="addExtension(card)"
                >
                    <span class="extension-card__content">
                        <span class="extension-card__image-wrap">
                            <img class="extension-card__image" :src="card.image" alt="" />
                        </span>
                        <span class="extension-card__inset">
                            <img class="extension-card__inset-icon" :src="card.icon" alt="" />
                        </span>
                        <span class="extension-card__text">
                            <span class="extension-card__name">{{ card.name }}</span>
                            <span class="extension-card__description">{{ card.description }}</span>
                        </span>
                    </span>
                </button>
            </div>
        </section>
    </main>
</template>
