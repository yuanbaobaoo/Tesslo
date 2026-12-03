<template>
    <Teleport to="body">
        <div ref="rootEl" class="field-angle" :style="panelStyle">
            <svg
                ref="dialEl"
                class="field-angle__dial"
                :width="DIAL_SIZE"
                :height="DIAL_SIZE"
                viewBox="0 0 120 120"
                @pointerdown="handleDialPointerDown"
                @pointermove="handleDialPointerMove"
                @pointerup="endDialDrag"
                @pointercancel="endDialDrag"
            >
                <!-- 量角圆：填充比面板深一档，描边再深一档（master secondary/tertiary） -->
                <circle
                    class="field-angle__circle"
                    cx="60"
                    cy="60"
                    :r="DIAL_RADIUS"
                    :fill="palette.fill"
                    :stroke="palette.border"
                />
                <!-- 扇形量角器：从 0° 扫到当前角度 -->
                <path class="field-angle__gauge" :d="gaugePath" />
                <!-- 15° 刻度线 -->
                <line
                    v-for="mark in dialMarks"
                    :key="`mark-${mark}`"
                    class="field-angle__mark"
                    :x1="60 + DIAL_RADIUS - 13"
                    y1="60"
                    :x2="60 + DIAL_RADIUS - 7"
                    y2="60"
                    :transform="`rotate(${mark} 60 60)`"
                />
                <!-- 0° 方向的固定竖线 -->
                <line class="field-angle__line" x1="60" y1="60" :x2="60" :y2="60 - DIAL_RADIUS" />
                <!-- 当前角度的连线与手柄 -->
                <line
                    class="field-angle__line"
                    x1="60"
                    y1="60"
                    :x2="handlePoint.x"
                    :y2="handlePoint.y"
                />
                <g :transform="`translate(${handlePoint.x} ${handlePoint.y})`">
                    <circle class="field-angle__handle" cx="0" cy="0" r="10" />
                    <image
                        class="field-angle__arrow"
                        :href="ARROW_ICON_URL"
                        x="-5"
                        y="-5"
                        width="10"
                        height="10"
                        :transform="`rotate(${arrowRotation})`"
                    />
                </g>
                <!-- 圆心点 -->
                <circle class="field-angle__center" cx="60" cy="60" r="2" />
            </svg>
            <input
                v-if="!touch"
                ref="inputEl"
                v-model="draft"
                class="field-angle__input"
                :class="{'field-angle__input--invalid': invalid}"
                type="text"
                inputmode="decimal"
                spellcheck="false"
                @keydown="handleKeydown"
            />
            <!-- 触屏分支：不渲染输入框（避免系统软键盘），数值只读回显 + 键盘切换 -->
            <div v-else class="field-angle__touch-row">
                <span class="field-angle__readout">{{ draft }}</span>
                <button
                    type="button"
                    class="field-angle__keypad-btn"
                    :aria-label="t('touch.keypad.angleKeyboard')"
                    @click="openKeypad"
                >
                    123
                </button>
            </div>
        </div>
    </Teleport>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import {useI18n} from '@/i18n';

import {placePanelNearAnchor, type AnchorRect} from './anchor';
import {parseAngleText, snapDialAngle} from './angle-model';
import {
    ANGLE_HALF,
    ANGLE_RADIUS,
    angleArrowRotation,
    angleFromPointer,
    angleGaugePath,
    angleHandlePoint,
    fieldPalette,
    normalizeAngle
} from './field-model';

// 翻译函数（触屏分支的键盘按钮无障碍标签随语言切换）
const {t} = useI18n();

// 拨盘 SVG 边长（px，master HALF × 2 = 120）
const DIAL_SIZE = ANGLE_HALF * 2;
// 拨盘量角圆半径（px）
const DIAL_RADIUS = ANGLE_RADIUS;
// 面板宽度（px）：拨盘 120 + 左右内边距 4×2
const PANEL_WIDTH = DIAL_SIZE + 8;
// 面板高度（px）：拨盘 120 + 输入框 26 + 行间距 4 + 内边距 4×2
const PANEL_HEIGHT = DIAL_SIZE + 26 + 4 + 8;
// 触屏分支多出的一行高度（px）：48px 键盘按钮 + 行间距 4
const TOUCH_ROW_HEIGHT = 48 + 4;
// 角度手柄箭头图标（从 master media/arrow.svg 提取）
const ARROW_ICON_URL = new URL('icons/field-angle-arrow.svg', document.baseURI).href;
// Enter 键名常量（KeyboardEvent.key）
const KEY_ENTER = 'Enter';
// Esc 键名常量（KeyboardEvent.key）
const KEY_ESCAPE = 'Escape';

