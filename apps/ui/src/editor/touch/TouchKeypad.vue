<template>
    <Teleport to="body">
        <div
            ref="rootEl"
            class="touch-keypad"
            :style="panelStyle"
            role="dialog"
            :aria-label="t('touch.keypad.title')"
            @keydown.esc="cancel"
        >
            <!-- 槽位实时回显：盖住被编辑槽位的白底小框，键盘显示草稿时同步更新 -->
            <div
                v-if="preview !== null"
                class="touch-keypad__preview"
                :style="previewStyle"
                aria-hidden="true"
            >
                {{ preview }}
            </div>
            <div class="touch-keypad__header">
                <span
                    class="touch-keypad__display"
                    :class="{'touch-keypad__display--empty': draft === ''}"
                    :aria-label="t('touch.keypad.display')"
                    aria-live="polite"
                >
                    {{ displayText }}
                </span>
                <button
                    type="button"
                    class="touch-keypad__close"
                    :aria-label="t('touch.keypad.close')"
                    @click="cancel"
                >
                    <svg class="touch-keypad__icon" viewBox="0 0 16 16" aria-hidden="true">
                        <line x1="4" y1="4" x2="12" y2="12" />
                        <line x1="12" y1="4" x2="4" y2="12" />
                    </svg>
                </button>
            </div>
            <div class="touch-keypad__grid">
                <button
                    v-for="(key, index) in KEYPAD_DIGIT_KEYS"
                    :key="key"
                    type="button"
                    class="touch-keypad__key"
                    :style="{gridArea: gridAreaOf(index)}"
                    :aria-label="keyAriaLabel(key)"
                    @click="pressKey(key)"
                >
                    {{ key === '-' ? '−' : key }}
                </button>
                <button
                    type="button"
                    class="touch-keypad__key touch-keypad__key--action"
                    :style="{gridArea: AREA_BACKSPACE}"
                    :aria-label="t('touch.keypad.backspace')"
                    @click="pressKey(KEY_BACKSPACE)"
                >
                    <svg class="touch-keypad__icon" viewBox="0 0 20 20" aria-hidden="true">
                        <path d="M7 4 L2 10 L7 16 H17 V4 Z" />
                        <line x1="10" y1="7.5" x2="14" y2="12.5" />
                        <line x1="14" y1="7.5" x2="10" y2="12.5" />
                    </svg>
                </button>
                <button
                    type="button"
                    class="touch-keypad__key touch-keypad__key--action"
                    :style="{gridArea: AREA_CLEAR}"
                    :aria-label="t('touch.keypad.clear')"
                    @click="pressKey(KEY_CLEAR)"
                >
                    <span class="touch-keypad__clear">C</span>
                </button>
                <button
                    type="button"
                    class="touch-keypad__key touch-keypad__key--action touch-keypad__key--confirm"
                    :style="{gridArea: AREA_CONFIRM}"
                    :aria-label="t('touch.keypad.confirm')"
                    @click="confirmDraft"
                >
                    <svg class="touch-keypad__icon" viewBox="0 0 20 20" aria-hidden="true">
                        <path d="M4 10.5 L8 14.5 L16 6" />
                    </svg>
                </button>
            </div>
        </div>
    </Teleport>
</template>

