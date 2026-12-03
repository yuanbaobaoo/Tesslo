<script setup lang="ts">
// 素材库弹层（角色/造型/背景/声音）：按 scratch-gui library.jsx + modal.css 的
// 全屏形态复刻。组件只负责「展示 + 发出选中项」：数据经 loadMediaLibrary()
// 读取（模块级缓存），写工程 JSON 的流程由 EditorView 的 add* 在 select 事件里完成。
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import {libraryAssetUrl, loadMediaLibrary, type MediaLibrary} from '../../stage/media-library.ts';
import {filterLibraryItems} from './library-filter.ts';
import {buildLibraryItems, type AssetLibraryItem} from './library-model.ts';
import {
    LIBRARY_KIND_TAGS,
    LIBRARY_TAG_ALL,
    libraryKindTitle,
    type AssetLibraryKind
} from './library-tags.ts';
import {useI18n} from '@/i18n';

// 翻译函数（标题/标签/搜索与返回随语言切换）
const {t} = useI18n();
// 方向键 → 焦点移动步长（上下左右各一格）
const GRID_MOVE_DELTAS: Record<string, number> = {
    ArrowDown: 1,
    ArrowUp: -1,
    ArrowLeft: -1,
    ArrowRight: 1
};

// 模块级清单缓存：同一页面会话多次打开只 fetch 一次；失败不缓存以便重试。
let _libraryCache: Promise<MediaLibrary> | null = null;

/**
 * 读取清单（带模块级缓存）。
 *
 * @returns 媒体库清单。
 */
async function fetchLibrary(): Promise<MediaLibrary> {
    if (_libraryCache === null) {
        _libraryCache = loadMediaLibrary();
    }
    try {
        return await _libraryCache;
    } catch (cause) {
        _libraryCache = null;
        throw cause;
    }
}

const props = withDefaults(
    defineProps<{
        /**
         * 弹层类型：角色 / 造型 / 背景 / 声音。
         */
        kind: AssetLibraryKind;
        /**
         * 初始搜索词（默认为空）。
         */
        query?: string;
    }>(),
    {
        query: ''
    }
);

const emit = defineEmits<{
    close: [];
    select: [item: AssetLibraryItem];
}>();

// 清单数据（加载完成前置 null）
const library = ref<MediaLibrary | null>(null);
// 正在加载清单
const loading = ref(true);
// 加载失败的用户可见错误
const failure = ref('');
// 搜索词
const query = ref(props.query);
// 选中的分类标签 id（'all' = 不过滤）
const selectedTag = ref(LIBRARY_TAG_ALL);
// 键盘焦点的条目下标
const focusedIndex = ref(0);
// 搜索框引用（打开即聚焦）
const searchInput = ref<HTMLInputElement | null>(null);
// 条目网格引用（滚动回顶与键盘寻焦）
const gridElement = ref<HTMLElement | null>(null);
// 悬停试听的音频上下文
let audioContext: AudioContext | null = null;
// 当前试听声源（离开条目时停止）
let previewSource: AudioBufferSourceNode | null = null;
// 试听会话序号：解码是异步的，切换/离开后丢弃过期结果
let previewToken = 0;

// 当前库的标题（官方 zh-cn 文案）
const title = computed(() => libraryKindTitle(props.kind));
// 当前库的分类标签行
const tags = computed(() => LIBRARY_KIND_TAGS[props.kind]);
// 当前库的全量展示条目
const allItems = computed<readonly AssetLibraryItem[]>(() =>
    library.value === null ? [] : buildLibraryItems(library.value, props.kind)
);
// 分类 + 搜索过滤后的条目
const filteredItems = computed<readonly AssetLibraryItem[]>(() =>
    filterLibraryItems(allItems.value, selectedTag.value, query.value)
);

/**
 * 挂载：监听 Esc、加载清单并聚焦搜索框（master ModalFocus 语义）。
 */
onMounted(() => {
    window.addEventListener('keydown', handleWindowKeydown);
    void loadLibrary();
});

onBeforeUnmount(() => {
    window.removeEventListener('keydown', handleWindowKeydown);
    stopPreview();
    if (audioContext !== null) {
        void audioContext.close().catch(() => undefined);
        audioContext = null;
    }
});

/**
 * 筛选结果变化后：焦点回到第一个条目并滚动回顶（master scrollToTop）。
 */
watch(filteredItems, () => {
    focusedIndex.value = 0;
    gridElement.value?.scrollTo({top: 0});
});

/**
 * 弹层类型变化（同组件复用时）：清空搜索词与分类。
 */
watch(
    () => props.kind,
    () => {
        query.value = '';
        selectedTag.value = LIBRARY_TAG_ALL;
    }
);

