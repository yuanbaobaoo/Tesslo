// 积木显示列表解码测试：元素类别表与未知类别的处理。
//
// 解码表的顺序必须与 `core/src/abi/encode.rs` 的 `encode_block_element()` 一致；
// 表里没有的取值要报错，不能静默降级（否则图片字段会被画成积木轮廓）。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    BlockLayoutError,
    decodeBlockInputChecks,
    decodeBlockLayout,
    decodeBlockToolboxShadows
} from '../apps/ui/src/engine/wasm/blocks.ts';

/**
 * 写一个小端 u32。
 *
 * @param out - 字节缓冲。
 * @param value - 值。
 */
function pushU32(out: number[], value: number): void {
    out.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

/**
 * 写一个小端 u16。
 *
 * @param out - 字节缓冲。
 * @param value - 值。
 */
function pushU16(out: number[], value: number): void {
    out.push(value & 0xff, (value >>> 8) & 0xff);
}

/**
 * 写一个小端 f64。
 *
 * @param out - 字节缓冲。
 * @param value - 值。
 */
function pushF64(out: number[], value: number): void {
    const buffer = new ArrayBuffer(8);
    const view = new DataView(buffer);
    view.setFloat64(0, value, true);
    pushU32(out, view.getUint32(0, true));
    pushU32(out, view.getUint32(4, true));
}

/**
 * 写一个长度前缀字符串（u16 长度 + UTF-8 字节）。
 *
 * @param out - 字节缓冲。
 * @param text - 文本。
 */
function pushStr(out: number[], text: string): void {
    const bytes = new TextEncoder().encode(text);
    pushU16(out, bytes.length);
    for (const byte of bytes) {
        out.push(byte);
    }
}

/**
 * 造一条显示元素（字段按 `encode_block_element()` 的顺序写）。
 *
 * @param kind - 元素类别编码。
 * @param text - 元素文本。
 * @returns 字节缓冲。
 */
function encodeElement(kind: number, text: string): number[] {
    const out: number[] = [];
    pushU32(out, kind);
    pushF64(out, 0);
    pushF64(out, 0);
    pushF64(out, 24);
    pushF64(out, 24);
    pushU32(out, 0);
    pushU32(out, 0xffffffff);
    pushF64(out, 16);
    pushStr(out, text);
    pushStr(out, 'script-1');
    pushStr(out, 'block-1');
    pushStr(out, '');
    pushStr(out, '');
    pushU32(out, 0);
    pushStr(out, '');
    pushStr(out, '');
    pushStr(out, '');
    pushU32(out, 0);
    return out;
}

/**
 * 造一条显示列表。
 *
 * @param kinds - 各元素的类别编码与文本。
 * @returns 字节。
 */
function encodeLayout(entries: readonly {kind: number; text: string}[]): Uint8Array {
    const out: number[] = [];
    pushU32(out, entries.length);
    for (const entry of entries) {
        out.push(...encodeElement(entry.kind, entry.text));
    }
    return new Uint8Array(out);
}

test('显示列表解码：类别表与 core 的编码顺序一致', () => {
    const kinds = [
        'block',
        'text',
        'slot',
        'next-connector',
        'substack-connector',
        'c-open-foot',
        'else-row',
        'image-field'
    ];
    const bytes = encodeLayout(kinds.map((kind, index) => ({kind: index, text: kind})));

    const elements = decodeBlockLayout(bytes);

    assert.equal(elements.length, kinds.length);
    assert.deepEqual(
        elements.map(element => element.kind),
        kinds
    );
});

test('显示列表解码：图片字段（kind = 7）保留图片 id 与 24 × 24 几何', () => {
    const bytes = encodeLayout([{kind: 7, text: 'rotate-right'}]);

    const elements = decodeBlockLayout(bytes);

    assert.equal(elements.length, 1);
    assert.equal(elements[0].kind, 'image-field');
    assert.equal(elements[0].text, 'rotate-right');
    assert.equal(elements[0].w, 24);
    assert.equal(elements[0].h, 24);
});

test('显示列表解码：未知类别报错，不静默降级成积木', () => {
    const bytes = encodeLayout([{kind: 8, text: ''}]);

    assert.throws(() => decodeBlockLayout(bytes), BlockLayoutError);
});

test('check 登记表解码：只收 opcode / input 都是字符串的条目', () => {
    const payload = new TextEncoder().encode(
        JSON.stringify([
            {opcode: 'control_if', input: 'CONDITION'},
            {opcode: 'operator_and', input: 'OPERAND1'},
            {opcode: 1, input: 'X'},
            {input: 'X'}
        ])
    );

    const checks = decodeBlockInputChecks(payload);

    assert.deepEqual(checks, [
        {opcode: 'control_if', input: 'CONDITION'},
        {opcode: 'operator_and', input: 'OPERAND1'}
    ]);
});

test('check 登记表解码：载荷非法时按空表处理', () => {
    assert.deepEqual(decodeBlockInputChecks(new Uint8Array()), []);
    assert.deepEqual(decodeBlockInputChecks(new TextEncoder().encode('not json')), []);
});

test('调色板影子登记表解码：四个字段齐全才收', () => {
    const payload = new TextEncoder().encode(
        JSON.stringify([
            {opcode: 'operator_add', input: 'NUM1', shadow: 'math_number', text: '0'},
            {opcode: 'operator_add', input: 'NUM2', shadow: 'math_number'},
            {opcode: 'operator_add', input: 'NUM3', shadow: 'math_number', text: '0', extra: 1}
        ])
    );

    const shadows = decodeBlockToolboxShadows(payload);

    assert.deepEqual(shadows, [
        {opcode: 'operator_add', input: 'NUM1', shadow: 'math_number', text: '0'},
        {opcode: 'operator_add', input: 'NUM3', shadow: 'math_number', text: '0'}
    ]);
});
