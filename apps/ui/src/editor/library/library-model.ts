// 素材库弹层的纯数据模型：把清单条目统一成「展示条目」，并给出剥掉 tags 的
// 选中载荷。载荷形状与 EditorView 现有内联 PickerItem 等价——不携带清单 tags，
// 这样 EditorView 的 add* 流程原样接回时不会把 tags 写进工程 JSON。

import {
    libraryAssetUrl,
    type LibraryCostume,
    type LibrarySound,
    type LibrarySprite,
    type MediaLibrary
} from '../../stage/media-library.ts';
import type {AssetLibraryKind} from './library-tags.ts';

/**
 * 造型载荷（清单字段，不含 tags）。
 */
export interface CostumePayload {
    readonly name: string;
    readonly assetId?: string;
    readonly md5ext: string;
    readonly dataFormat: string;
    readonly bitmapResolution: number;
    readonly rotationCenterX: number;
    readonly rotationCenterY: number;
}

/**
 * 声音载荷（清单字段，不含 tags）。
 */
export interface SoundPayload {
    readonly name: string;
    readonly assetId?: string;
    readonly md5ext: string;
    readonly dataFormat: string;
    readonly rate: number;
    readonly sampleCount: number;
}

/**
 * 角色载荷（造型/声音同步剥掉 tags）。
 */
export interface SpritePayload {
    readonly name: string;
    readonly costumes: readonly CostumePayload[];
    readonly sounds: readonly SoundPayload[];
}

/**
 * 弹层展示条目：筛选用 name/tags，渲染用 thumbnail，选中回传 payload。
 */
export interface AssetLibraryItem {
    /**
     * 列表 key（master constructKey：直接用名称）。
     */
    readonly key: string;
    readonly name: string;
    /**
     * 条目全部标签（含 chips 之外的标签，搜索匹配用）。
     */
    readonly tags: readonly string[];
    readonly thumbnail?: string;
    readonly sprite?: SpritePayload;
    readonly costume?: CostumePayload;
    readonly sound?: SoundPayload;
}

/**
 * 造型条目 → 无 tags 载荷。
 *
 * @param costume - 清单造型条目。
 * @returns 可安全写进工程 JSON 的造型载荷。
 */
export function toCostumePayload(costume: LibraryCostume): CostumePayload {
    const payload: CostumePayload = {
        name: costume.name,
        md5ext: costume.md5ext,
        dataFormat: costume.dataFormat,
        bitmapResolution: costume.bitmapResolution,
        rotationCenterX: costume.rotationCenterX,
        rotationCenterY: costume.rotationCenterY
    };
    if (costume.assetId !== undefined) {
        return {...payload, assetId: costume.assetId};
    }
    return payload;
}

/**
 * 声音条目 → 无 tags 载荷。
 *
 * @param sound - 清单声音条目。
 * @returns 可安全写进工程 JSON 的声音载荷。
 */
export function toSoundPayload(sound: LibrarySound): SoundPayload {
    const payload: SoundPayload = {
        name: sound.name,
        md5ext: sound.md5ext,
        dataFormat: sound.dataFormat,
        rate: sound.rate,
        sampleCount: sound.sampleCount
    };
    if (sound.assetId !== undefined) {
        return {...payload, assetId: sound.assetId};
    }
    return payload;
}

/**
 * 角色条目 → 无 tags 载荷（嵌套造型/声音一并剥掉）。
 *
 * @param sprite - 清单角色条目。
 * @returns 可安全写进工程 JSON 的角色载荷。
 */
export function toSpritePayload(sprite: LibrarySprite): SpritePayload {
    return {
        name: sprite.name,
        costumes: sprite.costumes.map(costume => toCostumePayload(costume)),
        // 旧清单可能没有 sounds 字段：缺省为空数组，与 EditorView addSprite 的 sounds: [] 一致
        sounds: (sprite.sounds ?? []).map(sound => toSoundPayload(sound))
    };
}

/**
 * 把清单展开成当前库的展示条目（角色缩略图取第一个造型，声音用喇叭图标）。
 *
 * @param library - 媒体库清单。
 * @param kind - 弹层类型。
 * @returns 展示条目列表。
 */
export function buildLibraryItems(
    library: MediaLibrary,
    kind: AssetLibraryKind
): AssetLibraryItem[] {
    if (kind === 'sprite') {
        return library.sprites.map(sprite => ({
            key: `sprite-${sprite.name}`,
            name: sprite.name,
            tags: sprite.tags ?? [],
            thumbnail: libraryAssetUrl(sprite.costumes[0]?.md5ext ?? ''),
            sprite: toSpritePayload(sprite)
        }));
    }
    if (kind === 'sound') {
        return library.sounds.map(sound => ({
            key: `sound-${sound.name}`,
            name: sound.name,
            tags: sound.tags ?? [],
            sound: toSoundPayload(sound)
        }));
    }
    const costumes = kind === 'backdrop' ? library.backdrops : library.costumes;
    return costumes.map(costume => ({
        key: `costume-${costume.name}`,
        name: costume.name,
        tags: costume.tags ?? [],
        thumbnail: libraryAssetUrl(costume.md5ext),
        costume: toCostumePayload(costume)
    }));
}
