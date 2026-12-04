# P2：真机能力收口（鸿蒙侧）

> 优先级 2 · 规模 S–M · 前置：无
> · 状态：进行中 · 锚点以 2026-12-04 的代码与真机结果为准
> · 来源：`master-parity.md` §9.7 真机验收的未通过 / 未验证项

## 目标

把「主链路能跑」补成「鸿蒙侧真正可用」：录音与响度、设备/蓝牙入口、系统文件
对话框、音频自愈、壳层集成逐项落地；同时清掉 `.sb3` 文件级与大工程内存这两项
未验证项。完成后，P4（端侧能力）才有可联调的语音链路。

## 现状与锚点（2026-12-04）

- 设备：HAD-W32（HarmonyOS 7.0.0.130 / API 26），dev 调试签名 HAP
  `io.github.yuanbaobaoo.tesslo.dev`；2026-12-03 基线真机结果 28 通过 / 1 不通过 /
  2 未验证。
- 依赖：`@ohos-rs/ability` 的**本地 vendor 补丁包**
  （`apps/ohos/entry/vendor/ohos-rs-ability`，本地版本 `0.4.0-beta.0-tesslo.1`，
  以 `file:` 本地依赖引入；**未升级任何已发布依赖版本**）。上游 `0.4.0-beta.0` 的
  `WebBuilder` **没有** `domStorageAccess` 与 `onPermissionRequest` 入口；补丁包补上
  了 `onPermissionRequest`，**`domStorageAccess` 未改动**（维持「默认关闭」现状）。
- 已声明权限：`INTERNET`、`ACCESS_BLUETOOTH`、`MICROPHONE`（2026-12-03 补）。
  仅声明不够，但**当前可复现的拒绝形态**是 ArkWeb 侧 `getUserMedia` 抛
  `NotAllowedError`，且 `navigator.permissions.query({name:'microphone'})` 由
  `prompt` 变为 `denied`——**单向粘性**，ArkWeb 没有清理媒体权限存储的 API，
  只能卸载重装。
- 现有降级：导出在保存位置选择不可用时（鸿蒙文件桥不可达）回退作品库 `exports/`；
  外链弹「复制链接」；打开文件夹/自定义目录提示「当前设备暂不支持选择文件夹」
  （鸿蒙侧 SDK 无 URI→路径接口，目录选择仍不可用，见第 4 项）。
- 偏好层已就绪：`prefs_read` / `prefs_write`（`prefs.json`），可承载 P2 新增的
  开关与设置，不要再引入 localStorage。

## 任务清单（按依赖排序）

### 1. WebView 权限回调（阻塞项）——已采用 vendor 补丁包方案

- **方案**：**本地 vendor 补丁包**，**不升级任何已发布依赖**。整包 vendored
  `@ohos-rs/ability@0.4.0-beta.0`（MIT 许可保留）到
  `apps/ohos/entry/vendor/ohos-rs-ability`，本地版本号
  `0.4.0-beta.0-tesslo.1`；`apps/ohos/entry/oh-package.json5` 以
  `"@ohos-rs/ability": "file:./vendor/ohos-rs-ability"` 引用。完整补丁清单与
  「为何必须放在 `entry/` 内」见该目录的 `README.tesslo.md`。
- **补丁要点**：`WebBuilder` 追加 `.onPermissionRequest(...)`；回调内**同步**查
  `getSelfPermissionStatus(MICROPHONE)`，仅 `GRANTED` 时 `grant(resources)`，
  否则 `deny()`；hilog 标签 `TessloWebPerm`。`ArkHelper` 补 `requestPermission` /
  `getPermissionStatus`；新增 `helper/permission.ets`（返回码 `0` 已授权 /
  `-1` 本次弹窗被拒 / `-2` 已拒绝态未弹窗）。**`domStorageAccess` 未改动**。
- **宿主侧**：Rust 命令 `device_permission_request(scope)`
  （`apps/src/permission.rs`）60 秒超时，错误码 `E_INVALID` / `E_IO`、非鸿蒙
  `E_UNSUPPORTED`，返回 `{granted, prompted}`。页面侧
  `apps/ui/src/platform/permissions.ts` **先申请系统权限再 `getUserMedia`**；宿主
  没给出结论时绝不碰 `getUserMedia`（防 ArkWeb 权限粘性）。
- **验收结论**：
    - **授予臂：真机通过**——首次点录制弹**系统级**授权框，允许后进入 `ready`，
      状态栏出现麦克风占用图标（证明 Rust→ArkTS 的 TSFN / promise 通道可用）。
    - **拒绝臂：未验收**——「拒绝后不崩、给出可操作指引、可重试、不重复弹窗」这
      四项**尚未在真机验证**。
