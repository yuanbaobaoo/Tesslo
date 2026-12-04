//! 系统对话框宿主命令（零依赖方案）：目录选择与保存位置。
//!
//! 全部走系统自带脚本宿主弹**原生**对话框（macOS `osascript` / Windows
//! `powershell` + WinForms / Linux `zenity`、`kdialog`），不引入任何依赖。
//! 纯函数层（参数构造 / 输出解析 / 取消识别）与执行层分离，前者三平台
//! 全量单测；用户驱动的对话框不设超时（等待用户选择或取消），但进程级
//! 互斥保证同一时刻最多弹一个，命令层用 `spawn_blocking` 不阻塞 UI 线程。

use std::process::Stdio;
use std::sync::Mutex;

/// 稳定错误码文本（与 `platform/errors.ts` 的码表对齐）。
const CODE_CANCELLED: &str = "E_CANCELLED";
const CODE_BUSY: &str = "E_BUSY";
const CODE_UNSUPPORTED: &str = "E_UNSUPPORTED";
const CODE_PICKER_FAILED: &str = "E_PICKER_FAILED";
const CODE_INVALID: &str = "E_INVALID";

/// 提示语长度上限（字符）：超长的 UI 文本不应进入进程参数。
const PROMPT_MAX_CHARS: usize = 200;

/// 保存框默认文件名的字节上限（与导出文件名的文件系统单成员上限对齐）。
const DEFAULT_NAME_MAX_BYTES: usize = 240;

/// 其它失败的 stderr 截断长度（避免超长诊断文本塞进错误链路）。
const STDERR_TRUNCATE_CHARS: usize = 400;

/// macOS 脚本宿主：`on run argv` 让提示语与默认文件名作为独立 argv 传入。
const OSA_PROGRAM: &str = "osascript";
const OSA_PICK_SCRIPT: &str =
    "on run argv\nreturn POSIX path of (choose folder with prompt (item 1 of argv))\nend run";
const OSA_SAVE_SCRIPT: &str =
    "on run argv\nreturn POSIX path of (choose file name with prompt (item 1 of argv) default name (item 2 of argv))\nend run";

/// Windows 走 PowerShell + WinForms：`-Command` 会把剩余参数按空格拼接执行，
/// 因此提示语作为独立 argv 元素传给脚本块的 `param($prompt)`；转义只涉及
/// PowerShell 单引号字面量（`'` → `''`），全程不经任何 shell。
const POWERSHELL_PROGRAM: &str = "powershell";
const POWERSHELL_BASE_ARGS: [&str; 4] = ["-NoProfile", "-STA", "-NonInteractive", "-Command"];
const POWERSHELL_PICK_SCRIPT: &str = "& { param($prompt) Add-Type -AssemblyName System.Windows.Forms | Out-Null; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = $prompt; $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath } }";
const POWERSHELL_SAVE_SCRIPT: &str = "& { param($prompt, $name) Add-Type -AssemblyName System.Windows.Forms | Out-Null; $d = New-Object System.Windows.Forms.SaveFileDialog; $d.Title = $prompt; $d.FileName = $name; $d.OverwritePrompt = $true; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName } }";

/// Linux 对话框工具（依次尝试；都没有 → `E_UNSUPPORTED`）。
const ZENITY_PROGRAM: &str = "zenity";
const KDIALOG_PROGRAM: &str = "kdialog";

/// 对话框用途（参数构造与输出解析共用）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PickerKind {
    /// 选择目录。
    Dir,
    /// 选择保存位置（返回目标文件路径）。
    Save,
}

/// 目标平台（纯函数层按平台构造，执行层取编译期平台）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PickerPlatform {
    /// macOS（osascript）。
    MacOS,
    /// Windows（PowerShell + WinForms）。
    Windows,
    /// Linux / 其它 Unix（zenity，回退 kdialog）。
    Linux,
}

/// Linux 对话框工具二选一。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PickerTool {
    /// zenity（GTK）。
    Zenity,
    /// kdialog（KDE）。
    Kdialog,
}

/// 一个待执行的原生对话框进程：程序 + 参数数组（不经 shell）。
#[derive(Clone, Debug, PartialEq, Eq)]
struct PickerProgram {
    /// 可执行程序。
    program: &'static str,
    /// 参数数组；提示语等用户文本始终是独立元素。
    args: Vec<String>,
}

/// 选择器失败（稳定码 + 中文诊断）。
#[derive(Debug, PartialEq, Eq)]
struct PickerError {
    /// 稳定码（不含方括号）。
    code: &'static str,
    /// 中文诊断信息。
    message: String,
}

impl PickerError {
    /// 宿主错误文本（`[稳定码] 中文`）。
    fn to_text(&self) -> String {
        format!("[{}] {}", self.code, self.message)
    }

