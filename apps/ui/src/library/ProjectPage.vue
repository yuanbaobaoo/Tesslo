<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import type {DesktopProjectHost, DesktopProjectMeta, DesktopProjectSummary} from '@tesslo/platform-adapter';

import {AssetCache} from '../stage/assets.ts';
import {Player} from '../stage/player.ts';

import SiteNav from './SiteNav.vue';

import './library.css';

// 作品详情页：布局照原型 .project-page（source.html 357–414 行），
// 但数据只说真话：喜欢/收藏/浏览/改编取本地宿主状态；探索/登录/评论
// 等纯云端能力按约定置灰禁用，不渲染假数据。
const props = defineProps<{
    projectId: string;
    host: DesktopProjectHost;
    projects: readonly DesktopProjectSummary[];
}>();

const emit = defineEmits<{
    edit: [];
    play: [];
    home: [];
    about: [];
    refresh: [];
}>();

// 绿旗图标路径（与编辑器同一官方图标源）
const iconUrl = (name: string): string => new URL(`icons/${name}`, document.baseURI).href;

// 元数据（tesslo.json）
const meta = ref<DesktopProjectMeta | null>(null);
// 工程文本（播放器加载用）
const projectJson = ref('');
// 加载/操作失败文案
const failure = ref('');
// 是否在加载
const loading = ref(true);
// 当前 tab：说明 / 注释 / 改编
const tab = ref<'notes' | 'comments' | 'remix'>('notes');
// 播放器是否已点绿旗
const running = ref(false);
// 改编（复制）出的子作品
const remixChildren = ref<readonly DesktopProjectSummary[]>([]);
// 画布引用
const canvas = ref<HTMLCanvasElement | null>(null);
// 播放器会话
let player: Player | null = null;
// 快速切换项目时只让最后一次加载生效
let loadToken = 0;

/** 摘要里的收藏态（App 刷新列表后自动跟上）。 */
const favorite = computed(() =>
    props.projects.find(project => project.id === props.projectId)?.favorite === true);

/** 改编计数（tesslo.json；旧项目缺省 0）。 */
const remixCount = computed(() => meta.value?.remixCount ?? 0);

/** 浏览计数（进入详情页 +1 后的本地值）。 */
const views = computed(() => meta.value?.views ?? 0);

/**
 * 相对时间：`今天` / `N 天前`；解析失败原样返回。
 *
 * @param iso - ISO 8601 时间。
 * @returns 展示文本。
 */
const daysAgo = (iso: string): string => {
    const time = new Date(iso).getTime();
    if (Number.isNaN(time)) {
        return iso;
    }
    const days = Math.floor((Date.now() - time) / 86_400_000);
    return days <= 0 ? '今天' : `${days} 天前`;
};

/**
 * 本地日期（YYYY-MM-DD）。
 *
 * @param iso - ISO 8601 时间。
 * @returns 日期文本。
 */
const localDate = (iso: string): string => {
    const time = new Date(iso);
    if (Number.isNaN(time.getTime())) {
        return iso.slice(0, 10);
    }
    return `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`;
};

/** 关于栏：创建来源与最近更新。 */
const aboutLine = computed(() => meta.value === null
    ? ''
    : `由 Tesslo 编辑器创建 · 更新于 ${localDate(meta.value.updatedAt)}`);

/** 收集改编出的子作品：扫一遍库内项目，取 remixOf 指向本作品的。 */
const loadRemixChildren = async (): Promise<void> => {
    const children: DesktopProjectSummary[] = [];
    for (const project of props.projects) {
        if (project.id === props.projectId) {
            continue;
        }
        try {
            const childMeta = await props.host.meta(project.id);
            if (childMeta.remixOf === props.projectId) {
                children.push(project);
            }
        } catch {
            // 单个项目读不出来不影响改编树。
        }
    }
    remixChildren.value = children;
};

