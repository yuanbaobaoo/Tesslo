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
    build: {
        target: 'es2022',
        outDir: 'dist',
        emptyOutDir: true
    }
});
