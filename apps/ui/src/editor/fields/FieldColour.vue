<template>
    <Teleport to="body">
        <div
            ref="rootEl"
            class="field-colour"
            :class="{'field-colour--touch': touch}"
            :style="panelStyle"
            @keydown="handleKeydown"
        >
            <!-- 触屏：槽位颜色实时回显（盖在颜色槽上，指针穿透） -->
            <div
                v-if="touch"
                class="field-colour__preview"
                :style="previewStyle"
                aria-hidden="true"
            ></div>
            <div v-for="row in CHANNEL_ROWS" :key="row.channel" class="field-colour__row">
                <span class="field-colour__label">
                    {{ row.label }}
                    <span class="field-colour__readout">{{ row.readout() }}</span>
                </span>
                <!-- 触屏：自绘滑杆（无 input，不聚焦；40px 把手 + touch-action: none） -->
                <div
                    v-if="touch"
                    class="field-colour__track"
                    role="slider"
                    :aria-label="row.label"
                    :aria-valuemin="row.min"
                    :aria-valuemax="row.max"
                    :aria-valuenow="row.current()"
                    :style="{background: row.gradient(), '--field-colour-ratio': row.ratio()}"
                    @pointerdown="event => beginTouchSlide(row.channel, event)"
                    @pointermove="event => moveTouchSlide(event)"
                    @pointerup="endTouchSlide"
                    @pointercancel="endTouchSlide"
                >
                    <span class="field-colour__thumb"></span>
                </div>
                <input
                    v-else
                    class="field-colour__slider"
                    type="range"
                    :min="row.min"
                    :max="row.max"
                    :step="row.step"
                    :aria-label="row.label"
                    :value="row.current()"
                    :style="{background: row.gradient()}"
                    @input="event => applyChannel(row.channel, event)"
                />
            </div>
            <!-- 触屏：常用颜色色块（直接点选，≥40px，无需任何文字输入） -->
            <div
                v-if="touch"
                class="field-colour__swatches"
                role="group"
                :aria-label="t('touch.colour.swatches')"
            >
                <button
                    v-for="swatch in TOUCH_COLOUR_SWATCHES"
                    :key="swatch"
                    type="button"
                    class="field-colour__swatch"
                    :style="{background: swatchCss(swatch)}"
                    :aria-label="swatchCss(swatch)"
                    @click="applySwatch(swatch)"
                ></button>
            </div>
            <div class="field-colour__footer">
                <button
                    type="button"
                    class="field-colour__eyedropper"
                    :aria-label="t('editor.field.pickColour')"
                    @click="emit('eyedropper')"
                >
                    <img class="field-colour__eyedropper-icon" :src="EYEDROPPER_ICON_URL" alt="" />
                </button>
            </div>
        </div>
    </Teleport>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

import {coverAnchorRect, placePanelNearAnchor, type AnchorRect} from './anchor';
import {
    TOUCH_COLOUR_SWATCHES,
    colourGradientStops,
    colourReadoutPercent,
    hexToHsv,
    hsvToHex
} from './field-model';

// 翻译函数（滑杆标签随语言切换）
const {t} = useI18n();

// Enter 键名常量（KeyboardEvent.key）
const KEY_ENTER = 'Enter';
// Esc 键名常量（KeyboardEvent.key）
const KEY_ESCAPE = 'Escape';
// 吸管图标（从 master media/eyedropper.svg 提取）
const EYEDROPPER_ICON_URL = new URL('icons/eyedropper.svg', document.baseURI).href;
// 面板底色缺省时读取的令牌名
const FIELD_ACCENT_TOKEN = '--t-block-motion';

/**
 * 取色器的三个通道。
 */
type ColourChannel = 'hue' | 'saturation' | 'brightness';

// 根元素：判定「点击外部」用
const rootEl = ref<HTMLElement | null>(null);
// 色相（度，0–360）
const hue = ref(0);
// 饱和度（0–1）
const saturation = ref(0);
// 明度（0–1）
const brightness = ref(0);
// 触屏滑杆的拖动状态（null = 未在拖动）；只记通道，位置按事件元素的实时矩形换算
const touchSlide = ref<ColourChannel | null>(null);

const props = defineProps<{
    /**
     * 当前颜色（#rrggbb 或 #abc）。
     */
    value: string;
    /**
     * 槽位的视口矩形。
     */
    anchor: AnchorRect;
    /**
     * 面板底色（未使用，取色器恒为白面板；保留以统一五个组件的契约）。
     */
    accent?: string;
    /**
     * 触屏模式：自绘大把手滑杆 + 常用色块，不渲染任何输入框。
     */
    touch?: boolean;
}>();

