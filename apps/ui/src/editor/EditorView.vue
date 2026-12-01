<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import type {BlockElement} from '@tesslo/runtime';

import {Player, type PlayerState} from '../stage/player.ts';
import BlockCanvas from './BlockCanvas.vue';
import BlockPreview from './BlockPreview.vue';
import TutorialCards from './TutorialCards.vue';
import TutorialsLibrary from './TutorialsLibrary.vue';
import {findTutorialDeck} from './tutorials/decks.ts';
import {mimeOf, type AssetCache} from '../stage/assets.ts';
import {
    libraryAssetUrl,
    loadLibraryAsset,
    loadMediaLibrary,
    type LibraryCostume,
    type LibrarySound,
    type LibrarySprite,
    type MediaLibrary
} from '../stage/media-library.ts';

/** 工程 JSON 里与本页编辑有关的字段。 */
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
}

/** 工程 JSON（其余字段原样保留）。 */
interface ProjectJson {
    targets: TargetJson[];
    extensions?: string[];
    monitors?: Array<{
        id?: string;
        mode?: string;
        visible?: boolean;
        x?: number;
        y?: number;
        variable?: string;
        spriteName?: string | null;
        sliderMin?: number;
        sliderMax?: number;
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
    savedLabel: string;
    exportPath: string;
    hostError: string;
    writeAsset?: (md5ext: string, bytes: ArrayBuffer) => Promise<void>;
}>();

const emit = defineEmits<{
    back: [];
    save: [thumbnail: string | null];
    play: [];
    exportHtml: [];
    history: [];
    devices: [];
    export: [];
    update: [projectJson: string];
    rename: [name: string];
}>();

// 舞台画布
const canvas = ref<HTMLCanvasElement | null>(null);
// 播放器状态
const state = ref<PlayerState>({
    running: false,
    steps: 0,
    threads: 0,
    targets: [],
    soundsPlayed: 0,
    rustDecoded: 0,
    audioWorklet: false,
    audioRustMixer: false,
    turbo: false,
    audioError: '',
    ask: '',
    renderer: '',
    penStrokes: 0,
    penLast: '',
    error: ''
});
// 载入错误
const failure = ref('');
// 正在编辑的工程副本
const working = ref<ProjectJson>(JSON.parse(props.projectJson) as ProjectJson);
// 当前选中的目标下标
const selectedIndex = ref(0);
// 内置媒体库（首次打开选择器时加载）
const library = ref<MediaLibrary | null>(null);
// 选择器模式；null 表示关闭
const picker = ref<'sprite' | 'backdrop' | 'costume' | 'sound' | null>(null);
// 素材搜索词
const pickerQuery = ref('');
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
const blockElements = ref<readonly BlockElement[]>([]);
// 当前选中的积木（点击积木设置）
const selectedBlock = ref<{blockId: string; scriptId: string; x: number; y: number} | null>(null);
// 撤销历史（工程 JSON 快照）
const history = ref<readonly string[]>([]);
const future = ref<readonly string[]>([]);
// 待插入脚本的顶层块 ID（按钮式接入目标）
const pendingInsert = ref<string | null>(null);
// 画板弹窗
const paintOpen = ref(false);
const paintColor = ref('#ff0000');
const paintSize = ref(8);
const paintCanvas = ref<HTMLCanvasElement | null>(null);
const paintStatus = ref('');
const paintEditing = ref(false);
const paintTool = ref<'brush' | 'eraser' | 'rect' | 'ellipse' | 'fill'>('brush');
let paintStart: {x: number; y: number} | null = null;
let paintCurrent: {x: number; y: number} | null = null;
let paintLast: {x: number; y: number} | null = null;
// 舞台拖拽角色状态
const stageDrag = ref<{
    id: string;
    name: string;
    x: number;
    y: number;
    moved: boolean;
} | null>(null);
// 已选中、等待插入槽位的报告器
const pendingReporter = ref<PaletteEntry | null>(null);
// 正在编辑的报告器（点报告器槽位设置）
const reporterEditor = ref<{
    ownerBlockId: string;
    input: string;
    childBlockId: string;
    label: string;
    inputType: number;
} | null>(null);
// 当前编辑的输入槽（点击槽位设置）
const slotEditor = ref<{
    blockId: string;
    input: string;
    kind: 'literal' | 'menu' | 'reporter' | '';
    text: string;
    inputType: number;
} | null>(null);
// 调色板当前分类
const activeGroup = ref('运动');
// 代码/造型/声音页
const activeTab = ref<'code' | 'costume' | 'sound'>('code');
// 播放器实例
let player: Player | null = null;

/** 目标列表（带稳定 key 与原始下标）。 */
const targets = computed(() => working.value.targets.map((target, index) => ({
    key: target.id ?? `target-${index}`,
    index,
    name: target.name ?? `目标 ${index + 1}`,
    isStage: target.isStage === true,
    visible: target.visible !== false
})));

/** 打开的菜单（文件/编辑）。 */
const openMenu = ref<'file' | 'edit' | null>(null);
/** 角色添加菜单。 */
const spriteMenuOpen = ref(false);
/** 上传角色文件输入。 */
const spriteUploadInput = ref<HTMLInputElement | null>(null);

/**
 * 切换菜单。
 *
 * @param menu - 菜单名。
 */
const toggleMenu = (menu: 'file' | 'edit'): void => {
    openMenu.value = openMenu.value === menu ? null : menu;
};

const closeMenu = (event?: Event): void => {
    // 点在下拉菜单（含触发按钮）内部时不关：全局 pointerdown 比菜单项的 click
    // 先到，先卸载弹层会让“保存/导出”等菜单项永远收不到点击（触摸设备必现）。
    if (event !== undefined && event.target instanceof Element
        && event.target.closest('.scratch-menu-dropdown') !== null) {
        return;
    }
    openMenu.value = null;
};

/** 角色右键菜单。 */
const spriteMenuIndex = ref<number | null>(null);
/** 角色右键菜单位置。 */
const spriteMenuPos = ref({x: 0, y: 0});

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

/** 复制角色。 */
const duplicateSprite = (index: number): void => {
    const project = cloneProject();
    const source = project.targets[index];
    if (source === undefined || source.isStage === true) {
        return;
    }
    const copy = JSON.parse(JSON.stringify(source)) as TargetJson;
    copy.id = `sprite-${Date.now().toString(36)}-${nextTarget}`;
    nextTarget += 1;
    copy.name = uniqueName(project, source.name ?? '角色');
    copy.layerOrder = project.targets.reduce(
        (max, target) => Math.max(max, Number(target.layerOrder ?? 0)),
        0
    ) + 1;
    project.targets.push(copy);
    selectedIndex.value = project.targets.length - 1;
    spriteMenuIndex.value = null;
    commit(project);
};

/** 删除角色。 */
const deleteSprite = (index: number): void => {
    const project = cloneProject();
    const target = project.targets[index];
    if (target === undefined || target.isStage === true) {
        return;
    }
    project.targets.splice(index, 1);
    selectedIndex.value = Math.max(0, Math.min(
        selectedIndex.value >= index ? selectedIndex.value - 1 : selectedIndex.value,
        project.targets.length - 1
    ));
    spriteMenuIndex.value = null;
    commit(project);
};

/** 舞台上可见的变量监视器（只渲染全局变量）。 */
const visibleMonitors = computed(() => {
    const monitors = working.value.monitors ?? [];
    const stage = working.value.targets.find(target => target.isStage === true);
    const variables = (stage?.variables ?? {}) as Record<string, unknown>;
    const live = state.value.targets.find(target => target.isStage)?.variables ?? {};
    return monitors
        .filter(monitor => monitor.visible !== false && monitor.mode !== 'list')
        .map(monitor => {
            const id = monitor.id ?? '';
            const entry = variables[id];
            const name = Array.isArray(entry) && typeof entry[0] === 'string'
                ? entry[0]
                : monitor.variable ?? '变量';
            const fallback = Array.isArray(entry) ? entry[1] : 0;
            return {
                id,
                name,
                value: live[id] ?? String(fallback ?? 0),
                mode: monitor.mode ?? 'default',
                min: monitor.sliderMin ?? 0,
                max: monitor.sliderMax ?? 100,
                left: `${((monitor.x ?? 5) / 480) * 100}%`,
                top: `${((monitor.y ?? 5) / 360) * 100}%`
            };
        });
});

/** 监视器右键菜单 ID。 */
const monitorMenuId = ref('');

/**
 * 修改监视器显示模式。
 *
 * @param id - 监视器 ID。
 * @param mode - default / large。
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
 * 拖动监视器滑杆。
 *
 * @param id - 变量 ID。
 * @param event - 输入事件。
 */
const setMonitorValue = (id: string, event: Event): void => {
    const value = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(value)) {
        return;
    }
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

/** 隐藏监视器。 */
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

/** 监视器拖动状态。 */
const monitorDrag = ref<{id: string; startX: number; startY: number; x: number; y: number} | null>(null);

/** 提交询问回答：优先读 DOM 当前值，避免 IME 与 v-model 不同步。 */
const submitAnswer = (): void => {
    const value = answerInput.value?.value ?? answerText.value;
    player?.answer(value);
    answerText.value = '';
    answerInput.value?.focus();
};

/**
 * 开始拖动变量监视器。
 *
 * @param event - 指针事件。
 * @param id - 监视器 ID。
 */
const startMonitorDrag = (event: PointerEvent, id: string): void => {
    if (event.button !== 0) {
        return;
    }
    const monitor = (working.value.monitors ?? []).find(item => item.id === id);
    if (monitor === undefined) {
        return;
    }
    const rect = (event.currentTarget as HTMLElement).parentElement?.getBoundingClientRect()
        ?? (event.currentTarget as HTMLElement).getBoundingClientRect();
    monitorDrag.value = {
        id,
        startX: event.clientX,
        startY: event.clientY,
        x: monitor.x ?? 5,
        y: monitor.y ?? 5
    };
    const move = (moveEvent: PointerEvent): void => {
        const state = monitorDrag.value;
        if (state === null) {
            return;
        }
        const target = (working.value.monitors ?? []).find(item => item.id === state.id);
        if (target === undefined) {
            return;
        }
        target.x = Math.max(0, Math.min(440, state.x + ((moveEvent.clientX - state.startX) / rect.width) * 480));
        target.y = Math.max(0, Math.min(320, state.y + ((moveEvent.clientY - state.startY) / rect.height) * 360));
        working.value = {...working.value};
    };
    const up = (): void => {
        monitorDrag.value = null;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        emit('update', JSON.stringify(working.value));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, {once: true});
    event.preventDefault();
};

/** 角色卡片缩略图（目标 key → blob URL）。 */
const spriteThumbs = ref<Record<string, string>>({});
/** 已创建的 blob URL，卸载时释放。 */
const thumbUrls = new Set<string>();
/** 舞台全屏。 */
const stageFullscreen = ref(false);
/** 询问回答输入。 */
const answerText = ref('');
/** 询问输入框引用。 */
const answerInput = ref<HTMLInputElement | null>(null);
/** 小舞台模式。 */
const stageSmall = ref(false);
/** 当前造型预览 URL。 */
const costumePreview = ref('');
let costumePreviewUrl = '';

/** 刷新当前造型预览。 */
const refreshCostumePreview = async (): Promise<void> => {
    const target = selected.value;
    const costume = (target?.costumes ?? [])[target?.currentCostume ?? 0]
        ?? (target?.costumes ?? [])[0];
    const md5ext = (costume as {md5ext?: unknown} | undefined)?.md5ext;
    if (typeof md5ext !== 'string') {
        if (costumePreviewUrl !== '') {
            URL.revokeObjectURL(costumePreviewUrl);
            costumePreviewUrl = '';
        }
        costumePreview.value = '';
        return;
    }
    try {
        const bytes = await props.assets.get(md5ext);
        if (costumePreviewUrl !== '') {
            URL.revokeObjectURL(costumePreviewUrl);
        }
        costumePreviewUrl = URL.createObjectURL(new Blob([bytes], {type: mimeOf(md5ext)}));
        costumePreview.value = costumePreviewUrl;
    } catch {
        costumePreview.value = '';
    }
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
        const costume = (source?.costumes ?? [])[source?.currentCostume ?? 0]
            ?? (source?.costumes ?? [])[0];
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

/** 角色列表选择。 */
const selectSprite = (index: number): void => {
    selectedIndex.value = index;
};

/** 当前选中的目标。 */
const selected = computed<TargetJson | undefined>(() => working.value.targets[selectedIndex.value]);

/** 当前目标的造型名。 */
const costumes = computed(() => (selected.value?.costumes ?? []).map(
    (costume, index) => costume.name ?? `造型 ${index + 1}`
));

/** 当前目标是否舞台。 */
const isStage = computed(() => selected.value?.isStage === true);

/** 调色板字面量输入：`[1, [4|10, 值]]`。 */
type LiteralInput = readonly [1, readonly [number, string]];

/** 菜单影子块：主积木的输入指向它。 */
interface PaletteMenu {
    readonly opcode: string;
    readonly input: string;
    readonly field: string;
    readonly value: string;
}

/** 一个可加入工作区的积木。 */
interface PaletteEntry {
    readonly opcode: string;
    readonly label: string;
    readonly color: string;
    readonly inputs: Readonly<Record<string, LiteralInput>>;
    readonly fields?: Readonly<Record<string, readonly [string, string]>>;
    readonly menu?: PaletteMenu;
    readonly reporter?: boolean;
}

/** 调色板分组。 */
interface PaletteGroup {
    readonly name: string;
    readonly entries: readonly PaletteEntry[];
    readonly action?: 'variable';
    readonly hint?: string;
}

/** 静态调色板（变量/声音按当前目标动态生成）。 */
const staticPalette: readonly PaletteGroup[] = [
    {
        name: '运动',
        entries: [
            {opcode: 'motion_movesteps', label: '移动 10 步', color: '#4c97ff', inputs: {STEPS: [1, [4, '10']]}},
            {opcode: 'motion_turnright', label: '右转 15 度', color: '#4c97ff', inputs: {DEGREES: [1, [4, '15']]}},
            {opcode: 'motion_turnleft', label: '左转 15 度', color: '#4c97ff', inputs: {DEGREES: [1, [4, '15']]}},
            {opcode: 'motion_gotoxy', label: '移到 x:0 y:0', color: '#4c97ff', inputs: {X: [1, [4, '0']], Y: [1, [4, '0']]}},
            {opcode: 'motion_pointindirection', label: '面向 90 方向', color: '#4c97ff', inputs: {DIRECTION: [1, [4, '90']]}},
            {opcode: 'motion_ifonedgebounce', label: '碰到边缘就反弹', color: '#4c97ff', inputs: {}}
        ]
    },
    {
        name: '外观',
        entries: [
            {opcode: 'looks_say', label: '说 你好！', color: '#9966ff', inputs: {MESSAGE: [1, [10, '你好！']]}},
            {opcode: 'looks_sayforsecs', label: '说 你好！ 2 秒', color: '#9966ff', inputs: {TEXT: [1, [10, '你好！']], SECS: [1, [4, '2']]}},
            {opcode: 'looks_nextcostume', label: '下一个造型', color: '#9966ff', inputs: {}},
            {opcode: 'looks_show', label: '显示', color: '#9966ff', inputs: {}},
            {opcode: 'looks_hide', label: '隐藏', color: '#9966ff', inputs: {}}
        ]
    },
    {
        name: '事件',
        entries: [
            {opcode: 'event_whenflagclicked', label: '当 ⚑ 被点击', color: '#ffbf00', inputs: {}},
            {opcode: 'event_whenthisspriteclicked', label: '当角色被点击', color: '#ffbf00', inputs: {}}
        ]
    },
    {
        name: '控制',
        entries: [
            {opcode: 'control_wait', label: '等待 1 秒', color: '#ffab19', inputs: {DURATION: [1, [4, '1']]}},
            {opcode: 'control_repeat', label: '重复执行 10 次', color: '#ffab19', inputs: {TIMES: [1, [4, '10']]}},
            {opcode: 'control_forever', label: '重复执行', color: '#ffab19', inputs: {}},
            {opcode: 'control_if', label: '如果…那么', color: '#ffab19', inputs: {}},
            {opcode: 'control_wait_until', label: '等待直到', color: '#ffab19', inputs: {}},
            {opcode: 'control_while', label: '重复执行直到不成立', color: '#ffab19', inputs: {}},
            {opcode: 'control_all_at_once', label: '运行一次', color: '#ffab19', inputs: {}},
            {opcode: 'control_incr_counter', label: '计数器加一', color: '#ffab19', inputs: {}},
            {opcode: 'control_clear_counter', label: '清零计数器', color: '#ffab19', inputs: {}},
            {opcode: 'control_get_counter', label: '计数器', color: '#ffab19', inputs: {}, reporter: true}
        ]
    },
    {
        name: '侦测',
        entries: [
            {opcode: 'motion_xposition', label: 'x 坐标', color: '#5cb1d6', inputs: {}, reporter: true},
            {opcode: 'motion_yposition', label: 'y 坐标', color: '#5cb1d6', inputs: {}, reporter: true},
            {opcode: 'sensing_askandwait', label: '询问 你叫什么名字？ 并等待', color: '#5cb1d6', inputs: {QUESTION: [1, [10, '你叫什么名字？']]}},
            {opcode: 'sensing_answer', label: '回答', color: '#5cb1d6', inputs: {}, reporter: true},
            {opcode: 'sensing_timer', label: '计时器', color: '#5cb1d6', inputs: {}, reporter: true},
            {opcode: 'sensing_mousex', label: '鼠标 x 坐标', color: '#5cb1d6', inputs: {}, reporter: true}
        ]
    },
    {
        name: '运算',
        entries: [
            {opcode: 'operator_add', label: '加法', color: '#59c059', inputs: {NUM1: [1, [4, '0']], NUM2: [1, [4, '0']]}, reporter: true},
            {opcode: 'operator_subtract', label: '减法', color: '#59c059', inputs: {NUM1: [1, [4, '0']], NUM2: [1, [4, '0']]}, reporter: true},
            {opcode: 'operator_multiply', label: '乘法', color: '#59c059', inputs: {NUM1: [1, [4, '1']], NUM2: [1, [4, '1']]}, reporter: true},
            {opcode: 'operator_divide', label: '除法', color: '#59c059', inputs: {NUM1: [1, [4, '1']], NUM2: [1, [4, '1']]}, reporter: true},
            {opcode: 'operator_random', label: '随机数', color: '#59c059', inputs: {FROM: [1, [4, '1']], TO: [1, [4, '10']]}, reporter: true},
            {opcode: 'operator_gt', label: '大于', color: '#59c059', inputs: {OPERAND1: [1, [10, '']], OPERAND2: [1, [10, '']]}, reporter: true},
            {opcode: 'operator_lt', label: '小于', color: '#59c059', inputs: {OPERAND1: [1, [10, '']], OPERAND2: [1, [10, '']]}, reporter: true},
            {opcode: 'operator_equals', label: '等于', color: '#59c059', inputs: {OPERAND1: [1, [10, '']], OPERAND2: [1, [10, '']]}, reporter: true}
        ]
    },
    {
        name: '画笔',
        entries: [
            {opcode: 'pen_clear', label: '全部擦除', color: '#0fbd8c', inputs: {}},
            {opcode: 'pen_penDown', label: '落笔', color: '#0fbd8c', inputs: {}},
            {opcode: 'pen_penUp', label: '抬笔', color: '#0fbd8c', inputs: {}},
            {opcode: 'pen_setPenColorToColor', label: '将笔的颜色设为 红色', color: '#0fbd8c', inputs: {COLOR: [1, [9, '#ff0000']]}},
            {opcode: 'pen_setPenSizeTo', label: '将笔的粗细设为 4', color: '#0fbd8c', inputs: {SIZE: [1, [4, '4']]}},
            {opcode: 'pen_changePenSizeBy', label: '将笔的粗细增加 1', color: '#0fbd8c', inputs: {SIZE: [1, [4, '1']]}}
        ]
    }
];

/** 一个变量的名字与 ID。 */
interface VariableInfo {
    readonly id: string;
    readonly name: string;
}

/** 舞台上的全局变量。 */
const variables = computed<VariableInfo[]>(() => {
    const stage = working.value.targets.find(target => target.isStage === true);
    const raw = stage?.variables;
    if (raw === undefined) {
        return [];
    }
    const result: VariableInfo[] = [];
    for (const [id, value] of Object.entries(raw)) {
        if (Array.isArray(value) && typeof value[0] === 'string') {
            result.push({id, name: value[0]});
        }
    }
    return result;
});

/** 当前角色的声音（名称 + 素材键）。 */
const soundItems = computed(() => (selected.value?.sounds ?? []).map((sound, index) => ({
    name: sound.name ?? `声音 ${index + 1}`,
    md5ext: sound.md5ext ?? ''
})));

/** 当前角色的声音名。 */
const sounds = computed(() => soundItems.value.map(sound => sound.name));

// 最近试听的声音名（界面反馈）
const previewedSound = ref('');
/** 当前编辑的声音下标。 */
const selectedSoundIndex = ref(0);
/** 当前编辑的声音音量。 */
const soundVolume = ref(100);
/** 当前试听音高（半音）。 */
const soundPitch = ref(0);
/** 当前试听淡入/淡出。 */
const previewFade = ref<'in' | 'out' | undefined>(undefined);

/** 试听声音。 */
const previewSound = (md5ext: string, name: string): void => {
    player?.previewSound(md5ext, name, soundVolume.value, soundPitch.value, previewFade.value);
    previewedSound.value = previewFade.value === undefined ? name : `${name}（${previewFade.value === 'in' ? '淡入' : '淡出'}）`;
    void loadWaveform(md5ext);
};

/**
 * 试听当前选中的声音。
 *
 * @param fade - 淡入/淡出。
 */
const previewSelectedSound = (fade?: 'in' | 'out'): void => {
    const sound = soundItems.value[selectedSoundIndex.value];
    if (sound === undefined) {
        return;
    }
    previewFade.value = fade;
    previewSound(sound.md5ext, sound.name);
};

/** 选择声音并显示其波形。 */
const selectSound = (index: number): void => {
    const sound = soundItems.value[index];
    if (sound === undefined) {
        return;
    }
    selectedSoundIndex.value = index;
    previewedSound.value = '';
    void loadWaveform(sound.md5ext);
};

/** 变量积木（每个变量一组）。 */
const variableEntries = computed<PaletteEntry[]>(() => variables.value.flatMap((variable): PaletteEntry[] => [
    {
        opcode: 'data_setvariableto',
        label: `将 ${variable.name} 设为 0`,
        color: '#ff8c1a',
        inputs: {VALUE: [1, [10, '0']]},
        fields: {VARIABLE: [variable.name, variable.id]}
    },
    {
        opcode: 'data_changevariableby',
        label: `将 ${variable.name} 增加 1`,
        color: '#ff8c1a',
        inputs: {VALUE: [1, [10, '1']]},
        fields: {VARIABLE: [variable.name, variable.id]}
    },
    {
        opcode: 'data_showvariable',
        label: `显示 ${variable.name}`,
        color: '#ff8c1a',
        inputs: {},
        fields: {VARIABLE: [variable.name, variable.id]}
    },
    {
        opcode: 'data_hidevariable',
        label: `隐藏 ${variable.name}`,
        color: '#ff8c1a',
        inputs: {},
        fields: {VARIABLE: [variable.name, variable.id]}
    },
    {
        opcode: 'data_variable',
        label: `${variable.name} 的值`,
        color: '#ff8c1a',
        inputs: {},
        fields: {VARIABLE: [variable.name, variable.id]},
        reporter: true
    }
]));

/** 声音积木（用角色第一个声音做菜单影子）。 */
const soundEntries = computed<PaletteEntry[]>(() => {
    const name = sounds.value[0];
    if (name === undefined) {
        return [];
    }
    const menu: PaletteMenu = {
        opcode: 'sound_sounds_menu',
        input: 'SOUND_MENU',
        field: 'SOUND_MENU',
        value: name
    };
    return [
        {
            opcode: 'sound_playuntildone',
            label: `播放声音 ${name} 等待播完`,
            color: '#cf63cf',
            inputs: {},
            menu
        },
        {
            opcode: 'sound_play',
            label: `播放声音 ${name}`,
            color: '#cf63cf',
            inputs: {},
            menu
        }
    ];
});

/** 调色板：按 Scratch 顺序（运动/外观/声音/事件/控制/侦测/运算/变量/画笔）。 */
const palette = computed<readonly PaletteGroup[]>(() => {
    const sound: PaletteGroup = {
        name: '声音',
        entries: soundEntries.value,
        hint: soundEntries.value.length === 0 ? '该角色没有声音' : undefined
    };
    const variable: PaletteGroup = {
        name: '变量',
        action: 'variable',
        entries: variableEntries.value,
        hint: variableEntries.value.length === 0 ? '还没有变量' : undefined
    };
    const pen = staticPalette.filter(group => group.name === '画笔');
    const rest = staticPalette.filter(group => group.name !== '画笔');
    return [...rest.slice(0, 2), sound, ...rest.slice(2), variable, ...pen];
});

/** 调色板积木的 Rust 布局预览（key = 分类:opcode）。 */
const palettePreviews = ref<Record<string, readonly BlockElement[]>>({});

/**
 * 为调色板每一项生成真实积木形状的布局。
 */
const refreshPalettePreviews = (): void => {
    if (player === null) {
        return;
    }
    const next: Record<string, readonly BlockElement[]> = {};
    for (const group of palette.value) {
        for (const entry of group.entries) {
            if (entry.reporter === true) {
                continue;
            }
            const id = 'preview-block';
            const block: Record<string, unknown> = {
                opcode: entry.opcode,
                next: null,
                parent: null,
                inputs: JSON.parse(JSON.stringify(entry.inputs)) as Record<string, unknown>,
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            };
            const blocks: Record<string, unknown> = {[id]: block};
            if (entry.menu !== undefined) {
                const menuId = 'preview-menu';
                (block['inputs'] as Record<string, unknown>)[entry.menu.input] = [1, menuId];
                blocks[menuId] = {
                    opcode: entry.menu.opcode,
                    next: null,
                    parent: id,
                    inputs: {},
                    fields: {[entry.menu.field]: [entry.menu.value, null]},
                    shadow: true
                };
            }
            try {
                next[`${group.name}:${entry.opcode}`] = player.layoutBlocks(JSON.stringify(blocks));
            } catch {
                // 布局失败时回退到文字按钮
            }
        }
    }
    palettePreviews.value = next;
};

/** 分类颜色（Scratch 分类色）。 */
const CATEGORY_COLORS: Readonly<Record<string, string>> = {
    运动: '#4c97ff',
    外观: '#9966ff',
    声音: '#cf63cf',
    事件: '#ffbf00',
    控制: '#ffab19',
    侦测: '#5cb1d6',
    运算: '#59c059',
    变量: '#ff8c1a',
    画笔: '#0fbd8c'
};

/** 分类栏与积木标题用色。 */
const categoryColor = (name: string): string => CATEGORY_COLORS[name] ?? '#855cd6';

/** 官方图标 URL（相对打包根）。 */
const iconUrl = (name: string): string => new URL(`icons/${name}`, document.baseURI).href;

/** 声音波形柱高（0–100）。 */
const waveform = ref<number[]>([]);
/** 已算过的波形缓存（md5ext → 柱高）。 */
const waveformCache = new Map<string, number[]>();

/** 生成占位波形，避免无音频解码能力时空白。 */
const fallbackWaveform = (seed: string): number[] =>
    Array.from({length: 80}, (_, index) => 18 + ((index * 37 + seed.length * 11) % 62));

/**
 * 读取声音并生成波形柱高。
 *
 * @param md5ext - 声音素材名。
 */
const loadWaveform = async (md5ext: string): Promise<void> => {
    if (md5ext === '') {
        waveform.value = [];
        return;
    }
    const cached = waveformCache.get(md5ext);
    if (cached !== undefined) {
        waveform.value = cached;
        return;
    }
    try {
        const bytes = await props.assets.get(md5ext);
        const context = new AudioContext();
        const buffer = await context.decodeAudioData(bytes.slice(0));
        await context.close();
        const data = buffer.getChannelData(0);
        const bars: number[] = [];
        const bucket = Math.max(1, Math.floor(data.length / 80));
        for (let index = 0; index < 80; index += 1) {
            let peak = 0;
            const start = index * bucket;
            for (let cursor = start; cursor < Math.min(start + bucket, data.length); cursor += 1) {
                peak = Math.max(peak, Math.abs(data[cursor] ?? 0));
            }
            bars.push(Math.max(8, Math.round(peak * 100)));
        }
        waveformCache.set(md5ext, bars);
        waveform.value = bars;
    } catch {
        waveform.value = fallbackWaveform(md5ext);
    }
};

/** 预览里是否已经有 Rust 布局的文字（C 形积木可能没有）。 */
const previewHasText = (elements: readonly BlockElement[]): boolean =>
    elements.some(element => element.kind === 'text' || (element.kind === 'slot' && element.text !== ''));

/** 积木调色板滚动容器。 */
const paletteScroll = ref<HTMLElement | null>(null);
/**
 * 跳到分类。
 *
 * @param name - 分类名。
 */
const jumpToGroup = (name: string): void => {
    activeGroup.value = name;
    const target = paletteScroll.value?.querySelector(`[data-group="${name}"]`);
    target?.scrollIntoView({block: 'start'});
};

/** 新建一个全局变量（自动命名，避免模拟器上打字）。 */
const addVariable = (): void => {
    const project = cloneProject();
    const stage = project.targets.find(target => target.isStage === true);
    if (stage === undefined) {
        return;
    }
    const existing = (stage.variables ?? {}) as Record<string, unknown>;
    const names = new Set(Object.values(existing).flatMap(value =>
        Array.isArray(value) && typeof value[0] === 'string' ? [value[0]] : []
    ));
    let index = 1;
    while (names.has(`变量${index}`)) {
        index += 1;
    }
    const id = `var-${Date.now().toString(36)}-${index}`;
    stage.variables = {...existing, [id]: [`变量${index}`, 0]};
    project.monitors = [
        ...(project.monitors ?? []),
        {
            id,
            mode: 'default',
            visible: true,
            x: 5,
            y: 5,
            variable: `变量${index}`,
            spriteName: null
        }
    ];
    activeGroup.value = '变量';
    commit(project);
};

/** 当前目标的积木 JSON（布局输入）。 */
const selectedBlocksJson = computed(() => JSON.stringify(selected.value?.blocks ?? {}));

/** 帽子积木 ID（事件类，轮廓不画顶部凹槽）。 */
const hatBlockIds = computed<ReadonlySet<string>>(() => new Set(
    Object.entries((selected.value?.blocks ?? {}) as Record<string, {opcode?: unknown}>)
        .filter(([, block]) => typeof block.opcode === 'string' && block.opcode.startsWith('event_when'))
        .map(([id]) => id)
));

/** 刷新积木显示列表。 */
const refreshBlocks = (): void => {
    blockElements.value = player?.layoutBlocks(selectedBlocksJson.value) ?? [];
};

watch(selectedBlocksJson, refreshBlocks);
watch(palette, refreshPalettePreviews, {deep: true});

// 切换目标时清掉积木选择。
watch(() => working.value.targets, () => {
    void refreshSpriteThumbs();
}, {deep: true});

watch([selectedIndex, () => selected.value?.currentCostume, () => working.value.targets], () => {
    void refreshCostumePreview();
}, {deep: true});

watch(soundItems, items => {
    if (selectedSoundIndex.value >= items.length) {
        selectedSoundIndex.value = Math.max(0, items.length - 1);
    }
    const sound = items[selectedSoundIndex.value];
    if (sound !== undefined) {
        void loadWaveform(sound.md5ext);
    }
});

watch([selectedIndex, soundItems], () => {
    const first = soundItems.value[0];
    if (first !== undefined) {
        void loadWaveform(first.md5ext);
    } else {
        waveform.value = [];
    }
}, {deep: true, immediate: true});

watch(selectedIndex, () => {
    selectedBlock.value = null;
    slotEditor.value = null;
    reporterEditor.value = null;
    pendingReporter.value = null;
    pendingInsert.value = null;
});

/** 选择器条目（统一成缩略图 + 名称）。 */
interface PickerItem {
    readonly key: string;
    readonly name: string;
    readonly thumbnail?: string;
    readonly sprite?: LibrarySprite;
    readonly costume?: LibraryCostume;
    readonly sound?: LibrarySound;
}

/** 当前选择器要展示的条目。 */
const pickerItems = computed<readonly PickerItem[]>(() => {
    const data = library.value;
    if (data === null || picker.value === null) {
        return [];
    }
    const query = pickerQuery.value.trim().toLowerCase();
    const matches = (name: string): boolean => query === '' || name.toLowerCase().includes(query);
    if (picker.value === 'sound') {
        return data.sounds
            .filter(sound => matches(sound.name))
            .map(sound => ({
                key: `sound-${sound.name}`,
                name: sound.name,
                sound
            }));
    }
    if (picker.value === 'sprite') {
        return data.sprites
            .filter(sprite => matches(sprite.name))
            .map(sprite => ({
                key: `sprite-${sprite.name}`,
                name: sprite.name,
                thumbnail: libraryAssetUrl(sprite.costumes[0]?.md5ext ?? ''),
                sprite
            }));
    }
    const items = (picker.value === 'backdrop' ? data.backdrops : data.costumes)
        .filter(item => matches(item.name));
    return items.map(item => ({
        key: `costume-${item.name}`,
        name: item.name,
        thumbnail: libraryAssetUrl(item.md5ext),
        costume: item
    }));
});

/** 屏幕坐标 → 舞台坐标。 */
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

/** 按下舞台：命中角色则准备拖拽。 */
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
        name: target.name ?? '角色',
        x: point.x,
        y: point.y,
        moved: false
    };
};

