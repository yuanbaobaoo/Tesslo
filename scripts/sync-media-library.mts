// 从内置素材库挑一个精选子集，生成 `apps/ui/public/library/`：
// - `assets/<md5ext>`：素材字节（与项目素材同一命名）
// - `library.json`：角色 / 背景 / 造型清单（带旋转中心与分辨率）
//
// 素材源是 `resources/media`（原 20114 服务的离线镜像），元数据
// 来自 vendor 里的 Scratch 素材库 JSON；R6 删 vendor 前会把清单固化。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// 仓库根（本脚本在 scripts/ 下）
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 素材源
const sourceDir = path.join(repoRoot, 'resources/media');
// 官方素材库元数据（已固化到仓库，R6 后不再依赖 vendor）
const libraries = path.join(repoRoot, 'resources/library-meta');
// 输出目录
const outputDir = path.join(repoRoot, 'apps/ui/public/library');
const assetsDir = path.join(outputDir, 'assets');

// 完整素材库：直接使用官方 sprites/backdrops/costumes 清单。

/**
 * 造型/背景条目（library.json 形状）。
 */
interface CostumeEntry {
    name: string;
    assetId?: string;
    md5ext: string;
    dataFormat: string;
    bitmapResolution: number;
    rotationCenterX: number;
    rotationCenterY: number;
    tags?: string[];
}

/**
 * 声音条目。
 */
interface SoundEntry {
    name: string;
    assetId?: string;
    md5ext: string;
    dataFormat: string;
    rate: number;
    sampleCount: number;
    tags?: string[];
}

/**
 * 角色条目。
 */
interface SpriteEntry {
    name: string;
    tags?: string[];
    costumes: CostumeEntry[];
    sounds?: SoundEntry[];
}

/**
 * 读 JSON。
 */
const readJson = <T,>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;

/**
 * 复制一个素材并校验源文件存在。
 */
const copyAsset = (md5ext: string): void => {
    const source = path.join(sourceDir, md5ext);
    if (!fs.existsSync(source)) {
        throw new Error(`素材库缺少 ${md5ext}`);
    }
    fs.copyFileSync(source, path.join(assetsDir, md5ext));
};

const spritesRaw = readJson<
    Array<{name: string; tags?: string[]; costumes: CostumeEntry[]; sounds?: SoundEntry[]}>
>(path.join(libraries, 'sprites.json'));
const backdropsRaw = readJson<CostumeEntry[]>(path.join(libraries, 'backdrops.json'));
const costumesRaw = readJson<CostumeEntry[]>(path.join(libraries, 'costumes.json'));
const soundsRaw = readJson<SoundEntry[]>(path.join(libraries, 'sounds.json'));

// 角色级 tags 供库弹层的分类 chips 与搜索匹配（master sprite-library 的 spriteTags）；
// sounds 随源清单保留；造型/背景/声音条目原样透传源清单字段，tags 一并保留。
const sprites: SpriteEntry[] = spritesRaw.map(sprite => ({
    name: sprite.name,
    tags: sprite.tags,
    costumes: sprite.costumes,
    sounds: sprite.sounds
}));
const backdrops = backdropsRaw;
const costumes = costumesRaw;

fs.rmSync(outputDir, {recursive: true, force: true});
fs.mkdirSync(assetsDir, {recursive: true});
for (const sprite of sprites) {
    for (const costume of sprite.costumes) {
        copyAsset(costume.md5ext);
    }
}
for (const backdrop of backdrops) {
    copyAsset(backdrop.md5ext);
}
for (const costume of costumes) {
    copyAsset(costume.md5ext);
}
for (const sound of soundsRaw) {
    copyAsset(sound.md5ext);
}
fs.writeFileSync(
    path.join(outputDir, 'library.json'),
    JSON.stringify({sprites, backdrops, costumes, sounds: soundsRaw}, null, 2)
);
console.log(
    `[media-library] ${sprites.length} 角色 / ${backdrops.length} 背景 / ${costumes.length} 造型 / ${soundsRaw.length} 声音`
);
