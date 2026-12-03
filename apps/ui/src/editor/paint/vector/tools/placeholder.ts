// 占位工具工厂：尚未实现的矢量工具统一用本工厂生成不可用实例。
//
// 目标：工具条按真机 27 图全量展示 9 个工具（官方 mode-selector 行为），
// 未实现工具渲染为禁用态而不是隐藏；后续包（P2/P3/P4/P6）实现时
// 新建各自文件（实现 VectorTool 接口，参考 rect-tool.ts 模板）并在 index.ts
// 把注册表里的占位项替换为真实现一行即可。

import type {MessageKey} from '../../../../i18n/index.ts';
import type {VectorTool, VectorToolId} from './types.ts';

/**
 * 生成一个不可用的占位工具。
 *
 * @param id - 工具 id。
 * @param icon - 官方图标文件名。
 * @param labelKey - 工具名 i18n 键。
 * @returns 占位工具实例（isAvailable 恒 false，无任何事件回调）。
 */
export function createPlaceholderTool(
    id: VectorToolId,
    icon: string,
    labelKey: MessageKey
): VectorTool {
    return {
        id,
        icon,
        labelKey,
        isAvailable(): boolean {
            return false;
        }
    };
}
