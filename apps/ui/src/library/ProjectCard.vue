<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, type CSSProperties} from 'vue';

import type {DesktopGitInfo, DesktopProjectSummary} from '@/platform';
import {useI18n, type MessageKey} from '@/i18n';

import LibraryIcon from './LibraryIcon.vue';
import {friendlyTime} from './friendly-time';
import {gitBranchLabel, isGitRepo} from './git-status';
import type {LibraryIconName} from './icons';

// 卡片菜单形态：PC 锚定下拉与触屏底部动作面板（「导出」直接开对话框，不进菜单）。
type CardMenuKind = 'more';

/**
 * 菜单行：PC 下拉与触屏面板共用同一份数据（文案键），避免两套文案漂移。
 */
interface CardMenuItem {
    readonly id: 'favorite' | 'rename' | 'duplicate' | 'remove';
    readonly labelKey: MessageKey;
    readonly icon: LibraryIconName;
    readonly danger?: boolean;
}

// 桌面下拉的宽度：master project-card-menu.tsx 的 DROPDOWN_WIDTH。
const DROPDOWN_WIDTH = 200;
// 桌面下拉的高度估算：master DROPDOWN_HEIGHT（4 个条目 × 48px + 内衬）。
const DROPDOWN_HEIGHT = 224;
// 下拉与视口边缘的最小间距：master 内为字面量 8。
const VIEWPORT_MARGIN = 8;
// 下拉与锚点按钮之间的间隙：master 内为字面量 6。
const ANCHOR_GAP = 6;

/**
 * 桌面下拉的视口坐标（左上角）。
 */
interface DropdownPosition {
    /**
     * 距视口左边缘的距离（px）。
     */
    readonly left: number;
    /**
     * 距视口上边缘的距离（px）。
     */
    readonly top: number;
}

// 当前语言与翻译函数。
const {t} = useI18n();

const props = defineProps<{
    item: DesktopProjectSummary;
    /**
     * 作品的 Git 识别结果；null / 缺省表示不是仓库或宿主未提供（不显示徽标）。
     */
    git?: DesktopGitInfo | null;
}>();

const emit = defineEmits<{
    open: [];
    relink: [];
    export: [];
    favorite: [favorite: boolean];
    rename: [];
    duplicate: [];
    remove: [];
}>();

// 当前展开的菜单；null 表示全部关闭。
const activeMenu = ref<CardMenuKind | null>(null);
// 是否使用触屏底部面板。
const sheet = ref(false);
// 「更多」按钮元素：桌面下拉按它定位。
const moreAnchorRef = ref<HTMLButtonElement | null>(null);
// 桌面下拉的视口坐标；null 表示未打开。
const dropdownPosition = ref<DropdownPosition | null>(null);
// 桌面下拉的定位样式：坐标由脚本算好后绑定，模板内不写带单位的字面量。
const dropdownStyle = computed<CSSProperties>(() => {
    const position = dropdownPosition.value;
    if (position === null) {
        return {};
    }
    return {left: `${position.left}px`, top: `${position.top}px`};
});

// 无缩略图时的封面首字。
const coverLetter = computed(() => Array.from(props.item.name.trim())[0] ?? 'T');
// 「更多」菜单四项，收藏文案随状态切换。
const moreItems = computed<readonly CardMenuItem[]>(() => [
    {
        id: 'favorite',
        labelKey: props.item.favorite ? 'library.card.unfavorite' : 'library.card.favorite',
        icon: props.item.favorite ? 'star-filled' : 'star'
    },
    {id: 'rename', labelKey: 'library.card.rename', icon: 'pencil'},
    {id: 'duplicate', labelKey: 'library.card.duplicate', icon: 'copy'},
    {id: 'remove', labelKey: 'library.card.remove', icon: 'trash', danger: true}
]);
// 当前菜单对应的行。
const activeItems = computed<readonly CardMenuItem[]>(() => {
    if (activeMenu.value === 'more') {
        return moreItems.value;
    }
    return [];
});
// 触屏面板标题：显示作品名。
const sheetTitle = computed(() => props.item.name);
// meta 行：missing 显示重新关联文案，否则显示相对时间；外部目录追加后缀。
const metaText = computed(() => {
    const base = props.item.missing
        ? t('library.card.missingMeta')
        : friendlyTime(props.item.updatedAt);
    return props.item.location === 'external' ? `${base}${t('library.card.externalSuffix')}` : base;
});
// 打开按钮的 aria 文案：missing 时语义是重新关联（master 同款）。
const openAriaLabel = computed(() =>
    props.item.missing
        ? t('library.card.ariaRelink', {name: props.item.name})
        : t('library.card.ariaOpen', {name: props.item.name})
);
// 卡片封面悬停提示：missing 时语义是重新关联。
const openHintText = computed(() =>
    props.item.missing ? t('library.card.relinkHint') : t('library.card.openHint')
);
// 是否显示 Git 角标（无 .git / 宿主未提供时静默不显示）。
const gitVisible = computed(() => isGitRepo(props.git));
// 徽标上的分支文本：分支名或 detached 短 SHA；空串只显示「Git」。
const gitBranch = computed(() => gitBranchLabel(props.git));
// 徽标的完整提示：有分支时「分支 xxx」，否则只说明是 Git 作品。
const gitTitle = computed(() =>
    gitBranch.value === '' ? t('git.badge') : t('git.branch', {branch: gitBranch.value})
);