const emit = defineEmits<{
    /**
     * 提交颜色（小写 #rrggbb）。
     */
    (e: 'commit', hex: string): void;
    /**
     * 取消编辑（恢复旧值）。
     */
    (e: 'cancel'): void;
    /**
     * 滑杆拖动过程中的实时颜色（小写 #rrggbb），供父级预览。
     */
    (e: 'live-change', hex: string): void;
    /**
     * 点击吸管：只上报事件，像素取色由接线方实现。
     */
    (e: 'eyedropper'): void;
}>();

// 当前 HSV 快照（滑杆渐变与读数共用）
const currentHsv = computed(() => ({h: hue.value, s: saturation.value, v: brightness.value}));

// 当前的规范 hex（实时预览与提交共用）
const currentHex = computed(() => hsvToHex(currentHsv.value));

// 面板摆放：优先锚点下方，空间不足翻到上方；触屏面板更宽更高（大把手 + 色块）
const panelStyle = computed(() => {
    const placement = placePanelNearAnchor(
        props.anchor,
        props.touch === true ? TOUCH_PANEL_WIDTH : PANEL_WIDTH,
        props.touch === true ? TOUCH_PANEL_HEIGHT : PANEL_HEIGHT,
        window.innerWidth,
        window.innerHeight
    );
    return {
        left: `${placement.left}px`,
        top: `${placement.top}px`
    };
});

// 触屏槽位回显：把槽位矩形整个盖成当前颜色，拖动滑杆即时变化
const previewStyle = computed(() => {
    const cover = coverAnchorRect(props.anchor, 0, 0, 0, window.innerWidth, window.innerHeight);
    return {
        left: `${cover.left}px`,
        top: `${cover.top}px`,
        width: `${cover.width}px`,
        height: `${cover.height}px`,
        background: currentHex.value
    };
});

/**
 * 三个滑杆行的描述（模板循环渲染用）。
 */
const CHANNEL_ROWS = computed(() => [
    {
        channel: 'hue' as const,
        label: t('editor.field.hue'),
        min: 0,
        max: 360,
        step: 1,
        current: (): number => Math.round(hue.value),
        ratio: (): string => String(hue.value / 360),
        gradient: (): string => gradientOf('hue'),
        readout: (): number => colourReadoutPercent(hue.value, 360)
    },
    {
        channel: 'saturation' as const,
        label: t('editor.field.saturation'),
        min: 0,
        max: 100,
        step: 0.1,
        current: (): number => Math.round(saturation.value * 1000) / 10,
        ratio: (): string => String(saturation.value),
        gradient: (): string => gradientOf('saturation'),
        readout: (): number => colourReadoutPercent(saturation.value, 1)
    },
    {
        channel: 'brightness' as const,
        label: t('editor.field.brightness'),
        min: 0,
        max: 100,
        step: 0.1,
        current: (): number => Math.round(brightness.value * 1000) / 10,
        ratio: (): string => String(brightness.value),
        gradient: (): string => gradientOf('brightness'),
        readout: (): number => colourReadoutPercent(brightness.value, 1)
    }
]);

/**
 * 生成某通道滑杆的渐变背景（master createColourStops_ + setGradient_）。
 *
 * @param channel - 通道名。
 * @returns CSS linear-gradient 文本。
 */
function gradientOf(channel: ColourChannel): string {
    const stops = colourGradientStops(channel, currentHsv.value).join(',');
    return `linear-gradient(to right, ${stops})`;
}

/**
 * 应用滑杆输入：更新对应通道并实时回报 live-change。
 *
 * @param channel - 被拖动的通道。
 * @param event - 输入事件。
 */
function applyChannel(channel: ColourChannel, event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    const value = Number(raw);
    if (!Number.isFinite(value)) {
        return;
    }
    if (channel === 'hue') {
        hue.value = value;
    } else if (channel === 'saturation') {
        saturation.value = value / 100;
    } else {
        brightness.value = value / 100;
    }
    emit('live-change', currentHex.value);
}

/**
 * 指针横坐标换算成通道比例（0–1，超出滑杆时夹取）。
 *
 * @param clientX - 指针视口 X。
 * @param rect - 滑杆的视口矩形。
 * @returns 0–1 的比例。
 */
