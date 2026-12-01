// 测试共用的路径与常量。
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

/**
 * 仓库根目录（从 tests/support 往上三层）。
 */
export const REPO_ROOT: string = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/**
 * 语料目录。
 */
export const CORPUS_DIR: string = `${REPO_ROOT}/tests/corpus`;

/**
 * 差分/金标准共用的拍长。
 */
export const STEP_MS = 1000 / 60;

/**
 * 比对拍数。
 */
export const TICKS = 64;
