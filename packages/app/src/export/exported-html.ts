// 单文件 HTML 执行文件的组装协议（P1 导出线）。
// 结构：player 模板（含内联 bundle）+ <script type="application/json"> 内嵌项目数据。
// 模板由 webpack.player 构建产物内联生成，宿主 AssetServer 从 rawfile 服务；
// 组装在 web 装配层（apps/host/ohos/web/src/exporter.ts）或宿主 ProjectServer 完成，
// 两侧共用本模块定义的占位符协议；本模块只做纯字符串处理。

// 数据块成员名（player.html 内嵌数据）
export const PLAYER_DATA_ELEMENT_ID = 'tesslo-player-data';

// 模板占位符（构建时由 scripts/inline-player-template.mts 替换为占位注释，
// 导出时替换为真实数据；title / favicon 同理）
export const PLAYER_PLACEHOLDER_DATA = '/*__TESSLO_PLAYER_DATA__*/';
export const PLAYER_PLACEHOLDER_TITLE = '__TESSLO_PLAYER_TITLE__';
// favicon 占位：<head> 内独占一行，导出时整段替换为 <link rel="icon"> 或空串
export const PLAYER_PLACEHOLDER_ICON = '__TESSLO_PLAYER_ICON__';

// 作品封面 dataURI 白名单：thumbnail 可能来自导入的 .tess，不可信——
// 字符集之外的内容（引号 / 尖括号 / 空白）一律拒绝，防止逃出 href 属性
const THUMBNAIL_DATAURI_PATTERN = /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+=*$/;
// 封面 dataURI 长度上限：320×240 JPEG 约 10–20KB，超限视为异常数据
const THUMBNAIL_MAX_LENGTH = 262144;

// 内嵌数据形状（player.tsx 解析目标）
export interface EmbeddedProjectData {
    readonly meta: {readonly name: string; readonly projectId: string};
    readonly project: unknown; // 纯净 Scratch 项目 JSON
    // md5ext → dataURI（data:<mime>;base64,xxxx）
    readonly assets: Record<string, string>;
}

// md5ext 扩展名 → MIME（素材内联用）
const MIME_BY_EXT: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    json: 'application/json'
};

/**
 * 素材字节表 → dataURI 映射（播放端零网络的关键）。
 *
 * @param assets - md5ext → 字节。
 * @returns md5ext → dataURI 字符串表。
 */
export const assetsToDataUriMap = (
    assets: ReadonlyMap<string, Uint8Array>
): Record<string, string> => {
    const map: Record<string, string> = {};
    for (const [memberName, bytes] of assets) {
        const dot: number = memberName.lastIndexOf('.');
        const extension: string = dot >= 0 ? memberName.substring(dot + 1).toLowerCase() : '';
        const mime: string = MIME_BY_EXT[extension] ?? 'application/octet-stream';
        let binary = '';
        const CHUNK = 0x8000; // 32KB 分段避免栈溢出
        for (let index = 0; index < bytes.length; index += CHUNK) {
            binary += String.fromCharCode(...bytes.subarray(index, index + CHUNK));
        }
        map[memberName] = `data:${mime};base64,${btoa(binary)}`;
    }
    return map;
};

/**
 * 内联 <script> 安全转义：`</script>` 会提前闭合标签。
 * JSON 文本用 `<\/`（JSON 合法转义，parse 后与 `</` 等价）。
 *
 * @param text - 待内联文本。
 * @returns 转义后文本。
 */
const escapeClosingScript = (text: string): string => text.replace(/<\//g, '<\\/');

/**
 * 生成 favicon <link>：封面是位图 dataURI 时注入，否则留空（浏览器回落默认图标）。
 *
 * @param thumbnail - tesslo.json 的 thumbnail（可能来自导入文件）。
 * @returns `<link rel="icon">` 标签或空串。
 */
export const buildIconLink = (thumbnail: string | null | undefined): string => {
    if (typeof thumbnail !== 'string' || thumbnail.length > THUMBNAIL_MAX_LENGTH ||
        !THUMBNAIL_DATAURI_PATTERN.test(thumbnail)) {
        return '';
    }
    return `<link rel="icon" href="${thumbnail}">`;
};

/**
 * 组装导出 HTML。
 * 数据块只注入模板自身的占位处（indexOf 定位），标题 / favicon 只作用于数据块之前的
 * <head>：项目内容（作品名、积木文本）里即使出现占位符串也不会被误替换。
 * head 段用 split/join 替换，避免 replace 的 $ 特殊语义。
 *
 * @param template - player 模板全文（含内联 bundle 与占位符）。
 * @param data - 内嵌项目数据。
 * @param thumbnail - 作品封面 dataURI（favicon 来源），缺省则不输出图标。
 * @returns 完整可执行 HTML 文本。
 * @throws Error 模板缺少数据占位符（模板与协议不匹配）。
 */
export const buildExportedHtml = (
    template: string,
    data: EmbeddedProjectData,
    thumbnail?: string | null
): string => {
    const dataIndex: number = template.indexOf(PLAYER_PLACEHOLDER_DATA);
    if (dataIndex < 0) {
        throw new Error('player template lacks the data placeholder');
    }
    // <title>：作品名（HTML 转义防注入）。favicon 先替换：图标内容是 base64，
    // 不含占位符串；后替换的标题即使含占位符串也只会作为字面文本保留
    const safeTitle: string = data.meta.name.replace(/[<>&]/g, '');
    const head: string = template.substring(0, dataIndex)
        .split(PLAYER_PLACEHOLDER_ICON).join(buildIconLink(thumbnail))
        .split(PLAYER_PLACEHOLDER_TITLE).join(safeTitle);
    const tail: string = template.substring(dataIndex + PLAYER_PLACEHOLDER_DATA.length);
    // 模板骨架已带数据块标签外壳，这里只注入 JSON 文本（含 </ 转义）
    return head + escapeClosingScript(JSON.stringify(data)) + tail;
};