/** 拖动中：更新虚影。 */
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

/** 松开：落点写回工程并重载。 */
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

/** 当前造型若为位图/矢量图，返回回填信息。 */
const editableCostume = (): {md5ext: string; overwrite: boolean; mime: string} | null => {
    const target = working.value.targets[selectedIndex.value];
    if (target === undefined) {
        return null;
    }
    const index = target.currentCostume ?? 0;
    const costume = (target.costumes ?? [])[index] as {md5ext?: unknown} | undefined;
    if (costume === undefined || typeof costume.md5ext !== 'string') {
        return null;
    }
    const lower = costume.md5ext.toLowerCase();
    if (lower.endsWith('.png')) {
        return {md5ext: costume.md5ext, overwrite: true, mime: 'image/png'};
    }
    if (lower.endsWith('.svg')) {
        return {md5ext: costume.md5ext, overwrite: false, mime: 'image/svg+xml'};
    }
    return null;
};

/** 打开画板；当前造型是 PNG 时回填像素。 */
const openPaint = async (tool: 'brush' | 'eraser' | 'rect' | 'ellipse' | 'fill' = 'brush'): Promise<void> => {
    const editable = editableCostume();
    paintEditing.value = editable?.overwrite === true;
    try {
        player?.paintNew(480, 360);
    } catch (cause) {
        console.error('paint open failed', cause);
    }
    paintOpen.value = true;
    paintTool.value = tool;
    paintStatus.value = '';
    paintLast = null;
    await nextTick();
    renderPaint();
    if (editable === null) {
        return;
    }
    try {
        const bytes = await props.assets.get(editable.md5ext);
        if (editable.mime === 'image/svg+xml') {
            const raster = player?.rasterizeSvg(new Uint8Array(bytes), 480, 360);
            if (raster !== null && raster !== undefined) {
                player?.paintLoad(raster.data);
                renderPaint();
            }
            return;
        }
        const url = URL.createObjectURL(new Blob([bytes], {type: editable.mime}));
        const image = new Image();
        await new Promise<void>((resolve, reject) => {
            image.addEventListener('load', () => resolve());
            image.addEventListener('error', () => reject(new Error('造型图片加载失败')));
            image.src = url;
        });
        URL.revokeObjectURL(url);
        const canvas = paintCanvas.value;
        if (canvas !== null) {
            const ratio = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
            const width = image.naturalWidth * ratio;
            const height = image.naturalHeight * ratio;
            const temp = document.createElement('canvas');
            temp.width = canvas.width;
            temp.height = canvas.height;
            const context = temp.getContext('2d');
            if (context !== null) {
                context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
                const data = context.getImageData(0, 0, canvas.width, canvas.height);
                player?.paintLoad(data.data);
                renderPaint();
            }
        }
    } catch (cause) {
        paintStatus.value = `回填造型失败：${cause instanceof Error ? cause.message : String(cause)}`;
    }
};