/**
 * 弹层图标地址（public/icons/ 下的官方 SVG，随 baseURI 解析兼容相对 base）。
 *
 * @param name - 图标文件名。
 * @returns 图标 URL。
 */
function iconUrl(name: string): string {
    return new URL(`icons/${name}`, document.baseURI).href;
}

/**
 * 拉取清单数据；失败给出用户可见错误，弹层保持可关闭。
 */
async function loadLibrary(): Promise<void> {
    loading.value = true;
    failure.value = '';
    try {
        library.value = await fetchLibrary();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
        loading.value = false;
    }
    await nextTick();
    searchInput.value?.focus();
}

/**
 * 搜索输入：同步查询词并回到「所有」分类（master handleFilterChange）。
 *
 * @param event - 输入事件。
 */
function handleFilterInput(event: Event): void {
    query.value = (event.target as HTMLInputElement).value;
    selectedTag.value = LIBRARY_TAG_ALL;
}

/**
 * 清空搜索词并把焦点还给输入框（master handleFilterClear）。
 */
function clearQuery(): void {
    query.value = '';
    searchInput.value?.focus();
}

/**
 * 点击分类标签：清空搜索词并切换分类（master handleTagClick）。
 *
 * @param id - 标签 id。
 */
function selectTag(id: string): void {
    stopPreview();
    query.value = '';
    selectedTag.value = id;
}

/**
 * 网格键盘导航：方向键移动焦点条目。
 *
 * @param event - 键盘事件。
 */
function handleGridKeydown(event: KeyboardEvent): void {
    const delta = GRID_MOVE_DELTAS[event.key];
    if (delta === undefined || filteredItems.value.length === 0) {
        return;
    }
    event.preventDefault();
    const next = Math.min(Math.max(focusedIndex.value + delta, 0), filteredItems.value.length - 1);
    focusedIndex.value = next;
    focusItem(next);
}

/**
 * 把 DOM 焦点移到指定下标的条目按钮。
 *
 * @param index - 条目下标。
 */
function focusItem(index: number): void {
    const target = gridElement.value?.querySelector<HTMLButtonElement>(`[data-index='${index}']`);
    target?.focus();
}

/**
 * 条目悬停进入：声音条目开始试听（master sound-library 的 onItemMouseEnter）。
 *
 * @param item - 悬停的条目。
 */
function handleItemEnter(item: AssetLibraryItem): void {
    if (props.kind !== 'sound' || item.sound === undefined) {
        return;
    }
    void startPreview(item.sound.md5ext);
}

/**
 * 懒创建音频上下文（浏览器无 AudioContext 时放弃试听）。
 *
 * @returns 音频上下文。
 */
function ensureAudioContext(): AudioContext | null {
    if (audioContext !== null) {
        return audioContext;
    }
    const ContextCtor = window.AudioContext;
    if (ContextCtor === undefined) {
        return null;
    }
    audioContext = new ContextCtor();
    return audioContext;
}

/**
 * 悬停试听：拉取并解码素材后播放；解码期间悬停已切换则丢弃过期结果。
 *
 * @param md5ext - 声音素材名。
 */
async function startPreview(md5ext: string): Promise<void> {
    stopPreview();
    const context = ensureAudioContext();
    if (context === null) {
        return;
    }
    // 自动播放策略下 context 可能处于 suspended：申请恢复，恢复前无法出声
    if (context.state === 'suspended') {
        void context.resume().catch(() => undefined);
    }
    const token = previewToken + 1;
    previewToken = token;
    try {
        const response = await fetch(libraryAssetUrl(md5ext));
        if (!response.ok) {
            return;
        }
        const bytes = await response.arrayBuffer();
        if (token !== previewToken) {
            return;
        }
        const buffer = await context.decodeAudioData(bytes);
        if (token !== previewToken) {
            return;
        }
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start();
        previewSource = source;
        source.addEventListener('ended', () => {
            if (previewSource === source) {
                previewSource = null;
            }
        });
    } catch {
        // 试听是浏览辅助：单个素材解码失败保持安静，不打断挑选流程
    }
}

/**
 * 停止试听并让后续的过期解码结果全部丢弃。
 */
function stopPreview(): void {
    previewToken += 1;
    if (previewSource !== null) {
        previewSource.stop();
        previewSource = null;
    }
}

/**
 * 选中条目：交给父级写工程（EditorView 的 add* 流程）。
 *
 * @param item - 被选中的条目。
 */
function pick(item: AssetLibraryItem): void {
    stopPreview();
    emit('select', item);
}

/**
 * Esc 关闭弹层（与返回按钮同一条 close 事件）。
 *
 * @param event - 键盘事件。
 */
function handleWindowKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
        stopPreview();
        emit('close');
    }
}
</script>