/** 加载详情：元数据、工程、浏览计数与改编树。 */
const load = async (): Promise<void> => {
    const token = ++loadToken;
    loading.value = true;
    failure.value = '';
    tab.value = 'notes';
    try {
        const bundle = await props.host.read(props.projectId);
        const counted = await props.host.recordView(props.projectId);
        if (token !== loadToken) {
            return;
        }
        meta.value = counted;
        projectJson.value = JSON.stringify(bundle.project);
        await loadRemixChildren();
        if (token !== loadToken) {
            return;
        }
        loading.value = false;
        await mountPlayer();
    } catch (cause) {
        if (token !== loadToken) {
            return;
        }
        loading.value = false;
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 在 4:3 播放框里挂播放器（不自动运行，等绿旗）。 */
const mountPlayer = async (): Promise<void> => {
    const element = canvas.value;
    if (element === null || projectJson.value === '') {
        return;
    }
    player?.dispose();
    player = null;
    running.value = false;
    const assets = new AssetCache(md5ext => props.host.asset(props.projectId, md5ext));
    const session = new Player(element, next => {
        running.value = next.running;
    });
    try {
        await session.load(projectJson.value, assets);
        player = session;
    } catch (cause) {
        session.dispose();
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 绿旗。 */
const start = (): void => {
    player?.start();
};

/** 点赞 / 取消点赞（本地状态存 tesslo.json）。 */
const toggleLike = async (): Promise<void> => {
    const current = meta.value;
    if (current === null) {
        return;
    }
    failure.value = '';
    try {
        meta.value = await props.host.setLiked(props.projectId, !(current.liked === true));
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 收藏 / 取消收藏，并让父组件刷新列表（卡片爱心同步）。 */
const toggleFavorite = async (): Promise<void> => {
    failure.value = '';
    try {
        await props.host.setFavorite(props.projectId, !favorite.value);
        emit('refresh');
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

watch(() => props.projectId, () => {
    void load();
});

onMounted(() => {
    void load();
});

onBeforeUnmount(() => {
    loadToken += 1;
    player?.dispose();
    player = null;
});
</script>

<template>
    <section class="site-page">
        <SiteNav
            @home="emit('home')"
            @about="emit('about')"
        />
        <p
            v-if="failure"
            class="projects-message projects-message--error"
        >
            {{ failure }}
        </p>
        <p
            v-if="loading"
            class="projects-message"
        >
            正在打开作品…
        </p>
        <div class="project-page">
            <div class="project-main">
                <div class="project-stage">
                    <canvas ref="canvas" />
                    <button
                        type="button"
                        class="project-stage__flag"
                        aria-label="绿旗"
                        @click="start"
                    >
                        <img
                            :src="iconUrl('green-flag.svg')"
                            alt=""
                        >
                    </button>
                    <button
                        type="button"
                        class="project-stage__fullscreen"
                        aria-label="全屏播放"
                        @click="emit('play')"
                    >
                        <img
                            :src="iconUrl('fullscreen.svg')"
                            alt=""
                        >
                    </button>
                </div>
                <h1>{{ meta?.name ?? '…' }}</h1>
                <div class="project-meta">
                    <span class="site-avatar">T</span>
                    <span>作者 <b>Tesslo</b></span>
                    <span class="site-dot" />
                    <span>{{ meta === null ? '' : daysAgo(meta.updatedAt) }}</span>
                </div>
                <div class="project-tabs">
                    <button
                        type="button"
                        :class="{'is-active': tab === 'notes'}"
                        @click="tab = 'notes'"
                    >
                        说明
                    </button>
                    <button
                        type="button"
                        :class="{'is-active': tab === 'comments'}"
                        @click="tab = 'comments'"
                    >
                        注释
                    </button>
                    <button
                        type="button"
                        :class="{'is-active': tab === 'remix'}"
                        @click="tab = 'remix'"
                    >
                        改编
                    </button>
                </div>
                <div
                    v-if="tab === 'notes'"
                    class="project-instructions"
                >
                    <h2>操作说明</h2>
                    <p
                        v-if="meta?.instructions"
                    >
                        {{ meta.instructions }}
                    </p>
                    <p
                        v-else
                        class="project-empty"
                    >
                        还没有操作说明。
                    </p>
                    <h2>关于</h2>
                    <p>{{ aboutLine }}</p>
                </div>
                <div
                    v-else-if="tab === 'comments'"
                    class="project-instructions"
                >
                    <p class="project-empty">
                        暂无评论。评论需要云服务。
                    </p>
                </div>
                <div
                    v-else
                    class="project-instructions"
                >
                    <template v-if="remixChildren.length > 0">
                        <div
                            v-for="child in remixChildren"
                            :key="child.id"
                            class="remix-row"
                        >
                            <span class="site-avatar site-avatar--orange">T</span>
                            <span>{{ child.name }}</span>
                        </div>
                    </template>
                    <p
                        v-else
                        class="project-empty"
                    >
                        还没有改编作品。在"我的作品"里复制本作品，它就会出现在这里。
                    </p>
                </div>
            </div>
            <aside class="project-side">
                <div class="project-buttons">
                    <button
                        type="button"
                        :aria-pressed="meta?.liked === true"
                        @click="toggleLike"
                    >
                        ▼喜欢 <b>{{ meta?.liked === true ? 1 : 0 }}</b>
                    </button>
                    <button
                        type="button"
                        :aria-pressed="favorite"
                        @click="toggleFavorite"
                    >
                        {{ favorite ? '★' : '☆' }}收藏 <b>{{ favorite ? 1 : 0 }}</b>
                    </button>
                    <button
                        type="button"
                        class="site-btn-primary"
                        @click="emit('edit')"
                    >
                        编辑
                    </button>
                </div>
                <div class="project-stats">
                    <div>
                        <b>{{ views }}</b><span>浏览</span>
                    </div>
                    <div>
                        <b>{{ meta?.liked === true ? 1 : 0 }}</b><span>喜欢</span>
                    </div>
                    <div>
                        <b>{{ favorite ? 1 : 0 }}</b><span>收藏</span>
                    </div>
                    <div>
                        <b>{{ remixCount }}</b><span>改编</span>
                    </div>
                </div>
                <div class="remix-box">
                    <h3>改编树</h3>
                    <div class="remix-row">
                        <span class="site-avatar">T</span>
                        <span>{{ meta?.name ?? '…' }}</span>
                    </div>
                    <div
                        v-for="child in remixChildren"
                        :key="child.id"
                        class="remix-row"
                    >
                        <span class="site-avatar site-avatar--orange">T</span>
                        <span>{{ child.name }}</span>
                    </div>
                    <div
                        v-if="remixChildren.length === 0"
                        class="remix-row"
                    >
                        <span class="project-empty">还没有改编作品。</span>
                    </div>
                </div>
                <div class="comments">
                    <h3>评论 <span>0</span></h3>
                    <p class="project-empty">
                        暂无评论
                    </p>
                    <input
                        type="text"
                        class="comment-input"
                        placeholder="写下你的评论…"
                        disabled
                        aria-disabled="true"
                        title="需要云服务"
                    >
                </div>
            </aside>
        </div>
    </section>
</template>