/** 关闭画板。 */
const closePaint = (): void => {
    paintOpen.value = false;
    paintLast = null;
};

/** 把 Rust 画板像素贴到预览画布。 */
const renderPaint = (): void => {
    const canvas = paintCanvas.value;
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

/** 清空画板。 */
const paintClear = (): void => {
    player?.paintMark();
    player?.paintClear();
    renderPaint();
};

/** 颜色 → 0xRRGGBBAA。 */
const paintRgba = (): number => {
    const value = Number.parseInt(paintColor.value.replace('#', ''), 16);
    return ((value << 8) | 0xff) >>> 0;
};

/** 屏幕坐标 → 画板坐标。 */
const paintPoint = (event: PointerEvent): {x: number; y: number} | null => {
    const canvas = paintCanvas.value;
    if (canvas === null) {
        return null;
    }
    const rect = canvas.getBoundingClientRect();
    return {
        x: ((event.clientX - rect.left) / rect.width) * canvas.width,
        y: ((event.clientY - rect.top) / rect.height) * canvas.height
    };
};

/** 画板按下。 */
const paintDown = (event: PointerEvent): void => {
    const point = paintPoint(event);
    if (point === null) {
        return;
    }
    paintStart = point;
    paintCurrent = point;
    paintLast = point;
    player?.paintMark();
    const radius = paintSize.value / 2;
    if (paintTool.value === 'brush') {
        player?.paintLine(point.x, point.y, point.x, point.y, radius, paintRgba());
    } else if (paintTool.value === 'eraser') {
        player?.paintEraseLine(point.x, point.y, point.x, point.y, radius);
    } else if (paintTool.value === 'fill') {
        player?.paintFill(Math.round(point.x), Math.round(point.y), paintRgba());
    }
    renderPaint();
};

/** 画板拖动。 */
const paintMove = (event: PointerEvent): void => {
    if (paintLast === null) {
        return;
    }
    const point = paintPoint(event);
    if (point === null) {
        return;
    }
    paintCurrent = point;
    const radius = paintSize.value / 2;
    if (paintTool.value === 'brush') {
        player?.paintLine(paintLast.x, paintLast.y, point.x, point.y, radius, paintRgba());
        renderPaint();
    } else if (paintTool.value === 'eraser') {
        player?.paintEraseLine(paintLast.x, paintLast.y, point.x, point.y, radius);
        renderPaint();
    }
    paintLast = point;
};

/** 画板抬起。 */
const paintUp = (): void => {
    const start = paintStart;
    const end = paintCurrent;
    if (start !== null && end !== null) {
        if (paintTool.value === 'rect') {
            player?.paintRect(
                Math.min(start.x, end.x),
                Math.min(start.y, end.y),
                Math.abs(end.x - start.x),
                Math.abs(end.y - start.y),
                paintRgba()
            );
        } else if (paintTool.value === 'ellipse') {
            player?.paintEllipse(
                (start.x + end.x) / 2,
                (start.y + end.y) / 2,
                Math.abs(end.x - start.x) / 2,
                Math.abs(end.y - start.y) / 2,
                paintRgba()
            );
        }
        renderPaint();
    }
    paintStart = null;
    paintCurrent = null;
    paintLast = null;
};

/** 撤销一步。 */
const undoPaint = (): void => {
    const ok = player?.paintUndo() ?? false;
    paintStatus.value = ok ? '已撤销' : '没有可撤销';
    renderPaint();
};

/** 保存画板为造型。 */
const savePaint = async (): Promise<void> => {
    const canvas = paintCanvas.value;
    if (canvas === null) {
        return;
    }
    if (props.writeAsset === undefined) {
        paintStatus.value = '当前宿主不支持写入素材';
        return;
    }
    paintStatus.value = '保存中…';
    try {
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
        if (blob === null) {
            paintStatus.value = '导出 PNG 失败';
            return;
        }
        const random = new Uint8Array(16);
        crypto.getRandomValues(random);
        const generated = `${Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('')}.png`;
        const editing = paintEditing.value ? editableCostume() : null;
        const name = editing?.md5ext ?? generated;
        const bytes = await blob.arrayBuffer();
        await props.writeAsset(name, bytes);
        // 覆盖同一素材时刷新缓存，避免重载继续用旧图。
        props.assets.put(name, bytes);
        const project = cloneProject();
        const target = project.targets[selectedIndex.value];
        if (target === undefined) {
            paintStatus.value = '没有选中角色';
            return;
        }
        if (editing !== null) {
            paintStatus.value = '';
            closePaint();
            commit(project);
            return;
        }
        const costumes = (target.costumes ?? []) as Array<Record<string, unknown>>;
        costumes.push({
            name: '画板造型',
            md5ext: name,
            dataFormat: 'png',
            bitmapResolution: 1,
            rotationCenterX: 240,
            rotationCenterY: 180
        });
        target.costumes = costumes;
        target.currentCostume = costumes.length - 1;
        paintStatus.value = '';
        closePaint();
        commit(project);
    } catch (cause) {
        paintStatus.value = `保存失败：${cause instanceof Error ? cause.message : String(cause)}`;
    }
};

onMounted(async () => {
    window.addEventListener('keydown', onStageKey);
    window.addEventListener('keydown', onEditorKey);
    window.addEventListener('pointerdown', closeMenu);
    void refreshSpriteThumbs();
    void refreshCostumePreview();
    const firstSprite = working.value.targets.findIndex(target => target.isStage !== true);
    selectedIndex.value = firstSprite >= 0 ? firstSprite : 0;
    const element = canvas.value;
    if (element === null) {
        failure.value = '舞台画布未就绪';
        return;
    }
    try {
        player = new Player(element, next => {
            state.value = next;
        });
        await player.load(props.projectJson, props.assets);
        player.start();
        refreshBlocks();
        refreshPalettePreviews();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
});

watch(() => props.paused, paused => {
    if (paused === true) {
        player?.stop();
    }
});

/** 撤销/重做快捷键（输入控件内不拦截）。 */
const onEditorKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
        // Esc 逐层关闭：先步骤卡，再教程库弹层，最后各菜单/选择器
        if (activeDeckId.value !== null) {
            closeCards();
            return;
        }
        if (tutorialsOpen.value) {
            closeTutorials();
            return;
        }
        openMenu.value = null;
        spriteMenuOpen.value = false;
        spriteMenuIndex.value = null;
        monitorMenuId.value = '';
        picker.value = null;
        slotEditor.value = null;
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        save();
        return;
    }
    if ((event.ctrlKey || event.metaKey) === false || event.key.toLowerCase() !== 'z') {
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
    player?.dispose();
    player = null;
});