- **注意**：该方案改的是 `apps/ohos/entry/oh-package.json5`（加 `file:` 依赖）与
  `oh-package-lock.json5`，**不涉及任何已发布依赖的版本升级**；用户已确认该方案。
  改动后要重跑 `pnpm ohos:check` 与真机全链路。

### 2. 录音与响度（矩阵 E09）——根因已查明，修复挂起

- **采集正常**：真机上 App 自己的录音产物 49.8s，peak **1.018**、rms **0.036**、
  非零样本 **100%**；系统录音机录 31.21s 得 571.88 KB、波形正常。
  `AudioContext.state = running`、`track.muted = false`；analyser 不连 destination
  与连 `gain(0) → destination` 都能读到信号。**「录音坏了」不成立**。
- **真机缺陷是两项**（都不是采集问题）：
    1. 录制中实时波形用**逐帧 rms 线性**映射，level ≈ 0.05 时只有约 **1px**；
       而试听用 `computeWaveLevels`（多开一次根号）→ 同一段录音**录制中像直线、
       试听有明显波形**。
    2. `context.resume()` 失败被 `.catch(() => {})` **静默吞掉**：一旦失败，
       波形与响度**永久恒 0**（曾观测到 resume 迟到 10.6s 后抛
       `InvalidStateError: Cannot resume a closed AudioContext`）。
- **修复挂起**：按用户指示暂缓处理录音。工作区当前含上述两点相关文件的
  **未验证改动**（`RecordSound.vue`、`sound-engine.ts`、`loudness.ts`、
  `BleTcpBridge.ets` 及相关测试）——**未经真机验证，修复是否生效未验证**。
- **麦克风拒绝臂仍未验收**（见第 1 项）。
- **验收**（尚未通过）：真机录 3 秒，录制中实时波形与试听波形一致；响度积木随
  环境声变化；resume 失败有可见反馈而非静默恒 0。

### 3. 设备/蓝牙入口（矩阵 O04）——前端已接线，真机未验收

- **现状**：**前端已接线、真机未验收**。设置菜单新增「设备…」入口，
  `DevicePanel` 提供四态（扫描中 / 空 / 就绪 / 权限被拒）与「重新扫描」；宿主
  `link_discover` 的扫描权限被拒已从「吞成空列表」改为**透传 `E_NO_AUTH`**。
  `ACCESS_BLUETOOTH` 声明仍在。
- **要做什么**：真机跑通「打开面板 → 首次扫描按需申请权限 → 拒绝后提示且不崩 →
  重新扫描」；`simulate` 模式假外设兜底（`BleTcpBridge.ets` 已有）。
- **验收**（尚未通过）：入口可见；首次扫描弹权限；拒绝后提示且不崩；测试全程
  **不配对**真实外设。

### 4. 鸿蒙文件桥（矩阵 O02 / O03）——部分交付

#### 已达成：导出可选保存位置并真实落盘（真机通过）

- **真机实测**（HAD-W32 / API 26，dev 包）：三格式均落到用户选定位置——
  `.tess` 1964 B、`.sb3` 1003 B、`.html` 3,592,696 B；**取消选择器不落盘、
  无报错**；桥不可达时**自动回退**作品库 `projects/exports/` 并弹 Toast。
- **通道**：项目自有回环 TCP **20114**（20113 是 BLE 桥），行式 JSON（与 BLE 桥
  同一约定）。ArkTS 侧 `apps/ohos/entry/src/main/ets/file/FileBridge.ets`
  （`EntryAbility` 的 `onCreate` 启、`onDestroy` 停）；Rust 侧
  `apps/src/file_bridge.rs`。
- **协议**：`pickSave` → `picked{token, uri}`；`writeChunk{token, dataBase64}` →
  `written`；`closeFile` → `closed{uri}`；`abortFile` → `aborted`；`ping` →
  `pong`。**超时**：选择器 150 秒（Rust 读超时）、桥侧 180 秒兜底；写块与收尾
  30 秒；槽位空闲 180 秒回收。
- **落盘方式**：picker 只回 `file://docs/...` URI，`fs.openSync` 明确支持 URI →
  **字节经桥分块（256KB）送到 ArkTS 侧落盘**。
- **令牌**：`save_file` 在鸿蒙返回 `ohos-save://<id>`（宿主内部句柄，不是路径）；
  `project_export_commit` 见该前缀走桥，否则走原路径分支。

#### 未达成：目录选择仍不可用

- `pick_dir` 在鸿蒙仍返回 `E_UNSUPPORTED`，前端保持既有「当前设备暂不支持选择
  文件夹」提示。
