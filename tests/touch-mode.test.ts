// 触屏交互（N2-A）纯逻辑单测：开关解析顺序、阈值表、双击判定、
// 「滚动 vs 拖拽」方向判定与删除区命中判定。
// 纯函数无 DOM 依赖，node:test 直接引用源模块。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    parseTouchSetting,
    readTouchQuery,
    resolveTouchEnabled,
    setTouchMode,
    syncTouchFromPreferences,
    useTouchMode
} from '../apps/ui/src/editor/touch/touch-mode.ts';
import {removePreference, setPreference} from '../apps/ui/src/platform/prefs.ts';
import {
    DELETE_ZONE_INSET_PX,
    DELETE_ZONE_SIZE_PX,
    MOUSE_THRESHOLDS,
    TOUCH_THRESHOLDS,
    deleteZoneRect,
    isInDeleteZone,
    resolveThresholds
} from '../apps/ui/src/editor/touch/thresholds.ts';
import {classifyPaletteGesture, isDoubleTap} from '../apps/ui/src/editor/touch/gestures.ts';

// 本地存储键（与 touch-mode.ts 的 TOUCH_STORAGE_KEY 同值）
const TOUCH_STORAGE_KEY = 'tesslo.touch';

/**
 * Node 测试用的最小 window 替身：只覆盖触屏档位持久化用到的成员。
 */
interface WindowStub {
    localStorage: {
        getItem: (key: string) => string | null;
        setItem: (key: string, value: string) => void;
        removeItem: (key: string) => void;
    };
    dispatchEvent: (event: Event) => boolean;
}

test('开关档位解析：只认 on/off/auto，其余为 null', () => {
    assert.equal(parseTouchSetting('on'), 'on');
    assert.equal(parseTouchSetting('off'), 'off');
    assert.equal(parseTouchSetting('auto'), 'auto');
    assert.equal(parseTouchSetting('yes'), null);
    assert.equal(parseTouchSetting(''), null);
    assert.equal(parseTouchSetting(null), null);
    assert.equal(parseTouchSetting(undefined), null);
});

test('开关解析顺序：URL > localStorage > 媒体查询', () => {
    // URL 优先于存储与媒体查询
    assert.equal(resolveTouchEnabled('on', 'off', false), true);
    assert.equal(resolveTouchEnabled('off', 'on', true), false);
    // 无 URL 档时存储档生效
    assert.equal(resolveTouchEnabled(null, 'on', false), true);
    assert.equal(resolveTouchEnabled(null, 'off', true), false);
    // 都未指定时跟随媒体查询
    assert.equal(resolveTouchEnabled(null, null, true), true);
    assert.equal(resolveTouchEnabled(null, null, false), false);
    // 媒体查询不可判定按关闭处理
    assert.equal(resolveTouchEnabled(null, null, null), false);
    // 非法存储值回退 auto（跟随媒体查询）
    assert.equal(resolveTouchEnabled(null, 'yes', true), true);
    // URL 非法档不拦截（parse 层已过滤，这里验证 null 透传）
    assert.equal(readTouchQuery('?touch=yes'), null);
    assert.equal(readTouchQuery('?touch=on'), 'on');
    assert.equal(readTouchQuery('touch=off&other=1'), 'off');
    assert.equal(readTouchQuery('?a=1'), null);
});