<script setup lang="ts">
import {computed, onBeforeMount, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

import {OVERLAY_PAD, coverAnchorRect, type AnchorRect} from '../fields/anchor';
import {
    KEYPAD_DIGIT_KEYS,
    applyKeypadEntry,
    initialKeypadDraft,
    isAnchorVisible,
    keypadCommitText,
    keypadPreviewText,
    placeKeypadNearAnchor,
    type KeypadDraftState,
    type KeypadKey,
    type KeypadMode
} from './keypad-model.ts';

// 翻译函数（键帽无障碍标签随语言切换）
const {t} = useI18n();

// 键帽边长的兜底像素值（与 --t-touch-float 同值，仅用于首帧定位估算）
const KEY_SIZE_PX = 48;
// 键区列间距（px，与样式的 0.375rem 同值）
const KEY_GAP_PX = 6;
// 面板内边距（px，与样式的 0.625rem 同值）
const PANEL_PADDING_PX = 10;
// 显示区高度（px，取 --t-touch-target 的 40px）
const DISPLAY_SIZE_PX = 40;
// 头部与键区之间的间距（px，--t-space-sm）
const HEADER_GAP_PX = 4;
// 面板宽度的首帧估算：3 列数字键 + 动作列 + 间距 + 内边距
const ESTIMATED_WIDTH = KEY_SIZE_PX * 3 + KEY_SIZE_PX + KEY_GAP_PX * 3 + PANEL_PADDING_PX * 2;
// 面板高度的首帧估算：内边距 + 显示行 + 间距 + 4 行键 + 行间距
const ESTIMATED_HEIGHT =
    PANEL_PADDING_PX * 2 + DISPLAY_SIZE_PX + HEADER_GAP_PX + KEY_SIZE_PX * 4 + KEY_GAP_PX * 3;
// 数字键区的列数
const GRID_COLUMNS = 3;
// 编辑键的网格位置（1 起算；确认键纵向占满第 3、4 行）
const AREA_BACKSPACE = '1 / 4';
const AREA_CLEAR = '2 / 4';
const AREA_CONFIRM = '3 / 4 / span 2 / 4';
// 编辑键常量（避免模板里写魔法字符串）
const KEY_BACKSPACE: KeypadKey = 'backspace';
const KEY_CLEAR: KeypadKey = 'clear';
// Esc 键名常量（KeyboardEvent.key；桌面环境下也允许取消）
const KEY_ESCAPE = 'Escape';

// 根元素：判定「点键盘外部」用
const rootEl = ref<HTMLElement | null>(null);
// 视口尺寸（窗口缩放时更新，定位与钳制依赖它）
const viewport = ref({width: 0, height: 0});
// 实测面板尺寸（挂载后覆盖首帧估算，避免字体/边框误差导致贴边）
const measuredSize = ref<{width: number; height: number} | null>(null);

const props = withDefaults(
    defineProps<{
        /**
         * 字段当前值（打开键盘时的初始草稿）。
         */
        value: string;
        /**
         * 槽位的视口矩形。
         */
        anchor: AnchorRect;
        /**
         * 键盘模式：普通数字 / 角度（提交时归一）。
         */
        mode?: KeypadMode;
        /**
         * 数字模式允许的最小值。
         */
        min?: number;
        /**
         * 数字模式的精度步长。
         */
        precision?: number;
    }>(),
    {
        mode: 'number'
    }
);

const emit = defineEmits<{
    /**
     * 提交数值（文本形式，已按模式约束/归一）。
     */
    (e: 'commit', value: string): void;
    /**
     * 取消编辑（恢复原值）。
     */
    (e: 'cancel'): void;
}>();

// 编辑状态：草稿 = 字段当前值，首次按数字/小数点整段替换（文本编辑器「全选」语义）
const entry = ref<KeypadDraftState>({
    draft: initialKeypadDraft(props.value),
    replaceNext: true
});
// 定位用锚点：首帧取槽位矩形，滚动后由 DOM 实测覆盖
const effectiveAnchor = ref<AnchorRect>({...props.anchor});

// 当前草稿（显示区与预览共用的只读视图）
const draft = computed(() => entry.value.draft);

// 显示区文本：空草稿显示底数 0（计算器习惯），回显仍以草稿为准
const displayText = computed(() => (draft.value === '' ? '0' : draft.value));

// 槽位实时预览：草稿合法时显示按模式规范化后的值，否则槽位保持原样
const preview = computed(() => keypadPreviewText(draft.value, props.mode));

// 面板尺寸：首帧用估算，挂载后换成实测值
const panelSize = computed(
    () => measuredSize.value ?? {width: ESTIMATED_WIDTH, height: ESTIMATED_HEIGHT}
);

// 面板位置：锚点下方优先、空间不足翻上方，整体钳制在视口内
const panelStyle = computed(() => {
    const placement = placeKeypadNearAnchor(
        effectiveAnchor.value,
        panelSize.value.width,
        panelSize.value.height,
        viewport.value.width,
        viewport.value.height
    );
    return {
        left: `${placement.left}px`,
        top: `${placement.top}px`
    };
});

// 槽位预览框位置：覆盖在槽位上（超出视口时由 coverAnchorRect 钳制）
const previewStyle = computed(() => {
    const cover = coverAnchorRect(
        effectiveAnchor.value,
        OVERLAY_PAD,
        OVERLAY_PAD,
        0,
        viewport.value.width,
        viewport.value.height
    );
    return {
        left: `${cover.left}px`,
        top: `${cover.top}px`,
        width: `${cover.width}px`,
        height: `${cover.height}px`
    };
});

/**
 * 读取当前视口尺寸（无 window 的测试环境给出 0，定位由纯函数兜底）。
 *
 * @returns 视口宽高。
 */
function readViewport(): {width: number; height: number} {
    if (typeof window === 'undefined') {
        return {width: 0, height: 0};
    }
    return {width: window.innerWidth, height: window.innerHeight};
}

/**
 * 数字键在 4 列网格里的位置（前三列按 3×4 排布，第 4 列留给编辑键）。
 *
 * @param index - 数字键在 KEYPAD_DIGIT_KEYS 中的下标。
 * @returns CSS grid-area 值。
 */
function gridAreaOf(index: number): string {
    const row = Math.floor(index / GRID_COLUMNS) + 1;
    const column = (index % GRID_COLUMNS) + 1;
    return `${row} / ${column}`;
}

/**
 * 键帽的无障碍标签：数字键直接用字符，小数点/负号走 i18n。
 *
 * @param key - 数字键区的键。
 * @returns 读屏文本。
 */
function keyAriaLabel(key: KeypadKey): string {
    if (key === '.') {
        return t('touch.keypad.decimal');
    }
    if (key === '-') {
        return t('touch.keypad.minus');
    }
    return key;
}

/**
 * 按下一个键：纯函数演算草稿（首次数字键整段替换），槽位预览随之更新。
 *
 * @param key - 被按下的键。
 */
function pressKey(key: KeypadKey): void {
    entry.value = applyKeypadEntry(entry.value, key);
}

/**
 * 确认草稿：合法则走与文本编辑器相同的 commit 事件，非法/空草稿回退取消。
 */
function confirmDraft(): void {
    const text = keypadCommitText(draft.value, props.mode, props.min, props.precision);
    if (text === null) {
        emit('cancel');
        return;
    }
    emit('commit', text);
}

/**
 * 取消编辑（关闭键/点键盘外部/Esc）：恢复原值。
 */
function cancel(): void {
    emit('cancel');
}

/**
 * 面板尺寸实测：字体、边框与内边距都算进定位，避免贴边偏移。
 */
function measurePanel(): void {
    const el = rootEl.value;
    if (el === null) {
        return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
        measuredSize.value = {width: rect.width, height: rect.height};
    }
}

/**
 * 视口变化时刷新尺寸并重新实测面板。
 */
function handleWindowResize(): void {
    viewport.value = readViewport();
    measurePanel();
}

/**
 * 全局指针按下：点键盘外部 = 取消并恢复原值。
 *
 * @param event - 指针事件。
 */
function handleDocumentPointerDown(event: PointerEvent): void {
    const root = rootEl.value;
    if (root === null || (event.target instanceof Node && root.contains(event.target))) {
        return;
    }
    cancel();
}

/**
 * 键盘处理：Esc 取消（触屏设备外接键盘/桌面调试时与文本编辑器一致）。
 *
 * @param event - 键盘事件。
 */
function handleDocumentKeydown(event: KeyboardEvent): void {
    if (event.key === KEY_ESCAPE) {
        event.preventDefault();
        cancel();
    }
}

/**
 * 打开前确保槽位可见：键盘会盖住槽位（或槽位被视口裁掉）时，先把槽位 滚到视口中间，再用实测矩形重新定位；滚动由工作区自己的滚动容器承担。
 */
function ensureAnchorVisible(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
        return;
    }
    const anchor = props.anchor;
    const placement = placeKeypadNearAnchor(
        anchor,
        ESTIMATED_WIDTH,
        ESTIMATED_HEIGHT,
        window.innerWidth,
        window.innerHeight
    );
    if (
        !placement.overlapsAnchor &&
        isAnchorVisible(anchor, window.innerWidth, window.innerHeight)
    ) {
        return;
    }
    const target = document.elementFromPoint(
        anchor.left + anchor.width / 2,
        anchor.top + anchor.height / 2
    );
    if (target === null) {
        return;
    }
    target.scrollIntoView({block: 'center', inline: 'nearest'});
    const rect = target.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
        effectiveAnchor.value = {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height
        };
    }
}