    /// 用户取消。
    fn cancelled() -> Self {
        Self {
            code: CODE_CANCELLED,
            message: "用户取消了选择".to_string(),
        }
    }

    /// 已有一个对话框在等待（重入拒绝）。
    fn busy() -> Self {
        Self {
            code: CODE_BUSY,
            message: "已有一个选择窗口在等待，请先完成或取消它".to_string(),
        }
    }

    /// 平台不支持（找不到可用的对话框工具）。
    fn unsupported() -> Self {
        Self {
            code: CODE_UNSUPPORTED,
            message: "当前平台没有可用的系统对话框工具".to_string(),
        }
    }

    /// 对话框执行失败（带截断后的原始诊断）。
    fn failed(detail: String) -> Self {
        let truncated: String = detail.chars().take(STDERR_TRUNCATE_CHARS).collect();
        Self {
            code: CODE_PICKER_FAILED,
            message: truncated,
        }
    }

    /// 参数非法（默认文件名等）。
    fn invalid(message: String) -> Self {
        Self {
            code: CODE_INVALID,
            message,
        }
    }
}

/// 编译期目标平台。
fn current_platform() -> PickerPlatform {
    #[cfg(target_os = "macos")]
    {
        PickerPlatform::MacOS
    }
    #[cfg(target_os = "windows")]
    {
        PickerPlatform::Windows
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        PickerPlatform::Linux
    }
}

/// 判断路径文本在编译期平台上是否为绝对路径（导出 `target_path` 校验用）。
///
/// @param path - 路径文本。
/// @returns 合法时为 true。
pub(crate) fn path_is_absolute_on_current_platform(path: &str) -> bool {
    is_absolute_path(current_platform(), path)
}

/// 清洗提示语：剥控制字符（含换行）与首尾空白，超长截断。
///
/// @param prompt - 调用方传入的提示语文本。
/// @returns 可安全进入进程参数的提示语。
fn sanitize_prompt(prompt: &str) -> String {
    let cleaned: String = prompt.chars().filter(|ch| !ch.is_control()).collect();
    let trimmed = cleaned.trim();
    trimmed.chars().take(PROMPT_MAX_CHARS).collect()
}

/// 转义 PowerShell 单引号字符串字面量：`'` → `''`。
///
/// @param text - 任意文本。
/// @returns 可直接放进 `'…'` 字面量的文本。
fn escape_ps_single_quoted(text: &str) -> String {
    text.replace('\'', "''")
}