test('阈值表：点击/长按按档位放宽，拖拽与吸附半径两表同口径', () => {
    // 鼠标表 = 历史行为（BlockCanvas 3/500/5、workspace-model 4）
    assert.equal(MOUSE_THRESHOLDS.CLICK_MAX_PX, 3);
    assert.equal(MOUSE_THRESHOLDS.PALETTE_DRAG_RADIUS_PX, 4);
    assert.equal(MOUSE_THRESHOLDS.LONG_PRESS_MS, 500);
    assert.equal(MOUSE_THRESHOLDS.LONG_PRESS_MAX_PX, 5);
    // 触屏表按手指命中范围（40–48px）放宽，长按缩短
    assert.equal(TOUCH_THRESHOLDS.CLICK_MAX_PX, 10);
    assert.equal(TOUCH_THRESHOLDS.PALETTE_DRAG_RADIUS_PX, 14);
    assert.equal(TOUCH_THRESHOLDS.LONG_PRESS_MS, 400);
    assert.equal(TOUCH_THRESHOLDS.LONG_PRESS_MAX_PX, 10);
    assert.equal(TOUCH_THRESHOLDS.DOUBLE_TAP_MS, 300);
    // 拖拽与吸附半径按 1:1 规格的内在单位口径（dragRadius=3、snapRadius=48、
    // connectingSnapRadius=68，见 docs/plans/block-1to1-spec.md 的 A6）：两表一致。
    assert.equal(MOUSE_THRESHOLDS.DRAG_RADIUS, 3);
    assert.equal(MOUSE_THRESHOLDS.SNAP_RADIUS, 48);
    assert.equal(MOUSE_THRESHOLDS.SNAP_SLOT_RADIUS, 68);
    assert.equal(MOUSE_THRESHOLDS.CONNECTION_PREFERENCE, 20);
    assert.equal(TOUCH_THRESHOLDS.DRAG_RADIUS, 3);
    assert.equal(TOUCH_THRESHOLDS.SNAP_RADIUS, 48);
    assert.equal(TOUCH_THRESHOLDS.SNAP_SLOT_RADIUS, 68);
    assert.equal(TOUCH_THRESHOLDS.CONNECTION_PREFERENCE, 20);
    // 双击间隔两表一致且 ≤ 300ms（任务书要求）
    assert.equal(MOUSE_THRESHOLDS.DOUBLE_TAP_MS, 300);
    assert.ok(TOUCH_THRESHOLDS.DOUBLE_TAP_MS <= 300);
    // 选择器：触屏 true / 鼠标 false 返回对应表
    assert.equal(resolveThresholds(true), TOUCH_THRESHOLDS);
    assert.equal(resolveThresholds(false), MOUSE_THRESHOLDS);
});

test('双击判定：间隔与位移都在容差内才算双击', () => {
    const first = {x: 100, y: 100, time: 1000};
    // 快且近：双击
    assert.equal(isDoubleTap(first, {x: 104, y: 102, time: 1200}, 300, 24), true);
    // 间隔超时：不是双击
    assert.equal(isDoubleTap(first, {x: 100, y: 100, time: 1301}, 300, 24), false);
    // 位移超容差：不是双击
    assert.equal(isDoubleTap(first, {x: 130, y: 100, time: 1100}, 300, 24), false);
    // 位移正好在容差边界：双击
    assert.equal(isDoubleTap(first, {x: 124, y: 100, time: 1100}, 300, 24), true);
    // 无前次点击：不是双击
    assert.equal(isDoubleTap(null, first, 300, 24), false);
});

test('调色板手势方向判定：纵向交给滚动、横向拖积木、阈值内待决', () => {
    // 未达拖拽启动阈值（14px）：待决
    assert.equal(classifyPaletteGesture(5, 5, 14), 'undecided');
    assert.equal(classifyPaletteGesture(0, 13.9, 14), 'undecided');
    // 达阈值后纵向占主导：滚动（位移再大也归滚动）
    assert.equal(classifyPaletteGesture(2, 20, 14), 'scroll');
    assert.equal(classifyPaletteGesture(20, 60, 14), 'scroll');
    // 达阈值后横向占主导：拖积木
    assert.equal(classifyPaletteGesture(20, 2, 14), 'drag');
    assert.equal(classifyPaletteGesture(60, 20, 14), 'drag');
    // 对角等量：纵向 ≥ 横向按滚动处理（保守：宁可滚动不可误拖）
    assert.equal(classifyPaletteGesture(20, 20, 14), 'scroll');
});

test('删除区命中：右上角热区、内衬与外扩提前量', () => {
    // 视口：left 0, top 0, right 800, bottom 600
    const viewport = {left: 0, top: 0, right: 800, bottom: 600};
    const zone = deleteZoneRect(viewport);
    // 热区尺寸与位置（右上角，含内衬）
    assert.equal(zone.right, 800 - DELETE_ZONE_INSET_PX);
    assert.equal(zone.left, 800 - DELETE_ZONE_INSET_PX - DELETE_ZONE_SIZE_PX);
    assert.equal(zone.top, DELETE_ZONE_INSET_PX);
    assert.equal(zone.bottom, DELETE_ZONE_INSET_PX + DELETE_ZONE_SIZE_PX);
    // 默认尺寸 ≥ 56（任务书下限）
    assert.ok(DELETE_ZONE_SIZE_PX >= 56);
    // 区内命中
    const centerX = (zone.left + zone.right) / 2;
    const centerY = (zone.top + zone.bottom) / 2;
    assert.equal(isInDeleteZone(centerX, centerY, zone), true);
    assert.equal(isInDeleteZone(zone.right, zone.top, zone), true);
    // 区外不命中
    assert.equal(isInDeleteZone(zone.left - 1, centerY, zone), false);
    assert.equal(isInDeleteZone(centerX, zone.bottom + 1, zone), false);
    assert.equal(isInDeleteZone(40, 40, zone), false);
    // 外扩提前量：紧邻热区外 32px 内算「拖近」（高亮用），更远不算
    assert.equal(isInDeleteZone(zone.left - 1, centerY, zone, 32), true);
    assert.equal(isInDeleteZone(zone.left - 33, centerY, zone, 32), false);
});

