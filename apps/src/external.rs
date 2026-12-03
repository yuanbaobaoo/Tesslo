//! 系统外链接管（零依赖方案）：http/https 链接交给系统打开器。
//!
//! macOS `open` / Windows `rundll32 url.dll,FileProtocolHandler` /
//! Linux `xdg-open`；不引入任何依赖。URL 先做白名单校验（只允许解析成功的
//! `http:` / `https:` 且无控制字符），同一 URL 1.5 秒内重复打开直接忽略
//! （防双击），执行在 `spawn_blocking` 里不阻塞 UI 线程。

use std::sync::Mutex;

/// 稳定错误码文本（与 `platform/errors.ts` 的码表对齐）。
const CODE_UNSUPPORTED: &str = "E_UNSUPPORTED";
const CODE_INVALID: &str = "E_INVALID";

/// 同 URL 的去重窗口（毫秒）：双击与抖动不再重复唤起浏览器。
const OPEN_DEDUPE_WINDOW_MS: u128 = 1500;

/// 外链执行器的兜底等待上限（毫秒）：`open` / `rundll32` / `xdg-open` 都是
/// 派发后即退出的短进程，超时视为派发完成（浏览器已在运行），不再等待。
const OPEN_WAIT_TIMEOUT_MS: u64 = 10_000;

/// URL 长度上限（字符）：浏览器地址栏的常规上限内，防超长参数。
const URL_MAX_CHARS: usize = 2048;

/// 允许的协议（小写比较）；其余协议一律拒绝。
const ALLOWED_SCHEMES: [&str; 2] = ["http://", "https://"];

/// 打开器执行失败（稳定码 + 中文诊断）。
#[derive(Debug, PartialEq, Eq)]
struct ExternalError {
    /// 稳定码。
    code: &'static str,
    /// 中文诊断信息。
    message: String,
}

impl ExternalError {
    /// 宿主错误文本（`[稳定码] 中文`）。
    fn to_text(&self) -> String {
        format!("[{}] {}", self.code, self.message)
    }

    /// 平台不支持（找不到系统打开器）。
    fn unsupported() -> Self {
        Self {
            code: CODE_UNSUPPORTED,
            message: "当前平台没有可用的系统打开器".to_string(),
        }
    }

    /// URL 非法。
    fn invalid(reason: String) -> Self {
        Self {
            code: CODE_INVALID,
            message: reason,
        }
    }
}

/// 编译期系统打开器：`(程序, 固定参数)`；URL 由执行层追加为最后一个参数。
fn opener_for_platform() -> Option<(&'static str, &'static [&'static str])> {
    #[cfg(target_os = "macos")]
    {
        Some(("open", &[] as &[&str]))
    }
    #[cfg(target_os = "windows")]
    {
        Some(("rundll32", &["url.dll,FileProtocolHandler"]))
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Some(("xdg-open", &[] as &[&str]))
    }
}

/// 校验外链 URL：只允许 `http:` / `https:`，且无控制字符与空白、host 非空。
///
/// @param url - 待打开的链接。
/// @returns 合法时为 true。
fn is_allowed_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().count() > URL_MAX_CHARS {
        return false;
    }
    // 控制字符与空白都不允许（URL 里空白必须编码，控制字符可注入参数）。
    if trimmed
        .chars()
        .any(|ch| ch.is_control() || ch.is_whitespace())
    {
        return false;
    }
    let lowered = trimmed.to_lowercase();
    let Some(after_scheme) = ALLOWED_SCHEMES
        .iter()
        .find_map(|scheme| lowered.strip_prefix(scheme))
    else {
        return false;
    };
    // host = authority 里第一个 / ? # 之前的部分；非空且不以 . 开头。
    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..authority_end];
    // 用户信息（user:pass@host）里 @ 后才是 host；简化校验：整体非空即可，
    // 空权限（如 `http:///path`）拒绝。
    let host = authority.rsplit('@').next().unwrap_or(authority);
    !host.is_empty() && !host.starts_with('.')
}

/// 同 URL 去重：1.5 秒窗口内重复打开同一链接直接忽略。
///
/// @param last - 上一次打开记录（URL + 时间毫秒）。
/// @param url - 本次请求的链接。
/// @param now_ms - 当前单调毫秒。
/// @returns 需要忽略本次请求时为 true。
fn is_duplicate_open(last: Option<&(String, u128)>, url: &str, now_ms: u128) -> bool {
    matches!(last, Some((last_url, at)) if last_url == url && now_ms.saturating_sub(*at) <= OPEN_DEDUPE_WINDOW_MS)
}

/// 最近一次打开记录（URL + 单调毫秒）；用 `std::time::Instant` 换算毫秒。
static LAST_OPEN: Mutex<Option<(String, u128)>> = Mutex::new(None);