// 根元素：判定「点击外部」用
const rootEl = ref<HTMLElement | null>(null);
// 拨盘 SVG：指针拖动时换算角度用
const dialEl = ref<SVGSVGElement | null>(null);
// 输入框：打开时聚焦并全选
const inputEl = ref<HTMLInputElement | null>(null);
// 草稿非法标记：非法输入红底并保持打开
const invalid = ref(false);
// 拨盘拖动状态（null = 未在拖动）
const dragging = ref(false);

const props = defineProps<{
    /**
     * 当前角度文本。
     */
    value: string;
    /**
     * 槽位的视口矩形。
     */
    anchor: AnchorRect;
    /**
     * 面板底色（积木主色）；缺省读主题令牌 --t-block-motion。
     */
    accent?: string;
    /**
     * 触屏模式：不渲染输入框、不聚焦，数值改为只读回显并给键盘切换按钮。
     */
    touch?: boolean;
}>();

const emit = defineEmits<{
    /**
     * 提交角度（文本形式，已归一化）。
     */
    (e: 'commit', value: string): void;
    /**
     * 取消编辑（恢复旧值）。
     */
    (e: 'cancel'): void;
    /**
     * 拖动过程中的实时角度（文本形式），供父级预览。
     */
    (e: 'live-change', value: string): void;
    /**
     * 触屏分支请求切换到数字软键盘，携带当前草稿。
     */
    (e: 'open-keypad', value: string): void;
}>();

// 编辑中的草稿文本
const draft = ref(props.value);

// 面板配色：底色 = 积木色，量角圆按 secondary/tertiary 关系派生
const palette = computed(() => fieldPalette(props.accent, FIELD_ACCENT_TOKEN));

// 草稿对应的当前角度（草稿非法时按 0 绘制）
const currentAngle = computed(() => {
    const parsed = parseAngleText(draft.value);
    return parsed === null ? 0 : parsed;
});

// 拨盘手柄端点与箭头旋转角、扇形 path、15° 刻度序列
const handlePoint = computed(() => angleHandlePoint(currentAngle.value));
const arrowRotation = computed(() => angleArrowRotation(currentAngle.value));
const gaugePath = computed(() => angleGaugePath(currentAngle.value));
const dialMarks = computed(() => {
    const marks: number[] = [];
    for (let angle = 0; angle < 360; angle += 15) {
        marks.push(angle);
    }
    return marks;
});

// 面板摆放：优先锚点下方，空间不足翻到上方，水平居中夹取；
// 触屏分支多一行键盘按钮，高度相应增加。
const panelStyle = computed(() => {
    const height = props.touch ? PANEL_HEIGHT + TOUCH_ROW_HEIGHT : PANEL_HEIGHT;
    const placement = placePanelNearAnchor(
        props.anchor,
        PANEL_WIDTH,
        height,
        window.innerWidth,
        window.innerHeight
    );
    const style: Record<string, string> = {
        left: `${placement.left}px`,
        top: `${placement.top}px`
    };
    if (props.accent !== undefined) {
        style.background = palette.value.bg;
        style.borderColor = palette.value.border;
    }
    return style;
});

watch(draft, () => {
    // 用户重新输入后清掉上一轮的非法红底。
    invalid.value = false;
});

/**
 * 把草稿按 master doClassValidation_ 口径归一化成合法角度文本； 草稿不是数字时返回 null。
 *
 * @returns 归一化后的角度文本；非法时 null。
 */
function normalizedDraft(): string | null {
    const normalized = parseAngleText(draft.value);
    return normalized === null ? null : String(normalized);
}

/**
 * 提交草稿：非法输入红底并保持打开（master：校验失败不关编辑器）。
 */
function commitDraft(): void {
    const normalized = normalizedDraft();
    if (normalized === null) {
        invalid.value = true;
        return;
    }
    invalid.value = false;
    emit('commit', normalized);
}

/**
 * 触屏分支：把当前草稿交给数字软键盘继续输入。
 */
function openKeypad(): void {
    emit('open-keypad', draft.value);
}

/**
 * 键盘处理：Enter 提交、Esc 取消。
 *
 * @param event - 键盘事件。
 */
function handleKeydown(event: KeyboardEvent): void {
    if (event.key === KEY_ENTER) {
        event.preventDefault();
        commitDraft();
    } else if (event.key === KEY_ESCAPE) {
        event.preventDefault();
        emit('cancel');
    }
}

/**
 * 按下拨盘：开始拖动，指针捕获到 SVG 上。
 *
 * @param event - 指针事件。
 */
function handleDialPointerDown(event: PointerEvent): void {
    dragging.value = true;
    const target = event.currentTarget;
    if (target instanceof Element) {
        try {
            target.setPointerCapture(event.pointerId);
        } catch {
            // 指针已释放或非活动指针（合成事件）时捕获会抛错；丢失捕获只影响
            // 拖出面板的连续性，不影响本次提交，不能让它冒泡成全局错误。
        }
    }
    event.preventDefault();
    // 按下即按指针位置定角度（master 绑定在手柄上，这里放宽到整个拨盘更好命中）。
    applyPointerAngle(event);
}

