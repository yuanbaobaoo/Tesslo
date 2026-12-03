// 导出文件名清洗（对齐 master packages/app/src/export/file-name.ts）。
// 显示用的作品名由作品库的命名校验处理；本模块是「落盘文件名」的 web 侧关口，
// 生成三平台（HarmonyOS / macOS / Windows）均合法的文件名主体。

/**
 * 非法字符与控制字符：路径分隔符、Windows 文件名禁用字符与 C0 控制区。
 */
// eslint-disable-next-line no-control-regex -- 清洗控制字符正是该函数的职责
const FILENAME_FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

/**
 * 结尾的点与空格：Windows 会静默剥离，可能得到空名或与另一文件撞名。
 */
const FILENAME_TRAILING_DOTS = /[. ]+$/;

/**
 * Windows 保留设备名（含带扩展名形式，如 CON.txt），命中则加前缀避开。
 */
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/**
 * 文件名主体长度上限（UTF-16 码元）：给宿主追加扩展名、拼接路径留余量。
 */
const FILENAME_MAX_LENGTH = 60;

/**
 * 清洗后为空时的兜底名。
 */
const FALLBACK_FILE_NAME = '未命名作品';

/**
 * UTF-16 高位代理区间（截断不得劈开 emoji 等四字节字符）。
 */
const HIGH_SURROGATE_START = 0xd800;

/**
 * UTF-16 高位代理区间上界。
 */
const HIGH_SURROGATE_END = 0xdbff;

/**
 * 清洗导出文件名主体：去掉路径分隔符、系统非法字符与控制字符，剥离结尾的点/空格， 避开 Windows 保留设备名，压缩长度（不劈开代理对）。
 *
 * @param name - 作品名（注册表名称，用户可编辑）。
 * @returns 三平台均合法的文件名主体，不含扩展名，非空。
 */
export function sanitizeExportFileName(name: string): string {
    const clipped: string = name
        .replace(FILENAME_FORBIDDEN, '')
        .trim()
        .slice(0, FILENAME_MAX_LENGTH)
        .replace(FILENAME_TRAILING_DOTS, '');
    const lastCodeUnit: number = clipped.length > 0 ? clipped.charCodeAt(clipped.length - 1) : 0;
    const cutBySurrogate: boolean =
        lastCodeUnit >= HIGH_SURROGATE_START && lastCodeUnit <= HIGH_SURROGATE_END;
    // 去掉被截断的半个字符后，结尾可能又落在点/空格上，需再剥一次
    const base: string = (cutBySurrogate ? clipped.slice(0, -1) : clipped).replace(
        FILENAME_TRAILING_DOTS,
        ''
    );
    if (base.length === 0) {
        return FALLBACK_FILE_NAME;
    }
    return WINDOWS_RESERVED_NAME.test(base) ? `_${base}` : base;
}
