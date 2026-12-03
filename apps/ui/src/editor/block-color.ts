// 积木颜色映射：Rust 布局以 0xRRGGBBAA 返回分类 primary（槽位为 darken 值）。
// 这里把 primary 对到 --t-block-* 令牌；描边/图标分隔线用 secondary、菜单槽
// 用 quaternary（master settings/color-mode/default 的 blockColors 成组定义，
// tertiary 与 quaternary 同值且无独立消费点，不设令牌）。令牌名必须整串出现
// 在源码里（check-styles 静态扫描），所以下面的映射不用模板拼接。
// 高对比主题在 _tokens.scss 覆盖同名令牌，整体切换浅色盘。
// 数值与 core/src/engine/blocks/spec.rs 一致；音乐扩展与画笔同值，共用 pen。

/**
 * 分类基础色与 primary 令牌（含画笔与自制积木）。
 */
const BLOCK_FILL_TOKENS: readonly (readonly [number, string])[] = [
    [0x4c97ffff, '--t-block-motion'],
    [0x9966ffff, '--t-block-looks'],
    [0xcf63cfff, '--t-block-sound'],
    [0xffbf00ff, '--t-block-events'],
    [0xffab19ff, '--t-block-control'],
    [0x5cb1d6ff, '--t-block-sensing'],
    [0x59c059ff, '--t-block-operators'],
    [0xff8c1aff, '--t-block-variables'],
    [0xff6680ff, '--t-block-procedures'],
    [0x0fbd8cff, '--t-block-pen']
];

/**
 * 分类色按 Rust darken() 的通道 70% 规则加深，用于旧协议里的槽位 fill。
 *
 * @param color - 0xRRGGBBAA 颜色。
 * @returns 加深后的颜色。
 */