/**
 * 拖动中：指针相对拨盘中心的角度按 15° 吸附，实时回报 live-change。
 *
 * @param event - 指针事件。
 */
function handleDialPointerMove(event: PointerEvent): void {
    if (!dragging.value) {
        return;
    }
    event.preventDefault();
    applyPointerAngle(event);
}

/**
 * 由指针事件换算角度并更新草稿（吸附 + 归一化）。
 *
 * @param event - 指针事件。
 */
function applyPointerAngle(event: PointerEvent): void {
    const dial = dialEl.value;
    if (dial === null) {
        return;
    }
    const bounds = dial.getBoundingClientRect();
    const pointer = angleFromPointer(
        event.clientX - bounds.left - ANGLE_HALF,
        event.clientY - bounds.top - ANGLE_HALF
    );
    if (pointer === null) {
        return;
    }
    draft.value = String(snapDialAngle(pointer));
    emit('live-change', draft.value);
}

/**
 * 松手结束拖动：提交最终角度。
 */
function endDialDrag(): void {
    if (!dragging.value) {
        return;
    }
    dragging.value = false;
    commitDraft();
}

/**
 * 全局指针按下：点击面板外部 = 草稿合法则提交，非法则回退关闭。
 *
 * @param event - 指针事件。
 */
function handleDocumentPointerDown(event: PointerEvent): void {
    const root = rootEl.value;
    if (root === null || (event.target instanceof Node && root.contains(event.target))) {
        return;
    }
    const normalized = normalizedDraft();
    if (normalized === null) {
        emit('cancel');
        return;
    }
    emit('commit', normalized);
}

onMounted(() => {
    // 触屏分支没有输入框：不聚焦任何元素，避免系统软键盘弹出。
    if (!props.touch) {
        inputEl.value?.focus();
        inputEl.value?.select();
    }
    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
});

onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
});

// 面板底色缺省时读取的令牌名
const FIELD_ACCENT_TOKEN = '--t-block-motion';
</script>

<style lang="scss" scoped>
/* 拨盘面板：底色 = 积木色（缺省令牌），圆角 + 投影对齐 DropDownDiv */
.field-angle {
    position: fixed;
    z-index: var(--t-z-popover);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--t-space-sm);
    padding: var(--t-space-sm);
    background: var(--t-motion-primary);
    border: 1px solid var(--t-motion-tertiary);
    border-radius: var(--t-radius);
    box-shadow: var(--t-shadow-popover);
}

.field-angle__dial {
    touch-action: none;
    cursor: pointer;
}

/* 拨盘元素配色：白系叠加（master --colour-text 在彩色积木上即白色） */
.field-angle__gauge {
    fill: var(--t-field-angle-gauge);
}

.field-angle__mark {
    stroke: var(--t-field-angle-mark);
    stroke-width: 1;
}

.field-angle__line {
    stroke: var(--t-ui-white);
    stroke-width: 1;
    stroke-linecap: round;
    pointer-events: none;
}

.field-angle__handle {
    fill: var(--t-ui-white);
    stroke: var(--t-field-angle-handle-ring);
    stroke-width: 5;
    cursor: pointer;
}

.field-angle__arrow {
    pointer-events: none;
}

.field-angle__center {
    fill: var(--t-ui-white);
}

.field-angle__input {
    width: 96px;
    height: 26px;
    font-family: var(--t-font-family);
    font-size: var(--t-font-size-sm);
    font-weight: 500;
    color: var(--t-text-primary);
    text-align: center;
    background: var(--t-ui-white);
    border: none;
    border-radius: var(--t-radius);
    outline: none;

    /* 非法草稿红底（Blockly .blocklyInvalidInput） */
    &--invalid {
        background: var(--t-field-invalid);
    }
}

/* 触屏分支：只读角度 + 48px 键盘切换按钮（不渲染输入框，系统键盘不会弹） */
.field-angle__touch-row {
    display: flex;
    align-items: center;
    gap: var(--t-space-sm);
    width: 100%;
}

.field-angle__readout {
    flex: 1;
    min-width: 0;
    height: var(--t-touch-target);
    overflow: hidden;
    font-size: var(--t-font-size-lg);
    font-weight: 500;
    line-height: var(--t-touch-target);
    color: var(--t-ui-white);
    text-align: center;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.field-angle__keypad-btn {
    width: var(--t-touch-float);
    height: var(--t-touch-float);
    flex: none;
    padding: 0;
    font-family: var(--t-font-family);
    font-size: var(--t-font-size-md);
    font-weight: 600;
    color: var(--t-text-primary);
    background: var(--t-ui-white);
    border: 0;
    border-radius: var(--t-radius-lg);
    cursor: pointer;
    touch-action: manipulation;
}
</style>
