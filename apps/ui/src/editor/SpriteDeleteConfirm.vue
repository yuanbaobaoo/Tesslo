<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

import confirmDeleteIcon from '../assets/icons/confirm-delete.svg?inline';
import confirmUndoIcon from '../assets/icons/confirm-undo.svg?inline';

/**
 * 确认按钮图标（master delete-confirmation-prompt 的垃圾桶）。
 */
const CONFIRM_ICON = confirmDeleteIcon;

/**
 * 取消按钮图标（master 的撤销箭头）。
 */
const CANCEL_ICON = confirmUndoIcon;

/**
 * 默认确认删除标题与正文改由 i18n 出（随语言切换）。
 */
const {t} = useI18n();

/**
 * 气泡宽度（px，master modalWidth 290 取整）。
 */
const BUBBLE_WIDTH = 290;

/**
 * 气泡估高（px，只用于视口内夹取，不参与布局）。
 */
const BUBBLE_ESTIMATED_HEIGHT = 150;

/**
 * 箭头尖到锚点的间距（px）。
 */
const ARROW_GAP = 8;

/**
 * 视口安全边距（px）。
 */
const VIEWPORT_MARGIN = 12;

const props = defineProps<{
    /**
     * 锚点屏幕坐标 X（角色卡删除按钮中心）。
     */
    x: number;
    /**
     * 锚点屏幕坐标 Y。
     */
    y: number;
    /**
     * 条目名（读屏说明用，不进可见文案）。
     */
    name: string;
    /**
     * 气泡标题（默认「确认删除」）。
     */
    title?: string;
    /**
     * 气泡正文（默认「确定要删除这个角色吗？」）。
     */
    message?: string;
}>();

const emit = defineEmits<{
    (e: 'confirm'): void;
    (e: 'cancel'): void;
}>();

// 显示标题：调用方未指定时用当前语言的默认标题
const titleText = computed(() => props.title ?? t('editor.deletePrompt.spriteTitle'));
// 显示正文：调用方未指定时用当前语言的默认正文
const messageText = computed(() => props.message ?? t('editor.deletePrompt.sprite'));

// 气泡根元素引用（判断点击是否落在气泡内）
const bubbleRef = ref<HTMLElement | null>(null);

/**
 * 气泡在锚点哪一侧：角色区在屏幕右半时气泡弹在锚点左侧（master modalPosition 语义）。
 */
const side = computed<'left' | 'right'>(() => {
    return props.x > window.innerWidth / 2 ? 'left' : 'right';
});

/**
 * 气泡定位样式：单位在 JS 侧拼好并夹取进视口，模板不写带单位的内联样式。
 */
const bubbleStyle = computed(() => {
    const rawLeft =
        side.value === 'left' ? props.x - ARROW_GAP - BUBBLE_WIDTH : props.x + ARROW_GAP;
    const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(rawLeft, window.innerWidth - BUBBLE_WIDTH - VIEWPORT_MARGIN)
    );
    const top = Math.max(
        VIEWPORT_MARGIN,
        Math.min(
            props.y - BUBBLE_ESTIMATED_HEIGHT / 2,
            window.innerHeight - BUBBLE_ESTIMATED_HEIGHT - VIEWPORT_MARGIN
        )
    );
    return {left: `${left}px`, top: `${top}px`, width: `${BUBBLE_WIDTH}px`};
});

/**
 * 确认按钮点击。
 */
function handleConfirm(): void {
    emit('confirm');
}

/**
 * 点击气泡外部按取消处理（与 Esc 等价）。
 *
 * @param event - 指针事件。
 */
function onWindowPointerDown(event: PointerEvent): void {
    const source = event.target as Node;
    if (bubbleRef.value?.contains(source) === true) {
        return;
    }
    emit('cancel');
}

/**
 * Esc 取消删除。
 *
 * @param event - 键盘事件。
 */
function onWindowKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
        emit('cancel');
    }
}

onMounted(() => {
    window.addEventListener('pointerdown', onWindowPointerDown);
    window.addEventListener('keydown', onWindowKeydown);
});

onBeforeUnmount(() => {
    window.removeEventListener('pointerdown', onWindowPointerDown);
    window.removeEventListener('keydown', onWindowKeydown);
});
</script>

<template>
    <Teleport to="body">
        <div
            ref="bubbleRef"
            :class="['delete-confirm', `delete-confirm--${side}`]"
            :style="bubbleStyle"
            role="alertdialog"
            :aria-label="`${messageText} (${props.name})`"
        >
            <span class="delete-confirm__arrow" aria-hidden="true"></span>
            <h2 class="delete-confirm__title">{{ titleText }}</h2>
            <p class="delete-confirm__message">{{ messageText }}</p>
            <div class="delete-confirm__buttons">
                <button
                    type="button"
                    class="delete-confirm__button"
                    :aria-label="t('editor.deletePrompt.confirm')"
                    @click="handleConfirm"
                >
                    <img class="delete-confirm__icon" :src="CONFIRM_ICON" alt="" />
                </button>
                <button
                    type="button"
                    class="delete-confirm__button"
                    :aria-label="t('editor.deletePrompt.cancel')"
                    @click="emit('cancel')"
                >
                    <img class="delete-confirm__icon" :src="CANCEL_ICON" alt="" />
                </button>
            </div>
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
/* master delete-confirmation-prompt：紫色气泡、白字标题与正文、两枚白色胶囊图标按钮。 */
.delete-confirm {
    position: fixed;
    z-index: var(--t-z-popover);
    display: flex;
    flex-direction: column;
    padding: var(--t-space);
    border-radius: var(--t-radius-lg);
    background: var(--t-looks-secondary);
    gap: var(--t-space-md);
    box-shadow: var(--t-shadow-pop);
}

/* 指向角色卡的三角箭头（锚点在右侧时箭头朝右，反之朝左）。 */
.delete-confirm__arrow {
    position: absolute;
    top: 50%;
    width: 0;
    height: 0;
    border-top: 0.5rem solid transparent;
    border-bottom: 0.5rem solid transparent;
    transform: translateY(-50%);
}

.delete-confirm--left .delete-confirm__arrow {
    right: -0.875rem;
    border-left: 0.875rem solid var(--t-looks-secondary);
}

.delete-confirm--right .delete-confirm__arrow {
    left: -0.875rem;
    border-right: 0.875rem solid var(--t-looks-secondary);
}

.delete-confirm__title {
    margin: 0;
    color: var(--t-ui-white);
    font-size: var(--t-font-size-md);
    font-weight: 700;
}

.delete-confirm__message {
    margin: 0;
    color: var(--t-ui-white);
    font-size: var(--t-font-size-xl);
    font-weight: 700;
    line-height: 1.5;
    text-align: center;
}

.delete-confirm__buttons {
    display: flex;
    gap: var(--t-space);
    width: 100%;
}

/* 白色胶囊按钮：只放图标，确认在左（master BUTTON_ORDER.CONFIRM_FIRST）。 */
.delete-confirm__button {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    padding: 0.75rem 1rem;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: 2rem;
    background: var(--t-ui-white);
    cursor: pointer;

    &:focus-visible {
        @include focus-ring(2px);
    }
}

.delete-confirm__icon {
    width: 1.25rem;
    height: 1.25rem;
}
</style>