onBeforeMount(() => {
    viewport.value = readViewport();
    // 首帧渲染前完成滚动与锚点修正，键盘一出现就落在正确位置。
    ensureAnchorVisible();
});

onMounted(() => {
    measurePanel();
    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
    document.addEventListener('keydown', handleDocumentKeydown);
    window.addEventListener('resize', handleWindowResize);
});

onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
    document.removeEventListener('keydown', handleDocumentKeydown);
    window.removeEventListener('resize', handleWindowResize);
});
</script>

<style lang="scss" scoped>
/* 参数软键盘面板：白底大圆角 + 卡片投影，与悬浮撤销按钮/缩放控件同一语言 */
.touch-keypad {
    position: fixed;
    z-index: var(--t-z-popover);
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
    padding: 0.625rem;
    font-family: var(--t-font-family);
    background: var(--t-ui-white);
    border-radius: var(--t-radius-lg);
    box-shadow: var(--t-shadow-popover);
    touch-action: manipulation;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
}

/* 槽位实时回显：与被编辑槽位同位置的白底小框（pointer-events 穿透，
   点它等同点画布，按「点外部」取消） */
.touch-keypad__preview {
    position: fixed;
    z-index: var(--t-z-dropdown);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--t-font-size-sm);
    font-weight: 500;
    color: var(--t-text-primary);
    background: var(--t-ui-white);
    border-radius: var(--t-radius);
    box-shadow: var(--t-shadow-card);
    pointer-events: none;
}

