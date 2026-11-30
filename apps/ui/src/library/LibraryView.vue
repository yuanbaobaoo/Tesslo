<script setup lang="ts">
import {computed, ref} from 'vue';

import type {DesktopProjectSummary} from '@tesslo/platform-adapter';

// 项目列表与加载状态由父组件传入；本组件只负责呈现与发出意图
const props = defineProps<{
    items: readonly DesktopProjectSummary[];
    loading: boolean;
    failure: string;
    canBack: boolean;
    storagePath: string;
}>();

const emit = defineEmits<{
    create: [name: string];
    play: [id: string];
    import: [file: File];
    open: [id: string];
    remove: [id: string];
    favorite: [id: string, favorite: boolean];
    back: [];
}>();

// 新建表单是否展开
const creating = ref(false);
// 等待二次确认删除的项目 ID
const pendingDelete = ref<string | null>(null);
// 新项目名
const draft = ref('');
// 导入文件选择器
const fileInput = ref<HTMLInputElement | null>(null);
// 只显示收藏
const onlyFavorites = ref(false);
// 搜索词
const query = ref('');
// 排序：最近更新 / 名称
const sortMode = ref<'recent' | 'name'>('recent');

/** 过滤 + 排序后的作品。 */
const visibleItems = computed(() => {
    const keyword = query.value.trim().toLowerCase();
    const items = props.items
        .filter(item => !onlyFavorites.value || item.favorite)
        .filter(item => keyword === '' || item.name.toLowerCase().includes(keyword));
    return [...items].sort((left, right) => sortMode.value === 'name'
        ? left.name.localeCompare(right.name, 'zh-CN')
        : right.updatedAt.localeCompare(left.updatedAt));
});

/** 提交新建。 */
const submitCreate = (): void => {
    // 触摸端打字不便：空名字时给一个按时间生成的默认名。
    const stamp = new Date().toLocaleString('zh-CN', {hour12: false});
    const name = draft.value.trim() || `未命名作品 ${stamp}`;
    emit('create', name);
    creating.value = false;
    draft.value = '';
};

/** 触发 .sb3 导入。 */
const pickImport = (): void => {
    fileInput.value?.click();
};

/** 选择文件后交给父组件导入。 */
const onImportFile = (event: Event): void => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file !== undefined) {
        emit('import', file);
    }
    input.value = '';
};

/** 取消新建。 */
const cancelCreate = (): void => {
    creating.value = false;
    draft.value = '';
};

/**
 * 删除前二次确认：第一次点变成"确认删除"，第二次才真正删除。
 *
 * @param id - 项目 ID。
 */
const confirmRemove = (id: string): void => {
    if (pendingDelete.value === id) {
        pendingDelete.value = null;
        emit('remove', id);
        return;
    }
    pendingDelete.value = id;
};
</script>

<template>
    <section class="library">
        <header class="library__bar">
            <h1 class="tesslo-wordmark">
                TESSLO
            </h1>
            <button
                v-if="props.canBack"
                type="button"
                class="library__back"
                @click="emit('back')"
            >
                返回编辑器
            </button>
        </header>

        <div class="library__body">
            <div class="library__head">
                <h2>我的作品</h2>
                <div class="library__head-actions">
                    <input
                        v-model="query"
                        class="library__search"
                        type="search"
                        placeholder="搜索作品"
                        aria-label="搜索作品"
                    >
                    <select
                        v-model="sortMode"
                        class="library__sort"
                        aria-label="排序"
                    >
                        <option value="recent">最近更新</option>
                        <option value="name">名称</option>
                    </select>
                    <button
                        type="button"
                        class="library__ghost"
                        :aria-pressed="onlyFavorites"
                        @click="onlyFavorites = !onlyFavorites"
                    >
                        {{ onlyFavorites ? '显示全部' : '只看收藏' }}
                    </button>
                    <button
                        type="button"
                        class="library__ghost"
                        @click="pickImport"
                    >
                        导入 .sb3/.tess
                    </button>
                    <button
                        type="button"
                        class="library__primary"
                        @click="creating = true"
                    >
                        新建作品
                    </button>
                    <input
                        ref="fileInput"
                        type="file"
                        accept=".sb3,.tess,application/zip"
                        class="library__file"
                        @change="onImportFile"
                    >
                </div>
            </div>

            <form
                v-if="creating"
                class="library__create"
                @submit.prevent="submitCreate"
            >
                <input
                    v-model="draft"
                    type="text"
                    maxlength="120"
                    placeholder="作品名字"
                    aria-label="作品名字"
                >
                <button
                    type="submit"
                    class="library__primary"
                >
                    创建
                </button>
                <button
                    type="button"
                    class="library__ghost"
                    @click="cancelCreate"
                >
                    取消
                </button>
            </form>

            <p
                v-if="failure"
                class="library__error"
            >
                {{ failure }}
            </p>
            <p
                v-if="props.storagePath"
                class="library__storage"
            >
                作品库：{{ props.storagePath }}
            </p>
            <p
                v-if="loading"
                class="library__hint"
            >
                正在读取作品库…
            </p>
            <p
                v-else-if="visibleItems.length === 0"
                class="library__hint"
            >
                {{ onlyFavorites ? '还没有收藏的作品。' : '还没有作品。新建一个开始吧。' }}
            </p>

            <ul class="project-grid">
                <li
                    v-for="item in visibleItems"
                    :key="item.id"
                    class="project-card"
                >
                    <button
                        type="button"
                        class="project-card__open"
                        @click="emit('open', item.id)"
                    >
                        <img
                            v-if="item.thumbnail"
                            class="project-card__thumb"
                            :src="item.thumbnail"
                            alt=""
                        >
                        <span class="project-card__name">{{ item.name }}</span>
                        <span
                            v-if="item.missing"
                            class="project-card__missing"
                        >
                            文件缺失
                        </span>
                        <span class="project-card__time">{{ item.updatedAt }}</span>
                    </button>
                    <div class="project-card__actions">
                        <button
                            type="button"
                            class="project-card__action"
                            aria-label="播放"
                            @click="emit('play', item.id)"
                        >
                            ▶
                        </button>
                        <button
                            type="button"
                            class="project-card__action"
                            :aria-label="item.favorite ? '取消收藏' : '收藏'"
                            @click="emit('favorite', item.id, !item.favorite)"
                        >
                            {{ item.favorite ? '★' : '☆' }}
                        </button>
                        <button
                            type="button"
                            class="project-card__action"
                            :aria-label="pendingDelete === item.id ? '确认删除' : '删除'"
                            @click="confirmRemove(item.id)"
                        >
                            {{ pendingDelete === item.id ? '确认' : '✕' }}
                        </button>
                    </div>
                </li>
            </ul>
        </div>
    </section>
</template>