test('档位切换：useTouchMode 的 touchSetting 随 setTouchMode 变化', () => {
    const {touchSetting} = useTouchMode();
    // node 无 window：无 URL/存储，初始档位为 auto
    assert.equal(touchSetting.value, 'auto');
    setTouchMode('on');
    assert.equal(touchSetting.value, 'on');
    setTouchMode('off');
    assert.equal(touchSetting.value, 'off');
    setTouchMode('auto');
    assert.equal(touchSetting.value, 'auto');
});

test('档位持久化：on/off 写入 localStorage，auto 清除', () => {
    const store = new Map<string, string>();
    const windowStub: WindowStub = {
        localStorage: {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, value: string) => {
                store.set(key, value);
            },
            removeItem: (key: string) => {
                store.delete(key);
            }
        },
        dispatchEvent: () => true
    };
    (globalThis as unknown as {window?: WindowStub}).window = windowStub;
    try {
        setTouchMode('on');
        assert.equal(store.get(TOUCH_STORAGE_KEY), 'on');
        setTouchMode('off');
        assert.equal(store.get(TOUCH_STORAGE_KEY), 'off');
        setTouchMode('auto');
        assert.equal(store.has(TOUCH_STORAGE_KEY), false);
    } finally {
        Reflect.deleteProperty(globalThis, 'window');
    }
});

test('三档解析优先级：auto 档回落到媒体查询，URL 仍高于存储', () => {
    // URL auto 覆盖存储的 on/off，最终跟随媒体查询
    assert.equal(resolveTouchEnabled('auto', 'on', false), false);
    assert.equal(resolveTouchEnabled('auto', 'off', true), true);
    // 存储 auto 同样回落到媒体查询
    assert.equal(resolveTouchEnabled(null, 'auto', true), true);
    assert.equal(resolveTouchEnabled(null, 'auto', false), false);
    // URL 显式 on/off 仍优先于存储
    assert.equal(resolveTouchEnabled('on', 'auto', false), true);
    assert.equal(resolveTouchEnabled('off', 'auto', true), false);
    assert.equal(readTouchQuery('?touch=auto'), 'auto');
});

test('存储不可用时档位不回退（鸿蒙 ArkWeb 回归）', () => {
    // 回归：setTouchMode 派发的同标签页事件曾回读 localStorage，
    // 存储不可用（ArkWeb）时得到 null，把刚设置的「开/关」立即打回「自动」。
    const listeners = new Map<string, (event: Event) => void>();
    const denied = (): never => {
        throw new Error('storage denied');
    };
    const windowStub = {
        localStorage: {getItem: denied, setItem: denied, removeItem: denied},
        addEventListener: (type: string, listener: (event: Event) => void): void => {
            listeners.set(type, listener);
        },
        removeEventListener: (): void => {},
        dispatchEvent: (event: Event): boolean => {
            listeners.get(event.type)?.(event);
            return true;
        }
    };
    (globalThis as unknown as {window?: typeof windowStub}).window = windowStub;
    try {
        const {touchSetting} = useTouchMode();
        setTouchMode('on');
        assert.equal(touchSetting.value, 'on');
        setTouchMode('off');
        assert.equal(touchSetting.value, 'off');
    } finally {
        Reflect.deleteProperty(globalThis, 'window');
    }
});

test('档位从偏好层恢复：syncTouchFromPreferences 读缓存', () => {
    // 模拟宿主水合完成：偏好层缓存里已有 tesslo.touch
    setPreference('tesslo.touch', 'on');
    syncTouchFromPreferences();
    assert.equal(useTouchMode().touchSetting.value, 'on');
    // 删除后回落到 auto（跟随媒体查询）
    removePreference('tesslo.touch');
    syncTouchFromPreferences();
    assert.equal(useTouchMode().touchSetting.value, 'auto');
});