.touch-keypad__header {
    display: flex;
    align-items: center;
    gap: var(--t-space-sm);
}

/* 显示区：右对齐的草稿回显，空草稿用次级文字色显示 0 */
.touch-keypad__display {
    flex: 1;
    min-width: 0;
    height: var(--t-touch-target);
    overflow: hidden;
    font-size: var(--t-font-size-xl);
    font-weight: 500;
    line-height: var(--t-touch-target);
    color: var(--t-text-primary);
    text-align: right;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.touch-keypad__display--empty {
    color: var(--t-text-secondary);
}

.touch-keypad__close,
.touch-keypad__key {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--t-text-primary);
    background: var(--t-ui-secondary);
    border: 0;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;

    &:active {
        background: var(--t-ui-tertiary);
    }
}

.touch-keypad__close {
    width: var(--t-touch-float);
    height: var(--t-touch-float);
    flex: none;
    background: transparent;
    border-radius: 50%;
}

.touch-keypad__grid {
    display: grid;
    grid-template-columns: repeat(3, var(--t-touch-float)) minmax(var(--t-touch-float), 1fr);
    grid-auto-rows: var(--t-touch-float);
    gap: 0.375rem;
}

.touch-keypad__key {
    min-width: var(--t-touch-float);
    min-height: var(--t-touch-float);
    font-family: var(--t-font-family);
    font-size: var(--t-font-size-xl);
    font-weight: 500;
    border-radius: var(--t-radius-lg);
    box-shadow: var(--t-shadow-card);
}

.touch-keypad__key--action {
    background: var(--t-ui-tertiary);
}

.touch-keypad__key--confirm {
    background: var(--t-motion-primary);
    color: var(--t-ui-white);

    &:active {
        background: var(--t-motion-tertiary);
    }
}

.touch-keypad__icon {
    width: 1.5rem;
    height: 1.5rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
}

.touch-keypad__clear {
    font-size: var(--t-font-size-lg);
    font-weight: 600;
}
</style>
