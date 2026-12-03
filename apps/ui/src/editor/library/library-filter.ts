// 素材库弹层的筛选纯函数：复刻 master library.jsx getFilteredData 的规则。
// - 选中「所有」：按搜索词过滤，命中 = 条目名称或任一标签包含搜索词（不区分大小写）；
// - 选中具体分类：只按标签匹配（master 点标签时会清空搜索词，因此查询词不参与）。

import {LIBRARY_TAG_ALL} from './library-tags.ts';
import type {AssetLibraryItem} from './library-model.ts';

/**
 * 按当前分类与搜索词筛选条目。
 *
 * @param items - 全量展示条目。
 * @param selectedTag - 选中的标签 id（'all' 表示不过滤分类）。
 * @param query - 搜索词（trim 后不区分大小写）。
 * @returns 命中的条目列表。
 */
export function filterLibraryItems(
    items: readonly AssetLibraryItem[],
    selectedTag: string,
    query: string
): AssetLibraryItem[] {
    if (selectedTag !== LIBRARY_TAG_ALL) {
        const tag = selectedTag.toLowerCase();
        return items.filter(item => item.tags.some(entry => entry.toLowerCase() === tag));
    }
    const needle = query.trim().toLowerCase();
    if (needle === '') {
        return [...items];
    }
    return items.filter(
        item =>
            item.name.toLowerCase().includes(needle) ||
            item.tags.some(tagEntry => tagEntry.toLowerCase().includes(needle))
    );
}