<template>
    <div class="asset-library" role="dialog" aria-modal="true" :aria-label="title">
        <header class="asset-library__header">
            <button type="button" class="asset-library__back" @click="emit('close')">
                <img class="asset-library__back-icon" :src="iconUrl('icon--back.svg')" alt="" />
                <span>{{ t('editor.library.back') }}</span>
            </button>
            <span class="asset-library__title">{{ title }}</span>
        </header>
        <div class="asset-library__filter-bar">
            <div class="asset-library__filter">
                <img class="asset-library__filter-icon" :src="iconUrl('icon--filter.svg')" alt="" />
                <input
                    ref="searchInput"
                    :value="query"
                    class="asset-library__filter-input"
                    type="text"
                    :placeholder="t('editor.library.search')"
                    :aria-label="t('editor.library.search')"
                    @input="handleFilterInput"
                />
                <button
                    v-if="query !== ''"
                    type="button"
                    class="asset-library__filter-clear"
                    :aria-label="t('editor.library.clear')"
                    @click="clearQuery"
                >
                    <img :src="iconUrl('icon--x.svg')" alt="" />
                </button>
            </div>
            <div class="asset-library__divider" role="separator" aria-hidden="true" />
            <div class="asset-library__tags">
                <button
                    v-for="tag in tags"
                    :key="tag.id"
                    type="button"
                    class="asset-library__tag"
                    :class="{'asset-library__tag--active': selectedTag === tag.id}"
                    @click="selectTag(tag.id)"
                >
                    {{ t(tag.labelKey) }}
                </button>
            </div>
        </div>
        <div
            ref="gridElement"
            class="asset-library__grid"
            tabindex="-1"
            @keydown="handleGridKeydown"
        >
            <div v-if="loading" class="asset-library__state">
                {{ t('editor.library.loading') }}
            </div>
            <div v-else-if="failure !== ''" class="asset-library__state asset-library__failure">
                {{ failure }}
            </div>
            <template v-else>
                <button
                    v-for="(item, index) in filteredItems"
                    :key="item.key"
                    type="button"
                    class="asset-library__item"
                    :data-index="index"
                    @click="pick(item)"
                    @focus="focusedIndex = index"
                    @mouseenter="handleItemEnter(item)"
                    @mouseleave="stopPreview()"
                >
                    <span class="asset-library__thumb">
                        <img
                            v-if="item.thumbnail !== undefined"
                            class="asset-library__thumb-image"
                            :src="item.thumbnail"
                            :alt="item.name"
                            loading="lazy"
                        />
                        <img
                            v-else
                            class="asset-library__thumb-image asset-library__thumb-sound"
                            :src="iconUrl('lib-icon--sound.svg')"
                            :alt="item.name"
                            loading="lazy"
                        />
                        <span
                            v-if="kind === 'sound'"
                            class="asset-library__play"
                            aria-hidden="true"
                        >
                            <img :src="iconUrl('icon--play.svg')" alt="" />
                        </span>
                    </span>
                    <span class="asset-library__name">{{ item.name }}</span>
                </button>
            </template>
        </div>
    </div>
</template>

<style lang="scss" scoped>
/* 全屏弹层：master modal.css .modal-overlay + .modal-content.full-screen
   （铺满视口、浅蓝底），真机截图 21/22/32/41 同此形态。 */
.asset-library {
    position: fixed;
    inset: 0;
    z-index: var(--t-z-dialog);
    display: flex;
    flex-direction: column;
    background: var(--t-ui-secondary);
    color: var(--t-text-primary);
    font-family: var(--t-font-family);
}

/* 顶栏：3.125rem 紫色，左返回、中标题（master modal.css .header）。
   紫底上用白色焦点环，与顶栏/教程库头部一致。 */
.asset-library__header {
    position: relative;
    display: flex;
    flex-shrink: 0;
    align-items: center;
    height: 3.125rem;
    padding: 0 1rem;
    background: var(--t-looks-secondary);
    color: var(--t-ui-white);
    font-size: var(--t-font-size-lg);
    letter-spacing: 0.4px;
    --t-shadow-focus-color: var(--t-menu-bar-focus-color);
}

.asset-library__back {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0.75rem;
    border: 0;
    border-radius: var(--t-radius);
    background: transparent;
    color: var(--t-ui-white);
    font-family: inherit;
    font-weight: bold;
    cursor: pointer;
    @include transition-base(120ms);

    &:hover {
        background: var(--t-menu-bar-item-hover);
    }

    &:focus-visible {
        @include focus-ring(2px);
    }
}

.asset-library__back-icon {
    width: 1.25rem;
    height: 1.25rem;
}