/** 绿旗。 */
const start = (): void => {
    failure.value = '';
    player?.start();
};

/** 停止全部。 */
const stop = (): void => {
    player?.stop();
};

/** 切换加速模式。 */
const toggleTurbo = (): void => {
    player?.setTurbo(!state.value.turbo);
};

/** 保存当前工程（含本页编辑）。 */
const save = (): void => {
    emit('save', player?.thumbnail() ?? null);
};

// 供父组件在自动保存时取舞台缩略图（与手动保存同一生成路径）
defineExpose({
    thumbnail(): string | null {
        return player?.thumbnail() ?? null;
    }
});

/** 深拷贝当前工程（working 是 Vue 代理，不能用 structuredClone）。 */
const cloneProject = (): ProjectJson =>
    JSON.parse(JSON.stringify(working.value)) as ProjectJson;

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

/** 撤销上一步编辑。 */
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

/** 重做上一步编辑。 */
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

/** 当前选中积木的 ID（传给画布高亮）。 */
const selectedBlockId = computed(() => selectedBlock.value?.blockId ?? '');

/** 选中的积木是否可以走“插入到…”（嵌套的会先拆出）。 */
const canInsertSelected = computed(() => selectedBlock.value !== null);

/** 进入“插入到…”模式：下一次点击目标积木时把脚本插到它前面。 */
const startInsert = (): void => {
    const selected = selectedBlock.value;
    if (selected === null) {
        return;
    }
    const project = cloneProject();
    const blocks = project.targets[selectedIndex.value]?.blocks as
        Record<string, Record<string, unknown>> | undefined;
    const block = blocks?.[selected.blockId];
    if (blocks === undefined || block === undefined) {
        return;
    }
    const parentId = typeof block['parent'] === 'string' ? block['parent'] : undefined;
    let detached = false;
    if (parentId !== undefined) {
        const parent = blocks[parentId];
        const nextId = typeof block['next'] === 'string' ? block['next'] : undefined;
        if (parent !== undefined) {
            if (parent['next'] === selected.blockId) {
                parent['next'] = nextId ?? null;
                if (nextId !== undefined) {
                    const nextBlock = blocks[nextId];
                    if (nextBlock !== undefined) {
                        nextBlock['parent'] = parentId;
                    }
                }
            } else {
                const inputs = parent['inputs'] as Record<string, unknown> | undefined;
                for (const [name, value] of Object.entries(inputs ?? {})) {
                    if (Array.isArray(value) && value[1] === selected.blockId) {
                        delete inputs?.[name];
                    }
                }
            }
        }
        block['topLevel'] = true;
        block['parent'] = null;
        block['x'] = Math.max(0, selected.x);
        block['y'] = Math.max(0, selected.y);
        detached = true;
    }
    pendingInsert.value = selected.blockId;
    selectedBlock.value = null;
    slotEditor.value = null;
    if (detached) {
        commit(project);
    }
};

/**
 * 画布点击选中积木。
 *
 * @param blockId - 积木 ID。
 * @param scriptId - 所属脚本。
 * @param x - 工作区 X。
 * @param y - 工作区 Y。
 */
const selectBlock = (blockId: string, scriptId: string, x: number, y: number): void => {
    const pending = pendingInsert.value;
    if (pending !== null) {
        pendingInsert.value = null;
        insertScript(pending, blockId, 'before');
        return;
    }
    selectedBlock.value = {blockId, scriptId, x, y};
};

/** 删除选中的积木及其内部嵌套；后续积木重新接上或独立。 */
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
    commit(project);
    selectedBlock.value = null;
};

