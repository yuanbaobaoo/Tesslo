// 建议文件名为空或只剩路径占位符时的兜底名，保证 Picker 始终有可用的文件名
const FALLBACK_FILE_NAME: string = 'tesslo.sb3';
// 路径分隔符与系统非法字符：替换为下划线（HarmonyOS 自身只禁 /，这里按三平台最严口径）
const FORBIDDEN_CHARS: RegExp = /[\\/:*?"<>|]/g;
// 控制字符（含 DEL）：不可见，Windows 与多数文件系统均不接受
// eslint-disable-next-line no-control-regex -- 清洗控制字符是该函数的职责
const CONTROL_CHARS: RegExp = /[\u0000-\u001f\u007f]/g;
// 结尾的点与空格：Windows 会静默剥离，可能得到空名或与另一文件撞名
const TRAILING_DOTS_AND_SPACES: RegExp = /[. ]+$/;
// Windows 保留设备名（含带扩展名形式，如 CON.txt）
const WINDOWS_RESERVED_NAME: RegExp = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
// 文件名 UTF-8 字节上限：主流文件系统单个成员上限 255 字节，给路径拼接留余量
const MAX_FILE_NAME_BYTES: number = 240;
// 视为扩展名的最大长度（字符）：更长的"扩展名"当作主体的一部分
const MAX_EXTENSION_LENGTH: number = 16;
// UTF-16 高位代理区间（截断不得劈开 emoji 等四字节字符）
const HIGH_SURROGATE_START: number = 0xD800;
const HIGH_SURROGATE_END: number = 0xDBFF;

/**
 * 统计字符串的 UTF-8 字节数（文件系统按字节限制文件名长度，中文占 3 字节）。
 * @param text 待统计文本
 * @returns UTF-8 字节数
 */
function utf8ByteLength(text: string): number {
  let total: number = 0;
  for (let index: number = 0; index < text.length; index += 1) {
    const code: number = text.charCodeAt(index);
    if (code < 0x80) {
      total += 1;
    } else if (code < 0x800) {
      total += 2;
    } else if (code < HIGH_SURROGATE_START || code > 0xDFFF) {
      total += 3;
    } else if (code <= HIGH_SURROGATE_END) {
      // 代理对按 4 字节计，跳过紧随的低位
      total += 4;
      index += 1;
    }
  }
  return total;
}

/**
 * 按主体 / 扩展名切分：扩展名 = 最后一个点之后、长度不超过上限，且点不在开头。
 * @param name 已清洗的文件名
 * @returns [主体, 扩展名（含点，可为空）]
 */
function splitExtension(name: string): string[] {
  const dot: number = name.lastIndexOf('.');
  const extension: string = dot > 0 ? name.substring(dot) : '';
  if (extension.length === 0 || extension.length > MAX_EXTENSION_LENGTH) {
    return [name, ''];
  }
  return [name.substring(0, dot), extension];
}

/**
 * 把主体按 UTF-8 字节截断到预算内，不劈开代理对。
 * @param stem 文件名主体
 * @param budget 允许的最大 UTF-8 字节数
 * @returns 截断后的主体
 */
function truncateStem(stem: string, budget: number): string {
  if (utf8ByteLength(stem) <= budget) {
    return stem;
  }
  let end: number = 0;
  let used: number = 0;
  while (end < stem.length) {
    const code: number = stem.charCodeAt(end);
    const isSurrogatePair: boolean = code >= HIGH_SURROGATE_START && code <= HIGH_SURROGATE_END;
    const width: number = isSurrogatePair ? 4 : (code < 0x80 ? 1 : (code < 0x800 ? 2 : 3));
    if (used + width > budget) {
      break;
    }
    used += width;
    end += isSurrogatePair ? 2 : 1;
  }
  return stem.substring(0, end);
}

/**
 * 清洗 Web 下载建议的文件名：去掉路径分隔符、系统非法字符与控制字符，
 * 剥离结尾的点/空格，避开 Windows 保留设备名，按 UTF-8 字节限制长度，空名回退。
 * 返回结果可直接用于应用 cache 路径和 Picker 的 newFileNames。
 * @param suggested Web 侧提供的建议文件名
 * @returns 三平台（HarmonyOS / macOS / Windows）均合法的文件名
 */
export function sanitizeFileName(suggested: string): string {
  const cleaned: string = suggested
    .replace(FORBIDDEN_CHARS, '_')
    .replace(CONTROL_CHARS, '')
    .trim()
    .replace(TRAILING_DOTS_AND_SPACES, '');
  if (cleaned.length === 0) {
    return FALLBACK_FILE_NAME;
  }
  const parts: string[] = splitExtension(cleaned);
  const budget: number = MAX_FILE_NAME_BYTES - utf8ByteLength(parts[1]);
  // 截断后结尾可能又落在点/空格上，需再剥一次
  let stem: string = truncateStem(parts[0], budget).replace(TRAILING_DOTS_AND_SPACES, '');
  if (stem.length === 0) {
    return FALLBACK_FILE_NAME;
  }
  if (WINDOWS_RESERVED_NAME.test(stem)) {
    stem = `_${stem}`;
  }
  return stem + parts[1];
}