function ratioFromPointer(clientX: number, rect: DOMRect): number {
    if (rect.width <= 0) {
        return 0;
    }
    return Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
}

/**
 * 触屏通道比例应用：色相按 360°、饱和度/明度按 0–1。
 *
 * @param channel - 被拖动的通道。
 * @param ratio - 指针在滑杆内的比例。
 */
function applyTouchRatio(channel: ColourChannel, ratio: number): void {
    if (channel === 'hue') {
        hue.value = ratio * 360;
    } else if (channel === 'saturation') {
        saturation.value = ratio;
    } else {
        brightness.value = ratio;
    }
    emit('live-change', currentHex.value);
}

/**
 * 触屏滑杆按下：记录通道、捕获指针并按落点立即取色。
 *
 * @param channel - 被按下的通道。
 * @param event - 指针事件。
 */
function beginTouchSlide(channel: ColourChannel, event: PointerEvent): void {
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement)) {
        return;
    }
    touchSlide.value = channel;
    try {
        target.setPointerCapture(event.pointerId);
    } catch {
        // 合成事件/非活动指针时捕获会抛错；丢失捕获只影响拖出滑杆的连续性。
    }
    event.preventDefault();
    applyTouchRatio(channel, ratioFromPointer(event.clientX, target.getBoundingClientRect()));
}

/**
 * 触屏滑杆拖动：按指针在滑杆内的比例更新通道并实时回报。
 *
 * @param event - 指针事件。
 */
function moveTouchSlide(event: PointerEvent): void {
    const channel = touchSlide.value;
    if (channel === null) {
        return;
    }
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement)) {
        return;
    }
    event.preventDefault();
    applyTouchRatio(channel, ratioFromPointer(event.clientX, target.getBoundingClientRect()));
}

/**
 * 松手结束触屏拖动：提交仍由点面板外部/Esc/色块承担，方便连续调三个通道。
 */
function endTouchSlide(): void {
    touchSlide.value = null;
}

/**
 * 色块的 CSS 颜色值：色板常量存不带 `#` 的六位十六进制（颜色字面量只允许 在 styles/_tokens.scss），这里统一补前缀。
 *
 * @param digits - 六位十六进制（不带 #）。
 * @returns CSS 颜色值。
 */
function swatchCss(digits: string): string {
    return `#${digits}`;
}

/**
 * 点选常用色块：写入三个通道并立即提交（点色块 = 选完就确定）。
 *
 * @param digits - 色块颜色（不带 # 的六位十六进制）。
 */
function applySwatch(digits: string): void {
    const hsv = hexToHsv(swatchCss(digits));
    if (hsv === null) {
        return;
    }
    hue.value = hsv.h;
    saturation.value = hsv.s;
    brightness.value = hsv.v;
    emit('commit', currentHex.value);
}

/**
 * 提交当前颜色。
 */
function commitCurrent(): void {
    emit('commit', currentHex.value);
}

/**
 * 键盘处理：Enter 提交（焦点在滑杆上按 Enter 时）、Esc 取消。
 *
 * @param event - 键盘事件。
 */
function handleKeydown(event: KeyboardEvent): void {
    if (event.key === KEY_ENTER) {
        event.preventDefault();
        commitCurrent();
    } else if (event.key === KEY_ESCAPE) {
        event.preventDefault();
        emit('cancel');
    }
}

/**
 * 全局指针按下：点击面板外部 = 提交当前颜色后关闭。
 *
 * @param event - 指针事件。
 */
function handleDocumentPointerDown(event: PointerEvent): void {
    const root = rootEl.value;
    if (root === null || (event.target instanceof Node && root.contains(event.target))) {
        return;
    }
    commitCurrent();
}

onMounted(() => {
    // 用旧值初始化三个通道，保证滑杆位置稳定（master showEditor_ 行为）。
    const hsv = hexToHsv(props.value) ?? {h: 0, s: 0, v: 0};
    hue.value = hsv.h;
    saturation.value = hsv.s;
    brightness.value = hsv.v;
    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
});

onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
});

// 面板宽度（px）：滑杆 150 + 左右内边距 12×2
const PANEL_WIDTH = 174;
// 面板高度估算（px）：三组「标签行 18 + 滑杆 14 + 行距 8」+ 分隔与吸管 36 + 内边距
const PANEL_HEIGHT = 3 * 40 + 36 + 20;
// 触屏面板宽度（px）：滑杆/色块 216 + 左右内边距 12×2
const TOUCH_PANEL_WIDTH = 240;
// 触屏面板高度估算（px）：三组「标签 18 + 滑杆 38」+ 色块两行 84 + 吸管行 36 + 间距内边距
const TOUCH_PANEL_HEIGHT = 340;
</script>