/** 把选中的积木从所在堆叠/嘴部拆出来，变成独立脚本。 */
const detachSelected = (): void => {
    const selected = selectedBlock.value;
    if (selected === null) {
        return;
    }
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const block = blocks?.[selected.blockId];
    const parentId = typeof block?.['parent'] === 'string' ? block['parent'] : undefined;
    if (blocks === undefined || block === undefined || parentId === undefined) {
        return;
    }
    const parent = blocks[parentId];
    if (parent === undefined) {
        return;
    }
    const nextId = typeof block['next'] === 'string' ? block['next'] : undefined;
    if (parent['next'] === selected.blockId) {
        parent['next'] = nextId ?? null;
        if (nextId !== undefined) {
            const nextBlock = blocks[nextId];
            if (nextBlock !== undefined) {
                nextBlock['parent'] = parentId;
            }
        }
    } else {
        const inputs = parent['inputs'] as Record<string, unknown> | undefined;
        for (const [name, value] of Object.entries(inputs ?? {})) {
            if (Array.isArray(value) && value[1] === selected.blockId) {
                delete inputs?.[name];
            }
        }
    }
    block['topLevel'] = true;
    block['parent'] = null;
    block['x'] = Math.max(0, selected.x);
    block['y'] = Math.max(0, selected.y);
    commit(project);
    selectedBlock.value = null;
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

/** 打开素材选择器（首次打开时加载清单）。 */
const openPicker = async (mode: 'sprite' | 'backdrop' | 'costume' | 'sound'): Promise<void> => {
    failure.value = '';
    try {
        if (library.value === null) {
            library.value = await loadMediaLibrary();
        }
        pickerQuery.value = '';
        picker.value = mode;
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 打开教程库弹层。 */
const openTutorials = (): void => {
    tutorialsOpen.value = true;
};

/** 步骤卡“全部教程”：打开教程库并关闭步骤卡（对齐官方 onShowAll）。 */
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

/** 关闭教程库弹层（不影响已打开的步骤卡）。 */
const closeTutorials = (): void => {
    tutorialsOpen.value = false;
};

/** 关闭步骤卡。 */
const closeCards = (): void => {
    activeDeckId.value = null;
};

/** 步骤卡：下一步。 */
const nextStep = (): void => {
    const deck = activeDeck.value;
    if (deck === undefined) {
        return;
    }
    activeStep.value = Math.min(activeStep.value + 1, deck.steps.length - 1);
};

/** 步骤卡：上一步。 */
const prevStep = (): void => {
    activeStep.value = Math.max(activeStep.value - 1, 0);
};

/** 添加角色。 */
/** 读取图片尺寸（上传角色用）。 */
const imageSize = async (bytes: ArrayBuffer, mime: string): Promise<{width: number; height: number}> => {
    const url = URL.createObjectURL(new Blob([bytes], {type: mime}));
    try {
        return await new Promise((resolve, reject) => {
            const image = new Image();
            image.addEventListener('load', () => resolve({
                width: image.naturalWidth || 32,
                height: image.naturalHeight || 32
            }));
            image.addEventListener('error', () => reject(new Error('图片读取失败')));
            image.src = url;
        });
    } finally {
        URL.revokeObjectURL(url);
    }
};

/** 追加一个单造型角色。 */
const pushSprite = (
    project: ProjectJson,
    name: string,
    costume: Record<string, unknown>
): void => {
    const layer = project.targets.reduce(
        (max, target) => Math.max(max, Number(target.layerOrder ?? 0)),
        0
    ) + 1;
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

/** 新建空白角色并打开画板。 */
const addBlankSprite = async (): Promise<void> => {
    spriteMenuOpen.value = false;
    const random = new Uint8Array(16);
    crypto.getRandomValues(random);
    const name = `${Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('')}.svg`;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="#ffffff"/></svg>';
    const bytes = new TextEncoder().encode(svg).buffer;
    const project = cloneProject();
    pushSprite(project, '角色', {
        name: '造型1',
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
        openPaint();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 随机添加一个素材库角色。 */
const addRandomSprite = async (): Promise<void> => {
    spriteMenuOpen.value = false;
    try {
        const libraryData = library.value ?? await loadMediaLibrary();
        library.value = libraryData;
        const sprite = libraryData.sprites[Math.floor(Math.random() * libraryData.sprites.length)];
        if (sprite !== undefined) {
            await addSprite(sprite);
        }
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 从本地上传一个角色。 */
const uploadSprite = async (event: Event): Promise<void> => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) {
        return;
    }
    spriteMenuOpen.value = false;
    const extension = file.name.toLowerCase().endsWith('.svg') ? '.svg'
        : file.name.toLowerCase().endsWith('.jpg') || file.name.toLowerCase().endsWith('.jpeg') ? '.jpg'
            : '.png';
    const mime = extension === '.svg' ? 'image/svg+xml' : extension === '.jpg' ? 'image/jpeg' : 'image/png';
    try {
        const bytes = await file.arrayBuffer();
        const size = await imageSize(bytes, mime);
        const random = new Uint8Array(16);
        crypto.getRandomValues(random);
        const name = `${Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('')}${extension}`;
        const project = cloneProject();
        pushSprite(project, file.name.replace(/\.[^.]+$/, '') || '角色', {
            name: file.name,
            md5ext: name,
            dataFormat: extension.slice(1),
            bitmapResolution: 1,
            rotationCenterX: size.width / 2,
            rotationCenterY: size.height / 2
        });
        props.assets.put(name, bytes);
        await props.writeAsset?.(name, bytes);
        selectedIndex.value = project.targets.length - 1;
        commit(project);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

const addSprite = async (sprite: LibrarySprite): Promise<void> => {
    const project = cloneProject();
    const costumes = sprite.costumes.map(costume => ({...costume}));
    const layer = project.targets.reduce(
        (max, target) => Math.max(max, Number(target.layerOrder ?? 0)),
        0
    ) + 1;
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

/** 添加背景（舞台）。 */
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

/** 给当前角色添加造型。 */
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
 * 从调色板添加一个积木（放到已有脚本下方）。
 *
 * @param entry - 调色板条目。
 */
const addBlock = (entry: PaletteEntry): void => {
    if (entry.reporter === true) {
        pendingReporter.value = entry;
        return;
    }
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    if (entry.opcode.startsWith('pen_')) {
        project.extensions = [...new Set([...(project.extensions ?? []), 'pen'])];
    }
    const blocks = (target.blocks ?? {}) as Record<string, Record<string, unknown>>;
    let nextY = 40;
    for (const block of Object.values(blocks)) {
        if (block['topLevel'] === true && typeof block['y'] === 'number') {
            nextY = Math.max(nextY, (block['y'] as number) + 80);
        }
    }
    // 当前画布最低点再往下放，避免新积木压在已有脚本上。
    const bottom = blockElements.value.reduce(
        (max, element) => element.kind === 'block' || element.kind === 'c-open-foot'
            ? Math.max(max, element.y + element.h)
            : max,
        0
    );
    nextY = Math.max(nextY, bottom + 40);
    const id = `block-${Date.now().toString(36)}-${nextBlock}`;
    nextBlock += 1;
    const inputs = JSON.parse(JSON.stringify(entry.inputs)) as Record<string, unknown>;
    if (entry.menu !== undefined) {
        const menuId = `menu-${Date.now().toString(36)}-${nextBlock}`;
        nextBlock += 1;
        inputs[entry.menu.input] = [1, menuId];
        blocks[menuId] = {
            opcode: entry.menu.opcode,
            next: null,
            parent: id,
            inputs: {},
            fields: {[entry.menu.field]: [entry.menu.value, null]},
            shadow: true
        };
    }
    blocks[id] = {
        opcode: entry.opcode,
        next: null,
        parent: null,
        inputs,
        fields: JSON.parse(JSON.stringify(entry.fields ?? {})) as Record<string, unknown>,
        shadow: false,
        topLevel: true,
        x: 40,
        y: nextY
    };
    target.blocks = blocks;
    commit(project);
};

/** 菜单输入对应的影子块 opcode 与字段名。 */
const MENU_META: Readonly<Record<string, {opcode: string; field: string}>> = {
    SOUND_MENU: {opcode: 'sound_sounds_menu', field: 'SOUND_MENU'},
    COSTUME_MENU: {opcode: 'looks_costume', field: 'COSTUME'},
    BROADCAST_OPTION: {opcode: 'event_broadcast_menu', field: 'BROADCAST_OPTION'}
};

/** 菜单槽的可选项。 */
const slotOptions = computed<string[]>(() => {
    const slot = slotEditor.value;
    if (slot === null) {
        return [];
    }
    if (slot.input === 'SOUND_MENU') {
        return sounds.value;
    }
    if (slot.input === 'COSTUME_MENU') {
        return costumes.value;
    }
    return [];
});

/** 报告器输入名 → 中文标签。 */
const INPUT_LABELS: Readonly<Record<string, string>> = {
    NUM1: '第一个数',
    NUM2: '第二个数',
    FROM: '起点',
    TO: '终点',
    OPERAND1: '左边',
    OPERAND2: '右边',
    STEPS: '步数',
    DURATION: '秒数',
    DEGREES: '角度',
    X: 'x',
    Y: 'y',
    DIRECTION: '方向',
    TIMES: '次数',
    // 说…秒的文本输入：sb3 官方名是 TEXT；MESSAGE 仅为旧 Tesslo 工程的兼容读取。
    TEXT: '内容',
    MESSAGE: '内容'
};

/** 报告器 opcode → 中文标签。 */
const REPORTER_LABELS: Readonly<Record<string, string>> = {
    motion_xposition: 'x 坐标',
    motion_yposition: 'y 坐标',
    sensing_timer: '计时器',
    sensing_mousex: '鼠标 x 坐标',
    operator_add: '加法',
    operator_subtract: '减法',
    operator_multiply: '乘法',
    operator_divide: '除法',
    operator_random: '随机数',
    operator_gt: '大于',
    operator_lt: '小于',
    operator_equals: '等于',
    data_variable: '变量的值'
};

/** 当前目标的积木表。 */
const currentBlocks = (): Record<string, Record<string, unknown>> | undefined => {
    const target = working.value.targets[selectedIndex.value];
    return target?.blocks as Record<string, Record<string, unknown>> | undefined;
};

/** 报告器可编辑的字面量参数。 */
const reporterRows = computed<Array<{name: string; label: string; value: string; type: number}>>(() => {
    const editor = reporterEditor.value;
    if (editor === null) {
        return [];
    }
    const child = currentBlocks()?.[editor.childBlockId];
    const inputs = child?.['inputs'] as Record<string, unknown> | undefined;
    const rows: Array<{name: string; label: string; value: string; type: number}> = [];
    for (const [name, raw] of Object.entries(inputs ?? {})) {
        if (!Array.isArray(raw) || !Array.isArray(raw[1])) {
            continue;
        }
        rows.push({
            name,
            label: INPUT_LABELS[name] ?? name,
            value: String(raw[1][1]),
            type: Number(raw[1][0])
        });
    }
    return rows;
});

/** 改报告器内部字面量。 */
const setReporterLiteral = (name: string, value: string, type: number): void => {
    const editor = reporterEditor.value;
    if (editor === null) {
        return;
    }
    const project = cloneProject();
    const blocks = project.targets[selectedIndex.value]?.blocks as
        Record<string, Record<string, unknown>> | undefined;
    const child = blocks?.[editor.childBlockId];
    if (child === undefined) {
        return;
    }
    const inputs = (child['inputs'] ?? {}) as Record<string, unknown>;
    inputs[name] = [1, [type, value]];
    child['inputs'] = inputs;
    commit(project);
};

/** 数字参数加减。 */
const adjustReporter = (name: string, delta: number, type: number): void => {
    const row = reporterRows.value.find(candidate => candidate.name === name);
    if (row === undefined) {
        return;
    }
    const current = Number.parseFloat(row.value);
    setReporterLiteral(name, String((Number.isFinite(current) ? current : 0) + delta), type);
};

/** 报告器文本参数提交。 */
const applyReporterValue = (name: string, event: Event, type: number): void => {
    setReporterLiteral(name, (event.target as HTMLInputElement).value, type);
};

/** 取出报告器，恢复空字面量。 */
const removeReporter = (): void => {
    const editor = reporterEditor.value;
    if (editor === null) {
        return;
    }
    const project = cloneProject();
    const blocks = project.targets[selectedIndex.value]?.blocks as
        Record<string, Record<string, unknown>> | undefined;
    const owner = blocks?.[editor.ownerBlockId];
    if (blocks === undefined || owner === undefined) {
        return;
    }
    const subtree = new Set<string>();
    const collect = (id: string): void => {
        if (subtree.has(id) || blocks[id] === undefined) {
            return;
        }
        subtree.add(id);
        const inputs = blocks[id]?.['inputs'] as Record<string, unknown> | undefined;
        for (const raw of Object.values(inputs ?? {})) {
            if (Array.isArray(raw) && typeof raw[1] === 'string') {
                collect(raw[1]);
            }
        }
    };
    collect(editor.childBlockId);
    const ownerInputs = (owner['inputs'] ?? {}) as Record<string, unknown>;
    const type = editor.inputType === 4 ? 4 : 10;
    ownerInputs[editor.input] = [1, [type, type === 4 ? '0' : '']];
    owner['inputs'] = ownerInputs;
    for (const id of subtree) {
        delete blocks[id];
    }
    reporterEditor.value = null;
    commit(project);
};

/** 当前选中积木上的输入槽（大按钮，触摸更容易点）。 */
const selectedSlots = computed(() => blockElements.value.filter(
    element => element.kind === 'slot' && element.blockId === selectedBlock.value?.blockId
));

/** 打开一个槽位的编辑器。 */
const openSlot = (slot: {
    blockId: string;
    input: string;
    kind: 'literal' | 'menu' | 'reporter' | '';
    text: string;
    inputType: number;
    childBlockId: string;
}): void => {
    if (slot.kind === 'reporter' && slot.childBlockId !== '') {
        const child = currentBlocks()?.[slot.childBlockId];
        const opcode = String(child?.['opcode'] ?? '');
        reporterEditor.value = {
            ownerBlockId: slot.blockId,
            input: slot.input,
            childBlockId: slot.childBlockId,
            label: REPORTER_LABELS[opcode] ?? opcode,
            inputType: slot.inputType
        };
        slotEditor.value = null;
        return;
    }
    reporterEditor.value = null;
    selectedBlock.value = null;
    slotEditor.value = slot;
};

/** 画布点选槽位：有待插入报告器时先插入。 */
const selectSlot = (slot: {
    blockId: string;
    input: string;
    kind: 'literal' | 'menu' | 'reporter' | '';
    text: string;
    inputType: number;
    childBlockId: string;
}): void => {
    const reporter = pendingReporter.value;
    if (reporter !== null) {
        if (slot.kind === 'literal') {
            insertReporter(reporter, slot.blockId, slot.input, slot.inputType);
            pendingReporter.value = null;
        }
        return;
    }
    openSlot(slot);
};

/** 选中积木的槽位按钮 → 打开编辑器。 */
const openSlotFromElement = (element: BlockElement): void => {
    selectSlot({
        blockId: element.blockId,
        input: element.input,
        kind: element.inputKind,
        text: element.text,
        inputType: element.inputType,
        childBlockId: element.inputBlockId
    });
};

/**
 * 把报告器插进一个输入槽。
 *
 * @param entry - 报告器积木。
 * @param blockId - 目标积木。
 * @param input - 输入名。
 * @param inputType - 原字面量类型。
 */
const insertReporter = (
    entry: PaletteEntry,
    blockId: string,
    input: string,
    inputType: number
): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const owner = blocks?.[blockId];
    if (blocks === undefined || owner === undefined) {
        return;
    }
    const id = `block-${Date.now().toString(36)}-${nextBlock}`;
    nextBlock += 1;
    blocks[id] = {
        opcode: entry.opcode,
        next: null,
        parent: blockId,
        inputs: JSON.parse(JSON.stringify(entry.inputs)) as Record<string, unknown>,
        fields: JSON.parse(JSON.stringify(entry.fields ?? {})) as Record<string, unknown>,
        shadow: false
    };
    const inputs = (owner['inputs'] ?? {}) as Record<string, unknown>;
    const existing = inputs[input];
    if (Array.isArray(existing) && typeof existing[1] === 'string') {
        const child = blocks[existing[1]];
        if (child?.['shadow'] === true) {
            delete blocks[existing[1]];
        }
    }
    const type = inputType === 4 ? 4 : 10;
    inputs[input] = [3, id, [type, type === 4 ? '0' : '']];
    owner['inputs'] = inputs;
    selectedBlock.value = null;
    slotEditor.value = null;
    commit(project);
};

/** 把槽位写成字面量。 */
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

/** 把菜单槽写成影子菜单块。 */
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
            child['fields'] = {...((child['fields'] as Record<string, unknown> | undefined) ?? {}), [meta.field]: [value, null]};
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

/** 数字槽位加减。 */
const adjustSlot = (delta: number): void => {
    const slot = slotEditor.value;
    if (slot === null || slot.kind !== 'literal' || slot.inputType !== 4) {
        return;
    }
    const current = Number.parseFloat(slot.text);
    const next = String((Number.isFinite(current) ? current : 0) + delta);
    setLiteral(slot.blockId, slot.input, next, 4);
    slotEditor.value = {...slot, text: next};
};

/** 文本槽位提交。 */
const applySlotText = (event: Event): void => {
    const slot = slotEditor.value;
    if (slot === null) {
        return;
    }
    const value = (event.target as HTMLInputElement).value;
    setLiteral(slot.blockId, slot.input, value, slot.inputType === 4 ? 4 : 10);
    slotEditor.value = {...slot, text: value};
};

/** 菜单选择。 */
const chooseSlotOption = (event: Event): void => {
    const slot = slotEditor.value;
    if (slot === null) {
        return;
    }
    const value = (event.target as HTMLSelectElement).value;
    setMenu(slot.blockId, slot.input, value);
    slotEditor.value = {...slot, text: value};
};

/**
 * 拖动整段脚本后写回顶层块的坐标。
 *
 * @param scriptId - 顶层块 ID。
 * @param x - 新 X。
 * @param y - 新 Y。
 */
const moveScript = (scriptId: string, x: number, y: number): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    const block = blocks?.[scriptId];
    if (block === undefined) {
        return;
    }
    block['x'] = Math.max(0, x);
    block['y'] = Math.max(0, y);
    commit(project);
};

/**
 * 把拖动的脚本插到另一个积木下面（吸附）。
 *
 * @param scriptId - 被拖脚本的顶层块 ID。
 * @param blockId - 目标连接点所属积木。
 * @param role - `next` 追加到堆叠；`substack` 放进 C 形嘴部。
 */
const insertScript = (
    scriptId: string,
    blockId: string,
    role: 'next' | 'substack' | 'before'
): void => {
    const project = cloneProject();
    const target = project.targets[selectedIndex.value];
    const blocks = target?.blocks as Record<string, Record<string, unknown>> | undefined;
    if (blocks === undefined) {
        return;
    }
    const root = blocks[scriptId];
    const container = blocks[blockId];
    if (root === undefined || container === undefined) {
        return;
    }
    // 帽子块只能独立成脚本。
    if (/^(event_when|control_start_as_clone|procedures_definition)/.test(String(root['opcode']))) {
        return;
    }
    if (role === 'before') {
        // 插到目标积木前面：把目标接到被拖脚本的末尾。
        if (/^(event_when|control_start_as_clone|procedures_definition)/.test(String(container['opcode']))) {
            return;
        }
        let tailId = scriptId;
        const visited = new Set<string>();
        while (!visited.has(tailId)) {
            visited.add(tailId);
            const next = blocks[tailId]?.['next'];
            if (typeof next !== 'string' || blocks[next] === undefined) {
                break;
            }
            tailId = next;
        }
        const tail = blocks[tailId];
        const parentId = typeof container['parent'] === 'string' ? container['parent'] : undefined;
        const topLevel = container['topLevel'] === true;
        if (tail === undefined) {
            return;
        }
        if (topLevel) {
            root['topLevel'] = true;
            root['parent'] = null;
            root['x'] = typeof container['x'] === 'number' ? container['x'] : 40;
            root['y'] = typeof container['y'] === 'number' ? container['y'] : 0;
        } else if (parentId !== undefined) {
            const parent = blocks[parentId];
            if (parent === undefined) {
                return;
            }
            if (parent['next'] === blockId) {
                parent['next'] = scriptId;
            } else {
                const inputs = parent['inputs'] as Record<string, unknown> | undefined;
                let spliced = false;
                for (const [name, value] of Object.entries(inputs ?? {})) {
                    if (Array.isArray(value) && value[1] === blockId) {
                        const replacement = [...value];
                        replacement[1] = scriptId;
                        inputs![name] = replacement;
                        spliced = true;
                    }
                }
                if (!spliced) {
                    return;
                }
            }
            root['topLevel'] = false;
            root['parent'] = parentId;
            delete root['x'];
            delete root['y'];
        } else {
            return;
        }
        tail['next'] = blockId;
        container['parent'] = tailId;
        delete container['topLevel'];
        delete container['x'];
        delete container['y'];
        commit(project);
        selectedBlock.value = null;
        return;
    }
    if (role === 'next' && container['next'] != null) {
        return;
    }
    if (role === 'substack' && container['inputs'] !== undefined) {
        const inputs = container['inputs'] as Record<string, unknown>;
        if (inputs['SUBSTACK'] !== undefined) {
            return;
        }
    }
    // 防环：容器的祖先链里不能有被拖脚本。
    let cursor: string | undefined = blockId;
    const seen = new Set<string>();
    while (cursor !== undefined && !seen.has(cursor)) {
        if (cursor === scriptId) {
            return;
        }
        seen.add(cursor);
        const parent: unknown = blocks[cursor]?.['parent'];
        cursor = typeof parent === 'string' ? parent : undefined;
    }
    root['topLevel'] = false;
    root['parent'] = blockId;
    delete root['x'];
    delete root['y'];
    if (role === 'next') {
        container['next'] = scriptId;
    } else {
        container['inputs'] = {
            ...((container['inputs'] as Record<string, unknown> | undefined) ?? {}),
            SUBSTACK: [2, scriptId]
        };
    }
    commit(project);
};

/** 选择器点击：按模式分发。 */
const choose = (item: PickerItem): void => {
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

/** 读数输入（非法/空值忽略）。 */
const readNumber = (event: Event): number | null => {
    const value = Number((event.target as HTMLInputElement).value);
    return Number.isFinite(value) ? value : null;
};

/** 改名。 */
const rename = (event: Event): void => {
    const value = (event.target as HTMLInputElement).value.trim();
    if (value === '') {
        return;
    }
    apply(target => {
        target.name = value;
    });
};

/** 改坐标。 */
const moveTo = (axis: 'x' | 'y', event: Event): void => {
    const value = readNumber(event);
    if (value === null) {
        return;
    }
    applyLive(target => {
        target[axis] = value;
    }, axis, value);
};

/** 改方向。 */
const turnTo = (event: Event): void => {
    const value = readNumber(event);
    if (value === null) {
        return;
    }
    applyLive(target => {
        target.direction = value;
    }, 'direction', value);
};

/** 改大小。 */
const resizeTo = (event: Event): void => {
    const value = readNumber(event);
    if (value === null) {
        return;
    }
    const size = Math.min(1000, Math.max(1, value));
    applyLive(target => {
        target.size = size;
    }, 'size', size);
};

/** 显示 / 隐藏。 */
const setVisible = (event: Event): void => {
    const visible = (event.target as HTMLInputElement).checked;
    applyLive(target => {
        target.visible = visible;
    }, 'visible', visible ? 1 : 0);
};

/** 切换造型 / 背景。 */
/**
 * 选中某个造型。
 *
 * @param index - 造型下标。
 */
const selectCostume = (index: number): void => {
    applyLive(target => {
        target.currentCostume = index;
    }, 'costume', index);
};

/**
 * 删除一个造型。
 *
 * @param index - 造型下标。
 */
const deleteCostume = (index: number): void => {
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
    const name = typeof source['name'] === 'string' ? source['name'] : '造型';
    list.splice(index + 1, 0, {...source, name: uniqueAssetName(list.map(item => String(item['name'] ?? '')), name)});
    target.costumes = list;
    target.currentCostume = index + 1;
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
    const removed = list[index] as {name?: string} | undefined;
    list.splice(index, 1);
    target.sounds = list;
    selectedSoundIndex.value = Math.min(selectedSoundIndex.value, Math.max(0, list.length - 1));
    if (previewedSound.value === removed?.name) {
        previewedSound.value = '';
    }
    commit(project);
};

/**
 * 生成不与现有素材重名的名字。
 *
 * @param names - 已有名字。
 * @param base - 原名。
 * @returns 唯一名字。
 */
const uniqueAssetName = (names: readonly string[], base: string): string => {
    let name = `${base}2`;
    let suffix = 2;
    while (names.includes(name)) {
        suffix += 1;
        name = `${base}${suffix}`;
    }
    return name;
};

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
    const name = typeof source['name'] === 'string' ? source['name'] : '声音';
    list.splice(index + 1, 0, {...source, name: uniqueAssetName(list.map(item => String(item['name'] ?? '')), name)});
    target.sounds = list;
    selectedSoundIndex.value = index + 1;
    commit(project);
};

/** 旋转方式。 */
const setRotationStyle = (event: Event): void => {
    const style = (event.target as HTMLSelectElement).value;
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

const switchCostume = (event: Event): void => {
    const index = Number((event.target as HTMLSelectElement).value);
    if (!Number.isInteger(index)) {
        return;
    }
    applyLive(target => {
        target.currentCostume = index;
    }, 'costume', index);
};
</script>

<template>
    <main class="scratch-shell">
        <header class="scratch-menu-bar">
            <div class="scratch-menu-bar__left">
                <button
                    type="button"
                    class="scratch-logo"
                    aria-label="回到我的作品"
                    @click="emit('back')"
                >
                    TESSLO
                </button>
                <div class="scratch-menu-dropdown">
                    <button
                        type="button"
                        class="scratch-menu-item"
                        :aria-expanded="openMenu === 'file'"
                        @click.stop="toggleMenu('file')"
                    >
                        文件
                    </button>
                    <div
                        v-if="openMenu === 'file'"
                        class="scratch-menu-popup"
                        @click.stop
                    >
                        <button
                            type="button"
                            :disabled="!props.canSave"
                            @click="save(); closeMenu()"
                        >
                            保存
                        </button>
                        <button
                            type="button"
                            :disabled="!props.canSave"
                            @click="emit('export'); closeMenu()"
                        >
                            导出 .sb3
                        </button>
                        <button
                            type="button"
                            @click="emit('exportHtml'); closeMenu()"
                        >
                            导出 HTML
                        </button>
                        <button
                            type="button"
                            @click="emit('back'); closeMenu()"
                        >
                            作品库
                        </button>
                    </div>
                </div>
                <div class="scratch-menu-dropdown">
                    <button
                        type="button"
                        class="scratch-menu-item"
                        :aria-expanded="openMenu === 'edit'"
                        @click.stop="toggleMenu('edit')"
                    >
                        编辑
                    </button>
                    <div
                        v-if="openMenu === 'edit'"
                        class="scratch-menu-popup"
                        @click.stop
                    >
                        <button
                            type="button"
                            :disabled="history.length === 0"
                            @click="undo(); closeMenu()"
                        >
                            撤销
                        </button>
                        <button
                            type="button"
                            :disabled="future.length === 0"
                            @click="redo(); closeMenu()"
                        >
                            重做
                        </button>
                    </div>
                </div>
                <button
                    type="button"
                    class="scratch-menu-item"
                    @click="openTutorials()"
                >
                    教程
                </button>
            </div>
            <div class="scratch-menu-bar__title">
                <input
                    class="scratch-title-input"
                    :value="props.name"
                    aria-label="作品名称"
                    @change="emit('rename', ($event.target as HTMLInputElement).value.trim())"
                    @keydown.enter="($event.target as HTMLInputElement).blur()"
                >
                <small v-if="props.savedLabel">{{ props.savedLabel }}</small>
            </div>
            <div class="scratch-menu-bar__right">
                <button
                    type="button"
                    class="scratch-menu-item"
                    @click="emit('devices')"
                >
                    设备
                </button>
                <button
                    type="button"
                    class="scratch-menu-item"
                    @click="emit('history')"
                >
                    历史
                </button>
                <button
                    type="button"
                    class="scratch-menu-item scratch-menu-item--accent"
                    @click="emit('play')"
                >
                    播放
                </button>
                <button
                    type="button"
                    class="scratch-menu-item"
                    @click="emit('back')"
                >
                    作品库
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
                        <img
                            class="scratch-tab__icon"
                            :src="iconUrl('code.svg')"
                            alt=""
                        >
                        代码
                    </button>
                    <button
                        type="button"
                        :class="['scratch-tab', {'scratch-tab--active': activeTab === 'costume'}]"
                        @click="activeTab = 'costume'"
                    >
                        <img
                            class="scratch-tab__icon"
                            :src="iconUrl('costumes.svg')"
                            alt=""
                        >
                        {{ isStage ? '背景' : '造型' }}
                    </button>
                    <button
                        type="button"
                        :class="['scratch-tab', {'scratch-tab--active': activeTab === 'sound'}]"
                        @click="activeTab = 'sound'"
                    >
                        <img
                            class="scratch-tab__icon"
                            :src="iconUrl('sounds.svg')"
                            alt=""
                        >
                        声音
                    </button>
                </div>

                <div
                    v-show="activeTab === 'code'"
                    class="scratch-editor__main"
                >
                    <nav
                        class="scratch-categories"
                        aria-label="积木分类"
                    >
                        <button
                            v-for="group in palette"
                            :key="group.name"
                            type="button"
                            :class="['scratch-category', {'scratch-category--active': group.name === activeGroup}]"
                            :style="{ '--category-color': categoryColor(group.name) }"
                            @click="jumpToGroup(group.name)"
                        >
                            <span class="scratch-category__dot" />
                            <span>{{ group.name }}</span>
                        </button>
                    </nav>

                    <div
                        ref="paletteScroll"
                        class="scratch-palette"
                    >
                        <section
                            v-for="group in palette"
                            :key="group.name"
                            class="scratch-palette__group"
                            :data-group="group.name"
                        >
                            <h3 :style="{ color: categoryColor(group.name) }">
                                {{ group.name }}
                            </h3>
                            <button
                                v-if="group.action === 'variable'"
                                type="button"
                                class="scratch-palette__add"
                                @click="addVariable"
                            >
                                创建变量
                            </button>
                            <p
                                v-if="group.hint"
                                class="scratch-palette__hint"
                            >
                                {{ group.hint }}
                            </p>
                            <button
                                v-for="entry in group.entries"
                                :key="entry.opcode"
                                type="button"
                                :class="['scratch-block', {'scratch-block--preview': palettePreviews[`${group.name}:${entry.opcode}`] !== undefined}]"
                                :style="palettePreviews[`${group.name}:${entry.opcode}`] === undefined ? {backgroundColor: entry.color} : undefined"
                                @click="addBlock(entry)"
                            >
                                <BlockPreview
                                    v-if="palettePreviews[`${group.name}:${entry.opcode}`] !== undefined"
                                    :elements="palettePreviews[`${group.name}:${entry.opcode}`] ?? []"
                                    :hat="entry.opcode.startsWith('event_when')"
                                />
                                <span
                                    v-if="palettePreviews[`${group.name}:${entry.opcode}`] !== undefined
                                        && !previewHasText(palettePreviews[`${group.name}:${entry.opcode}`] ?? [])"
                                    class="scratch-block__label"
                                >
                                    {{ entry.label }}
                                </span>
                                <template v-else-if="palettePreviews[`${group.name}:${entry.opcode}`] === undefined">
                                    {{ entry.label }}
                                </template>
                            </button>
                        </section>
                    </div>

                    <div class="scratch-workspace">
                        <div
                            v-if="pendingInsert !== null"
                            class="scratch-hint"
                        >
                            <span>点击目标积木：把选中的脚本插到它前面</span>
                            <button
                                type="button"
                                class="scratch-hint__action"
                                @click="pendingInsert = null"
                            >
                                取消
                            </button>
                        </div>
                        <div
                            v-if="pendingReporter !== null"
                            class="scratch-hint"
                        >
                            <span>点击一个输入槽插入“{{ pendingReporter.label }}”</span>
                            <button
                                type="button"
                                class="scratch-hint__action"
                                @click="pendingReporter = null"
                            >
                                取消
                            </button>
                        </div>
                        <div
                            v-if="selectedBlock !== null && selectedSlots.length > 0"
                            class="scratch-hint"
                        >
                            <span>编辑输入：</span>
                            <button
                                v-for="element in selectedSlots"
                                :key="element.input"
                                type="button"
                                class="scratch-hint__action"
                                @click="openSlotFromElement(element)"
                            >
                                {{ INPUT_LABELS[element.input] ?? element.input }}{{ element.text === '' ? '' : `：${element.text}` }}
                            </button>
                        </div>
                        <div
                            v-if="reporterEditor !== null"
                            class="scratch-popover"
                        >
                            <span class="scratch-popover__title">报告器：{{ reporterEditor.label }}</span>
                            <div
                                v-for="row in reporterRows"
                                :key="row.name"
                                class="scratch-popover__row"
                            >
                                <span>{{ row.label }}</span>
                                <button
                                    v-if="row.type === 4"
                                    type="button"
                                    class="scratch-hint__action"
                                    @click="adjustReporter(row.name, -1, row.type)"
                                >
                                    −1
                                </button>
                                <input
                                    class="scratch-popover__input"
                                    type="text"
                                    :value="row.value"
                                    @change="applyReporterValue(row.name, $event, row.type)"
                                >
                                <button
                                    v-if="row.type === 4"
                                    type="button"
                                    class="scratch-hint__action"
                                    @click="adjustReporter(row.name, 1, row.type)"
                                >
                                    +1
                                </button>
                            </div>
                            <span
                                v-if="reporterRows.length === 0"
                                class="scratch-popover__hint"
                            >
                                该报告器没有可编辑参数
                            </span>
                            <div class="scratch-popover__actions">
                                <button
                                    type="button"
                                    class="scratch-hint__action"
                                    @click="removeReporter"
                                >
                                    取出
                                </button>
                                <button
                                    type="button"
                                    class="scratch-hint__action"
                                    @click="reporterEditor = null"
                                >
                                    关闭
                                </button>
                            </div>
                        </div>
                        <div
                            v-if="slotEditor !== null"
                            class="scratch-popover"
                        >
                            <span class="scratch-popover__title">输入 {{ slotEditor.input }}</span>
                            <template v-if="slotEditor.kind === 'menu'">
                                <select
                                    class="scratch-popover__input"
                                    :value="slotEditor.text"
                                    @change="chooseSlotOption"
                                >
                                    <option
                                        v-for="option in slotOptions"
                                        :key="option"
                                        :value="option"
                                    >
                                        {{ option }}
                                    </option>
                                </select>
                                <span
                                    v-if="slotOptions.length === 0"
                                    class="scratch-popover__hint"
                                >
                                    没有可选项
                                </span>
                            </template>
                            <template v-else-if="slotEditor.kind === 'literal'">
                                <div class="scratch-popover__row">
                                    <button
                                        v-if="slotEditor.inputType === 4"
                                        type="button"
                                        class="scratch-hint__action"
                                        @click="adjustSlot(-10)"
                                    >
                                        −10
                                    </button>
                                    <button
                                        v-if="slotEditor.inputType === 4"
                                        type="button"
                                        class="scratch-hint__action"
                                        @click="adjustSlot(-1)"
                                    >
                                        −1
                                    </button>
                                    <input
                                        class="scratch-popover__input"
                                        type="text"
                                        :value="slotEditor.text"
                                        @change="applySlotText"
                                    >
                                    <button
                                        v-if="slotEditor.inputType === 4"
                                        type="button"
                                        class="scratch-hint__action"
                                        @click="adjustSlot(1)"
                                    >
                                        +1
                                    </button>
                                    <button
                                        v-if="slotEditor.inputType === 4"
                                        type="button"
                                        class="scratch-hint__action"
                                        @click="adjustSlot(10)"
                                    >
                                        +10
                                    </button>
                                </div>
                            </template>
                            <span
                                v-else
                                class="scratch-popover__hint"
                            >
                                报告器输入暂不支持编辑
                            </span>
                            <div class="scratch-popover__actions">
                                <button
                                    type="button"
                                    class="scratch-hint__action"
                                    @click="slotEditor = null"
                                >
                                    关闭
                                </button>
                            </div>
                        </div>

                        <BlockCanvas
                            :elements="blockElements"
                            :selected-block-id="selectedBlockId"
                            :hat-block-ids="hatBlockIds"
                            @move-script="moveScript"
                            @insert-script="insertScript"
                            @select-block="selectBlock"
                            @select-slot="selectSlot"
                            @clear-selection="selectedBlock = null"
                        />
                    </div>
                </div>
                <div
                    v-if="activeTab === 'costume'"
                    class="scratch-asset-page"
                >
                    <aside class="scratch-asset-list">
                        <header>
                            <span>{{ isStage ? '背景' : '造型' }}</span>
                            <button
                                type="button"
                                class="scratch-round-button"
                                @click="openPicker(isStage ? 'backdrop' : 'costume')"
                            >
                                ＋
                            </button>
                        </header>
                        <div
                            v-for="(costume, index) in costumes"
                            :key="`${costume}-${index}`"
                            class="scratch-asset-row"
                        >
                            <button
                                type="button"
                                :class="['scratch-asset-item', {'scratch-asset-item--active': index === (selected?.currentCostume ?? 0)}]"
                                @click="selectCostume(index)"
                            >
                                <span>{{ index + 1 }}</span>
                                <span>{{ costume }}</span>
                            </button>
                            <button
                                type="button"
                                class="scratch-asset-duplicate"
                                title="复制造型"
                                @click="duplicateCostume(index)"
                            >
                                ⧉
                            </button>
                            <button
                                type="button"
                                class="scratch-asset-delete"
                                :disabled="costumes.length <= 1"
                                title="删除造型"
                                @click="deleteCostume(index)"
                            >
                                ×
                            </button>
                        </div>
                    </aside>
                    <div class="scratch-paint-editor">
                        <div class="scratch-paint-tools">
                            <button type="button" class="scratch-paint-tool" title="选择">◹</button>
                            <button type="button" :class="['scratch-paint-tool', {'scratch-paint-tool--active': paintTool === 'brush'}]" title="画笔" @click="openPaint('brush')">✎</button>
                            <button type="button" class="scratch-paint-tool" title="直线" @click="openPaint('brush')">╱</button>
                            <button type="button" :class="['scratch-paint-tool', {'scratch-paint-tool--active': paintTool === 'rect'}]" title="矩形" @click="openPaint('rect')">▭</button>
                            <button type="button" :class="['scratch-paint-tool', {'scratch-paint-tool--active': paintTool === 'ellipse'}]" title="椭圆" @click="openPaint('ellipse')">◯</button>
                            <button type="button" class="scratch-paint-tool" title="文字" @click="openPaint('brush')">T</button>
                            <button type="button" :class="['scratch-paint-tool', {'scratch-paint-tool--active': paintTool === 'eraser'}]" title="橡皮" @click="openPaint('eraser')">◧</button>
                            <button type="button" :class="['scratch-paint-tool', {'scratch-paint-tool--active': paintTool === 'fill'}]" title="填充" @click="openPaint('fill')">◆</button>
                        </div>
                        <div class="scratch-paint-canvas">
                            <div class="scratch-paint-checker">
                                <img
                                    v-if="costumePreview"
                                    :src="costumePreview"
                                    :alt="costumes[selected?.currentCostume ?? 0] ?? '造型'"
                                >
                            </div>
                            <button
                                type="button"
                                class="scratch-paint-open"
                                @click="openPaint()"
                            >
                                打开画板
                            </button>
                            <p>选择画板工具后在弹窗中编辑当前造型。</p>
                        </div>
                    </div>
                </div>

                <div
                    v-if="activeTab === 'sound'"
                    class="scratch-asset-page"
                >
                    <aside class="scratch-asset-list">
                        <header>
                            <span>声音</span>
                            <button
                                type="button"
                                class="scratch-round-button"
                                @click="openPicker('sound')"
                            >
                                ＋
                            </button>
                        </header>
                        <div
                            v-for="(sound, index) in soundItems"
                            :key="`${sound.name}-${index}`"
                            class="scratch-asset-row"
                        >
                            <button
                                type="button"
                                :class="['scratch-asset-item', {'scratch-asset-item--active': index === selectedSoundIndex}]"
                                @click="selectSound(index)"
                            >
                                <span>♪</span>
                                <span>{{ sound.name }}</span>
                            </button>
                            <button
                                type="button"
                                class="scratch-asset-duplicate"
                                title="复制声音"
                                @click="duplicateSound(index)"
                            >
                                ⧉
                            </button>
                            <button
                                type="button"
                                class="scratch-asset-delete"
                                title="删除声音"
                                @click="deleteSound(index)"
                            >
                                ×
                            </button>
                        </div>
                        <p
                            v-if="soundItems.length === 0"
                            class="scratch-asset-empty"
                        >
                            还没有声音
                        </p>
                    </aside>
                    <div class="scratch-sound-editor">
                        <div class="scratch-sound-toolbar">
                            <button type="button" disabled>撤销</button>
                            <button type="button" disabled>重做</button>
                            <span class="scratch-sound-divider" />
                            <button type="button" @click="duplicateSound(selectedSoundIndex)">复制</button>
                            <button type="button" @click="duplicateSound(selectedSoundIndex)">粘贴</button>
                            <span class="scratch-sound-divider" />
                            <button type="button" @click="soundPitch = Math.min(12, soundPitch + 1)">快</button>
                            <button type="button" @click="soundPitch = Math.max(-12, soundPitch - 1)">慢</button>
                            <button type="button" @click="soundVolume = Math.min(100, soundVolume + 10)">响</button>
                            <button type="button" @click="soundVolume = Math.max(0, soundVolume - 10)">轻</button>
                            <span class="scratch-sound-divider" />
                            <button
                                type="button"
                                :class="{'scratch-sound-tool--active': previewFade === 'in'}"
                                @click="previewSelectedSound('in')"
                            >
                                淡入
                            </button>
                            <button
                                type="button"
                                :class="{'scratch-sound-tool--active': previewFade === 'out'}"
                                @click="previewSelectedSound('out')"
                            >
                                淡出
                            </button>
                            <button type="button" disabled>反向</button>
                            <button type="button" disabled>机器人</button>
                        </div>
                        <div class="scratch-sound-name">
                            <strong>{{ soundItems[selectedSoundIndex]?.name ?? '声音' }}</strong>
                            <span>{{ previewedSound ? `已试听 ${previewedSound}` : '0:00 / 0:00' }}</span>
                        </div>
                        <div class="scratch-waveform">
                            <div class="scratch-waveform__bars">
                                <span
                                    v-for="(height, index) in waveform"
                                    :key="index"
                                    :style="{ height: `${height}%` }"
                                />
                            </div>
                            <div class="scratch-waveform__playhead" />
                        </div>
                        <div class="scratch-sound-bottom">
                            <button
                                v-if="soundItems[selectedSoundIndex]"
                                type="button"
                                class="scratch-sound-play"
                                @click="previewSelectedSound()"
                            >
                                ▶
                            </button>
                            <span>音量 {{ soundVolume }}</span>
                            <span class="scratch-sound-pitch">音高 {{ soundPitch > 0 ? '+' : '' }}{{ soundPitch }}</span>
                            <input
                                v-model.number="soundVolume"
                                type="range"
                                min="0"
                                max="100"
                            >
                        </div>
                    </div>
                </div>
            </section>

            <div
                v-if="spriteMenuIndex !== null"
                class="scratch-context-backdrop"
                @pointerdown="spriteMenuIndex = null"
            />
            <div
                v-if="spriteMenuIndex !== null"
                class="scratch-context-menu"
                :style="{left: `${spriteMenuPos.x}px`, top: `${spriteMenuPos.y}px`}"
                @click.stop
            >
                <button type="button" @click="duplicateSprite(spriteMenuIndex)">
                    复制角色
                </button>
                <button type="button" @click="deleteSprite(spriteMenuIndex)">
                    删除角色
                </button>
            </div>
            <section :class="['scratch-stage-column', {'scratch-stage-column--small': stageSmall}]">
                <div class="scratch-stage-header">
                    <div class="scratch-stage-header__left">
                        <button
                            type="button"
                            class="scratch-flag"
                            aria-label="绿旗"
                            @click="start"
                        >
                            <img
                                class="scratch-flag__icon"
                                :src="iconUrl('green-flag.svg')"
                                alt=""
                            >
                        </button>
                        <button
                            type="button"
                            class="scratch-stop"
                            aria-label="停止"
                            @click="stop"
                        >
                            <span class="scratch-stop__glyph" />
                        </button>
                    </div>
                    <div class="scratch-stage-header__right">
                        <button
                            type="button"
                            class="scratch-icon-button"
                            :aria-label="stageSmall ? '大舞台' : '小舞台'"
                            @click="stageSmall = !stageSmall"
                        >
                            <img
                                class="scratch-icon-button__icon"
                                :src="iconUrl(stageSmall ? 'large-stage.svg' : 'small-stage.svg')"
                                alt=""
                            >
                        </button>
                        <button
                            type="button"
                            class="scratch-icon-button"
                            aria-label="加速模式"
                            :aria-pressed="state.turbo"
                            @click="toggleTurbo"
                        >
                            <img
                                class="scratch-icon-button__icon"
                                :src="iconUrl('turbo.svg')"
                                alt=""
                            >
                        </button>
                        <button
                            v-if="selectedBlock !== null && canInsertSelected"
                            type="button"
                            class="scratch-icon-button"
                            title="插入到…"
                            @click="startInsert"
                        >
                            ↳
                        </button>
                        <button
                            v-if="selectedBlock !== null"
                            type="button"
                            class="scratch-icon-button"
                            title="拆出"
                            @click="detachSelected"
                        >
                            ⤴
                        </button>
                        <button
                            v-if="selectedBlock !== null"
                            type="button"
                            class="scratch-icon-button scratch-icon-button--danger"
                            title="删除"
                            @click="deleteSelected"
                        >
                            ✕
                        </button>
                        <button
                            type="button"
                            class="scratch-icon-button"
                            :aria-pressed="stageFullscreen"
                            aria-label="全屏舞台"
                            @click="toggleFullscreen"
                        >
                            <img
                                class="scratch-icon-button__icon"
                                :src="iconUrl('fullscreen.svg')"
                                alt=""
                            >
                        </button>
                    </div>
                </div>

                <div
                    :class="['scratch-stage', {'scratch-stage--fullscreen': stageFullscreen, 'scratch-stage--small': stageSmall}]"
                >
                    <canvas
                        ref="canvas"
                        @pointerdown="stagePointerDown"
                        @pointermove="stagePointerMove"
                        @pointerup="stagePointerUp"
                        @pointercancel="stagePointerUp"
                    />
                    <form
                        v-if="state.ask"
                        class="scratch-ask"
                        @submit.prevent="submitAnswer"
                    >
                        <p>{{ state.ask }}</p>
                        <div>
                            <input
                                ref="answerInput"
                                v-model="answerText"
                                autofocus
                                aria-label="回答"
                                @keydown.enter.prevent="submitAnswer"
                            >
                            <button type="button" @click="submitAnswer">确认</button>
                        </div>
                    </form>
                    <div class="scratch-monitors">
                        <div
                            v-for="monitor in visibleMonitors"
                            :key="monitor.id"
                            :class="['scratch-monitor', `scratch-monitor--${monitor.mode}`]"
                            :style="{left: monitor.left, top: monitor.top}"
                            @pointerdown="startMonitorDrag($event, monitor.id)"
                            @dblclick.stop="setMonitorMode(monitor.id, working.monitors?.find(item => item.id === monitor.id)?.mode === 'large' ? 'default' : 'large')"
                            @contextmenu.prevent.stop="monitorMenuId = monitor.id"
                        >
                            <span>
                                {{ monitor.name }}
                                <template v-if="monitor.mode === 'slider'">· {{ monitor.value }}</template>
                            </span>
                            <b v-if="monitor.mode !== 'slider'">{{ monitor.value }}</b>
                            <input
                                v-else
                                type="range"
                                :min="monitor.min"
                                :max="monitor.max"
                                :value="Number(monitor.value)"
                                @input="setMonitorValue(monitor.id, $event)"
                            >
                            <div
                                v-if="monitorMenuId === monitor.id"
                                class="scratch-monitor-menu"
                                @pointerdown.stop
                            >
                                <button type="button" @click="setMonitorMode(monitor.id, 'default')">默认</button>
                                <button type="button" @click="setMonitorMode(monitor.id, 'large')">大字</button>
                                <button type="button" @click="setMonitorMode(monitor.id, 'slider')">滑杆</button>
                                <button type="button" @click="hideMonitor(monitor.id)">隐藏</button>
                            </div>
                        </div>
                    </div>
                    <button
                        v-if="stageFullscreen"
                        type="button"
                        class="scratch-stage__exit"
                        @click="toggleFullscreen"
                    >
                        退出全屏
                    </button>
                </div>

                <aside class="scratch-sprite-pane">
                    <div
                        v-if="selected"
                        class="scratch-sprite-info"
                    >
                        <div class="scratch-sprite-info__row">
                            <label class="scratch-sprite-info__name">
                                <span>{{ isStage ? '舞台' : '角色' }}</span>
                                <input
                                    type="text"
                                    :value="selected.name ?? ''"
                                    maxlength="120"
                                    @change="rename"
                                >
                            </label>
                            <label
                                v-if="!isStage"
                                class="scratch-sprite-info__toggle"
                            >
                                <input
                                    type="checkbox"
                                    :checked="selected.visible !== false"
                                    @change="setVisible"
                                >
                                <span>显示</span>
                            </label>
                        </div>
                        <div
                            v-if="!isStage"
                            class="scratch-sprite-info__grid"
                        >
                            <label>
                                <span>X</span>
                                <input
                                    type="number"
                                    step="1"
                                    :value="selected.x ?? 0"
                                    @change="moveTo('x', $event)"
                                >
                            </label>
                            <label>
                                <span>Y</span>
                                <input
                                    type="number"
                                    step="1"
                                    :value="selected.y ?? 0"
                                    @change="moveTo('y', $event)"
                                >
                            </label>
                            <label>
                                <span>大小</span>
                                <input
                                    type="number"
                                    step="1"
                                    :value="selected.size ?? 100"
                                    @change="resizeTo"
                                >
                            </label>
                            <label>
                                <span>方向</span>
                                <input
                                    type="number"
                                    step="1"
                                    :value="selected.direction ?? 90"
                                    @change="turnTo"
                                >
                            </label>
                        </div>
                        <div class="scratch-sprite-info__row">
                            <label
                                v-if="!isStage"
                                class="scratch-sprite-info__pose"
                            >
                                <span>旋转</span>
                                <select
                                    :value="selected.rotationStyle ?? 'all around'"
                                    @change="setRotationStyle"
                                >
                                    <option value="all around">
                                        任意旋转
                                    </option>
                                    <option value="left-right">
                                        左右翻转
                                    </option>
                                    <option value="don't rotate">
                                        不旋转
                                    </option>
                                </select>
                            </label>
                            <label class="scratch-sprite-info__costume">
                                <span>{{ isStage ? '背景' : '造型' }}</span>
                                <select
                                    :value="String(selected.currentCostume ?? 0)"
                                    @change="switchCostume"
                                >
                                    <option
                                        v-for="(costume, index) in costumes"
                                        :key="`${costume}-${index}`"
                                        :value="String(index)"
                                    >
                                        {{ costume }}
                                    </option>
                                </select>
                            </label>
                        </div>
                    </div>

                    <div class="scratch-sprite-pane__head">
                        <span>{{ isStage ? '舞台' : '角色' }}</span>
                        <div class="scratch-sprite-pane__actions">
                            <button
                                type="button"
                                class="scratch-round-button"
                                title="添加角色"
                                @click="openPicker('sprite')"
                            >
                                ＋
                            </button>
                            <button
                                type="button"
                                class="scratch-round-button"
                                :title="isStage ? '添加背景' : '添加造型'"
                                @click="openPicker(isStage ? 'backdrop' : 'costume')"
                            >
                                {{ isStage ? '背景' : '造型' }}
                            </button>
                            <button
                                v-if="!isStage"
                                type="button"
                                class="scratch-round-button"
                                title="画板"
                                @click="openPaint()"
                            >
                                画
                            </button>
                        </div>
                    </div>

                    <ul class="scratch-sprite-grid">
                        <li
                            v-for="target in targets"
                            :key="target.key"
                        >
                            <button
                                type="button"
                                :class="['scratch-sprite-card', {'scratch-sprite-card--active': target.index === selectedIndex}]"
                                @click="selectSprite(target.index)"
                                @contextmenu.prevent.stop="openSpriteMenu($event, target.index)"
                            >
                                <span class="scratch-sprite-card__thumb">
                                    <img
                                        v-if="spriteThumbs[target.key]"
                                        :src="spriteThumbs[target.key]"
                                        :alt="target.name"
                                    >
                                    <span v-else>{{ target.name.slice(0, 1) }}</span>
                                </span>
                                <span class="scratch-sprite-card__name">
                                    {{ target.isStage ? '舞台' : target.name }}
                                </span>
                                <span
                                    v-if="!target.visible"
                                    class="scratch-sprite-card__hidden"
                                >
                                    隐藏
                                </span>
                            </button>
                        </li>
                    </ul>

                    <div class="scratch-add-wrap scratch-add-wrap--floating">
                        <button
                            type="button"
                            class="scratch-sprite-add"
                            title="添加角色"
                            :aria-expanded="spriteMenuOpen"
                            @click.stop="spriteMenuOpen = !spriteMenuOpen"
                        >
                            ＋
                        </button>
                        <div
                            v-if="spriteMenuOpen"
                            class="scratch-add-menu"
                            @click.stop
                        >
                            <button
                                type="button"
                                @click="spriteMenuOpen = false; openPicker('sprite')"
                            >
                                从素材库选择
                            </button>
                            <button
                                type="button"
                                @click="addBlankSprite"
                            >
                                绘制
                            </button>
                            <button
                                type="button"
                                @click="spriteUploadInput?.click()"
                            >
                                上传角色
                            </button>
                            <button
                                type="button"
                                @click="addRandomSprite"
                            >
                                随机
                            </button>
                        </div>
                        <input
                            ref="spriteUploadInput"
                            type="file"
                            accept=".svg,.png,.jpg,.jpeg,image/svg+xml,image/png,image/jpeg"
                            hidden
                            @change="uploadSprite"
                        >
                    </div>

                    <p
                        v-if="failure"
                        class="scratch-error"
                    >
                        {{ failure }}
                    </p>
                    <p
                        v-if="props.exportPath"
                        class="scratch-hint-text"
                    >
                        已导出：{{ props.exportPath }}
                    </p>
                    <p
                        v-if="props.hostError"
                        class="scratch-error"
                    >
                        {{ props.hostError }}
                    </p>
                    <p
                        v-if="state.error"
                        class="scratch-error"
                    >
                        {{ state.error }}
                    </p>
                    <p
                        v-if="state.audioError"
                        class="scratch-error"
                    >
                        {{ state.audioError }}
                    </p>
                </aside>
            </section>
        </div>

        <div
            v-if="picker !== null"
            class="picker"
            role="dialog"
            aria-modal="true"
            aria-label="选择素材"
        >
            <div class="picker__panel">
                <header class="picker__head">
                    <h2>
                        {{ picker === 'sprite' ? '添加角色' : picker === 'backdrop' ? '添加背景' : picker === 'sound' ? '添加声音' : '添加造型' }}
                    </h2>
                    <input
                        v-model="pickerQuery"
                        class="picker__search"
                        type="search"
                        placeholder="搜索名称"
                        aria-label="搜索素材"
                    >
                    <span class="picker__count">{{ pickerItems.length }} 项</span>
                    <button
                        type="button"
                        class="picker__close"
                        aria-label="关闭"
                        @click="picker = null"
                    >
                        ✕
                    </button>
                </header>
                <ul class="picker__grid">
                    <li
                        v-for="item in pickerItems"
                        :key="item.key"
                    >
                        <button
                            type="button"
                            class="picker__item"
                            @click="choose(item)"
                        >
                            <img
                                v-if="item.thumbnail"
                                :src="item.thumbnail"
                                :alt="item.name"
                                loading="lazy"
                            >
                            <span
                                v-else
                                class="picker__sound"
                                aria-hidden="true"
                            >♪</span>
                            <span>{{ item.name }}</span>
                        </button>
                    </li>
                </ul>
            </div>
        </div>
        <div
            v-if="paintOpen"
            class="paint-modal"
        >
            <div class="paint-modal__panel">
                <header class="paint-modal__head">
                    <h2>{{ paintEditing ? '编辑造型' : '画板' }}</h2>
                    <div class="paint-modal__tools">
                        <label class="paint-modal__field">
                            颜色
                            <input
                                v-model="paintColor"
                                type="color"
                            >
                        </label>
                        <label class="paint-modal__field">
                            粗细
                            <input
                                v-model.number="paintSize"
                                type="range"
                                min="1"
                                max="40"
                            >
                        </label>
                        <button
                            v-for="tool in ([
                                {id: 'brush', label: '画笔'},
                                {id: 'eraser', label: '橡皮'},
                                {id: 'rect', label: '矩形'},
                                {id: 'ellipse', label: '椭圆'},
                                {id: 'fill', label: '油漆桶'}
                            ] as const)"
                            :key="tool.id"
                            type="button"
                            :class="['slot-editor__button', {'slot-editor__button--active': paintTool === tool.id}]"
                            @click="paintTool = tool.id"
                        >
                            {{ tool.label }}
                        </button>
                        <button
                            type="button"
                            class="slot-editor__button"
                            @click="undoPaint"
                        >
                            撤销
                        </button>
                        <button
                            type="button"
                            class="slot-editor__button"
                            @click="paintClear"
                        >
                            清空
                        </button>
                        <button
                            type="button"
                            class="slot-editor__button"
                            @click="closePaint"
                        >
                            取消
                        </button>
                        <button
                            type="button"
                            class="slot-editor__button"
                            @click="savePaint"
                        >
                            保存为造型
                        </button>
                        <span class="paint-modal__status">{{ paintStatus }}</span>
                    </div>
                </header>
                <canvas
                    ref="paintCanvas"
                    width="480"
                    height="360"
                    class="paint-modal__canvas"
                    @pointerdown="paintDown"
                    @pointermove="paintMove"
                    @pointerup="paintUp"
                    @pointercancel="paintUp"
                />
            </div>
        </div>

        <!-- 教程库弹层与步骤卡（fixed 定位，Esc 逐层关闭） -->
        <TutorialsLibrary
            v-if="tutorialsOpen"
            @select="activateDeck"
            @close="closeTutorials"
        />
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
    </main>
</template>
