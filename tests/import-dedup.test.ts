// 导入去重纯函数单测（PM-L12）：projectId 权威身份优先，内容指纹兜底。
//
// 口径对齐 master packages/app/src/launcher/project-list.tsx：只有非空且非
// 'pending' 的 projectId 才参与身份匹配。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    findDuplicate,
    type ExistingProjectIdentity,
    type ImportIdentity
} from '../apps/ui/src/library/import-dedup.ts';

// 待导入文件：同一 projectId、不同内容指纹。
const INCOMING: ImportIdentity = {projectId: 'p1', fingerprint: 'ffffffffffffffff'};

/**
 * 造一条作品库候选记录。
 *
 * @param id - 注册表 ID。
 * @param name - 作品名。
 * @param projectId - 工程元数据里的项目 ID。
 * @param fingerprint - 内容指纹。
 * @returns 候选记录。
 */
function existingOf(
    id: string,
    name: string,
    projectId: string,
    fingerprint: string
): ExistingProjectIdentity {
    return {id, name, projectId, fingerprint};
}

test('去重：projectId 命中（内容不同也命中）', () => {
    const result = findDuplicate({
        incoming: INCOMING,
        existing: [existingOf('p1', '旧作品', 'p1', '0000000000000000')]
    });
    assert.deepEqual(result, {name: '旧作品'});
});

test('去重：projectId 不匹配时退回内容指纹', () => {
    const result = findDuplicate({
        incoming: INCOMING,
        existing: [
            existingOf('p2', '同内容作品', 'p2', 'ffffffffffffffff'),
            existingOf('p3', '别的作品', 'p3', '1111111111111111')
        ]
    });
    assert.deepEqual(result, {name: '同内容作品'});
});

test('去重：projectId 与指纹都不命中时为 null', () => {
    const result = findDuplicate({
        incoming: INCOMING,
        existing: [
            existingOf('p2', '别的作品', 'p2', '0000000000000000'),
            existingOf('p3', '另一个', 'p3', '1111111111111111')
        ]
    });
    assert.equal(result, null);
});

test('去重：pending / 空 projectId 不参与身份匹配', () => {
    const pending = findDuplicate({
        incoming: {projectId: 'pending', fingerprint: 'aaaaaaaaaaaaaaaa'},
        existing: [existingOf('p9', '同占位作品', 'pending', '0000000000000000')]
    });
    assert.equal(pending, null);

    const empty = findDuplicate({
        incoming: {projectId: '', fingerprint: 'bbbbbbbbbbbbbbbb'},
        existing: [existingOf('p8', '空身份作品', '', '0000000000000000')]
    });
    assert.equal(empty, null);
});

test('去重：projectId 命中优先于指纹命中', () => {
    const result = findDuplicate({
        incoming: INCOMING,
        existing: [
            existingOf('p2', '指纹作品', 'p2', 'ffffffffffffffff'),
            existingOf('p1', '身份作品', 'p1', '0000000000000000')
        ]
    });
    assert.deepEqual(result, {name: '身份作品'});
});

test('去重：空指纹不做退路匹配', () => {
    const result = findDuplicate({
        incoming: {projectId: '', fingerprint: ''},
        existing: [existingOf('p2', '空气作品', '', '')]
    });
    assert.equal(result, null);
});