<style lang="scss" scoped>
/* 取色器：白面板（master DropDownDiv.setColour('#ffffff')）圆角 + 投影 */
.field-colour {
    position: fixed;
    z-index: var(--t-z-popover);
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
    padding: var(--t-space-md) var(--t-space-md) var(--t-space-sm);
    font-family: var(--t-font-family);
    background: var(--t-ui-white);
    border: 1px solid var(--t-paint-picker-border);
    border-radius: var(--t-radius-lg);
    box-shadow: var(--t-shadow-popover);
}

.field-colour__row {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
}

.field-colour__label {
    display: flex;
    gap: var(--t-space-sm);
    font-size: var(--t-font-size-sm);
    font-weight: 500;
    color: var(--t-text-primary);
}

.field-colour__readout {
    min-width: 2em;
}

.field-colour__slider {
    width: 150px;
    height: 12px;
    margin: 0;
    border-radius: 6px;
    outline: none;
    appearance: none;
    -webkit-appearance: none;

    /* 滑杆把手：白圆 + 黑 15% 外圈（master scratchColourSlider） */
    &::-webkit-slider-thumb {
        width: 14px;
        height: 14px;
        border: 1px solid var(--t-ui-black-transparent-15);
        border-radius: 50%;
        background: var(--t-ui-white);
        box-shadow: var(--t-shadow-card);
        appearance: none;
        -webkit-appearance: none;
    }

    &::-moz-range-thumb {
        width: 14px;
        height: 14px;
        border: 1px solid var(--t-ui-black-transparent-15);
        border-radius: 50%;
        background: var(--t-ui-white);
        box-shadow: var(--t-shadow-card);
    }
}

.field-colour__footer {
    display: flex;
    padding-top: var(--t-space-sm);
    border-top: 1px solid var(--t-paint-picker-border);
}

.field-colour__eyedropper {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    background: transparent;
    border: none;
    border-radius: var(--t-radius);
    cursor: pointer;

    &:hover {
        background: var(--t-ui-black-transparent-10);
    }
}

.field-colour__eyedropper-icon {
    width: 24px;
    height: 24px;
}

/* —— 触屏取色（N2-B）：无输入框、40px 把手、常用色块 —— */

/* 槽位颜色即时回显：整块盖住颜色槽（指针穿透，点它等同点面板外部） */
.field-colour__preview {
    position: fixed;
    z-index: var(--t-z-dropdown);
    border-radius: var(--t-radius);
    box-shadow: var(--t-shadow-card);
    pointer-events: none;
}

.field-colour--touch {
    width: 240px;
}

/* 自绘滑杆：细轨道 + 40px 白圆把手，拖动时页面不滚动 */
.field-colour__track {
    position: relative;
    height: 20px;
    margin: 10px 0 4px;
    border-radius: 10px;
    cursor: pointer;
    touch-action: none;
}

.field-colour__thumb {
    position: absolute;
    top: 50%;
    left: calc(var(--field-colour-ratio, 0) * 100%);
    width: 40px;
    height: 40px;
    background: var(--t-ui-white);
    border: 1px solid var(--t-ui-black-transparent-15);
    border-radius: 50%;
    box-shadow: var(--t-shadow-card);
    transform: translate(-50%, -50%);
    pointer-events: none;
}

/* 常用颜色色块：5 列 × 40px，点一下就选中 */
.field-colour__swatches {
    display: grid;
    grid-template-columns: repeat(5, var(--t-touch-target));
    gap: var(--t-space-sm);
    justify-content: space-between;
}

.field-colour__swatch {
    width: var(--t-touch-target);
    height: var(--t-touch-target);
    padding: 0;
    border: 1px solid var(--t-ui-black-transparent-15);
    border-radius: 50%;
    cursor: pointer;
    touch-action: manipulation;

    &:active {
        transform: scale(0.95);
    }
}

/* 触屏吸管按钮也放大到触摸目标尺寸 */
.field-colour--touch .field-colour__eyedropper {
    width: var(--t-touch-float);
    height: var(--t-touch-float);
}

/* 高对比吸管：master blocks-media HC 的 eyedropper.svg 黑填色变体 */
[data-theme='high-contrast'] .field-colour__eyedropper-icon {
    content: url('/icons/high-contrast/eyedropper.svg');
}
</style>
