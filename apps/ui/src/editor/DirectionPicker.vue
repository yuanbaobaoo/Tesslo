<script setup lang="ts">
import {computed, onBeforeUnmount, ref} from 'vue';

import {useI18n} from '@/i18n';

/**
 * 拨盘半径（master Dial defaultProps radius: 56px）。
 */
const DIAL_RADIUS = 56;
/**
 * 拨盘拖柄直径（master dial.css $dial-size: 40px）。
 */
const DIAL_HANDLE_SIZE = 40;
/**
 * 旋转方式取值（master direction-picker.jsx RotationStyles）。
 */
const ROTATION_ALL_AROUND = 'all around';
const ROTATION_LEFT_RIGHT = 'left-right';
const ROTATION_DONT_ROTATE = "don't rotate";

const props = withDefaults(
    defineProps<{
        /**
         * 当前方向（度，顺时针，90 为水平向右）。
         */
        direction?: number;
        /**
         * 禁用态（舞台被选中时只读）。
         */
        disabled?: boolean;
        /**
         * 当前旋转方式。
         */
        rotationStyle?: string;
    }>(),
    {
        direction: 90,
        disabled: false,
        rotationStyle: ROTATION_ALL_AROUND
    }
);

/**
 * 图标地址（icons/ 目录，与其它组件同款取法）。
 *
 * @param name - 图标文件名。
 * @returns URL。
 */
function iconUrl(name: string): string {
    return new URL(`icons/${name}`, document.baseURI).href;
}

const emit = defineEmits<{
    (e: 'change-direction', direction: number): void;
    (e: 'change-rotation-style', style: string): void;
}>();

// 拨盘弹层是否打开
const popoverOpen = ref(false);
// 输入框中的文本（失焦/回车提交）
const directionText = ref('');

// 拨盘容器尺寸（直径）
const dialSize = DIAL_RADIUS * 2;

// 翻译函数（旋转方式标题随语言切换）
const {t} = useI18n();
// 旋转方式三选项（master 图标 + 当前语言文案）
const rotationOptions = computed<ReadonlyArray<{value: string; label: string; icon: string}>>(
    () => [
        {
            value: ROTATION_ALL_AROUND,
            label: t('editor.direction.allAround'),
            icon: iconUrl('icon--all-around.svg')
        },
        {
            value: ROTATION_LEFT_RIGHT,
            label: t('editor.direction.leftRight'),
            icon: iconUrl('icon--left-right.svg')
        },
        {
            value: ROTATION_DONT_ROTATE,
            label: t('editor.direction.dontRotate'),
            icon: iconUrl('icon--dont-rotate.svg')
        }
    ]
);

/**
 * 拨盘指示弧的 SVG 路径（master Dial.gaugePath：从正右方向量起的扇形）。
 */
const gaugePath = computed<string>(() => {
    const radius = DIAL_RADIUS;
    const rads = (props.direction * Math.PI) / 180;
    const endX = radius + radius * Math.sin(rads);
    const endY = radius - radius * Math.cos(rads);
    const sweep = props.direction < 0 ? 1 : 0;
    return [
        `M ${radius} 0`,
        `L ${radius} ${radius}`,
        `L ${endX} ${endY}`,
        `A ${radius} ${radius} 0 0 ${sweep} ${radius} 0`,
        'Z'
    ].join(' ');
});

/**
 * 拖柄定位：按方向放在圆周上并随方向自转（master Dial render 的 top/left/transform）。
 */
const handleStyle = computed<string>(() => {
    const rads = (props.direction * Math.PI) / 180;
    const top = DIAL_RADIUS - DIAL_RADIUS * Math.cos(rads);
    const left = DIAL_RADIUS + DIAL_RADIUS * Math.sin(rads);
    return `top:${top}px;left:${left}px;transform:rotate(${props.direction}deg);width:${DIAL_HANDLE_SIZE}px;height:${DIAL_HANDLE_SIZE}px;margin-left:${-DIAL_HANDLE_SIZE / 2}px;margin-top:${-DIAL_HANDLE_SIZE / 2}px;`;
});

/**
 * 打开拨盘弹层并初始化输入文本（master onOpenPopover 语义）。
 */
function openPopover(): void {
    if (props.disabled) {
        return;
    }
    directionText.value = String(Math.round(props.direction));
    popoverOpen.value = true;
}

/**
 * 关闭拨盘弹层。
 */
function closePopover(): void {
    popoverOpen.value = false;
}

/**
 * 提交输入的方向（优先读 DOM 当前值，避免 IME/脚本赋值与 ref 不同步；非法值忽略）。
 *
 * @param event - Change 事件。
 */
function submitDirection(event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    const value = Number(raw === '' ? directionText.value : raw);
    if (Number.isFinite(value)) {
        emit('change-direction', value);
    }
}

/**
 * 把屏幕坐标换算成方向角（master Dial.directionToMouseEvent：atan2 + 90 对齐 Scratch 坐标系）。
 *
 * @param clientX - 指针屏幕 X。
 * @param clientY - 指针屏幕 Y。
 * @returns 方向角（度）。
 */
function directionFromPointer(clientX: number, clientY: number): number {
    const dial = document.querySelector('.direction-picker__dial');
    if (dial === null) {
        return props.direction;
    }
    const rect = dial.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const degrees = Math.atan2(clientY - cy, clientX - cx) * (180 / Math.PI);
    return degrees + 90;
}

// 拖动中向 window 挂的移动/抬起监听；null 表示没有进行中的拖动
let detachDialDrag: (() => void) | null = null;

/**
 * 拖柄按下：开始拖动改方向（master Dial.handleMouseDown：记录偏移防跳变，这里简化为直接跟随）。
 *
 * @param event - 指针事件。
 */
