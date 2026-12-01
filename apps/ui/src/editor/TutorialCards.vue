<script setup lang="ts">
// 步骤卡（Cards）：移植 scratch-gui src/components/cards/cards.jsx 的结构与
// card.css 的尺寸/配色；不含拖拽（react-draggable 未引入），位置沿用官方默认值。
import {computed} from 'vue';

import {
    CARDS_STRINGS,
    TUTORIAL_DECKS,
    tutorialsAssetUrl,
    type TutorialDeck
} from './tutorials/decks.ts';

const props = defineProps<{
    /** 当前打开的教程。 */
    deck: TutorialDeck;
    /** 当前步骤下标。 */
    step: number;
    /** 是否展开（收起时只留头部）。 */
    expanded: boolean;
}>();

const emit = defineEmits<{
    close: [];
    'shrink-expand': [];
    'show-all': [];
    next: [];
    prev: [];
    activate: [deckId: string];
}>();

/** 当前步骤。 */
const currentStep = computed(() => props.deck.steps[props.step]);

/** 是否为「再试试这些！」推荐步骤。 */
const isPreviewStep = computed(() => currentStep.value?.deckIds !== undefined);

/**
 * 推荐教程卡片：按官方 PreviewsStep 最多展示 2 个，且只展示已收录的教程。
 */
const previewDecks = computed<readonly TutorialDeck[]>(() => {
    const ids = currentStep.value?.deckIds ?? [];
    return ids
        .map(id => TUTORIAL_DECKS.find(deck => deck.id === id))
        .filter((deck): deck is TutorialDeck => deck !== undefined)
        .slice(0, 2);
});

/** 步骤图：视频步骤按官方 showVideos=false 回退为教程缩略图。 */
const stepImage = computed<string>(() => {
    const step = currentStep.value;
    if (step === undefined) {
        return '';
    }
    return step.image ?? props.deck.img;
});

/** 步骤文字：视频步骤回退显示教程名（官方行为）。 */
const stepTitle = computed<string>(() => {
    const step = currentStep.value;
    if (step === undefined) {
        return '';
    }
    return step.title ?? props.deck.name;
});

/** 是否可上一步。 */
const canPrev = computed(() => props.step > 0);

/** 是否可下一步。 */
const canNext = computed(() => props.step < props.deck.steps.length - 1);
</script>

<template>
    <div class="tut-card-overlay">
        <div class="tut-card-container">
            <div class="tut-card">
                <div
                    :class="[
                        'tut-card__header',
                        {'tut-card__header--hidden': !props.expanded}
                    ]"
                >
                    <button
                        type="button"
                        class="tut-card__all-button"
                        @click="emit('show-all')"
                    >
                        <img
                            class="tut-card__help-icon"
                            :src="tutorialsAssetUrl('icons/icon--tutorials.svg')"
                            alt=""
                        >
                        {{ CARDS_STRINGS.tutorials }}
                    </button>
                    <div
                        v-if="props.deck.steps.length > 1"
                        class="tut-card__steps-list"
                    >
                        <div
                            v-for="i in props.deck.steps.length"
                            :key="`pip-step-${i}`"
                            :class="i - 1 === props.step ? 'tut-card__pip--active' : 'tut-card__pip'"
                        />
                    </div>
                    <div class="tut-card__header-right">
                        <button
                            type="button"
                            class="tut-card__shrink-expand"
                            @click="emit('shrink-expand')"
                        >
                            <img
                                draggable="false"
                                :src="props.expanded
                                    ? tutorialsAssetUrl('icons/icon--shrink.svg')
                                    : tutorialsAssetUrl('icons/icon--expand.svg')"
                                alt=""
                            >
                            {{ props.expanded ? CARDS_STRINGS.shrink : CARDS_STRINGS.expand }}
                        </button>
                        <button
                            type="button"
                            class="tut-card__remove"
                            @click="emit('close')"
                        >
                            <img
                                class="tut-card__close-icon"
                                :src="tutorialsAssetUrl('icons/icon--close.svg')"
                                alt=""
                            >
                            {{ CARDS_STRINGS.close }}
                        </button>
                    </div>
                </div>
                <div
                    v-if="props.expanded"
                    class="tut-card__body"
                >
                    <template v-if="isPreviewStep">
                        <div class="tut-card__step-title">
                            {{ CARDS_STRINGS.moreThingsToTry }}
                        </div>
                        <div class="tut-card__decks">
                            <button
                                v-for="preview in previewDecks"
                                :key="`deck-preview-${preview.id}`"
                                type="button"
                                class="tut-card__deck"
                                @click="emit('activate', preview.id)"
                            >
                                <img
                                    class="tut-card__deck-image"
                                    draggable="false"
                                    :src="preview.img"
                                    :alt="preview.name"
                                >
                                <div class="tut-card__deck-name">
                                    {{ preview.name }}
                                </div>
                            </button>
                        </div>
                        <div class="tut-card__see-all">
                            <button
                                type="button"
                                class="tut-card__see-all-button"
                                @click="emit('show-all')"
                            >
                                {{ CARDS_STRINGS.seeMore }}
                            </button>
                        </div>
                    </template>
                    <template v-else>
                        <div class="tut-card__step-title">
                            {{ stepTitle }}
                        </div>
                        <div class="tut-card__step-image-container">
                            <!-- 以 src 为 key，切换步骤时强制重建，避免慢网络下残留旧图 -->
                            <img
                                :key="stepImage"
                                class="tut-card__step-image"
                                draggable="false"
                                :src="stepImage"
                                alt=""
                            >
                        </div>
                    </template>
                </div>
                <template v-if="props.expanded">
                    <template v-if="canNext">
                        <div class="tut-card__right-card" />
                        <button
                            type="button"
                            class="tut-card__right-button"
                            @click="emit('next')"
                        >
                            <img
                                draggable="false"
                                :src="tutorialsAssetUrl('icons/icon--next.svg')"
                                alt=""
                            >
                        </button>
                    </template>
                    <template v-if="canPrev">
                        <div class="tut-card__left-card" />
                        <button
                            type="button"
                            class="tut-card__left-button"
                            @click="emit('prev')"
                        >
                            <img
                                draggable="false"
                                :src="tutorialsAssetUrl('icons/icon--prev.svg')"
                                alt=""
                            >
                        </button>
                    </template>
                </template>
            </div>
        </div>
    </div>
</template>
