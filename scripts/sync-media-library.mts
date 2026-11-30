// 从内置素材库挑一个精选子集，生成 `apps/ui/public/library/`：
// - `assets/<md5ext>`：素材字节（与项目素材同一命名）
// - `library.json`：角色 / 背景 / 造型清单（带旋转中心与分辨率）
//
// 素材源是 `packages/assets/library`（原 20114 服务的离线镜像），元数据
// 来自 vendor 里的 Scratch 素材库 JSON；R6 删 vendor 前会把清单固化。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// 仓库根（本脚本在 scripts/ 下）
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 素材源
const sourceDir = path.join(repoRoot, 'packages/assets/library');
// 官方素材库元数据
const libraries = path.join(repoRoot, 'vendor/scratch/scratch-gui/src/lib/libraries');
// 输出目录
const outputDir = path.join(repoRoot, 'apps/ui/public/library');
const assetsDir = path.join(outputDir, 'assets');

// 精选角色（名称需与 sprites.json 一致）
const SPRITES = [
    'Cat', 'Cat 2', 'Ball', 'Button1', 'Arrow1', 'Abby', 'Amon',
    'Basketball', 'Dinosaur1', 'Duck', 'Fish', 'Ghost'
] as const;
// 精选背景
const BACKDROPS = [
    'Arctic', 'Baseball 1', 'Blue Sky', 'Desert', 'Galaxy', 'Jungle',
    'Metro', 'Underwater 1'
] as const;
// 精选造型（添加到已有角色）
const COSTUMES = ['Ball-a', 'Cat 2', 'Star', 'Sun', 'Cloud', 'Arrow1-a', 'Abby-a', 'Amon'] as const;

/** 造型/背景条目（library.json 形状）。 */
interface CostumeEntry {
    name: string;
    assetId?: string;
    md5ext: string;
    dataFormat: string;
    bitmapResolution: number;
    rotationCenterX: number;
    rotationCenterY: number;
}

/** 角色条目。 */
interface SpriteEntry {
    name: string;
    costumes: CostumeEntry[];
}

/** 读 JSON。 */
const readJson = <T,>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;

/** 按名称取条目，缺失直接报错（避免默默生成空库）。 */
const pick = <T extends {name: string},>(items: T[], names: readonly string[], label: string): T[] => {
    const missing = names.filter(name => !items.some(item => item.name === name));
    if (missing.length > 0) {
        throw new Error(`${label} 缺少条目：${missing.join(', ')}`);
    }
    return names.map(name => {
        const item = items.find(candidate => candidate.name === name);
        if (item === undefined) {
            throw new Error(`${label} 找不到 ${name}`);
        }
        return item;
    });
};

/** 复制一个素材并校验源文件存在。 */
const copyAsset = (md5ext: string): void => {
    const source = path.join(sourceDir, md5ext);
    if (!fs.existsSync(source)) {
        throw new Error(`素材库缺少 ${md5ext}`);
    }
    fs.copyFileSync(source, path.join(assetsDir, md5ext));
};

const spritesRaw = readJson<Array<{name: string; costumes: CostumeEntry[]}>>(
    path.join(libraries, 'sprites.json')
);
const backdropsRaw = readJson<CostumeEntry[]>(path.join(libraries, 'backdrops.json'));
const costumesRaw = readJson<CostumeEntry[]>(path.join(libraries, 'costumes.json'));

const sprites: SpriteEntry[] = pick(spritesRaw, SPRITES, '角色').map(sprite => ({
    name: sprite.name,
    costumes: sprite.costumes
}));
const backdrops = pick(backdropsRaw, BACKDROPS, '背景');
const costumes = pick(costumesRaw, COSTUMES, '造型');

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
fs.writeFileSync(
    path.join(outputDir, 'library.json'),
    JSON.stringify({sprites, backdrops, costumes}, null, 2)
);
console.log(
    `[media-library] ${sprites.length} 角色 / ${backdrops.length} 背景 / ${costumes.length} 造型`
);