function startDialDrag(event: PointerEvent): void {
    if (props.disabled || event.button !== 0) {
        return;
    }
    const move = (moveEvent: PointerEvent): void => {
        emit('change-direction', directionFromPointer(moveEvent.clientX, moveEvent.clientY));
        moveEvent.preventDefault();
    };
    const up = (): void => {
        detachDialDrag?.();
        detachDialDrag = null;
    };
    detachDialDrag = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, {once: true});
    event.preventDefault();
}

/**
 * 切换旋转方式。
 *
 * @param style - 目标旋转方式。
 */
function pickRotationStyle(style: string): void {
    emit('change-rotation-style', style);
}

/**
 * 点击弹层外部关闭（master Popover onOuterAction 语义）。
 *
 * @param event - 全局 pointerdown。
 */
function onDocumentPointerDown(event: Event): void {
    if (
        popoverOpen.value &&
        event.target instanceof Element &&
        event.target.closest('.direction-picker') === null
    ) {
        closePopover();
    }
}

document.addEventListener('pointerdown', onDocumentPointerDown, true);

onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    detachDialDrag?.();
    detachDialDrag = null;
});
</script>

<template>
    <div class="direction-picker">
        <span class="direction-picker__label">{{ t('editor.direction.label') }}</span>
        <div class="direction-picker__anchor">
            <input
                class="direction-picker__input"
                type="text"
                :value="disabled ? '' : Math.round(direction)"
                :disabled="disabled"
                @focus="openPopover"
                @change="submitDirection"
            />
            <div v-if="popoverOpen" class="direction-picker__popover" @pointerdown.stop>
                <div
                    class="direction-picker__dial"
                    :style="`width:${dialSize}px;height:${dialSize}px;`"
                >
                    <img
                        class="direction-picker__dial-face"
                        :src="iconUrl('icon--dial.svg')"
                        alt=""
                    />
                    <svg class="direction-picker__gauge" :width="dialSize" :height="dialSize">
                        <path class="direction-picker__gauge-path" :d="gaugePath" />
                    </svg>
                    <img
                        class="direction-picker__dial-handle"
                        :src="iconUrl('icon--handle.svg')"
                        alt=""
                        :style="handleStyle"
                        @pointerdown="startDialDrag"
                    />
                </div>
                <div class="direction-picker__buttons">
                    <button
                        v-for="option in rotationOptions"
                        :key="option.value"
                        type="button"
                        class="direction-picker__button"
                        :aria-pressed="rotationStyle === option.value"
                        :title="option.label"
                        @click="pickRotationStyle(option.value)"
                    >
                        <img :src="option.icon" alt="" />
                    </button>
                </div>
            </div>
        </div>
    </div>
</template>

<style lang="scss" scoped>
/* master direction-picker.css + dial.css + toggle-buttons.css 的 Vue 化。 */
.direction-picker {
    display: inline-flex;
    align-items: center;
}

.direction-picker__label {
    margin-right: 0.5rem;
    font-size: 0.625rem;
    color: var(--t-text-primary);
    white-space: nowrap;
    user-select: none;
    opacity: 0.8;
}

.direction-picker__anchor {
    position: relative;
}

.direction-picker__input {
    width: 3rem;
    height: 2rem;
    padding: 0 0.5rem;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: 2rem;
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font: inherit;
    font-size: 0.625rem;
    font-weight: 700;
    text-align: center;
    outline: none;

    &:hover:not(:disabled),
    &:focus:not(:disabled) {
        border-color: var(--t-looks-secondary);
    }

    &:focus:not(:disabled) {
        box-shadow: 0 0 0 0.25rem var(--t-looks-transparent);
    }

    &:disabled {
        background: var(--t-ui-white);
        color: var(--t-text-primary-transparent);
        cursor: default;
    }
}

.direction-picker__popover {
    position: absolute;
    bottom: calc(100% + 4px);
    left: 50%;
    z-index: var(--t-z-dropdown);
    padding: 1rem 1rem 0.75rem;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: var(--t-radius);
    background: var(--t-ui-white);
    box-shadow: var(--t-shadow-popover);
    transform: translateX(-50%);
}

.direction-picker__dial {
    position: relative;
    margin: 0 auto;
    user-select: none;
}

.direction-picker__dial-face,
.direction-picker__gauge,
.direction-picker__dial-handle {
    position: absolute;
    top: 0;
    left: 0;
    overflow: visible;
}

.direction-picker__dial-face {
    width: 100%;
}

.direction-picker__gauge-path {
    fill: var(--t-looks-transparent);
    stroke: var(--t-looks-secondary);
    stroke-width: 1px;
}

.direction-picker__dial-handle {
    cursor: pointer;
    touch-action: none;
}

.direction-picker__buttons {
    display: flex;
    justify-content: center;
    margin-top: 1rem;
}

.direction-picker__button {
    display: flex;
    width: 34px;
    height: 34px;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--t-ui-black-transparent);
    background: none;
    outline: none;
    cursor: pointer;
    user-select: none;

    &:not(:last-child) {
        border-right: none;
    }

    &:first-child {
        border-radius: var(--t-radius) 0 0 var(--t-radius);
    }

    &:last-child {
        border-radius: 0 var(--t-radius) var(--t-radius) 0;
    }

    > img {
        display: block;
        filter: grayscale(100%) opacity(0.5);
    }

    &[aria-pressed='true'] {
        background-color: var(--t-looks-light-transparent);

        > img {
            filter: none;
        }
    }

    &:active {
        background-color: var(--t-looks-transparent);
    }
}
</style>