/// 单调时钟的毫秒读数。
fn monotonic_ms() -> u128 {
    use std::time::Instant;
    // Instant 不提供绝对毫秒：用进程起点近似（去重窗口只关心相对间隔）。
    static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    let start = START.get_or_init(Instant::now);
    start.elapsed().as_millis()
}

/// 把链接交给系统打开器（阻塞执行；找不上打开器报 `E_UNSUPPORTED`）。
///
/// @param url - 已校验的链接。
fn blocking_open_external(url: &str) -> Result<(), ExternalError> {
    // 校验失败直接拒绝（不经用户确认，恶意串不能进进程参数）。
    if !is_allowed_url(url) {
        return Err(ExternalError::invalid(format!(
            "只允许打开 http/https 链接：{}",
            url.chars().take(80).collect::<String>()
        )));
    }
    // 同 URL 去重窗口：重复请求直接忽略（不是错误）。
    {
        let mut last = LAST_OPEN.lock().map_err(|_| ExternalError::unsupported())?;
        if is_duplicate_open(last.as_ref(), url, monotonic_ms()) {
            return Ok(());
        }
        *last = Some((url.to_string(), monotonic_ms()));
    }
    let Some((program, prefix)) = opener_for_platform() else {
        return Err(ExternalError::unsupported());
    };
    let mut child = std::process::Command::new(program)
        .args(prefix.iter().copied())
        .arg(url)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                ExternalError::unsupported()
            } else {
                ExternalError::invalid(format!("系统打开器启动失败：{error}"))
            }
        })?;
    // 轮询等待退出；超时（打开器派发后滞留）按成功处理并终止进程。
    let deadline =
        std::time::Instant::now() + std::time::Duration::from_millis(OPEN_WAIT_TIMEOUT_MS);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return Ok(()),
            Ok(None) if std::time::Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(());
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(50)),
            Err(error) => {
                return Err(ExternalError::invalid(format!(
                    "系统打开器执行失败：{error}"
                )));
            }
        }
    }
}

/// 用系统浏览器打开外链（Tauri 命令；鸿蒙目标直接返回不支持）。
///
/// @param url - 要打开的 `http:` / `https:` 链接。
#[tauri::command]
pub async fn open_external(url: String) -> Result<(), String> {
    #[cfg(target_env = "ohos")]
    {
        let _ = url;
        return Err("[E_UNSUPPORTED] 当前平台不支持系统外链".to_string());
    }
    #[cfg(not(target_env = "ohos"))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            blocking_open_external(&url).map_err(|error| error.to_text())
        })
        .await
        .map_err(|error| format!("[E_IO] 外链后台任务失败：{error}"))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // ==================== URL 校验 ====================

    #[test]
    fn allows_http_and_https_urls() {
        for url in [
            "https://github.com/yuanbaobaoo/Tesslo",
            "http://example.com",
            "HTTPS://EXAMPLE.COM/path?q=1",
            "https://example.com:8443/path#anchor",
            "http://user@example.com/",
        ] {
            assert!(is_allowed_url(url), "{url} 应允许");
        }
    }

    #[test]
    fn rejects_non_http_schemes_and_malformed_urls() {
        // 表驱动拒绝：输入 → 拒绝理由标签（仅用于失败信息）。
        let cases = [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ftp://example.com",
            "https:/single-slash.com",
            "https://",
            "http:///no-host",
            "example.com",
            "",
            "   ",
        ];
        for url in cases {
            assert!(!is_allowed_url(url), "{url} 应拒绝");
        }
    }

    #[test]
    fn rejects_control_characters_and_whitespace() {
        assert!(!is_allowed_url("https://exa\tmple.com"));
        assert!(!is_allowed_url("https://example.com/a\u{1}b"));
        assert!(!is_allowed_url("https://example.com/a b"));
        // 首尾空白在 trim 后合法（嵌入空白仍拒绝）。
        assert!(is_allowed_url("  https://example.com  "));
        // 超长拒绝。
        let long = format!("https://example.com/{}", "a".repeat(URL_MAX_CHARS + 1));
        assert!(!is_allowed_url(&long));
    }

    // ==================== 1.5 秒去重 ====================

    #[test]
    fn dedupe_ignores_same_url_within_window() {
        let last = Some(("https://example.com".to_string(), 1000u128));
        // 窗口内同 URL：忽略。
        assert!(is_duplicate_open(
            last.as_ref(),
            "https://example.com",
            1000
        ));
        assert!(is_duplicate_open(
            last.as_ref(),
            "https://example.com",
            1000 + OPEN_DEDUPE_WINDOW_MS
        ));
        // 超过窗口：放行。
        assert!(!is_duplicate_open(
            last.as_ref(),
            "https://example.com",
            1000 + OPEN_DEDUPE_WINDOW_MS + 1
        ));
        // 不同 URL：放行。
        assert!(!is_duplicate_open(last.as_ref(), "https://other.com", 1001));
        // 没有历史：放行。
        assert!(!is_duplicate_open(None, "https://example.com", 1001));
    }
}
