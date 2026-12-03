// 作品卡片的时间文案：master 用相对时间表达“刚刚 / N 分钟前 / N 小时前 /
// 昨天 / N 天前”，超过一周才回到本地日期。文案走 i18n（英文按单复数区分键）。
import {t, useLocale, type Locale, type MessageKey} from '../i18n/index.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

// 各语言的日期回退 locale（超过一周显示本地日期）。
const DATE_LOCALE_TABLE: Readonly<Record<Locale, string>> = {
    'zh-cn': 'zh-CN',
    en: 'en-US'
};

// 当前语言（只读响应式；与 t() 内部读同一 ref，保持一致）。
const locale = useLocale();

/**
 * 把 ISO 时间格式化成作品卡片上的相对时间（当前界面语言）。
 *
 * @param iso - 作品更新时间（ISO 8601）。
 * @param now - 当前时间戳，测试时可注入固定值。
 * @returns 相对时间文案；无法解析时原样返回。
 */
export function friendlyTime(iso: string, now: number = Date.now()): string {
    const time = new Date(iso).getTime();
    if (Number.isNaN(time)) {
        return iso;
    }
    const diff = Math.max(0, now - time);
    if (diff < MINUTE_MS) {
        return t('friendlyTime.justNow');
    }
    if (diff < HOUR_MS) {
        return pluralTime(
            'friendlyTime.minuteAgo',
            'friendlyTime.minutesAgo',
            Math.floor(diff / MINUTE_MS)
        );
    }
    if (diff < DAY_MS) {
        return pluralTime(
            'friendlyTime.hourAgo',
            'friendlyTime.hoursAgo',
            Math.floor(diff / HOUR_MS)
        );
    }
    // 用日历日而非 24 小时窗口判断“昨天”，跨月/跨年时也符合直觉。
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const target = new Date(time);
    target.setHours(0, 0, 0, 0);
    const days = Math.round((today.getTime() - target.getTime()) / DAY_MS);
    if (days <= 1) {
        return t('friendlyTime.yesterday');
    }
    if (days < 7) {
        return pluralTime('friendlyTime.dayAgo', 'friendlyTime.daysAgo', days);
    }
    return new Date(time).toLocaleDateString(DATE_LOCALE_TABLE[locale.value]);
}

/**
 * 按 n 是否为 1 选择单数/复数文案键（英文单复数；中文两键同文）。
 *
 * @param singleKey - N === 1 时的文案键。
 * @param pluralKey - N > 1 时的文案键。
 * @param n - 数量（插值 {n}）。
 * @returns 当前语言的相对时间文案。
 */
function pluralTime(singleKey: MessageKey, pluralKey: MessageKey, n: number): string {
    const key = n === 1 ? singleKey : pluralKey;
    return t(key, {n});
}
