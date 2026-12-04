# `@ohos-rs/ability` 本地补丁包

本目录是 `@ohos-rs/ability` 的**整包 vendored 副本**，供 Tesslo 鸿蒙壳本地打补丁使用。

## 上游来源

| 项            | 值                                                                                 |
| ------------- | ---------------------------------------------------------------------------------- |
| 包名          | `@ohos-rs/ability`                                                                  |
| 上游版本      | `0.4.0-beta.0`                                                                      |
| 本地版本      | `0.4.0-beta.0-tesslo.1`（仅改 `oh-package.json5` 的 `version`）                       |
| 下载地址      | `https://ohpm.openharmony.cn/ohpm/@ohos-rs/ability/-/ability-0.4.0-beta.0.har`      |
| 上游仓库      | `https://github.com/harmony-contrib/openharmony-ability`                             |
| 上游 har 摘要 | `sha512-3jXF0SzSqdyIEcWZy+2i/LWueVEFuLB9J3hYDiNDrL6guTMDqojMy5o9svD6pHEpfjnU+T7058bRTjGD2+iohA==` |
| 许可证        | MIT（见本目录 `LICENSE`）                                                            |

上游 har 的 `integrity` 取自 `apps/ohos/entry/oh-package-lock.json5` 里
`@ohos-rs/ability@0.4.0-beta.0` 条目的 `integrity` 原值（改成本地依赖后该条目已不再
带 `integrity`，此值仅留作上游溯源）。

## 为什么 vendored

ArkWeb 的 `Web.onPermissionRequest` 是麦克风 / 相机能否在 WebView 内使用的**唯一**入口；
上游 `0.4.0-beta.0` 的 `WebBuilder` 没有挂这个回调，因此 `getUserMedia` 恒定
`NotAllowedError`。上游新版本（1.0.0 插件架构）会连带改写 WebView 创建参数与生命周期
回调，本仓不打算为此升级，改为在本地副本上做**最小补丁**。

`apps/ohos/entry/oh-package.json5` 用 `file:./vendor/ohos-rs-ability` 引用本目录，
`ohpm install` 生成的 lock 里该条目 `registryType` 为 `local`、`resolved` 指向本目录。

## 为什么放在 `entry/` 里而不是 `apps/ohos/vendor/`

ArkTS 编译器的 OhmUrl 解析（`ets-loader/lib/ark_utils.js` 的 `getOhmUrlByFilepath` /
`processPackageDir`）要求本地 `file:` 依赖的**物理路径**落在模块根（`apps/ohos/entry/`）
之内，否则报：

```text
ERROR Code: 10311002 ArkTS: ERROR
Error Message: Failed to resolve OhmUrl. Failed to get a resolved OhmUrl for
".../apps/ohos/vendor/ohos-rs-ability/index.ets" imported by "null".
```

已实测：`file:../vendor/ohos-rs-ability`（包在 `apps/ohos/vendor/`）与
`file:./vendor/ohos-rs-ability`（包在 `apps/ohos/entry/vendor/`）只有后者能编译通过；
把包放成 `apps/ohos/vendor/@ohos-rs/ability` 也一样失败。目录改名、软链接都不解决——
编译器会先做 realpath。因此本目录落在 `apps/ohos/entry/vendor/ohos-rs-ability/`。

## 本地改动清单

### 1. `src/main/ets/webview/DefaultWebview.ets`

- 新增模块级常量与三个私有函数（`hostOf` / `isLoopbackHost` / `isForeignOrigin`）。
- 新增 `handlePermissionRequest(request: PermissionRequest)`：WebView 权限回调的**同步**判定。
- `WebBuilder` 的 `Web(...)` 属性链末尾追加
  `.onPermissionRequest((event: OnPermissionRequestEvent) => { handlePermissionRequest(event.request); })`。
- 判定顺序：
  1. origin 为空 → 拒绝（`DENY_EMPTY_ORIGIN` 可配）。
  2. origin 命中 `DENIED_ORIGIN_PREFIXES` → 拒绝。
  3. `ALLOWED_ORIGIN_PREFIXES` 非空且未命中 → 拒绝。
  4. origin 是 http/https 且主机非回环 → 拒绝（明显不属于本应用）。
  5. 请求资源不是 `ProtectedResourceType.AUDIO_CAPTURE`（或资源列表为空）→ 拒绝。
  6. `getSelfPermissionStatus("ohos.permission.MICROPHONE")` 为 `GRANTED(0)` → `grant(resources)`；
     其余（含查询异常）→ `deny()`。
- 全程 `hilog` 打点，日志标签 `TessloWebPerm`，字段含 origin、resources、系统权限状态与最终判定原因。
- **不做延后 grant**：回调返回前必须表态，否则会被 ArkWeb 判为超时拒绝。

### 2. `src/main/ets/ability/type.ets`

- `ArkHelper` 新增两个方法：
  - `requestPermission: (permission: string | string[]) => Promise<number | number[]>`
  - `getPermissionStatus: (permission: string) => number`

