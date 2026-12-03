// .sprite3 单角色导出：sb3 的子集。project.json 只含目标角色一个 target，
// 素材只带它实际引用的（costumes/sounds 的 md5ext），monitors 清空（监视器
// 属于整工程，不随角色走），extensions 收敛为该角色积木用到的扩展；官方
// Scratch 与本仓 sb3 读取路径（sb3ToTess）都按「单 target 工程」直接解包。
import JSZip from 'jszip';
import {TessFormatError} from './tess-meta.ts';

const PROJECT_MEMBER = 'project.json';

// 核心扩展表（照 master scratch-vm serializeBlocks 的 CORE_EXTENSIONS 口径）：
// opcode 首段前缀不在表内 → 该 target 依赖对应扩展，需写进 extensions
const CORE_EXTENSIONS: readonly string[] = [
    'argument',
    'colour',
    'control',
    'data',
    'event',
    'looks',
    'math',
    'motion',
    'operator',
    'procedures',
    'sensing',
    'sound'
];

/**
 * 从积木 opcode 提取非核心扩展 ID。
 *
 * 照 master `getExtensionIdForOpcode`：取首个 `_` 前缀，非 [\w-] 字符替换为 `-`；核心前缀或空前缀返回 null。
 *
 * @param opcode - 积木 opcode。
 * @returns 扩展 ID；该积木属核心类时为 null。
 */
function extensionIdForOpcode(opcode: string): string | null {
    const index = opcode.indexOf('_');
    if (index < 0) return null;
    const prefix = opcode.substring(0, index).replace(/[^\w-]/g, '-');
    if (prefix.length === 0 || CORE_EXTENSIONS.includes(prefix)) return null;
    return prefix;
}

/**
 * 收集一个 target 引用的素材名（md5ext）：costumes + sounds。
 *
 * @param target - Sb3 形状的 target 对象。
 * @returns 引用的 md5ext 列表（可能含重复，由调用方去重）。
 */
function collectTargetAssets(target: Record<string, unknown>): string[] {
    const names: string[] = [];
    for (const list of [target.costumes, target.sounds]) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
            const md5ext = (item as {md5ext?: unknown})?.md5ext;
            if (typeof md5ext === 'string' && md5ext.length > 0) {
                names.push(md5ext);
            }
        }
    }
    return names;
}

/**
 * 组装 .sprite3 单角色导出字节。
 *
 * 工程 JSON 已是 sb3 形状（纯净 Scratch 工程），直接裁剪：targets 只留指定 角色、monitors 清空、extensions 收敛为该角色积木实际用到的扩展、meta
 * 原样 保留；zip 压缩用 DEFLATE（与官方 sb3 产物一致）。
 *
 * @param project - Sb3 形状的工程 JSON。
 * @param targetIndex - 要导出的角色在 targets 里的下标（舞台也可导出）。
 * @param assets - 全工程素材表（md5ext → 字节）。
 * @returns .sprite3 字节。
 * @throws TessFormatError 工程形状非法 / 下标越界 / 引用的素材缺失。
 */
export const buildSprite3 = async (
    project: unknown,
    targetIndex: number,
    assets: ReadonlyMap<string, Uint8Array>
): Promise<ArrayBuffer> => {
    if (typeof project !== 'object' || project === null) {
        throw new TessFormatError('project is not an object');
    }
    const source = project as Record<string, unknown>;
    const targets = source.targets;
    if (
        !Array.isArray(targets) ||
        !Number.isInteger(targetIndex) ||
        targetIndex < 0 ||
        targetIndex >= targets.length
    ) {
        throw new TessFormatError(`sprite3 target index out of range: ${String(targetIndex)}`);
    }
    const raw = targets[targetIndex];
    if (typeof raw !== 'object' || raw === null) {
        throw new TessFormatError(`sprite3 target at ${targetIndex} is not an object`);
    }
    const sprite = raw as Record<string, unknown>;

    // 素材只带被引用的；引用缺失按导出损坏直接拒绝（写出去也是废文件）
    const usedAssets = new Map<string, Uint8Array>();
    for (const md5ext of collectTargetAssets(sprite)) {
        const bytes = assets.get(md5ext);
        if (bytes === undefined) {
            throw new TessFormatError(`sprite3 asset missing from project: ${md5ext}`);
        }
        usedAssets.set(md5ext, bytes);
    }

    const usedExtensions = new Set<string>();
    const blocks = sprite.blocks;
    if (typeof blocks === 'object' && blocks !== null) {
        for (const block of Object.values(blocks as Record<string, unknown>)) {
            const opcode = (block as {opcode?: unknown})?.opcode;
            if (typeof opcode !== 'string') continue;
            const extensionId = extensionIdForOpcode(opcode);
            if (extensionId !== null) usedExtensions.add(extensionId);
        }
    }

    const spriteProject: Record<string, unknown> = {
        ...source,
        targets: [sprite],
        monitors: [],
        extensions: [...usedExtensions]
    };

    const zip = new JSZip();
    zip.file(PROJECT_MEMBER, JSON.stringify(spriteProject));
    for (const [md5ext, bytes] of usedAssets) {
        zip.file(md5ext, bytes);
    }
    return zip.generateAsync({type: 'arraybuffer', compression: 'DEFLATE'});
};
