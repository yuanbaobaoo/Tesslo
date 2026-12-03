// 积木引擎的显示语言：wasm ABI 的 locale 参数与文案出口的类型。

/**
 * 积木引擎的显示语言标识（wasm ABI 约定的字符串）。
 */
export type Locale = 'zh-cn' | 'en';

/**
 * 缺省语言：zh-cn，与 wasm 侧「空值回退 zh-cn」的向后兼容口径一致。
 */
export const DEFAULT_LOCALE: Locale = 'zh-cn';

/**
 * 分类名条目（`CoreSession.categories()` 的输出，与 core `CATEGORY_NAMES` 同序）。
 */
export interface CategoryName {
    /**
     * 稳定 ID（界面接线用）。
     */
    readonly id: string;
    /**
     * 当前语言显示名。
     */
    readonly name: string;
}

/**
 * 字段菜单的一个静态选项（`CoreSession.fieldOptions()` 的输出）。
 */
export interface FieldMenuOption {
    /**
     * 选项值（存工程 JSON 的官方原始值）。
     */
    readonly value: string;
    /**
     * 当前语言显示文案。
     */
    readonly label: string;
}
