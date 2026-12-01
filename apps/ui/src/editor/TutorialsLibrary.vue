<script setup lang="ts">
// 教程库弹层：按 scratch-gui 通用 library.jsx/modal.css 的结构复刻
// （上游 tutorials-library 组件在官方仓库与 tag 中均不存在，见任务报告）。
import {TUTORIAL_DECKS, tutorialsAssetUrl, type TutorialDeck} from './tutorials/decks.ts';

const emit = defineEmits<{
    close: [];
    select: [deckId: string];
}>();

/**
 * 点击教程卡片。
 *
 * @param deck - 被点中的教程。
 */
const pick = (deck: TutorialDeck): void => {
    emit('select', deck.id);
};
</script>

<template>
    <div
        class="tut-library__overlay"
        @click.self="emit('close')"
    >
        <div
            class="tut-library__modal"
            role="dialog"
            aria-label="教程"
        >
            <div class="tut-library__header">
                <div class="tut-library__title">
                    <img
                        class="tut-library__title-icon"
                        :src="tutorialsAssetUrl('icons/icon--tutorials.svg')"
                        alt=""
                    >
                    <span>教程</span>
                </div>
                <button
                    type="button"
                    class="tut-library__close"
                    title="关闭"
                    @click="emit('close')"
                >
                    <img
                        :src="tutorialsAssetUrl('icons/icon--close-plus.svg')"
                        alt=""
                    >
                </button>
            </div>
            <div class="tut-library__grid">
                <button
                    v-for="deck in TUTORIAL_DECKS"
                    :key="deck.id"
                    type="button"
                    class="tut-library__card"
                    @click="pick(deck)"
                >
                    <img
                        class="tut-library__card-image"
                        draggable="false"
                        :src="deck.img"
                        :alt="deck.name"
                    >
                    <span class="tut-library__card-name">{{ deck.name }}</span>
                    <img
                        class="tut-library__card-expand"
                        :src="tutorialsAssetUrl('icons/icon--next.svg')"
                        alt=""
                    >
                </button>
            </div>
        </div>
    </div>
</template>
