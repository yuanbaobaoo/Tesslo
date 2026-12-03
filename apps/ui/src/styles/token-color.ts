// Canvas/WebGL 无法直接使用 CSS var()：绘制时读取根节点上的令牌值。
// 颜色按当前 data-theme 缓存，避免每帧调用 getComputedStyle；主题切换时
// data-theme 变化会让缓存失效。
const _tokenColorCache = new Map<string, {theme: string; value: string}>();

/**
 * 当前主题标识；空串表示默认主题。
 *
 * @returns Data-theme 的属性值。
 */
function currentTheme(): string {
    return document.documentElement.dataset.theme ?? '';
}

/**
 * 读取当前主题下的 CSS 令牌颜色。
 *
 * @param name - CSS 自定义属性名（如 `--t-ui-white`）。
 * @returns 计算后的颜色字符串；非浏览器环境返回空串。
 */
export function readTokenColor(name: string): string {
    if (typeof document === 'undefined') {
        return '';
    }
    const theme = currentTheme();
    const cached = _tokenColorCache.get(name);
    if (cached !== undefined && cached.theme === theme) {
        return cached.value;
    }
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    // 空值不缓存：CSS 可能尚未注入，下一次绘制应重试。
    if (value !== '') {
        _tokenColorCache.set(name, {theme, value});
    }
    return value;
}
