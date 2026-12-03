// 素材库弹层的静态元数据：库类型、标题与分类标签（master lib/libraries/*-tags
// + tag-messages）。chips 配色不用这里管：master TagButton 全部用 looks-secondary
// 紫底、选中 data-primary 橙底，由组件样式经令牌统一提供。
//
// 展示文案不在本模块求值：只保存 i18n 键，组件按当前语言查表（切语言即时生效）。

import {t} from '../../i18n/index.ts';
import type {MessageKey} from '../../i18n/tree.ts';

/**
 * 素材库弹层类型。
 */
export type AssetLibraryKind = 'sprite' | 'costume' | 'backdrop' | 'sound';

/**
 * 「所有」标签 id（master library.jsx 的 ALL_TAG）。
 */
export const LIBRARY_TAG_ALL = 'all';

/**
 * 一个分类标签（chips 行里的一项）。
 */
export interface LibraryTag {
    /**
     * 标签 id（清单 tags 数组里的小写英文串）。
     */
    readonly id: string;
    /**
     * 标签展示名的 i18n 键。
     */
    readonly labelKey: MessageKey;
}

/**
 * 各库分类标签（顺序即 master 各 tags 文件的顺序；「所有」固定在最前）。
 */
export const LIBRARY_KIND_TAGS: Record<AssetLibraryKind, readonly LibraryTag[]> = {
    sprite: [
        {id: LIBRARY_TAG_ALL, labelKey: 'editor.library.tag.all'},
        {id: 'animals', labelKey: 'editor.library.tag.animals'},
        {id: 'people', labelKey: 'editor.library.tag.people'},
        {id: 'fantasy', labelKey: 'editor.library.tag.fantasy'},
        {id: 'dance', labelKey: 'editor.library.tag.dance'},
        {id: 'music', labelKey: 'editor.library.tag.music'},
        {id: 'sports', labelKey: 'editor.library.tag.sports'},
        {id: 'food', labelKey: 'editor.library.tag.food'},
        {id: 'fashion', labelKey: 'editor.library.tag.fashion'},
        {id: 'letters', labelKey: 'editor.library.tag.letters'}
    ],
    costume: [
        {id: LIBRARY_TAG_ALL, labelKey: 'editor.library.tag.all'},
        {id: 'animals', labelKey: 'editor.library.tag.animals'},
        {id: 'people', labelKey: 'editor.library.tag.people'},
        {id: 'fantasy', labelKey: 'editor.library.tag.fantasy'},
        {id: 'dance', labelKey: 'editor.library.tag.dance'},
        {id: 'music', labelKey: 'editor.library.tag.music'},
        {id: 'sports', labelKey: 'editor.library.tag.sports'},
        {id: 'food', labelKey: 'editor.library.tag.food'},
        {id: 'fashion', labelKey: 'editor.library.tag.fashion'},
        {id: 'letters', labelKey: 'editor.library.tag.letters'}
    ],
    backdrop: [
        {id: LIBRARY_TAG_ALL, labelKey: 'editor.library.tag.all'},
        {id: 'fantasy', labelKey: 'editor.library.tag.fantasy'},
        {id: 'music', labelKey: 'editor.library.tag.music'},
        {id: 'sports', labelKey: 'editor.library.tag.sports'},
        {id: 'outdoors', labelKey: 'editor.library.tag.outdoors'},
        {id: 'indoors', labelKey: 'editor.library.tag.indoors'},
        {id: 'space', labelKey: 'editor.library.tag.space'},
        {id: 'underwater', labelKey: 'editor.library.tag.underwater'},
        {id: 'patterns', labelKey: 'editor.library.tag.patterns'}
    ],
    sound: [
        {id: LIBRARY_TAG_ALL, labelKey: 'editor.library.tag.all'},
        {id: 'animals', labelKey: 'editor.library.tag.animals'},
        {id: 'effects', labelKey: 'editor.library.tag.effects'},
        {id: 'loops', labelKey: 'editor.library.tag.loops'},
        {id: 'notes', labelKey: 'editor.library.tag.notes'},
        {id: 'percussion', labelKey: 'editor.library.tag.percussion'},
        {id: 'space', labelKey: 'editor.library.tag.space'},
        {id: 'sports', labelKey: 'editor.library.tag.sports'},
        {id: 'voice', labelKey: 'editor.library.tag.voice'},
        {id: 'wacky', labelKey: 'editor.library.tag.wacky'}
    ]
};

/**
 * 各库标题的 i18n 键（官方 gui.spriteLibrary.chooseASprite 等四条）。
 */
const LIBRARY_KIND_TITLE_KEYS: Readonly<Record<AssetLibraryKind, MessageKey>> = {
    sprite: 'editor.library.titleSprite',
    costume: 'editor.library.titleCostume',
    backdrop: 'editor.library.titleBackdrop',
    sound: 'editor.library.titleSound'
};

/**
 * 取素材库标题（当前语言）。
 *
 * @param kind - 库类型。
 * @returns 标题文本。
 */
export function libraryKindTitle(kind: AssetLibraryKind): string {
    return t(LIBRARY_KIND_TITLE_KEYS[kind]);
}
