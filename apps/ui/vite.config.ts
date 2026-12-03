import {fileURLToPath, URL} from 'node:url';

import vue from '@vitejs/plugin-vue';
import {defineConfig} from 'vite';

// Tauri 与 ArkWeb 共用同一份静态产物；构建基线放在相对路径下。
export default defineConfig({
    plugins: [vue()],
    base: './',
    resolve: {
        alias: {
            '@': fileURLToPath(new URL('./src', import.meta.url))
        }
    },
    // 每个 SCSS 入口（含 .vue 的 style 块）自动注入 mixin，组件样式无需逐文件 @use；
    // 只注入 mixin，不注入令牌，避免同一批 CSS 变量被重复输出。
    // Vite 8 只保留 modern compiler API（类型已移除 api 字段），故不再显式写
    // api: 'modern-compiler'；additionalData 仍是注入 mixin 的唯一入口。
    css: {
        preprocessorOptions: {
            scss: {
                additionalData: '@use "@/styles/mixins" as *;\n'
            }
        }
    },
    build: {
        target: 'es2022',
        outDir: 'dist',
        emptyOutDir: true,
        // 多页入口：主应用 + 独立播放器（scripts/build-player-template.mts
        // 把 player.html 及其产物内联成导出模板）
        rollupOptions: {
            input: {
                index: fileURLToPath(new URL('./index.html', import.meta.url)),
                player: fileURLToPath(new URL('./player.html', import.meta.url))
            }
        }
    }
});