function darken(color: number): number {
    const r = (((color >> 24) & 0xff) * 70) / 100;
    const g = (((color >> 16) & 0xff) * 70) / 100;
    const b = (((color >> 8) & 0xff) * 70) / 100;
    return ((r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0;
}

/**
 * 填充色 → 可主题化 CSS 颜色；输入槽用 color-mix 跟随分类令牌。
 */
const BLOCK_FILL_STYLES: ReadonlyMap<number, string> = new Map(
    BLOCK_FILL_TOKENS.flatMap(([fill, token]) => [
        [fill, `var(${token})`] as const,
        [darken(fill), `color-mix(in srgb, var(${token}) 70%, var(--t-ui-black))`] as const
    ])
);

/**
 * Darken(primary) → 分类 primary 的反查表：槽位元素的 fill 是 darken 值， 分色时先还原成 primary 再查令牌。
 */
const BLOCK_PRIMARY_BY_DARKEN: ReadonlyMap<number, number> = new Map(
    BLOCK_FILL_TOKENS.map(([fill]) => [darken(fill), fill])
);

/**
 * Primary 填充色 → 描边/图标分隔线（secondary）令牌样式。
 */
const BLOCK_STROKE_STYLES: ReadonlyMap<number, string> = new Map([
    [0x4c97ffff, 'var(--t-block-motion-secondary)'],
    [0x9966ffff, 'var(--t-block-looks-secondary)'],
    [0xcf63cfff, 'var(--t-block-sound-secondary)'],
    [0xffbf00ff, 'var(--t-block-events-secondary)'],
    [0xffab19ff, 'var(--t-block-control-secondary)'],
    [0x5cb1d6ff, 'var(--t-block-sensing-secondary)'],
    [0x59c059ff, 'var(--t-block-operators-secondary)'],
    [0xff8c1aff, 'var(--t-block-variables-secondary)'],
    [0xff6680ff, 'var(--t-block-procedures-secondary)'],
    [0x0fbd8cff, 'var(--t-block-pen-secondary)']
]);

/**
 * 分类 primary（0xRRGGBBAA）→ 令牌名：字段编辑器用它把 Rust 默认盘 hex 换成当前主题令牌色（高对比切换后面板底色跟随积木浅色盘）。
 */
const BLOCK_TOKEN_NAMES: ReadonlyMap<number, string> = new Map(BLOCK_FILL_TOKENS);

/**
 * Primary 填充色 → 菜单槽底色（quaternary）令牌样式。
 */
const BLOCK_QUATERNARY_STYLES: ReadonlyMap<number, string> = new Map([
    [0x4c97ffff, 'var(--t-block-motion-quaternary)'],
    [0x9966ffff, 'var(--t-block-looks-quaternary)'],
    [0xcf63cfff, 'var(--t-block-sound-quaternary)'],
    [0xffbf00ff, 'var(--t-block-events-quaternary)'],
    [0xffab19ff, 'var(--t-block-control-quaternary)'],
    [0x5cb1d6ff, 'var(--t-block-sensing-quaternary)'],
    [0x59c059ff, 'var(--t-block-operators-quaternary)'],
    [0xff8c1aff, 'var(--t-block-variables-quaternary)'],
    [0xff6680ff, 'var(--t-block-procedures-quaternary)'],
    [0x0fbd8cff, 'var(--t-block-pen-quaternary)']
]);

/**
 * 由填充色反查分类 primary：传入本就是 primary 时原样返回。
 *
 * @param value - 积木或槽位元素的填充色（0xRRGGBBAA）。
 * @returns 分类 primary 色。
 */
export function blockPrimaryOf(value: number): number {
    return BLOCK_PRIMARY_BY_DARKEN.get(value) ?? value;
}

/**
 * 由分类 primary 反查令牌名：字段编辑器用它把 Rust 默认盘 hex 换成当前主题 令牌色，高对比主题切换后面板底色跟随积木浅色盘。
 *
 * @param primary - 分类 primary 色（0xRRGGBBAA）。
 * @returns 令牌名（如 `--t-block-motion`）；未知色返回 null。
 */
export function blockTokenNameOf(primary: number): string | null {
    return BLOCK_TOKEN_NAMES.get(primary) ?? null;
}

/**
 * 默认盘的槽位文字色（Rust 布局给彩色积木内文字的 0xFFFFFFFF 白字）。
 */
export const DEFAULT_BLOCK_TEXT_COLOR = 0xffffffff;

/**
 * 彩色积木内文字色：默认盘白字改读 --t-block-text 令牌（高对比才跟得上 黑字），其余（用户自定义色）原样返回 hex。直读 hex 会让高对比下留白字。
 *
 * @param textColor - 布局给出的文字色（0xRRGGBBAA）。
 * @returns CSS 颜色（令牌或 hex）。
 */
export function blockTextColorStyle(textColor: number): string {
    if (textColor === DEFAULT_BLOCK_TEXT_COLOR) {
        return 'var(--t-block-text)';
    }
    return cssColor(textColor);
}

/**
 * 0xRRGGBBAA → CSS 十六进制颜色。
 *
 * @param value - 0xRRGGBBAA 颜色。
 * @returns `#rrggbb`。
 */
export function cssColor(value: number): string {
    const r = (value >>> 24) & 0xff;
    const g = (value >>> 16) & 0xff;
    const b = (value >>> 8) & 0xff;
    return `#${[r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * 积木填充色的原色回退：作为 SVG fill 属性保留，style 绑定失效时仍能显示。
 *
 * @param value - 0xRRGGBBAA 颜色。
 * @returns `#rrggbb`。
 */
export function blockFillFallback(value: number): string {
    return cssColor(value);
}

/**
 * 积木填充色的可主题化样式；未知色回退为原色。
 *
 * @param value - 0xRRGGBBAA 颜色。
 * @returns CSS 颜色或 `var(--t-block-*)` / `color-mix()`。
 */
export function blockFillStyle(value: number): string {
    return BLOCK_FILL_STYLES.get(value) ?? cssColor(value);
}

/**
 * 积木描边色的可主题化样式（secondary）：未知色回退为填充色加深 70%。
 *
 * @param fill - 积木填充色（0xRRGGBBAA）。
 * @returns CSS 颜色或 `var(--t-block-*-secondary)`。
 */
export function blockStrokeStyle(fill: number): string {
    const primary = blockPrimaryOf(fill);
    return (
        BLOCK_STROKE_STYLES.get(primary) ??
        `color-mix(in srgb, ${blockFillStyle(primary)} 70%, var(--t-ui-black))`
    );
}

/**
 * 菜单槽底色的可主题化样式（quaternary）：未知色回退为填充色加深 70%。
 *
 * @param fill - 所属积木的填充色（0xRRGGBBAA）。
 * @returns CSS 颜色或 `var(--t-block-*-quaternary)`。
 */
export function blockQuaternaryStyle(fill: number): string {
    const primary = blockPrimaryOf(fill);
    return (
        BLOCK_QUATERNARY_STYLES.get(primary) ??
        `color-mix(in srgb, ${blockFillStyle(primary)} 70%, var(--t-ui-black))`
    );
}
