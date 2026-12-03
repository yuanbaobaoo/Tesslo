// 剪贴板写入：优先 Clipboard API，失败回退临时 textarea + execCommand。
// 浏览器 mock 与 Tauri WKWebView 的剪贴板权限行为不同，调用方只需处理布尔结果。

/**
 * 把文本写入系统剪贴板。
 *
 * @param text - 待复制文本。
 * @returns 成功写入时为 true；两种方式都失败时为 false（调用方提示手动复制）。
 */
export async function copyText(text: string): Promise<boolean> {
    try {
        if (
            navigator.clipboard !== undefined &&
            typeof navigator.clipboard.writeText === 'function'
        ) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // 权限被拒 / 非安全上下文：继续走回退路径
    }
    let area: HTMLTextAreaElement | null = null;
    try {
        area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        return document.execCommand('copy');
    } catch {
        // 回退也失败：返回 false，由调用方给提示
        return false;
    } finally {
        if (area !== null) {
            area.remove();
        }
    }
}
