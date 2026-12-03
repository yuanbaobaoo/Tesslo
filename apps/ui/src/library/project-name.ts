// 作品名称清洗与校验：删除文件系统非法字符、截断到 60 个 UTF-16 码元，
// 并区分“空名称”与“只包含特殊字符”两种错误文案（master PM-L03/L15）。
// 文案走 i18n（文案键见 i18n/messages/zh-cn.ts 的 projectName 命名空间）。
import {t} from '../i18n/index.ts';

const NAME_MAX_LENGTH = 60;
const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|]/g;
// 至少包含一个文字或数字，纯标点/空格视为“只包含特殊字符”。
const MEANINGFUL_NAME_CHARS = /[\p{L}\p{N}]/u;

/**
 * 名称校验结果：成功时带清洗后的名称，失败时带提示文案。
 */
export type ProjectNameValidation =
    | {
          readonly ok: true;
          readonly name: string;
      }
    | {
          readonly ok: false;
          readonly message: string;
      };

/**
 * 清洗作品名称：删除文件系统非法字符与控制字符、合并空白、截断到 60 码元。
 *
 * @param raw - 用户输入的原始名称。
 * @returns 可用于落盘与展示的名称。
 */
export function sanitizeProjectName(raw: string): string {
    return Array.from(raw)
        .filter(char => {
            const code = char.codePointAt(0) ?? 0;
            return code >= 0x20 && code !== 0x7f;
        })
        .join('')
        .replace(ILLEGAL_NAME_CHARS, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, NAME_MAX_LENGTH)
        .trim();
}

/**
 * 校验并清洗作品名称。
 *
 * @param raw - 用户输入的原始名称。
 * @returns 校验结果；调用方按 `ok` 分支处理。
 */
export function validateProjectName(raw: string): ProjectNameValidation {
    const name = sanitizeProjectName(raw);
    if (name === '') {
        return {ok: false, message: t('projectName.empty')};
    }
    if (!MEANINGFUL_NAME_CHARS.test(name)) {
        return {ok: false, message: t('projectName.specialOnly')};
    }
    return {ok: true, name};
}
