//! 系统权限申请（鸿蒙专属）：把前端的「能力范围」映射成系统权限，经 ArkTS helper 申请。
//!
//! 前端只传 `microphone` / `camera` 两个范围名，不接触系统权限字符串；真正的
//! 弹框、状态判定与结果码约定都在 ArkTS 侧完成（见
//! `apps/ohos/entry/vendor/ohos-rs-ability/README.tesslo.md`）。

use serde::Serialize;
use tauri::State;

/// 稳定错误码（与 `apps/ui/src/platform/errors.ts` 的码表对齐）。
const CODE_INVALID: &str = "E_INVALID";
/// 平台不支持；只有非鸿蒙实现会用到。
#[cfg(not(target_env = "ohos"))]
const CODE_UNSUPPORTED: &str = "E_UNSUPPORTED";
/// 通道不可用 / 超时；只有鸿蒙实现会用到。
#[cfg(target_env = "ohos")]
const CODE_IO: &str = "E_IO";

/// 能力范围 → 系统权限名。系统权限字符串不出宿主，前端只见范围名。
fn system_permission(scope: &str) -> Option<&'static str> {
    match scope {
        "microphone" => Some("ohos.permission.MICROPHONE"),
        "camera" => Some("ohos.permission.CAMERA"),
        _ => None,
    }
}

/// 权限申请结果。
#[derive(Serialize)]
pub struct PermissionOutcome {
    /// 是否已授权：任一权限授权即视为通过。
    pub granted: bool,
    /// 本次是否弹出了系统授权框（用户操作过但拒绝也算）。
    pub prompted: bool,
}

/// 鸿蒙应用句柄的槽位。
///
/// 壳启动时运行时会从 `tauri::ohos::APP` 把句柄取走，因此必须在 `.run(...)`
/// 之前克隆一份存进来，宿主命令才拿得到。非鸿蒙平台没有句柄，是空结构。
#[derive(Default)]
pub struct OhosAppSlot {
    #[cfg(target_env = "ohos")]
    inner: std::sync::Mutex<Option<OhosApp>>,
}

#[cfg(target_env = "ohos")]
type OhosApp = tauri::ohos::openharmony_ability::OpenHarmonyApp;

#[cfg(target_env = "ohos")]
impl OhosAppSlot {
    /// 捕获当前鸿蒙应用句柄。
    pub fn capture() -> Self {
        let app = tauri::ohos::APP.lock().ok().and_then(|guard| guard.clone());
        Self {
            inner: std::sync::Mutex::new(app),
        }
    }

    /// 取应用句柄副本（不持锁返回）。
    fn app(&self) -> Option<OhosApp> {
        self.inner.lock().ok().and_then(|guard| guard.clone())
    }
}

#[cfg(not(target_env = "ohos"))]
impl OhosAppSlot {
    /// 捕获当前鸿蒙应用句柄（非鸿蒙平台恒为空）。
    pub fn capture() -> Self {
        Self {}
    }
}

/// 申请系统权限（鸿蒙实现）。
///
/// ArkTS helper 的返回码约定：`0` 已授权、`-1` 本次弹窗后被拒、`-2` 已处于拒绝态
/// 本次未弹窗。授权与弹框两个结论分别由结果码推导。
#[cfg(target_env = "ohos")]
async fn request_permission(
    slot: &OhosAppSlot,
    permission: &str,
) -> Result<PermissionOutcome, String> {
    /// 等待系统授权框的时限（秒）：用户一直不点就按 IO 失败收场，不无限挂起。
    const TIMEOUT_SECS: u64 = 60;
    /// ArkTS helper 的结果码：已授权。
    const CODE_GRANTED: i32 = 0;
    /// ArkTS helper 的结果码：本次弹窗后被拒。
    const CODE_DENIED: i32 = -1;

    let app = slot
        .app()
        .ok_or_else(|| format!("[{}] 鸿蒙能力句柄不可用", CODE_IO))?;
    let permission = permission.to_string();

    // helper 的弹框可能一直不返回：单独起一个任务去 await，用阻塞线程计时兜底。
    let (tx, rx) = std::sync::mpsc::channel::<Result<Vec<i32>, String>>();
    tauri::async_runtime::spawn(async move {
        let result = app
            .request_permission(permission)
            .await
            .map(|items| items.iter().map(|item| item.code).collect())
            .map_err(|error| error.to_string());
        let _ = tx.send(result);
    });

    let received = tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(std::time::Duration::from_secs(TIMEOUT_SECS))
    })
    .await
    .map_err(|error| format!("[{}] 等待权限申请结果失败：{}", CODE_IO, error))?;

    let codes = received
        .map_err(|_| format!("[{}] 申请系统权限超时（{} 秒）", CODE_IO, TIMEOUT_SECS))??;

    Ok(PermissionOutcome {
        granted: codes.iter().any(|code| *code == CODE_GRANTED),
        prompted: codes.iter().any(|code| *code == CODE_DENIED),
    })
}

/// 申请系统权限（非鸿蒙实现：恒不支持）。
#[cfg(not(target_env = "ohos"))]
async fn request_permission(
    _slot: &OhosAppSlot,
    _permission: &str,
) -> Result<PermissionOutcome, String> {
    Err(format!("[{}] 当前平台不支持系统权限申请", CODE_UNSUPPORTED))
}

/// 申请系统权限（麦克风 / 相机）。
///
/// 只在鸿蒙平台可用；其它平台返回 `[E_UNSUPPORTED]`。范围名非法返回
/// `[E_INVALID]`；通道不可用或超时返回 `[E_IO]`。
///
/// @param state - 宿主持有的鸿蒙句柄槽。
/// @param scope - 能力范围：`microphone` 或 `camera`。
/// @returns 是否已授权，以及本次是否弹出了系统授权框。
#[tauri::command]
pub async fn device_permission_request(
    state: State<'_, OhosAppSlot>,
    scope: String,
) -> Result<PermissionOutcome, String> {
    let permission = system_permission(&scope)
        .ok_or_else(|| format!("[{}] 未知的权限范围：{}", CODE_INVALID, scope))?;
    request_permission(state.inner(), permission).await
}
