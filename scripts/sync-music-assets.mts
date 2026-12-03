// 把音乐扩展的采样素材复制到 `apps/ui/public/music/`：
// - `drums/<file>.mp3`：18 个鼓采样
// - `instruments/<dir>/<file>.mp3`：43 个乐器采样（21 件乐器）
//
// 素材源是 `resources/music`（从 master scratch-vm `scratch3_music/assets`
// 原样导出，目录与文件名保持一致）；输出目录不入库，随 `build:ui` 重建。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// 仓库根（本脚本在 scripts/ 下）
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 采样源
const sourceDir = path.join(repoRoot, 'resources/music');
// 输出目录
const outputDir = path.join(repoRoot, 'apps/ui/public/music');

/**
 * 递归复制目录下的 mp3（保持相对结构），返回复制的文件数。 只认 `*.mp3`：素材目录里的 README 等说明文件不进发布物。
 */
const copyMp3 = (source: string, target: string): number => {
    let count = 0;
    fs.mkdirSync(target, {recursive: true});
    for (const entry of fs.readdirSync(source, {withFileTypes: true})) {
        const from = path.join(source, entry.name);
        const to = path.join(target, entry.name);
        if (entry.isDirectory()) {
            count += copyMp3(from, to);
        } else if (entry.name.endsWith('.mp3')) {
            fs.copyFileSync(from, to);
            count += 1;
        }
    }
    return count;
};

fs.rmSync(outputDir, {recursive: true, force: true});
const count = copyMp3(sourceDir, outputDir);
console.log(`[music-assets] ${count} 个采样 -> apps/ui/public/music/`);
