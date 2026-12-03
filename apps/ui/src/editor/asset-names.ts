/**
 * 素材改名纯逻辑（官方 scratch-vm 语义）： 名字顺延照 `StringUtil.unusedName`，积木引用同步照 `Blocks.updateAssetName`。 本模块不碰
 * Vue/播放器，可被单测直接引用。
 */

/**
 * 造型下拉字段的 sb3 字段名（looks_costume 菜单）。
 */
export const ASSET_FIELD_COSTUME = 'COSTUME';

/**
 * 背景下拉字段的 sb3 字段名（looks_backdrops 菜单）。
 */
export const ASSET_FIELD_BACKDROP = 'BACKDROP';

/**
 * 声音下拉字段的 sb3 字段名（sound_sounds_menu 菜单）。
 */
export const ASSET_FIELD_SOUND = 'SOUND_MENU';

/**
 * 去掉结尾数字（官方 StringUtil.withoutTrailingDigits：从末尾连续剥数字）。
 *
 * @param name - 原名。
 * @returns 去掉结尾数字后的前缀。
 */
export function stripTrailingDigits(name: string): string {
    let end = name.length - 1;
    while (end >= 0 && '0123456789'.includes(name.charAt(end))) {
        end -= 1;
    }
    return name.slice(0, end + 1);
}

/**
 * 生成不与现有名字冲突的名字（官方 StringUtil.unusedName： 不冲突原样返回； 冲突则剥掉结尾数字后从 2 起顺延）。
 *
 * @param name - 期望名字。
 * @param existingNames - 已占用的名字（不含本次改名的条目自身）。
 * @returns 唯一名字。
 */
export function unusedName(name: string, existingNames: readonly string[]): string {
    if (!existingNames.includes(name)) {
        return name;
    }
    const base = stripTrailingDigits(name);
    let suffix = 2;
    while (existingNames.includes(`${base}${suffix}`)) {
        suffix += 1;
    }
    return `${base}${suffix}`;
}

/**
 * 单个积木表里把引用旧名的字段值同步成新名（官方 Blocks.updateAssetName 的 sb3 形状版： 字段值是 [文本, id] 数组，改第 0 项）。
 *
 * @param blocks - 目标的积木表（sb3 形状）。
 * @param oldName - 旧素材名。
 * @param newName - 新素材名。
 * @param fieldNames - 要同步的字段名集合（COSTUME / BACKDROP / SOUND_MENU）。
 * @returns 是否至少同步了一处引用。
 */
export function syncAssetNameInBlocks(
    blocks: Record<string, Record<string, unknown>> | undefined,
    oldName: string,
    newName: string,
    fieldNames: readonly string[]
): boolean {
    if (blocks === undefined) {
        return false;
    }
    let touched = false;
    for (const blockId of Object.keys(blocks)) {
        const fields = blocks[blockId]?.['fields'] as Record<string, unknown> | undefined;
        if (fields === undefined) {
            continue;
        }
        for (const fieldName of fieldNames) {
            const field = fields[fieldName];
            if (Array.isArray(field) && field[0] === oldName) {
                field[0] = newName;
                touched = true;
            }
        }
    }
    return touched;
}