/**
 * 判断当前是否触屏/粗指针设备；决定菜单用下拉还是底部面板。
 *
 * @returns 粗指针时为 true。
 */
function isCoarsePointer(): boolean {
    return window.matchMedia('(hover: none), (pointer: coarse)').matches;
}

/**
 * 算桌面下拉的视口坐标：贴锚点右下，放不下就翻到上方，并夹在视口内。
 *
 * 几何逐项对齐 master project-card-menu.tsx（宽 200 / 高 224 / 视口边距 8 / 锚点间隙 6），翻到上方时同样保留 8px 视口边距。
 *
 * @param anchor - 「更多」按钮元素。
 * @returns 视口坐标；锚点缺失时返回 null。
 */
function resolveDropdownPosition(anchor: HTMLElement | null): DropdownPosition | null {
    if (anchor === null) {
        return null;
    }
    const rect = anchor.getBoundingClientRect();
    const left = Math.min(
        Math.max(VIEWPORT_MARGIN, rect.right - DROPDOWN_WIDTH),
        window.innerWidth - DROPDOWN_WIDTH - VIEWPORT_MARGIN
    );
    const fitsBelow = rect.bottom + DROPDOWN_HEIGHT + VIEWPORT_MARGIN <= window.innerHeight;
    const top = fitsBelow
        ? rect.bottom + ANCHOR_GAP
        : Math.max(VIEWPORT_MARGIN, rect.top - DROPDOWN_HEIGHT - ANCHOR_GAP);
    return {left, top};
}

/**
 * 打开或切换卡片菜单。
 *
 * @param kind - 菜单类型。
 */
function openMenu(kind: CardMenuKind): void {
    const next = activeMenu.value === kind ? null : kind;
    activeMenu.value = next;
    sheet.value = next !== null && isCoarsePointer();
    // 桌面下拉按锚点定位；触屏面板与收起状态不需要坐标。
    dropdownPosition.value =
        next === null || sheet.value ? null : resolveDropdownPosition(moreAnchorRef.value);
}

/**
 * 关闭全部菜单。
 */
function closeMenu(): void {
    activeMenu.value = null;
    sheet.value = false;
    dropdownPosition.value = null;
}

/**
 * 执行菜单项：先关闭菜单，再向父组件发出意图。
 *
 * @param id - 菜单项标识。
 */
function handleMenuAction(id: CardMenuItem['id']): void {
    closeMenu();
    if (id === 'favorite') {
        emit('favorite', !props.item.favorite);
    } else if (id === 'rename') {
        emit('rename');
    } else if (id === 'duplicate') {
        emit('duplicate');
    } else if (id === 'remove') {
        emit('remove');
    }
}

/**
 * 点击卡片主体：missing 时发重新关联，否则发打开（master 同款分流）。
 */
function handleOpen(): void {
    if (props.item.missing) {
        emit('relink');
        return;
    }
    emit('open');
}

/**
 * Esc 关闭菜单。
 *
 * @param event - 键盘事件。
 */
function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
        closeMenu();
    }
}

