<script setup lang="ts">
import {computed, ref} from 'vue';

import type {DesktopProjectSummary} from '@tesslo/platform-adapter';

import SiteNav from './SiteNav.vue';

import './library.css';

// 项目列表与加载状态由父组件传入；本组件只负责呈现与发出意图
const props = defineProps<{
    items: readonly DesktopProjectSummary[];
    loading: boolean;
    failure: string;
}>();

const emit = defineEmits<{
    create: [];
    detail: [id: string];
    import: [file: File];
    duplicate: [id: string];
    remove: [id: string];
    favorite: [id: string, favorite: boolean];
    home: [];
    about: [];
}>();

// 搜索词
const query = ref('');
// 排序：最近更新 / 名称
const sortMode = ref<'recent' | 'name'>('recent');
// 只显示收藏
const onlyFavorites = ref(false);
// 导入文件选择器
const fileInput = ref<HTMLInputElement | null>(null);
// 右键/长按菜单针对的项目 ID
const menuId = ref<string | null>(null);
// 菜单弹出位置（视口坐标）
const menuPos = ref({x: 0, y: 0});
// 等待二次确认删除的项目 ID
const pendingDelete = ref<string | null>(null);
// 长按定时器句柄
let pressTimer: number | null = null;
// 长按起点（判定是否移动）
let pressStart = {x: 0, y: 0};
// 长按弹菜单后放开手指，不当作点卡片进详情
let suppressClick = false;

// 长按判定时长（毫秒）
const LONG_PRESS_MS = 550;
// 长按期间允许的移动半径（像素）
const LONG_PRESS_SLOP = 10;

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

/**
 * 卡片副标题：`YYYY-MM-DD 更新 · N 个角色`；角色数未知时只显示日期。
 *
 * @param item - 项目摘要。
 * @returns 副标题文本。
 */
const subtitle = (item: DesktopProjectSummary): string => {
    const time = new Date(item.updatedAt);
    const date = Number.isNaN(time.getTime())
        ? item.updatedAt.slice(0, 10)
        : `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`;
    return item.spriteCount === undefined || item.spriteCount === null
        ? `${date} 更新`
        : `${date} 更新 · ${item.spriteCount} 个角色`;
};

/** 触发 .sb3/.tess 导入。 */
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

/**
 * 打开卡片菜单（右键 / 长按共用）。
 *
 * @param x - 视口 x 坐标。
 * @param y - 视口 y 坐标。
 * @param id - 项目 ID。
 */
const openMenuAt = (x: number, y: number, id: string): void => {
    menuId.value = id;
    pendingDelete.value = null;
    menuPos.value = {x, y};
};

/**
 * 右键打开卡片菜单。
 *
 * @param event - 鼠标事件。
 * @param id - 项目 ID。
 */
const onContextMenu = (event: MouseEvent, id: string): void => {
    openMenuAt(event.clientX, event.clientY, id);
};

/**
 * 指针按下：启动长按计时（触摸端无右键）。
 *
 * @param event - 指针事件。
 * @param id - 项目 ID。
 */
const startPress = (event: PointerEvent, id: string): void => {
    if (pressTimer !== null) {
        window.clearTimeout(pressTimer);
    }
    pressStart = {x: event.clientX, y: event.clientY};
    suppressClick = false;
    pressTimer = window.setTimeout(() => {
        pressTimer = null;
        suppressClick = true;
        openMenuAt(pressStart.x, pressStart.y, id);
    }, LONG_PRESS_MS);
};

/**
 * 指针移动：超出判定半径就取消长按（让位给滚动）。
 *
 * @param event - 指针事件。
 */
const movePress = (event: PointerEvent): void => {
    if (pressTimer === null) {
        return;
    }
    const moved = Math.abs(event.clientX - pressStart.x)
        + Math.abs(event.clientY - pressStart.y);
    if (moved > LONG_PRESS_SLOP) {
        window.clearTimeout(pressTimer);
        pressTimer = null;
    }
};

/** 指针抬起 / 取消：结束长按计时。 */
const endPress = (): void => {
    if (pressTimer !== null) {
        window.clearTimeout(pressTimer);
        pressTimer = null;
    }
};

/** 卡片被点开：长按弹出的菜单吞掉这一次点击。 */
const onCardClick = (id: string): void => {
    if (suppressClick) {
        suppressClick = false;
        return;
    }
    emit('detail', id);
};

/** 关闭卡片菜单（两步删除的确认状态一并复位）。 */
const closeMenu = (): void => {
    menuId.value = null;
    pendingDelete.value = null;
};

