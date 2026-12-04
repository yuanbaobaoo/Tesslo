// 导出对话框纯逻辑（对齐 master packages/app/src/launcher/export-dialog.tsx）：
// 三格式清单、busy 两段文案状态机与成功 Toast 文案。不含 DOM 与宿主调用，
// 供 ExportDialog.vue 与作品库/编辑器接线层共用。文案走 i18n（文案键见
// i18n/messages/zh-cn.ts 的 export 命名空间）。

import {t, type MessageKey} from '../i18n/index.ts';

import {sanitizeExportFileName} from '../engine/formats/file-name.ts';
import type {ExportDelivery} from '../platform/desktop.ts';
import {exportTargetLabel} from '../platform/desktop.ts';

/**
 * 导出格式标识（与 master 装配层 exporter 的 ExportFormat 对齐）。
 */
export type ExportFormatId = 'tess' | 'sb3' | 'html';

/**
 * 导出格式选项（对话框里的一条可点项；文案为 i18n 键，展示时经 t() 求值）。
 */
export interface ExportFormatOption {
    /**
     * 格式标识（confirm 事件载荷）。
     */
    readonly id: ExportFormatId;
    /**
     * 选项名文案键（如「工程文件（.tess）」）。
     */
    readonly labelKey: MessageKey;
    /**
     * 说明文案键。
     */
    readonly descriptionKey: MessageKey;
    /**
     * 落盘扩展名（不带点）。
     */
    readonly extension: string;
}

// 三格式清单：顺序即对话框展示顺序，.tess 在首位为默认（PM-X01）。
export const EXPORT_FORMATS: readonly ExportFormatOption[] = [
    {
        id: 'tess',
        labelKey: 'export.format.tess.label',
        descriptionKey: 'export.format.tess.description',
        extension: 'tess'
    },
    {
        id: 'sb3',
        labelKey: 'export.format.sb3.label',
        descriptionKey: 'export.format.sb3.description',
        extension: 'sb3'
    },
    {
        id: 'html',
        labelKey: 'export.format.html.label',
        descriptionKey: 'export.format.html.description',
        extension: 'html'
    }
];

// 默认导出格式（master：.tess 工程文件）。
export const DEFAULT_EXPORT_FORMAT_ID: ExportFormatId = 'tess';

/**
 * 取导出格式的落盘扩展名。
 *
 * @param format - 格式标识。
 * @returns 扩展名（不带点，如 'tess'）。
 */
export function exportExtension(format: ExportFormatId): string {
    return EXPORT_FORMATS.find(option => option.id === format)?.extension ?? format;
}

/**
 * 导出 busy 阶段（事件驱动，与宿主导出链路一一对应）。
 */
export type ExportBusyStage =
    /**
     * 组装导出字节 / 分块落盘中。
     */
    | 'prepare'
    /**
     * 等待系统保存框（「请在弹出的保存窗口中选择位置…」只在这一段出现）。
     */
    | 'pick-location'
    /**
     * 选定位置后的写入阶段。
     */
    | 'writing';

/**
 * Busy 文案状态机：按导出阶段返回当前应显示的文案。
 *
 * 「请在弹出的保存窗口中选择位置…」只在等待系统保存框时出现（阶段由 宿主导出链路的回调驱动，不再按固定延时切换）。
 *
 * @param stage - 当前 busy 阶段。
 * @returns 当前 busy 文案（当前语言）。
 */
export function busyTextForStage(stage: ExportBusyStage): string {
    return stage === 'pick-location' ? t('export.busyPickLocation') : t('export.busyPrepare');
}

/**
 * 导出成功 Toast 文案：已导出「{清洗后的作品名}」.{扩展名}。 文件名主体经 sanitizeExportFileName 清洗（PM-X03 口径）。
 *
 * @param name - 作品名称（注册表名称，可能含非法字符）。
 * @param extension - 扩展名（不带点，如 'tess'）。
 * @returns Toast 文案（当前语言）。
 */
export function exportSuccessMessage(name: string, extension: string): string {
    return t('export.success', {name: sanitizeExportFileName(name), extension});
}

/**
 * 导出成功 Toast 文案（带实际保存位置）。
 *
 * 宿主模式经过系统保存框后显示实际落盘位置：桌面是绝对路径，鸿蒙是系统选择器 给的 URI（展示时取文件名，URI 串对用户没有意义）；浏览器模式（锚点下载， `savedPath` 为
 * null）沿用不带路径的文案。
 *
 * @param name - 作品名称（注册表名称，可能含非法字符）。
 * @param extension - 扩展名（不带点，如 'tess'）。
 * @param savedPath - 实际保存位置；null = 无宿主路径（锚点下载）。
 * @returns Toast 文案（当前语言）。
 */
export function exportSavedMessage(
    name: string,
    extension: string,
    savedPath: string | null
): string {
    if (savedPath === null) {
        return exportSuccessMessage(name, extension);
    }
    return t('export.successPath', {
        name: sanitizeExportFileName(name),
        path: exportTargetLabel(savedPath)
    });
}

/**
 * 导出成功 Toast 文案（按交付结果分流）。
 *
 * 浏览器锚点下载（delivery 为 null）沿用不带路径的文案；宿主系统保存框成功 显示实际落盘路径；保存框不可用（E_UNSUPPORTED）回退到作品库导出目录时
 * 说明回退原因并带上实际落盘路径。
 *
 * @param name - 作品名称（注册表名称，可能含非法字符）。
 * @param extension - 扩展名（不带点，如 'tess'）。
 * @param delivery - 宿主导出结果；null = 浏览器锚点下载。
 * @returns Toast 文案（当前语言）。
 */
export function exportDeliveryMessage(
    name: string,
    extension: string,
    delivery: ExportDelivery | null
): string {
    if (delivery === null) {
        return exportSuccessMessage(name, extension);
    }
    if (delivery.fallback) {
        return t('export.unsupportedFallback', {path: delivery.path});
    }
    return exportSavedMessage(name, extension, delivery.path);
}
