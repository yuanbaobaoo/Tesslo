// 字段菜单的纯逻辑：静态项（wasm 出文案）与动态项（变量/角色/造型等
// 用户数据）拼接、分类 id → 显示名映射、STOP_OPTION 槽位过滤。
// 不碰 DOM 与 wasm 会话，node:test 可直接引用。

/**
 * 字段菜单的一个选项（与 CoreSession.fieldOptions 输出同构）。
 */
export interface FieldMenuOption {
    /**
     * 写回工程 JSON 的官方原始值。
     */
    readonly value: string;
    /**
     * 当前语言显示文案。
     */
    readonly label: string;
}

/**
 * 拼接静态项与动态项：静态项在前、动态项在后（任务口径），不改入参。
 *
 * @param staticItems - Wasm 输出的静态选项。
 * @param dynamicItems - 界面层拼出的动态选项（变量名/角色名等）。
 * @returns 新数组。
 */
export function mergeFieldMenuItems(
    staticItems: readonly FieldMenuOption[],
    dynamicItems: readonly FieldMenuOption[]
): FieldMenuOption[] {
    return [...staticItems, ...dynamicItems];
}

/**
 * 分类清单 → id 到显示名的只读映射（分类栏与标题栏查名用）。
 *
 * @param categories - `session.categories(locale)` 的输出。
 * @returns Id → 显示名。
 */
export function categoryNameMap(
    categories: readonly {readonly id: string; readonly name: string}[]
): ReadonlyMap<string, string> {
    return new Map(categories.map(category => [category.id, category.name]));
}

/**
 * STOP_OPTION 的槽位过滤：积木接下一段时官方只保留 other scripts。
 *
 * @param options - 静态选项（已按当前语言出文案）。
 * @param hasNext - 当前积木是否已经连接了下一段。
 * @returns 过滤后的选项（不修改入参）。
 */
export function filterStopOptions(
    options: readonly FieldMenuOption[],
    hasNext: boolean
): readonly FieldMenuOption[] {
    if (!hasNext) {
        return options;
    }
    return options.filter(option => option.value === 'other scripts in sprite');
}
