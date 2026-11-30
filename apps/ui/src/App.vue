<script setup lang="ts">
import {computed, ref} from 'vue';

// 骨架阶段只验证栈与壳的装载；面板随后按 features/ 逐个落地。
const ready = ref(false);
const stack = computed(() => 'Vue 3 + TypeScript + Vite');
const host = computed(() => {
    const candidate = (globalThis as {__TAURI_INTERNALS__?: unknown}).__TAURI_INTERNALS__;
    return candidate === undefined ? '浏览器 / ArkWeb' : 'Tauri';
});
</script>

<template>
    <main class="shell">
        <header class="shell__bar">
            <h1>Tesslo</h1>
            <span class="shell__host">{{ host }}</span>
        </header>

        <section class="shell__body">
            <h2>前端骨架</h2>
            <p>{{ stack }}</p>
            <button
                type="button"
                @click="ready = !ready"
            >
                {{ ready ? '已就绪' : '检查环境' }}
            </button>
            <p
                v-if="ready"
                class="shell__hint"
            >
                下一步：接入 <code>@tesslo/platform-adapter</code> 与 wasm 运行时。
            </p>
        </section>
    </main>
</template>