.asset-library__title {
    position: absolute;
    left: 50%;
    white-space: nowrap;
    pointer-events: none;
    transform: translateX(-50%);
}

/* 筛选行：浅紫底（$looks-transparent），左搜索胶囊 + 分隔线 + 分类 chips
   （master library.css .filter-bar / .tag-wrapper）。 */
.asset-library__filter-bar {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    padding: 1rem;
    background: var(--t-looks-transparent);
    font-size: var(--t-font-size-md);
}

/* 搜索胶囊：白底、放大镜图标、聚焦加宽（master filter.css）。 */
.asset-library__filter {
    position: relative;
    display: flex;
    align-items: center;
    height: 2.5rem;
    border-radius: 10rem;
    background: var(--t-ui-white);

    &:focus-within {
        box-shadow: 0 0 0 0.25rem var(--t-looks-transparent);

        .asset-library__filter-input {
            width: 18.75rem;
        }
    }
}

.asset-library__filter-icon {
    position: absolute;
    left: 0;
    width: 1rem;
    height: 1rem;
    margin: 0.75rem 0.75rem 0.75rem 1rem;
    pointer-events: none;
}

.asset-library__filter-input {
    width: 11.5rem;
    height: 2.5rem;
    padding: 0.625rem 2rem 0.625rem 3rem;
    border: 0;
    background: transparent;
    color: var(--t-text-primary);
    font-family: inherit;
    font-size: var(--t-font-size-sm);
    letter-spacing: 0.15px;
    outline: none;
    cursor: text;
    transition: width 0.2s;

    &::placeholder {
        color: var(--t-text-primary);
        font-size: var(--t-font-size-md);
        letter-spacing: 0.15px;
        opacity: 0.5;
    }
}

.asset-library__filter-clear {
    position: absolute;
    right: 0.625rem;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    cursor: pointer;

    img {
        width: 0.5rem;
        height: 0.5rem;
    }

    &:focus-visible {
        @include focus-ring(2px);
    }
}

/* 搜索与标签之间的竖分隔线（master divider.css：虚线 + scaleY 拉伸）。 */
.asset-library__divider {
    align-self: stretch;
    margin: 0 0.75rem;
    border-right: 1px dashed var(--t-ui-black-transparent);
    transform: scaleY(1.39);
}

.asset-library__tags {
    display: flex;
    flex-wrap: wrap;
    row-gap: 0.5rem;
}

/* 分类 chips：紫底白字胶囊，选中换橙底（master tag-button.css）。 */
.asset-library__tag {
    height: 2.5rem;
    margin-right: 0.75rem;
    padding: 0.625rem 1rem;
    border: 0;
    border-radius: 1.375rem;
    background: var(--t-looks-secondary);
    color: var(--t-ui-white);
    font-family: inherit;
    font-size: var(--t-font-size-md);
    cursor: pointer;
    @include transition-base(120ms);

    &:focus-visible {
        @include focus-ring(2px);
    }
}

.asset-library__tag--active {
    background: var(--t-data-primary);
}

/* 条目网格：flex-wrap + 固定 10rem 卡片（master library.css .library-scroll-grid）。 */
.asset-library__grid {
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    align-content: flex-start;
    align-items: flex-start;
    justify-content: flex-start;
    padding: 0.5rem;
    overflow-y: auto;
    outline: none;
    @include scrollbar;
}

.asset-library__state {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    padding: 2rem 0;
    font-size: var(--t-font-size-md);
}

.asset-library__failure {
    color: var(--t-error-primary);
}

/* 条目卡：160×160 白卡、2px 灰边、hover/键盘焦点换紫边（master library-item.css）。 */
.asset-library__item {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    flex-basis: 10rem;
    max-width: 10rem;
    height: 10rem;
    margin: var(--t-space);
    padding: 1rem 1rem 0;
    border: 2px solid var(--t-ui-black-transparent);
    border-radius: var(--t-space);
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font-family: inherit;
    text-align: center;
    cursor: pointer;
    @include transition-base(120ms);

    /* 悬停与键盘焦点换紫边（master .library-item:hover）；默认不高亮，
       与真机截图 21 一致 */
    &:hover,
    &:focus {
        border-color: var(--t-looks-secondary);
    }

    &:focus-visible {
        @include focus-ring(2px);
    }
}

.asset-library__thumb {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 6.25rem;
}

.asset-library__thumb-image {
    max-width: 100%;
    max-height: 100%;
}

.asset-library__play {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 50%;
    background: var(--t-sound-primary);

    img {
        width: 50%;
    }
}

.asset-library__name {
    width: 80%;
    min-width: 0;
    margin: 0.25rem 0;
    overflow: hidden;
    font-size: var(--t-font-size-md);
    text-overflow: ellipsis;
    white-space: nowrap;
}
</style>
