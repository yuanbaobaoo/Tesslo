// 构建 wasm 核心并复制到 `apps/ui/public/wasm`，供 Vite 静态提供。
//
// wasm 是二进制生成物，不入库；`bun run build:ui` 会先跑本脚本，保证页面
// 与核心同源、版本一致。原生端（Tauri command）直接链接 core，不用这份。
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// 仓库根（本脚本在 scripts/ 下）
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// cargo 产物路径（crate 在 core/，target 也在 core/target）
const artifact = path.join(repoRoot, 'core/target/wasm32-unknown-unknown/release/tesslo_core.wasm');
// UI 静态目录
const outputDir = path.join(repoRoot, 'apps/ui/public/wasm');

execFileSync(
    'cargo',
    [
        'build',
        '--manifest-path',
        'core/Cargo.toml',
        '-p',
        'tesslo-core',
        '--release',
        '--target',
        'wasm32-unknown-unknown'
    ],
    {cwd: repoRoot, stdio: 'inherit'}
);

if (!fs.existsSync(artifact)) {
    throw new Error(`未找到 wasm 产物：${artifact}`);
}
fs.mkdirSync(outputDir, {recursive: true});
const output = path.join(outputDir, 'tesslo_core.wasm');
fs.copyFileSync(artifact, output);
const size = fs.statSync(output).size;
console.log(`[engine] ${path.relative(repoRoot, output)} (${Math.round(size / 1024)} KB)`);