### 3. `src/main/ets/components/DefaultXComponent.ets`

- 实现上面两个 helper 方法；上下文取 `this.getUIContext().getHostContext() as common.UIAbilityContext`。

### 4. `src/main/ets/helper/permission.ets`（新增）

- `getPermissionStatus(permission)`：同步读 `abilityAccessCtrl.createAtManager().getSelfPermissionStatus()`。
- `requestPermission(context, permission)`：**先同步查状态**再决定要不要弹框——
  - `GRANTED(0)` → 直接返回 `0`，不弹窗；
  - `NOT_DETERMINED(1)` → 调 `requestPermissionsFromUser`，按 `authResults` 映射；
  - `DENIED(-1)` / `RESTRICTED(3)` / `INVALID(2)` → **不弹窗**，返回 `-2`；
  - 异常 → reject（由 Rust 侧转成 `[E_IO]`）。
- 同时导出 `PermissionStatus` 数值常量（`PERMISSION_STATUS_*`）与申请结果常量（`PERMISSION_RESULT_*`）。

### 5. `src/main/ets/helper/index.ets`

- 追加 `export * from "./permission";`。

### 6. `oh-package.json5`

- 仅 `version`：`0.4.0-beta.0` → `0.4.0-beta.0-tesslo.1`。
- `name` / `license` / `author` / `description` / `keywords` / `main` / `repository` 保持上游原样。

### 未改动

`index.ets`、`src/main/ets/ability/RustAbility.ets`、`src/main/ets/components/MainPage.ets`、
`src/main/ets/webview/Utils.ets`、`src/main/ets/helper/{os,random,object.ts,loadable}.ets`、
`src/main/module.json5`、`LICENSE`、`CHANGELOG.md`、`README.md` 均与上游逐字节一致。

## 真机实测取值（HAD-W32 / API 26）

ArkWeb 回调里各字段的真机取值（`hilog` 标签 `TessloWebPerm`）：

| 字段                                        | 真机取值                                       |
| ------------------------------------------- | ---------------------------------------------- |
| `PermissionRequest.getOrigin()`            | `tauri://localhost/`（带尾斜杠；页面本身是 `tauri://localhost/`） |
| `PermissionRequest.getAccessibleResource()` | `["TYPE_AUDIO_CAPTURE"]`                       |
| `getSelfPermissionStatus("ohos.permission.MICROPHONE")` | `1`（`NOT_DETERMINED`，系统未询问过）／`0`（`GRANTED`） |

对照实验（每臂都是「卸载重装 → 装新包」开始，避免 ArkWeb 媒体权限存储的粘性 deny）：

- 系统未授权：回调 `status=1` → `deny reason=not_granted` → `getUserMedia` 抛
  `NotAllowedError`；CDP 探针 `permissions.query` 由 `prompt` 变 `denied`。
- 系统已授权：回调 `status=0` → `grant` → `getUserMedia` 成功（`OK tracks=1`）；CDP 探针
  `permissions.query` 变为 `granted`；界面可录到声音并生成波形。

因此 origin 白名单暂不收紧：`tauri://localhost/` 已被现有规则放行（自定义协议形态，
不触发「http/https 且非回环」这一条），而把白名单写死成 `tauri://` 会在 ArkWeb 改用
其它 origin 形态时误杀。`ALLOWED_ORIGIN_PREFIXES` 保持空数组（不过滤），
`DENIED_ORIGIN_PREFIXES` 也保持空；后续若要收紧，改这两个常量即可。

## 返回码约定（ArkTS 与 Rust 两侧共用）

`ArkHelper.requestPermission` 解析出的码：

| 码   | 含义                                                                 |
| ---- | -------------------------------------------------------------------- |
| `0`  | 已授权                                                                |
| `-1` | 本次弹窗后被用户拒绝                                                  |
| `-2` | 已处于拒绝态 / 权限无效 / 受限，本次**未弹窗**（需去系统设置手动开启） |

多个权限时按输入顺序逐项对应（Rust 侧拿到的是 `Vec<PermissionRequestCode>`，
`permission` 是系统权限名，`code` 是上表数值）。

## 为什么不改 `domStorageAccess`

上游 `0.4.0-beta.0` 的 `WebBuilder` **没有** `.domStorageAccess(...)` 属性，本补丁也**不新增**：

- 本仓的偏好与状态一律走宿主 `prefs.json`（`prefs_read` / `prefs_write`）+ localStorage 缓存
  （见 `docs/roadmap.md` §4 横切原则第 2 条）；
- ArkWeb 的 localStorage 现状是「默认关闭、已实测失效」，补上开关属于**改变现状行为**，
  会牵动偏好层与作品存储，超出「权限回调」这一项的范围；
- `onPermissionRequest` 的判定不依赖 DOM Storage，开关与否不影响麦克风放行。

因此保持「不调用」，维持现状。
