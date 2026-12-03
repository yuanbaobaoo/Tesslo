<script setup lang="ts">
import type {LibraryIconName} from './icons';

// 作品库自用的小图标：菜单、卡片工具栏与空态都从这一处取，避免散落 SVG。
// 图标名由调用方显式传入；类型保证只使用已实现的图形。
const props = defineProps<{
    name: LibraryIconName;
}>();
</script>

<template>
    <svg
        class="library-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        focusable="false"
    >
        <template v-if="props.name === 'export'">
            <path d="M12 3v10m0 0l-4-4m4 4l4-4" />
            <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </template>
        <template v-else-if="props.name === 'star'">
            <path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />
        </template>
        <template v-else-if="props.name === 'star-filled'">
            <path
                d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"
                fill="currentColor"
                stroke="none"
            />
        </template>
        <template v-else-if="props.name === 'pencil'">
            <path d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10z" />
            <path d="M14 7l3 3" />
        </template>
        <template v-else-if="props.name === 'copy'">
            <rect x="9" y="9" width="11" height="11" rx="2" />
            <path d="M5 15V5a2 2 0 0 1 2-2h10" />
        </template>
        <template v-else-if="props.name === 'trash'">
            <path d="M4 7h16M9 7V5h6v2m-9 0l1 13h10l1-13M10 11v5M14 11v5" />
        </template>
        <template v-else-if="props.name === 'more'">
            <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
            <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
            <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
        </template>
        <template v-else>
            <path d="M9 5l7 7-7 7" />
        </template>
    </svg>
</template>
