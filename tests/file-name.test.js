import test from 'node:test';
import assert from 'node:assert/strict';

import { sanitizeFileName } from '../apps/host/ohos/entry/src/main/ets/common/FileName.ts';

test('keeps a normal sb3 file name', () => {
  assert.equal(sanitizeFileName('Scratch作品.sb3'), 'Scratch作品.sb3');
});

test('replaces path separators and reserved characters', () => {
  assert.equal(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j.sb3'), 'a_b_c_d_e_f_g_h_i_j.sb3');
});

test('strips surrounding spaces and falls back for empty names', () => {
  assert.equal(sanitizeFileName('   '), 'tesslo.sb3');
  assert.equal(sanitizeFileName(''), 'tesslo.sb3');
});

test('falls back for dot-only names that would resolve to a directory', () => {
  assert.equal(sanitizeFileName('.'), 'tesslo.sb3');
  assert.equal(sanitizeFileName('..'), 'tesslo.sb3');
});

test('keeps traversal text but removes the separators', () => {
  assert.equal(sanitizeFileName('../../evil.sb3'), '.._.._evil.sb3');
});

test('strips control characters, including DEL', () => {
  assert.equal(sanitizeFileName('坏\u0000名\u001f字\u007f.txt'), '坏名字.txt');
});

test('strips trailing dots and spaces that Windows would silently drop', () => {
  assert.equal(sanitizeFileName('我的作品... '), '我的作品');
  assert.equal(sanitizeFileName('a. . .'), 'a');
  assert.equal(sanitizeFileName('作品 .tess'), '作品.tess');
});

test('avoids Windows reserved device names with or without an extension', () => {
  assert.equal(sanitizeFileName('CON'), '_CON');
  assert.equal(sanitizeFileName('con.txt'), '_con.txt');
  assert.equal(sanitizeFileName('aux.html'), '_aux.html');
  assert.equal(sanitizeFileName('COM1.tess'), '_COM1.tess');
  // only whole-stem matches count
  assert.equal(sanitizeFileName('console.txt'), 'console.txt');
  assert.equal(sanitizeFileName('com0'), 'com0');
});

test('caps the UTF-8 byte length of Chinese names, keeping the extension', () => {
  const capped = sanitizeFileName(`${'字'.repeat(200)}.html`);
  // 240-byte budget minus the 5-byte extension fits 78 CJK chars (234 bytes)
  assert.equal(capped, `${'字'.repeat(78)}.html`);
});

test('never splits a surrogate pair when truncating', () => {
  const emoji = '\u{1F600}';
  const capped = sanitizeFileName(`x${emoji.repeat(61)}.tess`);
  // 240 - 5 (.tess) = 235 bytes: "x" + 58 emoji (233 bytes); a 59th would need 4 more
  assert.equal(capped, `x${emoji.repeat(58)}.tess`);
  const lastEmojiUnit = capped.charCodeAt(capped.length - '.tess'.length - 1);
  assert.ok(lastEmojiUnit >= 0xDC00 && lastEmojiUnit <= 0xDFFF, 'ends with a complete emoji');
});