/// 校验保存框默认文件名：非空、不含路径分隔符与控制字符、字节不超限。
///
/// @param name - 前端传入的默认文件名（含扩展名）。
/// @returns 校验通过的原名（不清洗：名字由前端按导出口径生成）。
fn validate_default_name(name: &str) -> Result<String, PickerError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(PickerError::invalid("默认文件名不能为空".to_string()));
    }
    if trimmed.len() > DEFAULT_NAME_MAX_BYTES {
        return Err(PickerError::invalid(format!(
            "默认文件名过长（超过 {DEFAULT_NAME_MAX_BYTES} 字节）"
        )));
    }
    let forbidden = trimmed
        .chars()
        .any(|ch| matches!(ch, '/' | '\\') || ch.is_control());
    if forbidden {
        return Err(PickerError::invalid(
            "默认文件名不能包含路径分隔符或控制字符".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

/// kdialog 起始目录的兜底：空 / 全空白时用根目录。
///
/// kdialog 的 `--getexistingdirectory` / `--getsavefilename` 第一个参数是
/// 起始目录；参数数组不经 shell，`$HOME` 之类的写法不会被展开，必须由调用方
/// 注入真实路径。
///
/// @param start_dir - 调用方给定的起始目录（可能为空）。
/// @returns 非空起始目录。
fn normalize_start_dir(start_dir: &str) -> String {
    let trimmed = start_dir.trim();
    if trimmed.is_empty() {
        "/".to_string()
    } else {
        trimmed.to_string()
    }
}

/// 构造目录选择对话框的进程参数。
///
/// @param platform - 目标平台。
/// @param tool - Linux 工具（其它平台忽略）。
/// @param prompt - 已清洗的提示语。
/// @param kdialog_start_dir - kdialog 的起始目录（其它工具/平台忽略；
///   会经 `normalize_start_dir` 兜底）。
/// @returns 进程描述。
fn build_dir_program(
    platform: PickerPlatform,
    tool: PickerTool,
    prompt: &str,
    kdialog_start_dir: &str,
) -> PickerProgram {
    match platform {
        PickerPlatform::MacOS => PickerProgram {
            program: OSA_PROGRAM,
            args: vec![
                "-e".to_string(),
                OSA_PICK_SCRIPT.to_string(),
                prompt.to_string(),
            ],
        },
        PickerPlatform::Windows => PickerProgram {
            program: POWERSHELL_PROGRAM,
            args: [
                POWERSHELL_BASE_ARGS
                    .iter()
                    .map(|arg| arg.to_string())
                    .collect(),
                vec![
                    POWERSHELL_PICK_SCRIPT.to_string(),
                    format!("'{}'", escape_ps_single_quoted(prompt)),
                ],
            ]
            .concat(),
        },
        PickerPlatform::Linux => match tool {
            PickerTool::Zenity => PickerProgram {
                program: ZENITY_PROGRAM,
                args: vec![
                    "--file-selection".to_string(),
                    "--directory".to_string(),
                    "--title".to_string(),
                    prompt.to_string(),
                ],
            },
            PickerTool::Kdialog => PickerProgram {
                program: KDIALOG_PROGRAM,
                args: vec![
                    "--getexistingdirectory".to_string(),
                    normalize_start_dir(kdialog_start_dir),
                    "--title".to_string(),
                    prompt.to_string(),
                ],
            },
        },
    }
}

/// 构造保存位置对话框的进程参数。
///
/// kdialog 形态为 `--getsavefilename <startDir> <filter>`（手册的固定顺序：
/// 起始目录在前、过滤器在后），`--title` 是通用选项放在最后。
///
/// @param platform - 目标平台。
/// @param tool - Linux 工具（其它平台忽略）。
/// @param prompt - 已清洗的提示语。
/// @param default_name - 已校验的默认文件名。
/// @param kdialog_start_dir - kdialog 的起始目录（其它工具/平台忽略；
///   会经 `normalize_start_dir` 兜底）。
/// @returns 进程描述。
fn build_save_program(
    platform: PickerPlatform,
    tool: PickerTool,
    prompt: &str,
    default_name: &str,
    kdialog_start_dir: &str,
) -> PickerProgram {
    match platform {
        PickerPlatform::MacOS => PickerProgram {
            program: OSA_PROGRAM,
            args: vec![
                "-e".to_string(),
                OSA_SAVE_SCRIPT.to_string(),
                prompt.to_string(),
                default_name.to_string(),
            ],
        },
        PickerPlatform::Windows => PickerProgram {
            program: POWERSHELL_PROGRAM,
            args: [
                POWERSHELL_BASE_ARGS
                    .iter()
                    .map(|arg| arg.to_string())
                    .collect(),
                vec![
                    POWERSHELL_SAVE_SCRIPT.to_string(),
                    format!("'{}'", escape_ps_single_quoted(prompt)),
                    format!("'{}'", escape_ps_single_quoted(default_name)),
                ],
            ]
            .concat(),
        },
        PickerPlatform::Linux => match tool {
            PickerTool::Zenity => PickerProgram {
                program: ZENITY_PROGRAM,
                args: vec![
                    "--file-selection".to_string(),
                    "--save".to_string(),
                    "--confirm-overwrite".to_string(),
                    "--filename".to_string(),
                    default_name.to_string(),
                    "--title".to_string(),
                    prompt.to_string(),
                ],
            },
            PickerTool::Kdialog => PickerProgram {
                program: KDIALOG_PROGRAM,
                args: vec![
                    "--getsavefilename".to_string(),
                    normalize_start_dir(kdialog_start_dir),
                    "*".to_string(),
                    "--title".to_string(),
                    prompt.to_string(),
                ],
            },
        },
    }
}

/// 去掉路径结尾的分隔符（macOS `POSIX path` 带尾斜杠）。
///
/// Windows 盘符根（`C:\`）不剥：剥掉后不再是合法绝对路径。
///
/// @param path - 选择器输出的路径文本。
/// @returns 去尾分隔符后的文本。
fn strip_trailing_separators(path: &str) -> String {
    if path.len() <= 3 && path.as_bytes().get(1) == Some(&b':') {
        return path.to_string();
    }
    path.trim_end_matches(['/', '\\']).to_string()
}

/// 校验输出是绝对路径（平台口径）。
///
/// @param platform - 目标平台。
/// @param path - 路径文本。
/// @returns 合法时为 true。
fn is_absolute_path(platform: PickerPlatform, path: &str) -> bool {
    if path.is_empty() {
        return false;
    }
    match platform {
        PickerPlatform::Windows => {
            // 盘符形态 `X:\…` 或 UNC `\\server\share`。
            (path.len() >= 3
                && path.as_bytes()[1] == b':'
                && (path.as_bytes()[2] == b'\\' || path.as_bytes()[2] == b'/'))
                || path.starts_with("\\\\")
        }
        _ => path.starts_with('/'),
    }
}

/// 判断非零退出是否为用户取消（按平台口径）。
///
/// macOS：osascript 取消时退出码非 0，输出含 `User canceled` 或 `-128`；
/// Linux：zenity / kdialog 取消退出码为 1；Windows：脚本对取消不输出，
/// 由「退出码 0 且输出为空」判定（见 `parse_picker_output`）。
///
/// @param platform - 目标平台。
/// @param output - stdout + stderr 合并文本。
/// @param exit_code - 进程退出码。
/// @returns 用户取消时为 true。
fn is_cancelled_exit(platform: PickerPlatform, output: &str, exit_code: i32) -> bool {
    match platform {
        PickerPlatform::MacOS => {
            let lowered = output.to_lowercase();
            exit_code != 0 && (lowered.contains("user canceled") || lowered.contains("-128"))
        }
        PickerPlatform::Linux => exit_code == 1,
        PickerPlatform::Windows => false,
    }
}

/// 解析对话框进程输出 → 规范化路径。
///
/// @param platform - 目标平台。
/// @param kind - 对话框用途。
/// @param stdout - 标准输出全文。
/// @param stderr - 标准错误全文。
/// @param exit_code - 退出码。
/// @returns 规范化路径（去尾分隔符、校验绝对路径）。
fn parse_picker_output(
    platform: PickerPlatform,
    kind: PickerKind,
    stdout: &str,
    stderr: &str,
    exit_code: i32,
) -> Result<String, PickerError> {
    let trimmed = stdout.trim();
    // Windows：脚本对取消不输出（退出码 0 且空输出）。
    if platform == PickerPlatform::Windows && trimmed.is_empty() && exit_code == 0 {
        return Err(PickerError::cancelled());
    }
    if is_cancelled_exit(platform, &format!("{stdout}\n{stderr}"), exit_code) {
        return Err(PickerError::cancelled());
    }
    if exit_code != 0 {
        return Err(PickerError::failed(if stderr.trim().is_empty() {
            format!("对话框进程退出码 {exit_code}")
        } else {
            stderr.trim().to_string()
        }));
    }
    // 保存框返回文件路径（不剥尾分隔符）；目录框去尾分隔符。
    let path = match kind {
        PickerKind::Dir => strip_trailing_separators(trimmed),
        PickerKind::Save => trimmed.to_string(),
    };
    if !is_absolute_path(platform, &path) {
        return Err(PickerError::failed(format!(
            "对话框返回的不是绝对路径：{path}"
        )));
    }
    Ok(path)
}

/// 对话框重入锁的 RAII 守卫：Drop 时复位。
struct PickerGuard;

impl Drop for PickerGuard {
    fn drop(&mut self) {
        if let Ok(mut active) = PICKER_ACTIVE.lock() {
            *active = false;
        }
    }
}

/// 进程级重入锁：同一时刻最多一个系统对话框在等待用户。
static PICKER_ACTIVE: Mutex<bool> = Mutex::new(false);

/// 取重入锁；已有一个对话框在等待时返回 `E_BUSY`。
fn acquire_picker_slot() -> Result<PickerGuard, PickerError> {
    let mut active = PICKER_ACTIVE.lock().map_err(|_| PickerError::busy())?;
    if *active {
        return Err(PickerError::busy());
    }
    *active = true;
    Ok(PickerGuard)
}

/// 运行一个对话框进程并解析输出。
///
/// stdin 空、stdout / stderr 管道 + 独立读线程（避免管道满阻塞）、继承环境
/// （对话框需要用户的 locale / DISPLAY / WAYLAND_DISPLAY）。用户驱动的
/// 对话框不设超时（等待用户选择或取消）；启动失败（找不到工具）视为平台
/// 不支持。
///
/// @param program - 进程描述。
/// @param kind - 对话框用途。
/// @returns 规范化路径。
fn run_picker_program(program: &PickerProgram, kind: PickerKind) -> Result<String, PickerError> {
    let mut child = std::process::Command::new(program.program)
        .args(&program.args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                PickerError::unsupported()
            } else {
                PickerError::failed(format!("对话框进程启动失败：{error}"))
            }
        })?;
    // 管道读线程：先取走句柄再等待退出，避免子进程写满管道后互相等待。
    let stdout_handle = child.stdout.take();
    let stderr_handle = child.stderr.take();
    let stdout_reader = std::thread::spawn(move || {
        stdout_handle
            .map(|mut pipe| {
                let mut text = String::new();
                let _ = std::io::Read::read_to_string(&mut pipe, &mut text);
                text
            })
            .unwrap_or_default()
    });
    let stderr_reader = std::thread::spawn(move || {
        stderr_handle
            .map(|mut pipe| {
                let mut text = String::new();
                let _ = std::io::Read::read_to_string(&mut pipe, &mut text);
                text
            })
            .unwrap_or_default()
    });
    let status = child
        .wait()
        .map_err(|error| PickerError::failed(format!("对话框进程等待失败：{error}")))?;
    let stdout = stdout_reader.join().unwrap_or_default();
    let stderr = stderr_reader.join().unwrap_or_default();
    parse_picker_output(
        current_platform(),
        kind,
        &stdout,
        &stderr,
        status.code().unwrap_or(-1),
    )
}

/// 读取当前用户的 HOME 作为 kdialog 起始目录。
///
/// 参数数组不经 shell，`$HOME` 必须在这里展开成真实路径；读不到（或为空）
/// 时回退根目录，避免给 kdialog 传一个不存在的起始目录。
///
/// @returns 起始目录路径。
fn kdialog_home_dir() -> String {
    match std::env::var("HOME") {
        Ok(value) if !value.trim().is_empty() => value,
        _ => "/".to_string(),
    }
}

/// 弹出系统目录选择对话框（阻塞线程池里执行；重入返回 `E_BUSY`）。
///
/// Linux 先试 zenity，找不到工具回退 kdialog，仍找不到报 `E_UNSUPPORTED`。
///
/// @param prompt - 提示语（调用方传入的本地化文本）。
/// @returns 选定目录的绝对路径（无尾分隔符）。
fn blocking_pick_dir(prompt: &str) -> Result<String, PickerError> {
    let _guard = acquire_picker_slot()?;
    let cleaned = sanitize_prompt(prompt);
    let platform = current_platform();
    if platform != PickerPlatform::Linux {
        return run_picker_program(
            &build_dir_program(platform, PickerTool::Zenity, &cleaned, ""),
            PickerKind::Dir,
        );
    }
    let home = kdialog_home_dir();
    let zenity = build_dir_program(platform, PickerTool::Zenity, &cleaned, &home);
    match run_picker_program(&zenity, PickerKind::Dir) {
        Err(error) if error.code == CODE_UNSUPPORTED => run_picker_program(
            &build_dir_program(platform, PickerTool::Kdialog, &cleaned, &home),
            PickerKind::Dir,
        ),
        other => other,
    }
}

/// 弹出系统保存位置对话框（阻塞线程池里执行；重入返回 `E_BUSY`）。
///
/// @param default_name - 默认文件名（先过校验）。
/// @param prompt - 提示语。
/// @returns 目标文件的绝对路径。
fn blocking_save_file(default_name: &str, prompt: &str) -> Result<String, PickerError> {
    let _guard = acquire_picker_slot()?;
    let name = validate_default_name(default_name)?;
    let cleaned = sanitize_prompt(prompt);
    let platform = current_platform();
    if platform != PickerPlatform::Linux {
        return run_picker_program(
            &build_save_program(platform, PickerTool::Zenity, &cleaned, &name, ""),
            PickerKind::Save,
        );
    }
    let home = kdialog_home_dir();
    let zenity = build_save_program(platform, PickerTool::Zenity, &cleaned, &name, &home);
    match run_picker_program(&zenity, PickerKind::Save) {
        Err(error) if error.code == CODE_UNSUPPORTED => run_picker_program(
            &build_save_program(platform, PickerTool::Kdialog, &cleaned, &name, &home),
            PickerKind::Save,
        ),
        other => other,
    }
}

/// 选择目录（Tauri 命令；鸿蒙目标直接返回不支持）。
///
/// 鸿蒙侧 SDK 虽有 `DocumentSelectMode.FOLDER`（自 API 11），但系统选择器只给
/// URI，SDK 没有 URI→路径的反向接口（`fileUri` 只有 `getUriFromPath`），
/// 而作品库的「打开已有目录 / 自定义目录」需要真实路径，URI 无法直接使用，
/// 因此该能力在鸿蒙上仍按不支持处理（前端提示保持既有口径）。
///
/// @param prompt - 提示语。
/// @returns 选定目录的绝对路径。
#[tauri::command]
pub async fn pick_dir(prompt: String) -> Result<String, String> {
    if cfg!(target_env = "ohos") {
        let _ = prompt;
        return Err("[E_UNSUPPORTED] 当前平台不支持目录选择器".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        blocking_pick_dir(&prompt).map_err(|error| error.to_text())
    })
    .await
    .map_err(|error| format!("[{CODE_PICKER_FAILED}] 对话框后台任务失败：{error}"))?
}

/// 选择保存位置（Tauri 命令）。
///
/// 桌面：系统保存对话框，返回目标文件的绝对路径。
/// 鸿蒙：经 ArkTS 文件桥拉起系统保存界面，返回**保存目标令牌**（`ohos-save://`
/// 前缀）；系统选择器只给 URI，宿主侧没有路径，实际落盘由 `project_export_commit`
/// 持令牌经桥写入。鸿蒙的系统保存界面自带提示语，传入的 `prompt` 不参与。
///
/// @param default_name - 默认文件名（不含路径分隔符与控制字符）。
/// @param prompt - 提示语。
/// @returns 目标文件的绝对路径（桌面）或保存目标令牌（鸿蒙）。
#[tauri::command]
pub async fn save_file(default_name: String, prompt: String) -> Result<String, String> {
    if cfg!(target_env = "ohos") {
        let name = validate_default_name(&default_name).map_err(|error| error.to_text())?;
        return tauri::async_runtime::spawn_blocking(move || {
            crate::file_bridge::pick_save_target(&name).map(|target| target.token)
        })
        .await
        .map_err(|error| format!("[{CODE_PICKER_FAILED}] 保存框后台任务失败：{error}"))?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        blocking_save_file(&default_name, &prompt).map_err(|error| error.to_text())
    })
    .await
    .map_err(|error| format!("[{CODE_PICKER_FAILED}] 对话框后台任务失败：{error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    // ==================== 参数构造 ====================

    #[test]
    fn macos_dir_program_uses_osascript_run_argv() {
        let program = build_dir_program(PickerPlatform::MacOS, PickerTool::Zenity, "选目录", "");
        assert_eq!(program.program, "osascript");
        assert_eq!(program.args[0], "-e");
        assert!(
            program.args[1].contains("on run argv"),
            "{:?}",
            program.args
        );
        assert!(program.args[1].contains("choose folder with prompt (item 1 of argv)"));
        assert_eq!(program.args[2], "选目录");
    }

    #[test]
    fn macos_save_program_passes_name_as_second_argv() {
        let program = build_save_program(
            PickerPlatform::MacOS,
            PickerTool::Zenity,
            "保存到",
            "作品.tess",
            "",
        );
        assert!(program.args[1].contains("choose file name"));
        assert!(program.args[1].contains("default name (item 2 of argv)"));
        assert_eq!(program.args[2], "保存到");
        assert_eq!(program.args[3], "作品.tess");
    }

    #[test]
    fn windows_program_is_powershell_with_standalone_prompt_arg() {
        let program = build_dir_program(
            PickerPlatform::Windows,
            PickerTool::Zenity,
            "it's a test",
            "",
        );
        assert_eq!(program.program, "powershell");
        let base: Vec<String> = POWERSHELL_BASE_ARGS
            .iter()
            .map(|arg| arg.to_string())
            .collect();
        assert!(program.args.starts_with(&base));
        // 脚本块 + 转义后的提示语（独立元素，' 转义成 ''）。
        let script = &program.args[4];
        assert!(script.contains("FolderBrowserDialog"), "{script}");
        assert!(script.contains("param($prompt)"));
        // 脚本本体不含原始提示语（避免拼接），提示语在独立 argv 里。
        assert!(!script.contains("it's a test"), "{script}");
        assert_eq!(program.args[5], "'it''s a test'");
    }

    #[test]
    fn linux_zenity_args_match_expected_shape() {
        let dir = build_dir_program(PickerPlatform::Linux, PickerTool::Zenity, "选目录", "");
        assert_eq!(dir.program, "zenity");
        assert!(dir.args.contains(&"--directory".to_string()));
        assert_eq!(dir.args.last().map(String::as_str), Some("选目录"));
        let save = build_save_program(
            PickerPlatform::Linux,
            PickerTool::Zenity,
            "保存",
            "a.tess",
            "",
        );
        assert!(save.args.contains(&"--save".to_string()));
        assert!(save.args.contains(&"--confirm-overwrite".to_string()));
        let name_index = save
            .args
            .iter()
            .position(|arg| arg == "--filename")
            .expect("有 --filename");
        assert_eq!(save.args[name_index + 1], "a.tess");
    }

    #[test]
    fn kdialog_args_inject_real_start_dir_and_keep_option_order() {
        // 起始目录由调用方注入（参数数组不经 shell，`$HOME` 不会被展开）。
        let dir = build_dir_program(
            PickerPlatform::Linux,
            PickerTool::Kdialog,
            "选目录",
            "/home/tester",
        );
        assert_eq!(dir.program, "kdialog");
        // 目录形态：--getexistingdirectory <startDir> --title <prompt>
        assert_eq!(
            dir.args,
            vec![
                "--getexistingdirectory".to_string(),
                "/home/tester".to_string(),
                "--title".to_string(),
                "选目录".to_string()
            ]
        );
        assert!(
            !dir.args.iter().any(|arg| arg.contains("$HOME")),
            "参数里不允许出现未被展开的 $HOME：{:?}",
            dir.args
        );
        // 保存形态：kdialog 手册顺序 --getsavefilename <startDir> <filter>
        let save = build_save_program(
            PickerPlatform::Linux,
            PickerTool::Kdialog,
            "保存",
            "a.tess",
            "/home/tester",
        );
        assert_eq!(
            save.args,
            vec![
                "--getsavefilename".to_string(),
                "/home/tester".to_string(),
                "*".to_string(),
                "--title".to_string(),
                "保存".to_string()
            ]
        );
        assert!(
            !save.args.iter().any(|arg| arg.contains("$HOME")),
            "参数里不允许出现未被展开的 $HOME：{:?}",
            save.args
        );
    }

    #[test]
    fn kdialog_start_dir_falls_back_to_root_when_empty() {
        // 空 / 全空白起始目录回退到 `/`，绝不把空串或字面量 `$HOME` 交给 kdialog。
        for raw in ["", "   "] {
            let dir = build_dir_program(PickerPlatform::Linux, PickerTool::Kdialog, "选目录", raw);
            assert_eq!(dir.args[1], "/", "目录分支回退失败：{raw:?}");
            let save = build_save_program(
                PickerPlatform::Linux,
                PickerTool::Kdialog,
                "保存",
                "a.tess",
                raw,
            );
            assert_eq!(save.args[1], "/", "保存分支回退失败：{raw:?}");
        }
    }

    #[test]
    fn kdialog_start_dir_is_ignored_by_other_platforms_and_tools() {
        // Zenity / macOS / Windows 分支不消费起始目录：结果与传空串一致。
        assert_eq!(
            build_dir_program(
                PickerPlatform::Linux,
                PickerTool::Zenity,
                "选",
                "/home/tester"
            ),
            build_dir_program(PickerPlatform::Linux, PickerTool::Zenity, "选", "")
        );
        assert_eq!(
            build_dir_program(
                PickerPlatform::MacOS,
                PickerTool::Zenity,
                "选",
                "/home/tester"
            ),
            build_dir_program(PickerPlatform::MacOS, PickerTool::Zenity, "选", "")
        );
        assert_eq!(
            build_save_program(
                PickerPlatform::Windows,
                PickerTool::Zenity,
                "选",
                "a.tess",
                "/home/tester"
            ),
            build_save_program(
                PickerPlatform::Windows,
                PickerTool::Zenity,
                "选",
                "a.tess",
                ""
            )
        );
    }

    /// 提示语里的 shell 串联元字符按字面量进入独立 argv（不经 shell 解释）。
    #[test]
    fn prompt_with_shell_metacharacters_stays_verbatim() {
        let hostile = "a; b | c && d `e` $(f)";
        // macOS / Linux：原文作为独立元素。
        for platform in [PickerPlatform::MacOS, PickerPlatform::Linux] {
            let program = build_dir_program(platform, PickerTool::Zenity, hostile, "");
            assert!(
                program.args.iter().any(|arg| arg == hostile),
                "平台 {platform:?}：提示语不是独立 argv：{program:?}"
            );
        }
        // Windows：单引号字面量包裹后作为独立元素，脚本本体不含原文。
        let program = build_dir_program(PickerPlatform::Windows, PickerTool::Zenity, hostile, "");
        let expected = format!("'{}'", escape_ps_single_quoted(hostile));
        assert_eq!(
            program.args.last().map(String::as_str),
            Some(expected.as_str())
        );
        assert!(!POWERSHELL_PICK_SCRIPT.contains(hostile));
    }

    // ==================== 提示语与文件名校验 ====================

    #[test]
    fn sanitize_prompt_strips_control_characters_and_truncates() {
        assert_eq!(sanitize_prompt("  有\n换行\t与\u{7}响铃  "), "有换行与响铃");
        let long = "好".repeat(300);
        assert_eq!(sanitize_prompt(&long).chars().count(), PROMPT_MAX_CHARS);
        assert_eq!(sanitize_prompt(""), "");
    }

    #[test]
    fn validate_default_name_rejects_separators_controls_and_empty() {
        assert_eq!(
            validate_default_name("我的作品.sb3").expect("合法"),
            "我的作品.sb3"
        );
        // 表驱动拒绝：输入 → 期望错误码。
        let cases: [(&str, &str); 5] = [
            ("", "E_INVALID"),
            ("   ", "E_INVALID"),
            ("a/b.sb3", "E_INVALID"),
            ("a\\b.tess", "E_INVALID"),
            ("a\u{1}b.sb3", "E_INVALID"),
        ];
        for (input, code) in cases {
            let error = validate_default_name(input).expect_err(input);
            assert_eq!(error.code, code, "{input}");
        }
        // 超长（按字节）拒绝。
        let long = format!("{}.tess", "好".repeat(200));
        assert_eq!(
            validate_default_name(&long).expect_err("超长").code,
            "E_INVALID"
        );
    }

    // ==================== 输出解析与取消识别 ====================

    #[test]
    fn parse_strips_whitespace_and_trailing_separator() {
        let parsed = parse_picker_output(
            PickerPlatform::MacOS,
            PickerKind::Dir,
            "  /Users/me/作品/  \n",
            "",
            0,
        )
        .expect("解析");
        assert_eq!(parsed, "/Users/me/作品");
        // Windows 盘符路径剥尾反斜杠；盘符根保持原样。
        let parsed = parse_picker_output(
            PickerPlatform::Windows,
            PickerKind::Dir,
            "C:\\Users\\me\\\n",
            "",
            0,
        )
        .expect("解析");
        assert_eq!(parsed, "C:\\Users\\me");
        let root = parse_picker_output(PickerPlatform::Windows, PickerKind::Dir, "C:\\\n", "", 0)
            .expect("盘符根");
        assert_eq!(root, "C:\\");
        // 保存框返回文件路径原样（去首尾空白）。
        let parsed = parse_picker_output(
            PickerPlatform::Linux,
            PickerKind::Save,
            "/tmp/作品.tess\n",
            "",
            0,
        )
        .expect("解析");
        assert_eq!(parsed, "/tmp/作品.tess");
    }

    #[test]
    fn parse_rejects_non_absolute_paths() {
        for (platform, output) in [
            (PickerPlatform::MacOS, "relative/dir"),
            (PickerPlatform::Linux, "missing"),
            (PickerPlatform::Windows, "C:plain"),
        ] {
            let error =
                parse_picker_output(platform, PickerKind::Dir, output, "", 0).expect_err(output);
            assert_eq!(error.code, CODE_PICKER_FAILED, "{output}");
        }
    }

    #[test]
    fn cancel_detection_matches_platform_signals() {
        // macOS：osascript 的取消文本（-128）。
        let error = parse_picker_output(
            PickerPlatform::MacOS,
            PickerKind::Dir,
            "",
            "execution error: User canceled. (-128)",
            1,
        )
        .expect_err("取消");
        assert_eq!(error.code, CODE_CANCELLED);
        // Linux：zenity 取消退出码 1。
        let error = parse_picker_output(PickerPlatform::Linux, PickerKind::Dir, "", "", 1)
            .expect_err("取消");
        assert_eq!(error.code, CODE_CANCELLED);
        // Linux 非取消失败：退出码 2 → E_PICKER_FAILED（原始 stderr 截断）。
        let error = parse_picker_output(
            PickerPlatform::Linux,
            PickerKind::Dir,
            "",
            "zenity: 错误",
            2,
        )
        .expect_err("失败");
        assert_eq!(error.code, CODE_PICKER_FAILED);
        assert!(error.message.contains("zenity: 错误"));
        // Windows：退出码 0 且空输出 = 取消；非零空输出 = 失败。
        let error = parse_picker_output(PickerPlatform::Windows, PickerKind::Dir, "", "", 0)
            .expect_err("取消");
        assert_eq!(error.code, CODE_CANCELLED);
        let error = parse_picker_output(PickerPlatform::Windows, PickerKind::Dir, "", "异常", -1)
            .expect_err("失败");
        assert_eq!(error.code, CODE_PICKER_FAILED);
        // macOS 非取消失败：不含取消标记的 stderr → E_PICKER_FAILED。
        let error = parse_picker_output(PickerPlatform::MacOS, PickerKind::Dir, "", "语法错误", 1)
            .expect_err("失败");
        assert_eq!(error.code, CODE_PICKER_FAILED);
    }

    // ==================== Windows 路径细节与错误文本 ====================

    #[test]
    fn windows_absolute_accepts_drive_and_unc() {
        assert!(is_absolute_path(PickerPlatform::Windows, "C:\\Users\\x"));
        assert!(is_absolute_path(PickerPlatform::Windows, "C:/Users/x"));
        assert!(is_absolute_path(
            PickerPlatform::Windows,
            "\\\\server\\share"
        ));
        assert!(!is_absolute_path(PickerPlatform::Windows, "C:"));
        assert!(is_absolute_path(PickerPlatform::MacOS, "/tmp"));
        assert!(!is_absolute_path(PickerPlatform::Linux, "tmp/x"));
    }

    #[test]
    fn error_text_carries_stable_code_prefix() {
        assert_eq!(
            PickerError::cancelled().to_text(),
            "[E_CANCELLED] 用户取消了选择"
        );
        assert!(PickerError::busy().to_text().starts_with("[E_BUSY]"));
        assert!(PickerError::unsupported()
            .to_text()
            .starts_with("[E_UNSUPPORTED]"));
        assert!(PickerError::failed("boom".to_string())
            .to_text()
            .starts_with("[E_PICKER_FAILED]"));
        assert!(PickerError::invalid("x".to_string())
            .to_text()
            .starts_with("[E_INVALID]"));
    }

    // ==================== 重入锁 ====================

    #[test]
    fn picker_slot_rejects_second_acquire() {
        // 同一测试进程里顺序验证：拿一次 → 第二次拒绝 → 释放后再取。
        let guard = acquire_picker_slot().expect("首次获取");
        let error = match acquire_picker_slot() {
            Err(error) => error,
            Ok(_) => panic!("重入应被拒绝"),
        };
        assert_eq!(error.code, CODE_BUSY);
        drop(guard);
        let again = acquire_picker_slot().expect("释放后可再取");
        drop(again);
    }
}