/** 菜单：复制作品（改编链接由宿主 duplicate 登记）。 */
const duplicateFromMenu = (): void => {
    if (menuId.value === null) {
        return;
    }
    emit('duplicate', menuId.value);
    closeMenu();
};

/**
 * 菜单：删除作品需要两步确认，第一次点只进入确认状态。
 */
const removeOrConfirmFromMenu = (): void => {
    if (menuId.value === null) {
        return;
    }
    if (pendingDelete.value === menuId.value) {
        emit('remove', menuId.value);
        closeMenu();
        return;
    }
    pendingDelete.value = menuId.value;
};
</script>

<template>
    <section class="site-page">
        <SiteNav
            @home="emit('home')"
            @create="emit('create')"
            @about="emit('about')"
        />
        <div class="projects-page">
            <header class="projects-head">
                <h1>我的作品</h1>
                <div class="projects-tools">
                    <input
                        v-model="query"
                        type="search"
                        placeholder="搜索作品"
                        aria-label="搜索作品"
                    >
                    <select
                        v-model="sortMode"
                        aria-label="排序"
                    >
                        <option value="recent">
                            最近更新
                        </option>
                        <option value="name">
                            名称
                        </option>
                    </select>
                    <button
                        type="button"
                        class="site-fav-toggle"
                        :aria-pressed="onlyFavorites"
                        @click="onlyFavorites = !onlyFavorites"
                    >
                        只看收藏
                    </button>
                    <button
                        type="button"
                        class="site-btn-light"
                        @click="pickImport"
                    >
                        导入 .sb3/.tess
                    </button>
                    <button
                        type="button"
                        class="site-btn-primary"
                        @click="emit('create')"
                    >
                        新建作品
                    </button>
                    <input
                        ref="fileInput"
                        type="file"
                        accept=".sb3,.tess,application/zip"
                        class="site-import-input"
                        @change="onImportFile"
                    >
                </div>
            </header>

            <p
                v-if="props.failure"
                class="projects-message projects-message--error"
            >
                {{ props.failure }}
            </p>
            <p
                v-if="props.loading"
                class="projects-message"
            >
                正在读取作品库…
            </p>
            <p
                v-else-if="visibleItems.length === 0"
                class="projects-message"
            >
                {{ onlyFavorites ? '还没有收藏的作品。' : '还没有作品。新建一个开始吧。' }}
            </p>

            <ul class="project-grid">
                <li
                    v-for="item in visibleItems"
                    :key="item.id"
                    class="project-card"
                    @contextmenu.prevent="onContextMenu($event, item.id)"
                    @pointerdown="startPress($event, item.id)"
                    @pointermove="movePress($event)"
                    @pointerup="endPress"
                    @pointercancel="endPress"
                >
                    <button
                        type="button"
                        class="project-card__open"
                        @click="onCardClick(item.id)"
                    >
                        <span
                            class="project-card__cover"
                            :class="{'project-card__cover--neutral': !item.thumbnail}"
                        >
                            <img
                                v-if="item.thumbnail"
                                :src="item.thumbnail"
                                alt=""
                            >
                        </span>
                        <h3>{{ item.name }}</h3>
                        <p>
                            {{ subtitle(item) }}<span
                                v-if="item.missing"
                                class="project-card__missing"
                            > · 文件缺失</span>
                        </p>
                    </button>
                    <button
                        type="button"
                        class="project-card__fav"
                        :aria-pressed="item.favorite"
                        :aria-label="item.favorite ? '取消收藏' : '收藏'"
                        @click.stop="emit('favorite', item.id, !item.favorite)"
                    >
                        {{ item.favorite ? '★' : '☆' }}
                    </button>
                </li>
                <li class="project-card project-card--new">
                    <button
                        type="button"
                        class="project-card__open"
                        @click="emit('create')"
                    >
                        <span class="project-card__cover">＋</span>
                        <h3>新建作品</h3>
                        <p>从空白项目开始</p>
                    </button>
                </li>
            </ul>
        </div>

        <div
            v-if="menuId !== null"
            class="scratch-context-backdrop"
            @pointerdown="closeMenu"
        />
        <div
            v-if="menuId !== null"
            class="scratch-context-menu"
            :style="{left: `${menuPos.x}px`, top: `${menuPos.y}px`}"
            @click.stop
        >
            <button
                type="button"
                @click="duplicateFromMenu"
            >
                复制作品
            </button>
            <button
                type="button"
                @click="removeOrConfirmFromMenu"
            >
                {{ pendingDelete === menuId ? '确认删除' : '删除作品' }}
            </button>
        </div>
    </section>
</template>