- **依据**（本地 SDK `ets/api/@ohos.file.picker.d.ts`，apiVersion 26）：
  `DocumentSelectMode` **有** `FOLDER`（@since 11），但 **URI 无法转文件系统
  路径**——`@ohos.file.fileuri` 只有 `getUriFromPath`（无反向）、`fileAccess`
  自 API 23 起废弃、`fs` 无 `realpath`；且作品库是沙箱单目录模型 → 选目录拿不到
  可用路径。

#### 错误码与取舍

- 桥不可达 → `E_UNSUPPORTED`（**刻意决定**：保住鸿蒙上 `exports/` 回退）；
  其余通道异常 → `E_IO`；入参非法 → `E_INVALID`；用户取消 → `E_CANCELLED`
  （**既有码**，`apps/src/picker.rs` 早有，前端静默不落盘）。

#### 已知风险

- 写失败会留 **0 字节文件**：系统在用户确认保存时即预建目标文件，桥不删以免误删
  用户同名文件。
- **权限拒绝路径未在真机复现**（系统选择器不弹权限框；写失败与权限失败同归
  `E_IO`，有提示不崩）。
- **桌面端只做静态保证**：桌面分支代码逐字未动 + 既有单测全绿，**未做桌面端
  运行验证**。

### 5. 音频自愈（矩阵 O05）

- **现状**：页面侧已有 `__tessloResumeAudio` 包装；宿主静音翻转与前后台监听未接。
- **要做什么**：宿主监听系统静音状态与前后台切换，调用页面恢复钩子或
  `setAudioMuted(false)`。
- **验收**：切后台再回、系统静音翻转后声音恢复；不重复播放、不卡顿。

### 6. 鸿蒙壳系统集成（矩阵 O11）

- **现状**：窗口最大化可用；沉浸/状态栏避让、下载委托、CDP 调试未逐项验证。
- **要做什么**：逐项核对 `EntryAbility` 与窗口配置；下载委托接到导出流程（若需要）。
- **验收**：窗口沉浸/避让/下载各一项真机通过并截图留档。

### 7. `.sb3` 壳内文件级互通（矩阵 X07）

- **现状**：运行时回环与导出装配已验证；壳内文件级未复验。
- **要做什么**：用真实 `.sb3` 走「导入 → 编辑 → 导出 → 再导入」，比对角色/积木/素材。
- **验收**：往返内容一致，静默 `tesslo.json` 不丢失。

### 8. 30MB 大作品内存（矩阵 O10）

- **现状**：未压测。
- **要做什么**：构造多角色/多造型大工程（≈30MB），打开、保存、运行、导出。
- **验收**：无 OOM、无长时间卡顿；记录真机内存峰值。

### 9. 真机双指手势（N2 遗留）

- **现状**：`uinput` 只有单指鼠标语义，注入工具无法产生双指。
- **要做什么**：人工验收（或后续输入工具）；确认捏合缩放、双指平移与系统手势不冲突。
- **验收**：真机上手可用；阈值手感由用户确认。

### 10. 窗口状态记忆（可选）

- **现状**：每次启动为窗口态，非最大化。
- **要做什么**：记忆并恢复窗口尺寸/最大化状态（可存 prefs）。
- **验收**：重启后窗口状态与上次一致。

## 顺序建议

1 → 2 / 3（权限打通后录音与 BLE）→ 4（文件桥）→ 5 / 6（音频与壳集成）→
7 / 8（互通与压测）→ 9（人工）→ 10（可选）。第 1 项已实现（授予臂真机通过）；
第 4 项已**部分交付**（导出可选保存位置并真机落盘，目录选择不可用）；第 2 项
根因已查明、**修复挂起**；其余各项彼此独立，可分批交付。

## 风险与备注

- **vendor 补丁包维护成本**：补丁包是整包 vendored 副本，上游发新版时需人工比对
  与重放补丁；本轮**未升级任何已发布依赖**，因此没有上游版本漂移风险，但也意味着
  不会自动获得上游新能力。补丁只加权限回调，不改 WebView 创建参数与生命周期回调，
  但仍需回归触屏、代码视图、对话框与偏好持久化。
- **权限策略**：麦克风/相机必须「用到才申请」，拒绝后不得反复弹窗。
- **文件桥安全**：只允许用户选择的落盘位置；桌面导出落盘沿用现有 `target_path`
  校验（绝对路径、覆盖确认）；鸿蒙落盘位置由系统选择器授权的 URI 决定，宿主侧
  只持令牌（`ohos-save://`）不持路径。
- **真机测试约束**：测试数据 `UITEST-` 前缀、结束删除；系统选择器取消；
  不完成蓝牙配对；不操作 release 包与其它应用。