/**
 * 视口滚动或缩放时关闭桌面下拉：锚点位置随之失效，留在原处会错位 （master project-card-menu.tsx 同款，触屏面板不受影响）。
 */
function handleViewportChange(): void {
    if (activeMenu.value !== null && !sheet.value) {
        closeMenu();
    }
}

onMounted(() => {
    document.addEventListener('keydown', handleKeydown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
});

onBeforeUnmount(() => {
    document.removeEventListener('keydown', handleKeydown);
    window.removeEventListener('resize', handleViewportChange);
    window.removeEventListener('scroll', handleViewportChange, true);
});
</script>

<template>
    <li
        class="project-card"
        :class="{
            'project-card--menu-open': activeMenu !== null,
            'project-card--missing': props.item.missing
        }"
    >
        <button
            type="button"
            class="project-card__open"
            :aria-label="openAriaLabel"
            @click="handleOpen"
        >
            <span class="project-card__cover" :data-hint="openHintText">
                <span
                    v-if="props.item.thumbnail"
                    class="project-card__thumb"
                    :style="{backgroundImage: `url(${props.item.thumbnail})`}"
                />
                <span v-else class="project-card__fallback">{{ coverLetter }}</span>
                <span v-if="props.item.favorite" class="project-card__badge">
                    <LibraryIcon name="star-filled" />
                    {{ t('library.card.favorited') }}
                </span>
                <span v-if="gitVisible" class="project-card__git" :title="gitTitle">
                    <span class="project-card__git-label">{{ t('git.badge') }}</span>
                    <span v-if="gitBranch !== ''" class="project-card__git-branch">
                        {{ gitBranch }}
                    </span>
                </span>
            </span>
            <span class="project-card__info">
                <span class="project-card__name">{{ props.item.name }}</span>
                <LibraryIcon class="project-card__chevron" name="chevron" />
            </span>
            <span class="project-card__time">{{ metaText }}</span>
        </button>

        <div class="project-card__tools">
            <button
                v-if="!props.item.missing"
                type="button"
                class="project-card__tool"
                :title="t('library.card.exportTitle')"
                @click="emit('export')"
            >
                <LibraryIcon name="export" />
                <span>{{ t('library.card.export') }}</span>
            </button>
            <button
                ref="moreAnchorRef"
                type="button"
                class="project-card__tool"
                @click="openMenu('more')"
            >
                <LibraryIcon name="more" />
                <span>{{ t('library.card.more') }}</span>
            </button>
        </div>

        <Teleport to="body">
            <div
                v-if="activeMenu !== null && !sheet"
                class="project-card__menu-backdrop"
                @click="closeMenu"
            />
            <div
                v-if="activeMenu !== null && !sheet && dropdownPosition !== null"
                class="menu project-card__menu"
                role="menu"
                :style="dropdownStyle"
            >
                <button
                    v-for="entry in activeItems"
                    :key="entry.id"
                    type="button"
                    class="menu__item"
                    :class="{'menu__item--danger': entry.danger}"
                    role="menuitem"
                    @click="handleMenuAction(entry.id)"
                >
                    <LibraryIcon class="project-card__menu-icon" :name="entry.icon" />
                    <span>{{ t(entry.labelKey) }}</span>
                </button>
            </div>
        </Teleport>

        <Teleport to="body">
            <Transition name="project-sheet">
                <div v-if="activeMenu !== null && sheet" class="project-sheet">
                    <div class="project-sheet__backdrop" @click="closeMenu" />
                    <div
                        class="project-sheet__panel"
                        role="dialog"
                        aria-modal="true"
                        :aria-label="sheetTitle"
                    >
                        <span class="project-sheet__handle" aria-hidden="true" />
                        <p class="project-sheet__title">{{ sheetTitle }}</p>
                        <button
                            v-for="entry in activeItems"
                            :key="entry.id"
                            type="button"
                            class="project-sheet__item"
                            :class="{'project-sheet__item--danger': entry.danger}"
                            @click="handleMenuAction(entry.id)"
                        >
                            <LibraryIcon class="project-card__menu-icon" :name="entry.icon" />
                            <span>{{ t(entry.labelKey) }}</span>
                        </button>
                    </div>
                </div>
            </Transition>
        </Teleport>
    </li>
</template>
