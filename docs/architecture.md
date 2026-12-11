# 架构

## 目标

在 HarmonyOS 上运行 Scratch 兼容编辑器，所有源码在仓库内。鸿蒙产物是 HAP，
桌面三系统走 Tauri 常规构建（安装包打包未验证，见[构建与打包](build.md)）。
编辑器是一份 Web 应用，鸿蒙侧跑在系统 ArkWeb 里，平台能力由 Rust 经
Tauri command 提供给前端。

## 分层

```text
package.json                 仓库级脚本与工具链
pnpm-workspace.yaml          pnpm 工作区声明（成员只有 apps/ui）
core/                        唯一 Rust 库 crate（tesslo-core）
core/src/engine/             引擎语义：model/ scheduler/ primitives/ value/
                             compiler/ audio/ blocks/ 与 frame.rs paint.rs
                             render.rs svg.rs
core/src/host/               宿主能力：store/ assets/ link/（文件与网络 IO，
                             仅原生编译）
core/src/abi/                wasm ABI：project/ control/ tick/ render/ blocks/
                             audio/ sound/ svg/ paint/ color/ encode/ l10n
core/src/bin/                trace / bench 原生 CLI
apps/                        Tauri 应用根（Cargo.toml / Cargo.lock / tauri.conf.json /
                             tauri.dev.conf.json / .taurignore；独立 Cargo 工作区，
                             经 [patch.crates-io] 锁定 Tauri 社区 fork）
apps/src/                    Rust 壳 tesslo-desktop：lib.rs / main.rs / projects.rs，
                             以及 build.rs、capabilities/（build.rs 由
                             [package] build 指定，能力文件经 capabilities_path_pattern
                             指向 src/ 下）
apps/icons/                  Tauri 窗口图标 icon.png（256×256 RGBA，由鸿蒙 AppScope
                             应用图标派生；bundle.icon 指向它，编译期内嵌进动态库）
apps/ui/                     独立 Vue 项目（package.json / tsconfig / vite 配置）
apps/ui/src/engine           引擎胶水：wasm 会话、帧解码、.sb3/.tess 编解码（formats/）
apps/ui/src/platform         宿主桥（唯一允许 import Tauri 的目录）
apps/ohos/                   鸿蒙壳工程（ArkTS + hvigor，入库并手工维护；
                             ArkTS 蓝牙桥、EntryAbility 与蓝牙权限在此）
apps/gen/                    tauri-build 生成物目录，只有随编译重建的 schemas/（不入库）
apps/.taurignore             tauri dev 的监听排除规则（只盯 Rust 一侧）
resources/media              离线素材源（1328 个文件，内容寻址，构建时同步进 UI）
resources/library-meta/      sprites / backdrops / costumes / sounds 四份清单
tests/                       跨模块测试与金标准 fixtures
```

依赖方向只有一条：`apps/ui 的 editor/stage → @/engine → 无`；`@/platform →
@tauri-apps/api`（且 @/engine 不得反向依赖 @/platform）；`apps → core/src/host → core/src/` 之外没有反向边
（引擎不做 IO）。未声明的跨包依赖由 pnpm
的 `isolated` 链接器在编译期拦住；"只有平台层能碰 Tauri""引擎层不反向依赖平台层"
这两条由 code review 守。

## 模块地图（core/src/engine）

引擎语义都在 `core/src/engine`，这一层不碰文件与网络，wasm32 与原生都能编译。
各子模块职责（按源码注释）：

| 模块          | 职责                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model/`      | 项目模型：目标、积木、变量与列表                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `scheduler/`  | 调度器：节拍与线程推进（`Runtime` / `Thread` / 时钟）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `compiler/`   | 积木 → IR → 执行体（`Program`）；让出点对齐官方 sequencer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `primitives/` | 叶子积木行为：data / looks / motion / pen / sensing / sound；颜色解析（`color`：命名色 → `#rrggbb`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `value/`      | 值语义：`Cast`、数值格式化与比较                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `render.rs`   | 渲染：drawable 账本、图层顺序与平台无关的显示列表；命中测试                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `blocks/`     | 积木排版：把积木 JSON 排成可绘制的显示列表，全部用**内在单位**（行高 50、槽高 32、字号 16、报告器 38、帽区 22，屏幕尺寸 = 内在 × 默认缩放 0.675）；积木本体带轮廓形状名与 C 形内腔几何（形状与路径由 `apps/ui/src/editor/block-shape.ts` 按上游 zelos 常量生成）；音乐/画笔扩展的积木带左侧图标（40×40 图标 + 1 分隔线，图标行块高 58，对齐 master 的 `blockIconURI`）。文案双语：zh-cn（官方 zh-cn）与 en（master `en.json` + music/pen 扩展默认文案），按 `Locale {ZhCn, En}` 取（缺省 zh-cn）；个别积木英文槽序与 zh-cn 不同（官方 ICU 序，如 `data_deleteoflist`），槽名集合一致由单测强制；另含下拉字段双语映射、监视器名表与分类名表；字段外观按 **(opcode, field)** 分类（`field_class.rs`，依据上游 scratch-blocks / scratch-gui 的字段类型） |
| `svg.rs`      | SVG 栅格化：矢量造型转 RGBA（resvg）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `paint.rs`    | 画笔 / 画板软件光栅核心：RGBA 画布、圆头线条、矩形/椭圆、油漆桶                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `audio/`      | WAV 解码与软件混音、声音效果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `frame.rs`    | 二进制帧协议 v1：每拍把目标状态与命令写给宿主                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

`core/src/host/`（store / assets / link）是唯一做文件与网络 IO 的部分，只在原生
构建里编译；`core/src/abi/` 是 wasm32 出口，只做 C ABI 与内存视图。

## 应用身份

正式与 dev 两套身份并存，两包可同机安装：

|          | 正式                           | dev                                |
| -------- | ------------------------------ | ---------------------------------- |
| 包名     | `io.github.yuanbaobaoo.tesslo` | `io.github.yuanbaobaoo.tesslo.dev` |
| 桌面名   | `Tesslo`                       | `Tesslo-dev`                       |
| 配置位置 | `apps/tauri.conf.json`         | `apps/tauri.dev.conf.json`         |

- 鸿蒙侧包名在 `apps/ohos/AppScope/app.json5` 的 `bundleName`，必须与
  `identifier` 一致；dev 的桌面名 `Tesslo-dev` 由
  `apps/ohos/entry/build-profile.json5` 的 dev target 覆盖。
- dev 身份的合并机制：构建 dev 包时脚本经环境变量 `TAURI_CONFIG` 把
  `apps/tauri.dev.conf.json` 合并进 Rust 侧（Tauri 官方的配置合并机制，
  tauri-build 在编译期读取）。
- 版本号现状不统一：根 `package.json` 与 `apps/ohos/AppScope/app.json5` 为
  1.1.2（`versionCode` 1000007）；`apps/tauri.conf.json` 的 `version`、
  `apps/ui/package.json` 与两个 Rust crate 均为 0.1.0。是否统一由维护者决定。

## 宿主能力

前端访问宿主的唯一出口是 `apps/ui/src/platform/`（仓库内只有这里 import
`@tauri-apps/api`）。Rust 壳在 `apps/src/lib.rs` 注册以下 Tauri command：

| 类别       | command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 宿主信息   | `host_info`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 偏好       | `prefs_read`、`prefs_write(prefs)`（宿主偏好持久化，见下「偏好持久化」）                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 系统权限   | `device_permission_request(scope)`（申请麦克风 / 相机系统权限，返回 `{granted, prompted}`；只有鸿蒙实现可用，其它平台返回 `[E_UNSUPPORTED]`）                                                                                                                                                                                                                                                                                                                                                |
| 外设连接   | `link_discover`、`link_connect`                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 系统对话框 | `pick_dir(prompt)`（原生目录选择器）、`save_file(defaultName, prompt)`（原生保存框；桌面返回目标文件绝对路径，鸿蒙返回**保存目标令牌** `ohos-save://<id>`）、`open_external(url)`（系统打开器打开 http/https 链接；见下「零依赖系统对话框」「鸿蒙文件桥」）                                                                                                                                                                                                                                  |
| 项目库     | `storage_root`、`project_list`、`project_create`（可选 `options.customDir`）、`project_relink`、`project_register_existing`（「打开已有目录」登记）、`project_read`、`project_save`、`project_meta`、`project_rename`、`project_duplicate`、`project_delete`（可选 `deleteDir`）、`project_set_favorite`、`project_set_liked`、`project_record_view`、`project_git_info`（只读 Git 识别）、`project_file_stat`（磁盘指纹，外部改动检测）、`project_location`（作品文件夹路径，非仓库也可查） |
| Git 操作   | `project_git_available`、`project_git_status`、`project_git_log`、`project_git_diff_stat`、`project_git_diff_project`、`project_git_branches`、`project_git_add_commit`、`project_git_checkout`、`project_git_pull`、`project_git_push`（见下「Git 操作」）                                                                                                                                                                                                                                  |
| 项目素材   | `project_asset`、`project_write_asset`、`project_assets`                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 导出       | `project_save_download`（下载产物落库根 `exports/`，文件名宿主侧净化）、`project_export_begin`、`project_export_chunk`、`project_export_commit`（可选 `targetPath`：桌面为绝对路径，鸿蒙为保存目标令牌；见下「导出落盘」）、`project_export_discard`（分块导出）                                                                                                                                                                                                                             |

项目库实现在 `core/src/host/store/`（目录即工程，保存不写快照，历史归 Git），素材存储在
`core/src/host/assets/`（`md5.ext` 内容寻址）。外设链路：Rust
`core/src/host/link/` 提供 Scratch Link 协议，鸿蒙侧经 ArkTS 蓝牙桥
（`apps/ohos/entry/src/main/ets/ble/BleTcpBridge.ets`，回环端口 20113）访问系统
蓝牙。文件链路：鸿蒙侧经 ArkTS 文件桥
（`apps/ohos/entry/src/main/ets/file/FileBridge.ets`，回环端口 20114）与系统文件
选择器交互并按 URI 落盘（见下「鸿蒙文件桥」）。

### 作品库存储语义（自定义目录 / missing / relink / 删除分流）

库记录（`library.json` 注册表）带 `location`（`sandbox` / `external`）与外部
目录路径；`project_list` 摘要透传 `location` 与 `missing`。

- 新建：默认落库内沙箱 `<库根>/<id>/`；`project_create` 传
  `options.customDir` 时写入用户指定的外部目录——目录必须**已存在且为空**，
  非空返回稳定错误码 `E_DIR_NOT_EMPTY`。
- missing 判定按位置分流：沙箱 = `project.json` 不存在（半删状态）；外部 =
  目录不存在，或已保存过但工作区不可读。
- `project_relink(id, dir)` 重新关联外部目录：作品身份不变（id、createdAt
  保留），认领目录里的 `project.json`（缺 `tesslo.json` 时按注册表缓存补写）；
  目录里**恰好一个**旧 `.tess` 单文件时按零依赖 STORE 解包成工作区（见下
  「旧 `.tess` 目录重新关联」）。两条加固校验：所选目录**已被另一个作品登记** →
  `E_DIR_IN_USE`（登记即占用，自己的目录幂等放行）；目录自带 `tesslo.json`
  且 `projectId` 与记录不一致（容器里的身份同样参与校验）→
  `E_PROJECT_MISMATCH`（引导改用「打开文件夹」把该目录作为独立作品加入）。
- `project_register_existing(dir)`「打开文件夹」登记：要求目录里有通过
  `parse_project_json` 校验的 `project.json`（含 Git 冲突标记即拒绝），身份以
  `tesslo.json` 的 `projectId` 为准。四种结果（`outcome` 字段）：
  `registered`（新登记为 external，缺 `tesslo.json` 时生成新身份并补写）/
  `existing` + `sameDir: true`（就是已登记的这个目录，幂等重开）/
  `existing` + `sameDir: false`（本机已有同 ID 的作品，不重复登记，直接打开）/
  `missing`（同 ID 记录的工作区不可用，调用方转 relink）。目录被别的作品登记 →
  `E_DIR_IN_USE`；无工作区 → `E_DIR_MISSING`；目录里只有旧 `.tess` →
  `E_UNSUPPORTED`，宿主文案提示「这是旧版作品，请在作品库中选中记录并使用
  『重新关联』」（不自动解包：打开文件夹不应改写用户目录）。
- 只读查询：`ProjectStore::find_by_dir` / `find_by_project_id`（注册表匹配，
  目录按去尾分隔符后的精确文本比较，不做大小写折叠）。
- `project_delete(id, deleteDir)`：沙箱勾选=删整个目录、不勾选=只删登记；
  外部勾选=清空目录内容但保留文件夹本身、不勾选=只删登记；无权限清空时返回
  `E_NO_AUTH` 且不删登记。
- 错误码（`core` 的 `ProjectErrorCode`，宿主以 `[码] 中文文本` 传递，UI 按
  master 的 zh-cn 文案表映射）：`E_DIR_NOT_EMPTY` / `E_DIR_IN_USE` /
  `E_PROJECT_MISMATCH` / `E_NO_AUTH` / `E_DIR_MISSING` / `E_UNSUPPORTED` /
  `E_CANCELLED` / `E_INVALID` / `E_IO` / `E_CONFLICT_MARKERS`；Git 操作层另有
  `E_GIT_MISSING` / `E_GIT_TIMEOUT` / `E_NOT_REPO` / `E_BAD_BRANCH`。
- 素材写入「已存在且非 0 字节则跳过」，0 字节素材直接忽略（对齐 master 只写
  缺失；否则空素材每次保存都会被当成缺失重写）。

#### 旧 `.tess` 目录重新关联（零依赖 STORE 解包）

`.tess` 是 zip 容器（成员固定为 `tesslo.json` + `project.json` + `md5.ext`
素材），前端 `writeTess` 以 STORE（不压缩）写出，因此宿主不需要 zip 依赖：
`core/src/host/store/zip_store.rs` 只解析中央目录 / 本地头 / CRC32，不实现
inflate。

- 解析口径：EOCD 定位（注释长度必须与文件末尾对齐）；出现 ZIP64 定位记录或
  哨兵字段 → `E_UNSUPPORTED`；成员压缩方法非 0 / 已加密 → `E_UNSUPPORTED`；
  支持 data descriptor（尺寸以中央目录为准）；CRC32 不匹配 / 结构损坏 →
  `E_IO`。
- 安全边界：成员名禁止空名、`.` / `..` 段、绝对路径、反斜杠、盘符冒号与控制
  字符；单成员 ≤ 64 MiB、总量 ≤ 256 MiB、成员数 ≤ 512、成员名 ≤ 1024 字节，
  超限在读数据前拒绝；只写 `project.json` / `tesslo.json` / `assets/<合法
  md5.ext>` 三种固定形态，写入路径不含用户可控的相对路径。
- 安装：先解到同目录的 `.tess-relink-tmp-<pid>-<序号>` 临时目录，再逐项
  `rename` 就位；已存在且内容不同的同名文件 → `E_INVALID` 并列出冲突文件名
  （不写任何文件），内容相同则跳过；任何失败回滚已就位文件并删除临时目录。
  原 `.tess` 文件保留不动（不删除、不改名）。目录里有多个 `.tess` →
  `E_INVALID`，要求只保留一个。
- 身份：容器带 `tesslo.json` 时按其 `projectId` 校验记录（不一致 →
  `E_PROJECT_MISMATCH`）并原样写回；缺该成员时按注册表记录补身份（`createdAt`
  沿用记录）。`project.json` 走 `parse_project_json`（含 Git 冲突标记即拒绝）。

#### 保存原子性（PM-O09 核对）

- `project.json` / `tesslo.json` / `library.json` 均走 `write_bytes_atomic`：
  同目录临时文件 `<名>.tesslo-tmp-<pid>-<毫秒>-<序号>` 写入后 `rename`；临时
  文件名带进程号、毫秒与进程内序号，多进程同时保存不会撞名。
- 写入或 `rename` 失败都清理临时文件；目标文件只会是旧内容或新内容，不会出现
  半截 JSON。
- 素材目录 `assets/<md5.ext>` 内容寻址：`write_asset` 只写缺失项（已存在且非
  0 字节跳过），0 字节素材忽略。
- 已知边界：一次保存内 `project.json` 与 `tesslo.json` 是两次独立原子写，
  不是跨文件事务；极端情况下（第二步失败）可能出现新工程配旧元数据，但不会
  出现半写的单个文件。

### 零依赖系统对话框（HOST-PICK）

不新增任何依赖：目录选择、保存位置与外链都由系统自带的脚本宿主/打开器完成，
命令实现在 `apps/src/picker.rs` 与 `apps/src/external.rs`，纯函数层（程序与参数
构造、输出解析、取消识别、URL/文件名校验、1.5 秒去重）三平台全量单测，执行层
用 `std::process::Command` 参数数组直传（用户文本始终是独立 argv，不拼脚本）、
`spawn_blocking` 不阻塞 UI 线程、进程级 `Mutex<bool>` 保证同一时刻最多弹一个
对话框（重入返回 `E_BUSY`）。

- macOS：`osascript -e 'on run argv …' <prompt> [<defaultName>]`
  （`choose folder` / `choose file name`）；取消为退出码非 0 且输出含
  `User canceled` / `-128` → `E_CANCELLED`。
- Windows：`powershell -NoProfile -STA -NonInteractive -Command` +
  WinForms `FolderBrowserDialog` / `SaveFileDialog`（`OverwritePrompt`）；
  提示语经 PowerShell 单引号字面量转义（`'` → `''`）；取消 = 退出码 0 且空
  输出。
- Linux：依次尝试 `zenity --file-selection --directory` / `--save
  --confirm-overwrite`，找不到工具回退 `kdialog
  --getexistingdirectory` / `--getsavefilename`；都找不到 → `E_UNSUPPORTED`；
  zenity/kdialog 取消退出码 1。
- 其它失败 → `E_PICKER_FAILED`（原始 stderr 截断 400 字符）；对话框不设超时
  （等用户选择或取消）。鸿蒙目标（`cfg(target_env = "ohos")`）的 `pick_dir` 与
  `open_external` 直接返回 `E_UNSUPPORTED`，脚本宿主分支不编进鸿蒙；`save_file`
  在鸿蒙走文件桥（见下「鸿蒙文件桥」）。
- `open_external(url)`：只允许解析成功的 `http:` / `https:` 且不含控制字符/
  空白，同 URL 1.5 秒内重复打开直接忽略（不是错误）；打开器 macOS `open`、
  Windows `rundll32 url.dll,FileProtocolHandler`、Linux `xdg-open`，派发后
  最多等 10 秒（超时按派发完成处理）。
- UI 接线：`App.vue` 给 `LibraryView` 传 `pickDir`（`undefined` = 未实现、
  `null` = 不可用、函数 = 可用），「自定义目录」「重新关联」「打开文件夹」三条
  流程共用；`AboutDialog` 链接先 `preventDefault` 再走
  `openExternalWithFallback`。**能力降级**（不隐藏入口，宿主升级后自动恢复）：
    - `pick_dir` 与 `open_external` 在鸿蒙目标上直接返回 `E_UNSUPPORTED`。目录
      选择场景（打开文件夹 / 重新关联 / 新建的自定义目录）弹「暂不支持选择
      文件夹」并提示改用默认位置。`save_file` 在鸿蒙走文件桥（见下「鸿蒙文件
      桥」），桥不可达时返回 `E_UNSUPPORTED`，导出按上节回退到库导出目录。
    - 外链：宿主模式先走 `openExternal`；`E_UNSUPPORTED`（鸿蒙壳无系统
      打开器）**直接**弹「无法打开链接」兜底框（展示 URL +「复制链接」，复用
      `git/clipboard.ts`，失败提示手动选择文本），不依赖 WebView 的
      `window.open` 返回值。宿主其它错误与纯浏览器模式都调
      `window.open(url, '_blank', 'noopener,noreferrer')` 并按成功处理
      （Chromium 带 noopener 时即使成功也返回 null），仅 `window.open` 抛
      异常时才弹兜底框。
- **未验证**：三个平台的真实对话框弹窗行为（自动化只验证参数构造/输出解析/
  取消识别；macOS 脚本仅用 `osacompile` 做语法编译，不实际运行）。真机验证：
  在 Tauri 壳里点「新建 → 自定义目录」「打开文件夹」，确认弹的是系统原生窗口；
  取消一次确认无错误提示。鸿蒙的「导出（选择位置）」走文件桥，已在真机验证（见
  下「鸿蒙文件桥」）；桌面端保存框行为**未做运行验证**。

### 鸿蒙文件桥（20114：保存位置选择 + 按 URI 落盘）

鸿蒙的系统文件选择器（`@ohos.file.picker` 的 `DocumentViewPicker`）只返回 URI，
SDK 没有 URI→路径的反向接口（`@ohos.file.fileuri` 只有 `getUriFromPath`、
`@ohos.file.fileAccess` 自 API 23 起废弃且仅限系统应用、`@ohos.file.fs` 没有
`realpath`），因此宿主拿不到可直接落盘的路径：落盘动作留在 ArkTS 侧——宿主把
导出字节经桥送来，桥用 `fs.openSync(uri)` 写入用户选定的位置。

- **通道**：项目自有回环 TCP **20114**（20113 是 BLE 桥），行式 JSON，与 BLE 桥
  同一套约定：客户端发 `{"op":…,"id":N,…}` 请求行，桥按行回
  `{"event":…,"id":N,…}` 事件行。ArkTS 侧
  `apps/ohos/entry/src/main/ets/file/FileBridge.ets`（`EntryAbility` 的 `onCreate`
  启、`onDestroy` 停）；Rust 侧 `apps/src/file_bridge.rs`。
- **协议**：`pickSave` → `picked{token, uri}`；`writeChunk{token, dataBase64}` →
  `written`；`closeFile` → `closed{uri}`；`abortFile` → `aborted`；`ping` →
  `pong`。**超时**：选择器 150 秒（Rust 读超时）、桥侧 180 秒兜底；写块与收尾
  30 秒；槽位空闲 180 秒回收。
- **令牌**：`save_file` 在鸿蒙返回 `ohos-save://<id>`（宿主内部句柄，**不是
  路径**）；`project_export_commit` 见该前缀走桥，否则走原路径分支。令牌主体只
  允许字母、数字、`-` 与 `_`，路径形态的入参一律判 `E_INVALID`。
- **落盘**：宿主按 256KB 分块把字节经桥送到 ArkTS 侧写入；系统保存界面在用户
  确认时已建好目标文件，因此**写失败会留 0 字节文件**——桥不删目标文件，以免
  误删用户同名文件。
- **错误码**：桥不可达 → `E_UNSUPPORTED`（**刻意决定**：保住鸿蒙上 `exports/`
  回退）；其余通道异常 → `E_IO`；入参非法 → `E_INVALID`；用户取消 →
  `E_CANCELLED`（既有码，前端静默不落盘）。
- **目录选择不可用**：SDK 的 `DocumentSelectMode` 虽有 `FOLDER`（@since 11），
  但 URI 无法转文件系统路径，且作品库是沙箱单目录模型 → `pick_dir` 在鸿蒙仍返回
  `E_UNSUPPORTED`，前端保持「当前设备暂不支持选择文件夹」提示。
- **真机结果**：导出可选保存位置并真实落盘已验证（三格式 `.tess` / `.sb3` /
  `.html`；取消选择器不落盘且无报错；桥不可达自动回退作品库 `exports/` 并弹
  Toast）。**未验证**：权限拒绝路径（系统选择器不弹权限框）；桌面端只做静态
  保证（分支代码逐字未动 + 单测全绿），**未做桌面端运行验证**。

### Git 项目识别（第一层：只读识别）

作品目录是普通文件夹，版本历史归用户自己的 Git；识别层只读取 `.git` 与
`HEAD`，不建仓库、不改 `.git` 配置、不存凭据、不执行任何 git 命令（执行在下方
「Git 操作」层）。

- `project_git_info(id)` 返回 `{isRepo, branch?, head?, worktree, gitdir?, managed}`
  或 `null`：作品目录内 `.git` 既可能是目录，也可能是文本文件（worktree /
  submodule 形态，内容 `gitdir: /path`，相对路径按 `.git` 所在目录解析）；分支
  读 `HEAD` 的 `ref: refs/heads/<branch>`，detached HEAD 返回短 SHA 前 7 位；
  HEAD 损坏时 `isRepo` 仍为 true、分支与短 SHA 缺省（UI 静默降级）。识别结果只
  决定展示，不改变存储。`managed` 区分「目录自身是仓库」与「用户标记后按上级
  仓库识别」。
- 展示：作品库卡片右上角「Git」角标 + 分支名；编辑器导航条「设置」左侧同款
  徽标；无 `.git` 或宿主未提供时整块不渲染。
- 外部改动：`project_file_stat(id)` 返回 `project.json` / `tesslo.json` 的
  mtime 与大小；UI 在打开前建立基线，回到前台（`visibilitychange`）与保存前
  比对，不一致时弹「磁盘上的作品已被外部修改」→「重新加载 / 保留当前编辑」。
  重新加载走 `project_read` 的打开流程；保留则把磁盘指纹接受为新基线，下次保存
  覆盖磁盘。宿主未提供该命令时静默关闭检测。
- 冲突保护：`project_read` 读到 `project.json` 行首 `<<<<<<<` / `=======` /
  `>>>>>>>` 时返回 `E_CONFLICT_MARKERS` 并拒绝加载（UI 弹「请先解决冲突」）；
  保存前前端对序列化结果做同样检测（防御性，正常序列化不会产生）。
- 边界：默认只在作品目录内判断；用户显式标记「由 Git 管理」后才向上查找
  （见下节）。「打开已有目录」依赖系统目录选择器。
- 位置指引：`project_location(id)` 返回 `{path}`（作品绝对目录，非仓库也可查）。
  版本面板顶部显示路径并提供「复制路径」；编辑器「设置 → 作品文件夹…」始终可用，
  弹窗说明「在电脑上把这个文件夹变成 Git 仓库（git init）后会出现『版本』按钮」。
  默认作品存放在应用数据目录，这是用户自主 `git init` 的唯一入口。剪贴板优先
  `navigator.clipboard.writeText`，失败回退临时 textarea + `execCommand('copy')`；
  Tauri WKWebView 的剪贴板权限行为未验证。

### 「由 Git 管理」手动标记（N1-MARK）

作品常放在一个仓库的子目录里（`~/scratch-repo/作品A/`），或嵌在更大的工程仓库
中；这类目录自身没有 `.git`，默认识别为「非 Git」。手动标记让用户显式授权
Tesslo 到上级目录找仓库，不改变任何文件。

- 存储：注册表 `library.json` 的记录新增 `gitManaged`（bool，旧记录缺省
  false）。`project_git_mark(id, enabled)` 只改注册表，不写作品目录、不建仓库、
  不碰 `.git`；取消标记幂等。`project_git_mark_state(id)` 返回
  `{managed, root}`，`root` 是向上查找到的仓库根（标记过期时为 null，界面提示
  并允许取消）。
- 向上查找 `find_repo_root_upwards`：从作品目录自身开始逐级向上，命中 `.git`
  目录或可解析的 `gitdir:` 文件即停；**不越过用户主目录**（`HOME`，Windows
  回退 `USERPROFILE`）——作品目录在 HOME 下时最远查到 HOME 本身，不在 HOME 下
  时以文件系统根为界。返回仓库根与作品目录相对仓库根的路径。
- 标记前置校验：目录内已有 `.git`，或向上能在授权范围内找到仓库，才落标记；
  否则 `project_git_mark` 返回 `E_NOT_REPO` 且不写注册表（避免脏标记）。标记后
  目录被移动 / 上级仓库被删时，`project_git_info` 返回 `null`（界面按非仓库
  处理），`project_git_mark_state` 仍报告 `managed: true` 供用户取消。
- 准入：`git_*` 执行函数统一经 `require_repo(dir, managed)`——目录内有 `.git`，
  或 `managed=true` 且向上能找到仓库根才放行，否则 `E_NOT_REPO`。所有命令从
  注册表取记录后把标记传给执行层。
- **路径限定**（关键正确性）：`git status --porcelain=v1 -z -b -- .`、
  `git diff HEAD --numstat -z -- .`（空仓库回退 `git diff --numstat -z -- .`）、
  `git add -A -- .`、`git commit -m <说明> -- .` 都带 pathspec `.`，在作品目录里
  执行即只覆盖作品子树；普通提交的 `-- .` 还会忽略索引里作品目录之外的条目
  （用户在上级仓库预先 `git add` 的无关文件不会被顺手提交）。`git_merge_resolve`
  落盘后的 `add -A -- .` 同样限定，但**合并提交保持不带 pathspec**：合并状态下
  Git 不允许 partial commit，且合并开始前已做整仓干净检查。状态与 numstat 的路径
  由 git 按仓库根输出，执行层按「作品目录相对仓库根的前缀」换算成作品内路径
  （`GitStatusEntry.path` 语义保持「相对作品目录」），作品目录之外的条目过滤。
- **整仓操作取舍**：`git log` 读取整个仓库历史（能看到其它作品的提交）；
  `merge` / `pull` / `push` / `switch` 按 Git 语义作用于整个仓库。`merge`
  前置的脏检查是**整仓**范围（避免无关未提交改动被合并吞掉）；合并冲突里只要
  有作品目录之外的路径，`git_merge_resolve` 返回 `E_MERGE_MANUAL`，不替用户
  提交，需用户在 Git 工具里解决。
- 界面：编辑器「设置 → 作品文件夹…」弹窗在目录内没有 `.git` 时显示「版本
  控制」区域——未标记显示说明与「由 Git 管理」按钮；已标记显示仓库根与「取消
  标记」；标记成功但上级没有 `.git` 时提示失败且不落标记。成功后经 `git/**`
  的刷新信号借用版本面板既有的 `refresh → refreshGit` 链，刷新导航条徽标与
  「版本」按钮。
- 未验证：真实 Tauri 壳内的标记与真实文件系统边界（`$HOME` 符号链接、Windows
  盘符根）；mark 单测与 `/tmp` 临时仓库端到端覆盖了 core 层，浏览器冒烟用 mock
  宿主。

### Git 操作（调用用户环境里的 Git）

第二层在识别之上调用用户自己的 Git（执行在 `core/src/host/git_ops.rs`，输出解析与
分支名校验在 `core/src/host/git_parse.rs`，命令层在 `apps/src/git.rs`），
工作目录固定为作品目录；只读命令随时可用，写命令只在用户点击时执行，执行后原样
展示 Git 的 stdout / stderr，失败不重试、不清空。`status` / `diff` / `add` 的
范围限定见上节「由 Git 管理」；`log` / `merge` / `pull` / `push` / `switch`
作用于整个仓库。

| command                    | 入参            | 返回                                                                                   |
| -------------------------- | --------------- | -------------------------------------------------------------------------------------- |
| `project_git_available`    | 无              | `{available, version}`（`git --version`，宿主缓存 30 秒）                              |
| `project_git_status`       | `id`            | `{branch?, ahead, behind, entries: [{xy, path, origPath?}]}`                           |
| `project_git_log`          | `id`            | `[{hash, shortHash, date, author, subject}]`（最近 30 条）                             |
| `project_git_diff_stat`    | `id`            | `[{additions: number \| null, deletions, path}]`（工作区 vs HEAD）                     |
| `project_git_diff_project` | `id`            | `{head, work, diff, truncated}`（HEAD / 工作区 `project.json` 文本 + 截断的原始 diff） |
| `project_git_branches`     | `id`            | `[{name, current}]`                                                                    |
| `project_git_add_commit`   | `id`, `message` | `{code, stdout, stderr}`（`add -A -- .` 后 `commit -m … -- .`；空消息 `E_INVALID`）    |
| `project_git_checkout`     | `id`, `branch`  | `{code, stdout, stderr}`（`switch`，旧版回退 `checkout`）                              |
| `project_git_pull`         | `id`            | `{code, stdout, stderr}`（`pull --ff-only`）                                           |
| `project_git_push`         | `id`            | `{code, stdout, stderr}`                                                               |

安全与边界：

- 参数数组直传，不经过 `sh -c`，用户输入不拼命令行；分支名白名单允许 Unicode
  字母数字与 `. _ / -`（中文分支可用），拒绝空白 / 控制字符 / `~ ^ : ? * [ \`、
  `..` / `//` / 前导 `-`；命令层与执行层各校验一次，否则 `E_BAD_BRANCH`。
- 不可信仓库保护：所有 Git 调用（含 `--version` 探活）统一注入
  `-c core.hooksPath=<进程级空目录>`（系统临时目录、Unix 0700）、
  `-c core.fsmonitor=false`、`-c core.askPass=`、`-c maintenance.auto=false`。
  即使作品目录自带恶意 `.git/hooks/*` 或 `core.hooksPath`，提交 / 切换 / 拉取也
  不会执行仓库脚本（CVE-2024-32002 的利用面）。
- 异步执行：命令层用 `tauri::async_runtime::spawn_blocking`，不阻塞 UI 线程；
  单次命令 12 秒超时。子进程在 Unix 下使用独立进程组，超时后
  `kill -KILL -- -<pid>` 清理整棵进程树（Windows 用 `taskkill /F /T /PID`），
  再 join 读线程，避免 ssh / remote-helper 孤儿占住管道。
- 最小基线环境：PATH 取常见 Git 目录后追加继承值，只继承 `HOME` /
  `USERPROFILE` / `LANG` 等系统变量、SSH agent 位置（`SSH_AUTH_SOCK` /
  `SSH_AGENT_PID` / `XDG_RUNTIME_DIR`，是 socket 路径与进程号而非凭据）与
  `GIT_*` 只读项（跳过 `ASKPASS` / `TOKEN` / `PASSWORD` / `CREDENTIAL` /
  `GIT_CONFIG*`）；固定 `GIT_TERMINAL_PROMPT=0`、`GIT_PAGER=cat`、
  `GIT_EDITOR=true`、`GIT_OPTIONAL_LOCKS=0`。不注入凭据，凭据由用户环境
  （SSH agent / 凭据管理器）处理。
- 错误码：`E_GIT_MISSING`（未安装）、`E_GIT_TIMEOUT`、`E_NOT_REPO`、
  `E_BAD_BRANCH`；只读命令的非零退出映射 `E_IO` 并带 stderr。面板对已登记错误码
  显示本地化标题 + 文案 + 可折叠「技术详情」，`retry` 类给「重试」按钮；未登记
  错误码保留原文。
- 结果可见性：写操作结果固定在面板底部结果条（无需滚动）；成功同时走 App 的
  `ToastHost` 轻提示；失败时 stderr 默认展开。
- 孩子可读摘要由前端 `apps/ui/src/git/project-summary.ts` 生成：比较
  `HEAD:project.json` 与工作区的角色 / 积木 / 造型 / 声音数量，输出
  「角色：3（+1） · 积木：42（+7） · 造型：5（-2）」；解析失败回退
  「无法解析 project.json，仅显示文件级差异」。
- UI：编辑器导航条「版本」按钮只在 `isRepo` 时渲染；Git 不可用时置灰并提示
  「未检测到 Git 或执行环境不可用」。面板分四块（分支与状态 / 历史 / 提交 /
  远端），写操作有 busy 态与可折叠的原始输出。
- 鸿蒙壳：ArkTS 无 spawn 能力，本层只做桌面 Tauri；非 Tauri 环境
  （浏览器 / 鸿蒙）`gitAvailable()` 直接返回不可用，走置灰路径。

### 积木级合并（第三层）

两条分支都有新提交时，`pull --ff-only` 必然失败；第三层把冲突按**角色**交给
孩子三选一（保留我的 / 用对方 / 两份都留），自动部分按积木 ID 三方合并，结果
先过结构校验再落盘。

- 命令：`project_git_merge`（`refName` 缺省取 upstream，没有报 `E_NO_UPSTREAM`）、
  `project_git_conflict_stages`（`{merging, conflicts, base, ours, theirs}`，
  三个阶段是 `git show :1/:2/:3:project.json` 的原文，缺失阶段为 null）、
  `project_git_merge_resolve`（`choices` 为角色名 → `ours` / `theirs` / `both`）、
  `project_git_merge_abort`。全部 `spawn_blocking`，与第二层共用参数直传、
  安全 `-c`、独立进程组与整组清理。
- 前置检查：工作区必须干净（任何未提交改动含未跟踪文件 → `E_MERGE_DIRTY`）；
  已有未完成合并再合并 → `E_MERGE_STATE`。是否冲突以 `git ls-files -u` 非空
  为准，不靠 stderr 文案。
- 合并算法（`core/src/host/git_merge.rs`，纯函数不执行 git、不碰文件系统）：
    - 角色配对：角色没有稳定 ID，**按名字配对**（舞台固定与舞台配对，不看名字）；
      只在一边出现 → 保留；两边一致删除 → 丢弃。
    - 积木按 ID 三方合并：「改过」= 积木对象语义内容（opcode / inputs / fields /
      mutation / next / parent / topLevel / x / y / shadow / 关联注释）的深比较；
      一边删、另一边没改 → 丢弃；一边删、另一边改 → 冲突；两边改成不同 → 冲突。
    - 变量 / 列表 / 注释按 ID 三方合并（一边删、另一边没改 → 删；删改并发 →
      冲突）；广播按 ID 并集。
    - 造型 / 声音按素材 `md5ext` 并集：保持我的顺序、追加对方新增。
    - 角色其余属性逐字段三方：一边改取之；两边改成不同取我的并记一条说明
      （位置 / 朝向 / 大小 / 可见 / 层级 / 音量等）。
    - 积木冲突粒度提升为整个角色冲突：任何一处积木冲突 → 该角色三版本交给孩子裁决。
- 结构校验先于落盘（`core/src/host/git_merge_validate.rs`）：`next` / `parent` /
  输入引用的积木必须存在、父子连接一致、C 形积木子栈输入完整、无环、角色名
  唯一且恰好一个舞台、注释引用的积木存在。**校验不通过时不写任何文件**，
  返回 `E_MERGE_INVALID`（错误列表可直接展示）。自动合并的单个角色也先过同一
  套检查，不合法直接降级为该角色冲突。
- 裁决规则：`ours` = 保留我的（我这边删了角色则维持删除）、`theirs` = 用对方、
  `both` = 把对方那份作为新角色追加（名字取不重名的 `名字 (2)` 后缀）。
  舞台不能复制，只提供前两项；`project.json` 一侧被删除时只能保留文件或放弃
  合并（不提供会导致「作品被删」的选项），两侧都删只能放弃。
- 落盘与提交：`project.json` 按两空格缩进 + 末尾换行写回（与
  `serializeProjectJson` 同口径）；`tesslo.json` 冲突固定取我的
  （`git checkout --ours -- tesslo.json`）；其它文件的冲突不动，返回
  `E_MERGE_MANUAL` 与路径清单（本次不提交，由用户在 Git 工具里解决）；
  随后 `git add -A -- .` + `git commit -m <合并说明>`（合并提交不带 pathspec：
  Git 不允许 partial merge commit，且合并前已整仓干净）。
- 前端：`apps/ui/src/git/merge-model.ts` 从三阶段文本派生角色级卡片、裁决表与
  自动合并摘要（与宿主同口径的角色配对；真正合并以宿主结果为准）；
  `MergeResolverDialog.vue` 每个冲突角色一张卡片（名字、我的 / 对方 / 原来
  三份规模、我的 vs 基线与对方 vs 基线各比一次）。版本面板在
  `ahead > 0 && behind > 0` 时显示「两边都有新提交」与「合并远端改动」；
  拉取不能快进时同一处引导合并；处于合并中时面板顶部显示横幅（进入裁决 /
  放弃合并）。
- 未保存保护：打开版本面板与每次写操作（提交 / 切换 / 拉取 / 合并 / 裁决 /
  放弃）前，编辑器有未保存修改会先自动保存并等待完成；保存失败则中止操作并
  提示。任何改动工作区的操作（切换 / 拉取 / 合并 / 裁决 / 放弃）完成后，编辑器
  走「重新加载」路径从磁盘重读作品，避免下次保存时撞上外部改动提示。
- 第一层衔接：`project_read` 返回 `E_CONFLICT_MARKERS` 时，若该作品处于合并中，
  提示弹层提供「进入裁决」直接打开合并对话框；否则提示去版本面板合并或放弃。
- 安全边界：合并只写 `project.json` / `tesslo.json` / `assets/` 与 Git 索引，
  不改 `.git` 配置、不建仓库、不存凭据；钩子禁用对 merge / commit 同样生效；
  所有 Git 命令仍走第二层的 12 秒超时与整组清理。

### 导出落盘（分块导出：begin → chunk → commit / discard）

大文件导出走四条命令（对齐 master `ProjectServer.ets` 的「分块写缓存 → 保存 →
落盘」链路，覆盖 PM-X09），web 侧封装在 `platform/desktop.ts`（`beginExport` /
`writeExportChunk` / `commitExport` / `discardExport`，便捷函数 `exportBytes`
按 3MB 分块、失败时 discard 再抛原始错误；宿主模式走 `exportBytesWithSaveDialog`
先弹系统保存框）：

1. `project_export_begin` → 句柄：在库根 `cache/exports/` 创建
   `{句柄}.part` 临时文件（同一时间允许多个句柄）。临时目录选库根而不是
   `std::env::temp_dir()`，保证 commit 的 `rename` 与目标同卷、落盘原子。
2. `project_export_chunk(handle, dataBase64)` → 累计字节：base64 解码后追加写；
   解码后超过 `EXPORT_CHUNK_BYTES`（3MB，3 的倍数避免 base64 填充错位）返回
   `E_INVALID`。
3. `project_export_commit(handle, fileName, targetPath?)` → 落盘位置标识：
    - 不传 `targetPath`（默认分支）：宿主侧文件名兜底 `sanitize_file_name`
      （照 master `sanitizeFileName`：非法字符替换 `_`、删控制字符、trim、剥
      结尾点/空格、UTF-8 总字节 ≤ 240 且不劈字符、Windows 保留设备名加 `_`；
      清洗后为空回退 `tesslo.{建议名扩展名}`，无扩展名回退 `tesslo.sb3`——web 侧
      `sanitizeExportFileName` 是第一道关口，宿主侧兜底是第二道，PM-X05 双关口），
      然后 `tmp + rename` 原子落到 `<库根>/exports/{名}`；目标同名不覆盖用户
      文件，自动追加序号（`名-1.sb3`、`名-2.sb3`…）。
    - 传 `targetPath`（用户经 `save_file` 选定的保存位置），**两种形态**：
        - 桌面是绝对路径：必须是绝对路径（否则 `E_INVALID`），目标已存在时**覆盖**
          （系统保存框已确认过），`rename` 跨卷失败（`EXDEV`）回退为复制 + 删除
          `.part`，复制失败清理半成品目标文件并返回 `E_IO`。
        - 鸿蒙是**保存目标令牌**（`ohos-save://` 前缀）：见下「鸿蒙文件桥」——
          宿主按 256KB 分块经桥送字节，桥侧按用户选定的 URI 落盘，收尾回 URI 作为
          落盘位置标识；任一步失败都放弃目标并删临时文件，原始错误上抛。
4. `project_export_discard(handle)`：取消 / 失败时删除临时文件并清理句柄
   （幂等）。

错误以 `[稳定码] 中文文本` 传递（`E_INVALID` / `E_IO`），UI 用
`parsePlatformErrorCode` 映射文案。桌面端导出前先弹系统保存框（`save_file`，
默认名 `{清洗后的作品名}.{格式}`），取消（`E_CANCELLED`）= 中止导出且不产生
导出会话；成功 Toast 显示实际保存位置。**设备不提供系统保存框时**
（鸿蒙文件桥不可达时 `save_file` 返回 `E_UNSUPPORTED`）不回滚整个导出：
`exportBytesWithSaveDialog` 回退到 `exportBytes`（不传 `targetPath`，落
`<库根>/exports/`，同名自动加序号），返回 `{path, fallback: true}`，Toast 改为
「当前设备不支持选择保存位置，已导出到作品库导出目录：{实际路径}」。浏览器
模式保持锚点下载不变（无保存框）。其它错误维持 `presentError` 的错误弹层。
**未验证**：Tauri 真机上的保存框行为与跨卷回退（自动化只覆盖纯函数与
mock 宿主）；鸿蒙侧保存框已由文件桥在真机验证（见「鸿蒙文件桥」）。

单角色导出格式 `.sprite3`（`engine/formats/sprite3.ts` 的 `buildSprite3`）：
sb3 的子集——`project.json` 只含目标角色一个 target（monitors 清空、
extensions 收敛为该角色积木用到的非核心扩展、meta 保留），素材只带它
costumes/sounds 实际引用的 md5ext；官方 Scratch 与本仓 `sb3ToTess` 读取路径
都能按「单 target 工程」直接解包。

### 偏好持久化（PREFS）

鸿蒙 dev 包的 WebView 默认关闭 localStorage（`@ohos-rs/ability` 0.4.0-beta.0
的 `domStorageAccess` 默认 false 且无字段可配），语言 / 颜色模式 / 触屏档位
会随重启丢失。宿主侧在 `apps/src/prefs.rs` 提供两条命令：

- `prefs_read()`：读 `<应用数据目录>/prefs.json`；文件不存在、读取失败或
  内容不是「字符串值对象」时返回 `null` 并记录，不阻塞启动。
- `prefs_write(prefs)`：全量覆盖写；只接受 JSON 对象且值都是字符串，序列化
  后超过 64 KiB 返回 `[E_INVALID]`；同目录临时文件 + `rename` 原子落盘。

应用数据目录复用 `projects.rs` 的解析：Tauri `app_data_dir` 优先，鸿蒙回退
`/data/storage/el2/base/haps/entry/files` 等沙箱目录，桌面回退 `./.tesslo`。

页面侧偏好层 `apps/ui/src/platform/prefs.ts`：

- 内存缓存 `Map<string, string>`；`getPreference` 同步读缓存，缺失时回退
  localStorage（保证水合前的首屏读取）；`setPreference` / `removePreference`
  更新缓存、尽力写 localStorage，宿主模式下立即全量 `prefs_write`。
- `hydratePreferences()` 在 `main.ts` 里于 `createApp().mount()` 之前执行：
  宿主模式先读 `prefs_read`，再用 localStorage 里已有、宿主没有的键补齐并把
  合并结果写回宿主（旧数据迁移）；浏览器模式只读 localStorage。水合失败在
  内部降级为本地缓存，不阻塞启动。
- 键清单：`tesslo.locale`（界面语言）、`tesslo.color-mode`
  （`default` / `high-contrast`）、`tesslo.touch`（`on` / `off` / `auto`，
  `auto` 等价于删除该键）、`tesslo.mic.permission-denied`（记住「麦克风权限被拒」，
  下次打开录制弹窗不再自动申请系统授权）、`tesslo.link.permission-denied`
  （记住「蓝牙权限被拒」，下次打开设备面板不再自动扫描）、
  `tesslo.workspace-layout`（工作区布局：调色板列宽、代码列宽与调色板 / 舞台
  两列的折叠状态，JSON 为 `{paletteWidth, codeWidth, paletteCollapsed, stageCollapsed}`）。
- 六个消费方（界面语言、颜色模式、触屏档位、工作区布局、麦克风权限记忆、蓝牙
  权限记忆）统一经偏好层读写，不再直接访问 localStorage：界面语言 / 颜色模式 /
  工作区布局经 `apps/ui/src/editor/preferences.ts` 的 `loadLocale` / `loadColorMode` /
  `loadWorkspaceLayout` 间接入口，触屏档位经 `apps/ui/src/editor/touch/touch-mode.ts`，
  麦克风权限记忆经 `apps/ui/src/editor/sound/SoundEditor.vue` 与 `RecordSound.vue`，
  蓝牙权限记忆经 `apps/ui/src/components/DevicePanel.vue`。启动水合完成后颜色模式、
  语言与触屏档位在 `main.ts` 里各对齐一次，工作区布局由编辑器视图在水合后读取。
- 降级：`prefs_read` 损坏 → 默认语言 / 主题 / 触屏自动；`prefs_write` 失败
  只在控制台记录，当前会话的偏好仍保存在内存；浏览器模式行为与原先一致。

## 运行链路

```text
鸿蒙壳工程（apps/ohos，ArkTS + hvigor，手工维护）
  └─ WebView ── apps/ui（内嵌前端，custom-protocol）
        ├─ CoreSession（wasm）── core/（tesslo_core.wasm）
        ├─ Canvas2D / WebGL 渲染器（消费 Rust 显示列表）
        └─ WebAudio 播放（音频解码在 Rust，混音与输出交给浏览器）
  └─ Rust 宿主（apps 的 Rust 壳）── 项目库 / 素材 / 导出等 Tauri commands
```

- UI 只经 `apps/ui/src/platform` 调宿主，不直接 import Tauri API。
- 引擎每拍产出二进制帧（magic + version + 目标状态 + 命令），TS 侧只解码
  （`apps/ui/src/engine/wasm/`）。
- 积木工作区/调色板的显示列表（`layoutBlocks`，编码见 `core/src/abi/encode.rs`）
  逐条以「kind + 几何 + 颜色 + 文本 + 脚本/积木 ID + 槽位 + 图标名 + 轮廓形状 +
  内腔」追加编码，末尾依次是图标名（music/pen，空串 = 无）、轮廓形状名
  （stack / stack-end / hat / bowler-hat / c / c-end / c-head / c-open-foot /
  reporter / boolean，空串 = 非积木本体）与 C 形内腔列表（每项 4 个 f64 + 1 个
  标志位）；`stack-end` 与 `c-end` 是上游 `shape_end` 的「结束块」轮廓：底部
  平齐、不画凸榫（`control_forever` / `control_delete_this_clone` / 默认状态的
  `control_stop`）；TS 解码
  （`apps/ui/src/engine/wasm/blocks.ts`）按同序读回，并在积木左侧渲染
  `apps/ui/public/icons/<名>-block.svg` 与 1px 竖直分隔线。几何全部是
  master 口径的内在单位，前端以默认缩放 0.675 整体缩放绘制（工作区
  `ZOOM_BASE = 0.675`、调色板预览 SVG 同比例）；槽位分色与描边在 TS 侧按
  `inputKind`/分类令牌着色（数字/文本槽白底胶囊 + tertiary 描边 + 深字、
  颜色槽纯色内接框 + **白**描边（路径 40×32 内在，白环 1 内在落在纯色外侧）、
  菜单型 secondary 胶囊 + **父块** tertiary 描边 + 白 ▾、
  字段型下拉块主色底 + tertiary 描边 + 白 ▾、纯文字 getter 无底无描边无箭头、
  块轮廓 1px tertiary、图标分隔线 1px secondary），Rust 协议不变
  （槽位类型复用显示列表已有的 `inputKind` 字符串，新增 `colour` / `getter`
  取值）。`inputKind` 的取值由 core 按 **(opcode, field)** 判定
  （`core/src/engine/blocks/field_class.rs`，依据上游 scratch-blocks 与
  scratch-gui 的字段类型）：同一字段名在不同块上可能分别是字段型下拉、菜单
  或纯文字 getter（`BACKDROP` 在帽子块是下拉、在 `looks_switchbackdropto` 是
  菜单；`VARIABLE` 在 `data_variable` 是 getter、在 `data_setvariableto` 是
  下拉）。下拉箭头复用上游 zelos 的 SVG 资源（`public/icons/dropdown-arrow.svg`，
  高对比换 `icons/high-contrast/` 变体）；下拉打开时该槽底色换成 tertiary
  （上游 `_selected` 样式 / 边框矩形填 `colourQuaternary ?? colourTertiary`），
  关闭后恢复。完整分类表见 `docs/plans/block-field-classification.md`。
  文案语言由入口参数选择：
  `tesslo_blocks_layout(ptr, len, locale_ptr, locale_len)` 与
  `tesslo_music_menu(kind, locale_ptr, locale_len)` 接受 `zh-cn` / `en`
  字符串（TS 封装 `layoutBlocks(json, locale?)` / `musicMenu(kind, locale?)`
  缺省 `zh-cn`，wasm 侧空指针/空串同样回退 zh-cn，向后兼容）；另有文案
  出口 `tesslo_monitor_label(opcode, params, locale)`（监视器名）、
  `tesslo_categories(locale)`（分类名 JSON）与 `tesslo_field_options(field,
  locale)`（FIELD 菜单静态选项 JSON `[{"value","label"},…]`，官方静态全集，
  角色/造型/声音名等动态项由界面层拼接，未知字段输出 `[]`），结果经
  `tesslo_l10n_ptr/len` 读取（下次调用前有效），TS 封装为
  `monitorLabel(opcode, params?, locale?)`、`categories(locale?)` 与
  `fieldOptions(field, locale?)`。
- 列表运行期热改（列表监视器行内编辑）走独立出口，语义与 `data_*list`
  opcode 共用同一份列表存储（改完置脏，下一帧发增量），因此运行中的线程
  下一次求值即可读到新值：`tesslo_list_length(id_ptr, id_len)` →
  长度（`-1` 未加载、`-2` 列表不存在）、`tesslo_list_get_item(id_ptr,
  id_len, index)`（1 基；文本经 `tesslo_list_text_ptr/len` 读取）、
  `tesslo_list_set_item(id_ptr, id_len, index, value_ptr, value_len)`、
  `tesslo_list_delete_item(id_ptr, id_len, index)`、
  `tesslo_list_insert_item(...)`（`index = 长度 + 1` 表示追加）。写类成功
  返回 `0`，失败 `3` 未加载、`4` 列表不存在、`5` 下标越界（不 panic）；
  条目按文本原样保存（与 sb3 列表监视器一致），数值取用时才走 Scratch
  转换。整表快照出口 `tesslo_list_items(id_ptr, id_len)`（JSON 数组文本，
  同样经 `tesslo_list_text_ptr/len` 读取）供停止/保存时一次回写工程；另有
  `tesslo_running_threads()`（`-1` 未加载）供界面判断是否运行中。TS 封装
  为 `CoreSession` 的 `listLength/listItem/listItems/setListItem/
  deleteListItem/insertListItem/isRunning`。
- 积木轮廓路径由 `apps/ui/src/editor/block-shape.ts` 按上游 zelos（blockly
  12.5.1）常量生成，工作区与调色板共用同一函数，保证两处形状一致：
    - 圆角一律用 `A` 圆弧（上游 `CORNER_RADIUS` = 4），不再用 Q 二次曲线；
    - 事件帽（cap 帽）路径宽固定 96（上游 `START_HAT_WIDTH`），曲线
      `c 25,-22 71,-22 96,0`，视觉抬高 22 × 0.75 = 16.5；块原点落在帽顶，
      帽肩在原点下方 16.5；
    - 自制积木定义块用圆顶礼帽（上游 `shape_bowler_hat`）：两段 r=20 四分圆 +
      平直段，帽宽 = 块宽，帽区占位 20（master `BOWLER_HAT_HEIGHT`）；
    - 报告器端部半径 = min(高, 96) / 2（上游 `makeRounded`，超 96 时两端圆弧
      之间补直线）；布尔块尖角跨度 = min(高/2, 48)（上游 `makeHexagonal`）；
    - C 形块是一条连续路径：顶行（含顶凹口）→ 右侧 → 底栏（含底部凸舌）→
      内腔（嘴部凹口 + 上下各一个 4 半径内圆角）→ 回到顶行；嘴部凹口用上游
      `makeNotch()` 的 7 段路径（宽 36 / 平底 12 / 深 8），左缘在块左缘起算
      28（= 竖梁宽 16 + 顶部凹口偏移 12，与内腔子块的顶凹口对齐；改竖梁宽
      时由常量派生，不会漂移），内圆角用上游 `makeInsideCorners()` 的
      `a 4 4 0 0,0` 圆弧。
      形状由 core 按积木规格写入显示列表（`Element.shape` + `Element.cavities`），
      前端不再按高度猜「圆头报告器」，布尔块在工作区画六边形；
    - 上游 `shape_end` 的「结束块」轮廓**不画底部凸舌**（zelos 底行按
      `bottomRow.hasNextConnection` 决定）：`c-end` 是 C 形连续路径但底沿平齐
      （`control_forever`），`stack-end` 是堆叠块但底沿平齐
      （`control_delete_this_clone`、默认状态的 `control_stop`）；
    - 「有没有 next 连接点」与「是不是链尾」是两件事：尾部连接点按形状判定
      （`Shape::has_next_connection`），上游 `shape_end` 的块无论是不是链尾都
      不能接下一块；`control_stop` 的 next 由下拉值决定（上游 validator 里
      `setNextStatement(option === 'other scripts in sprite')`）。
- 积木**高度与 C 形结构**按上游 zelos（blockly 12.5.1）的行结构口径，
  常量集中在 `core/src/engine/blocks/mod.rs`：
    - 堆叠块块体高 48 = 顶行 8 + 顶行间隔 0 + 输入行 32 + 尾间隔 4 + 底行 4
      （底部凸舌 8 不计入块体高）；
    - 报告器/布尔块按内容算：顶行 4 + 输入行 + 底行 4，常规输入行 32 → 40；
      布尔块内嵌 40 高的报告器时输入行 40 → 48（上游 `InlineInput.height` =
      子积木总高）；行结构按上游 `getInputsInline()` 启发式（相邻两个哑输入
      ⇒ 不内联；值输入后紧跟哑输入 ⇒ 内联；结尾是哑输入 ⇒ 内联），上游
      master 的扩展块一律 `setInputsInline(true)` ⇒ 行数只由消息里的输入顺序
      决定：`sensing_of` / `data_itemoflist` / `data_itemnumoflist` 三块在
      zh-cn 与 en 下都是单行（块高 40）；
    - C 形块：头臂 48 + 内腔（空腔 24；有子块时 = 子块链高 − 8）+ 可见底栏
      32 = 104；块路径宽 ≥ 160（上游 `STATEMENT_INPUT_SPACER_MIN_WIDTH`，
      与子块宽无关），内腔宽 = 块宽 − 竖梁 16 ≥ 144；尾部 ↻ 图标（上游
      `args2` 的 `field_image`）落在底栏内的一条哑输入行上（行顶 = 腔底沿 +
      4、行高 24），图像顶 = 行中线 − (图像高 + 字段下内边距 1) / 2 ⇒ 距底栏
      上沿 3.5、距块底 4.5（空循环体块体高 104 时图标占 +75.5 → +99.5）；
    - 图片字段（上游 `field_image`：C 形块尾部 ↻、`motion_turnright` /
      `motion_turnleft` 的旋转图标、`event_whenflagclicked` 的绿旗）的纵向
      位置统一按上游口径：字段上报的高 = 图像高 + 1（上游
      `FieldImage.Y_PADDING` = 1，图像画在字段顶部），绘制时图像顶 =
      所在行中线 − (图像高 + 1) / 2（上游
      `core/renderers/common/drawer.ts`）⇒ 图像比「按图像高在行内居中」
      上移 0.5 内在；
    - 帽块相对堆叠块的总高增量 16.5（帽顶行 20.5 + 顶行间隔 4 − 堆叠块顶行
      8 − 顶行间隔 0），礼帽占位 20；
    - 扩展块图标区 57 = 图标 40 + 元素间距 8 + 分隔线 1 + 元素间距 8，自行
      内容起点（块左缘 + 8）起排：图标落在 +8、分隔线落在 +56、文本起点
      +65（前端 `BlockCanvas.vue` / `BlockPreview.vue` 按 `BLOCK_ROW_PADDING`、
      `BLOCK_ELEMENT_GAP` 定位图标与分隔线）；
    - 扩展块图标的纵向构成：图标行顶 = 块顶 + 8（`BLOCK_ICON_ROW_TOP` = 上游
      zelos 顶行高 `NOTCH_HEIGHT` = 2 × `GRID_UNIT`）；图标图顶 = 块顶 + 8 + 4
      = **块顶 + 12**（`BLOCK_ICON_TOP_OFFSET` = 4 = master `getElemCenterline_()`
      对 `FieldImage` 的覆写加的 `GRID_UNIT`，图像贴在字段顶部）；分隔线顶 =
      **块顶 + 8**、高 40（前端 `BlockCanvas.vue` / `BlockPreview.vue` 按
      `BLOCK_ICON_ROW_TOP` / `BLOCK_ICON_TOP_OFFSET` 定位图标与分隔线）；
    - 扩展块图标行的口径差：上游 `FieldImage.Y_PADDING` = 1 使该行高为 **41**
      （图标字段 41 / 分隔线字段 40），本仓按 **40** 计（不画字段下内边距）
      ⇒ 分隔线落 **8..48**、上游为 **8.5..48.5**，系统性差 **0.5 内在**
      （低于正式版 PNG 量测分辨率 ±0.78 内在；dev 与正式版实测分隔线中心
      28.0 vs 27.821，差 0.18）；
    - 整理积木后相邻顶层脚本的顶边间距 48（上游 `cleanUp()` 用的
      `MIN_BLOCK_HEIGHT`）。
- 键盘注入走 `apps/ui/src/stage/player.ts` 的窗口级 `keydown` 监听 →
  `CoreSession.keyPress` → wasm `tesslo_key` → 核心 `key_press`（先启动匹配键名
  的帽子，再启动 `any` 帽子，顺序与官方一致）。注入前过
  `apps/ui/src/stage/key-filter.ts` 的 `shouldForwardKey`，口径与 master
  `vm-listener-hoc#handleKeyDown` 一致：**仅当事件目标是 `document`、
  `document.body` 或 `SVGElement`（含 SVG 内部元素）时放行**；输入框、按钮、
  div、canvas 等其余 HTML 目标一律跳过（字段弹层与输入框因此自然被覆盖，
  积木工作区作为 SVG 始终可用）。判定为纯函数，`tests/player-key-filter.test.ts`
  直跑。
- 播放与混音走浏览器 Web Audio 节点；Rust 负责解码、效果数学与 WAV 编码。
- 音频自愈（页面层，master 三重自愈的第一重）：`apps/ui/src/stage/audio-recovery.ts`
  的 `installAudioRecovery()` 在编辑器与播放器两个入口（`main.ts` / `player/main.ts`）
  于任何应用代码创建 AudioContext 之前安装，把 `window.AudioContext`（含存在时的
  `webkitAudioContext`）替换为跟踪包装：statechange 变为非 running（suspended /
  interrupted）时尽力 `resume()`；visibilitychange（回到可见）/ pageshow(persisted) /
  focus / pointerdown / touchend / keydown 对非 running 上下文补 resume；同一上下文
  进行中的 resume 不重复发起，rejection 吞掉。全局 `window.__tessloResumeAudio(force)`
  返回触达数量，`force=true` 对 running 上下文走 suspend→resume（清渲染器卡死的
  静音位），函数名与语义与 master 一致，供鸿蒙壳层经
  `evaluate_script('__tessloResumeAudio(true)')` 调用；宿主侧静音翻转监听与
  onForeground kick 属后续任务，未验证。
- 皮肤装配在 `apps/ui/src/stage/project-skins.ts`：位图走 `Image` 浏览器解码，
  SVG 优先走 Rust 栅格化；含 `<text>` 的 SVG 回退浏览器解码（core 栅格化器
  未启用 resvg text 特性，`<text>` 会被静默丢弃），纯函数 `svgHasTextElements`
  做判定。
- WebGL 渲染器（`apps/ui/src/stage/webgl-renderer.ts`）按 md5ext 缓存纹理，
  但画板会对同 md5ext 原地覆盖素材字节，是否复用只能按「上次上传的源图片
  身份」判定（`stage/texture-cache.ts` 纯函数）：皮肤表换新图片对象即删除
  旧纹理重传，否则舞台永远显示旧位图并按新几何拉伸。
- 渲染有 Canvas2D 与 WebGL 两个后端；ArkWeb 不派发 `requestAnimationFrame`，
  播放循环用 `setTimeout(16ms)` 驱动。
- 格式：`.sb3` / `project.json` 双向；`.tess` 编解码在
  `apps/ui/src/engine/formats/`。

## 导出 HTML 与独立播放器

「执行文件 .html」导出走「模板 + 数据注入」协议（对齐 master），三块组成：

- **协议纯库**（`apps/ui/src/engine/formats/exported-html.ts`）：数据块
  `<script type="application/json" id="tesslo-player-data">`、占位符
  `/*__TESSLO_PLAYER_DATA__*/` / `__TESSLO_PLAYER_TITLE__` / `__TESSLO_PLAYER_ICON__`、
  封面 dataURI 白名单（≤262144）、`buildExportedHtml`（indexOf 定位数据块、
  标题剥 `[<>&]`、head 段 split/join 替换防 `$` 特殊语义、`</` 转义）与
  `assetsToDataUriMap`；`file-name.ts` 的 `sanitizeExportFileName` 负责
  落盘文件名清洗（非法字符 / 60 码元 / Windows 保留名 / 回退「未命名作品」）。
- **播放器模板**：`apps/ui/player.html` + `apps/ui/src/player/`（Vue 入口）。
  `pnpm build:ui` 末尾由 `scripts/build-player-template.mts` 把播放器构建产物
  内联成单文件 `dist/player.html`：JS/CSS 全内联、wasm 以 base64 注入
  `window.__TESSLO_WASM_B64__`（`Player.load` 的既有注入口）、占位符还原。
  播放器 = 舞台 + 绿旗/停止/全屏（固定 zh-cn，对齐 master player）；
  数据缺失或 `project` 非法时显示双语错误页。播放器复用编辑器的监视器层与
  问答条：`.player-monitors` 挂 `editor/monitors/StageMonitors.vue`（按工程
  JSON 的 monitors 渲染默认/大字/滑杆三种形态，滑杆写 `Player.setVariable`，
  列表只读），舞台底部 `.stage-bottom-wrapper` 挂 `components/QuestionBar.vue`
  （`PlayerState.ask` → `Player.answer`），两者数值口径都来自
  `editor/monitors/monitor-view.ts`，不另写一套。
- **零网络**：数据块的 `assets` 是 md5ext → dataURI 全量映射；启用 music
  扩展时 61 个采样以 `music/<采样键>.mp3` 为键放进同一张表，播放器入口经
  `setMusicSampleResolver`（`stage/audio.ts` 的可加性注册口）从数据块取
  字节，缺省行为（按相对 URL 加载采样）不变。
- **装配约定**：导出侧（`App.vue` 的 `loadPlayerTemplate`）按相对地址取
  `player.html`（构建后即 `dist/player.html` 单文件模板），并校验模板含数据
  占位符与 wasm 注入标记——dev 服务器返回的源码模板没有后者，此时明确报错
  而不是导出坏文件；封面传作品的 `meta.thumbnail`（编辑器入口优先用当前
  舞台截图）。

## 导出对话框与 Toast

「导出项目 / 作品库导出」的格式选择对话框与成功反馈，对齐 master
`launcher/export-dialog.tsx` 与 `ui/toast.tsx`（覆盖 PM-X01 / PM-X03 / PM-N06）：

- **纯逻辑**（`apps/ui/src/library/export-dialog-model.ts`）：三格式清单
  `EXPORT_FORMATS`（工程文件 .tess 默认 / 互通文件 .sb3 / 执行文件 .html，
  各带说明与扩展名，文案为 i18n 键 `labelKey`/`descriptionKey`）、busy 文案
  状态机（`busyTextForStage` 按导出阶段取「正在准备导出…」/「请在弹出的保存
  窗口中选择位置…」）与成功 Toast 文案：`exportSuccessMessage`（「已导出
  「{名}」.{格式}」）、`exportSavedMessage`（带保存位置）、`exportDeliveryMessage`
  （按交付结果分流，保存框不可用时说明回退到作品库导出目录并带实际路径）；文件名
  经 `sanitizeExportFileName` 清洗；文案经 i18n 双语（键见
  `i18n/messages/zh-cn.ts` 的 `export` 命名空间）。
- **落盘位置展示**（`exportTargetLabel`，`apps/ui/src/platform/desktop.ts`）：
  宿主返回的落盘位置标识有两种形态——桌面是绝对路径，原样展示；鸿蒙是系统
  选择器给的 URI（SDK 没有 URI→路径的接口，URI 串对用户没有意义），取最后一段
  （文件名）作为展示文本，百分号转义解码；非 URI 文本按原样返回。
- **`ExportDialog.vue`**：点格式项 = 立即确认（无独立「导出」按钮，同
  master）；busy 期间格式项禁用、文案两段切换；遮罩/取消按钮 busy 中仍可
  关框，但 `cancel` 只表示关闭对话框，**不中断已开始的导出**（宿主 Promise
  继续执行，成功仍弹 Toast）——非 busy 时 Esc 亦可关框。
- **`ToastHost.vue`**：通用成功 Toast（底部居中深色胶囊 + 绿色对勾，
  2400ms 自动消失，同一时间只显示一条），宿主页面级挂载一个实例，
  经 `defineExpose` 的 `show(message)` 弹出；错误提示不归它管
  （走 AlertDialog）。
- **接线（`App.vue` / `LibraryView.vue`）**：两个入口都打开 `ExportDialog`——
  作品库卡片「导出」由 `LibraryView` 挂对话框，编辑器导航条「导出项目」的
  意图事件由 `App.vue` 挂对话框（`ToastHost` 页面级挂一份，`show` 经 prop
  注入 `LibraryView`）。`confirm(format)` 后按格式组装字节（.tess 走
  `writeTess`、.sb3 走 `buildSb3`、.html 走「导出 HTML」一节的模板协议），
  文件名 `sanitizeExportFileName(作品名).扩展名`，宿主模式经
  `exportBytesWithSaveDialog` 分块落盘（设备不支持保存框时回退
  `exportBytes`，见「导出落盘」）、浏览器模式退回 `<a download>`；Promise
  结算后关闭对话框——resolve → `toastHost.show(exportDeliveryMessage(...))`；
  reject 且 `isCancelledError` → 静默；其它失败 → AlertDialog（错误码文案
  表 `presentError`）。编辑器入口在导出前先尝试保存（保存失败也继续导出）。

## 造型编辑器

造型/背景/声音三页共用的素材卡列抽在
`apps/ui/src/editor/asset-panel/AssetSelector.vue`（master AssetPanel Selector
的紧凑卡形态：150px 列、5rem 卡、底部渐隐与新建按钮区；样式在
`apps/ui/src/styles/_asset-panel.scss`），条目与新建菜单由各页传入。
左下新建主按钮为紫色圆钮（图标随页签：造型=画笔、背景=背景图标、
声音=声音图标），悬停/点击在其上方弹出紫底弹层（master action-menu 的
悬停展开与延迟关闭语义），内含「图标 + 白字」行，文案与顺序照官方
zh-cn：上传/随机/绘制（声音为录制）/选择一个。

造型编辑器在 `apps/ui/src/editor/paint/`，按造型的 `dataFormat` 分两个模式：
`png` 走位图画板（Rust `paint.rs` 的 wasm 出口做像素光栅与撤销快照），`svg`
自动进入矢量模式——SVG 文本经 `vector/document.ts` 的 `parseSvgIntoDocument`
非破坏载入（清洗 + 按 rotationCenter/viewBox/bitmapResolution 换算进 480×360
画板），不再栅格化。位图↔矢量转换由 `paint/convert.ts`（转换 `apply` 载荷
构造、旋转中心折算、位图包图 `<svg><image href="data:…"/>` 与空白空 SVG
的纯函数，`tests/paint-convert.test.ts` 直跑）与 `paint/rasterize.ts`
（浏览器解码的 SVG→画布/PNG 栅格化，不经无 text 特性的 resvg）承载：
转换经品牌确认弹层确认后 emit `replace: true` 载荷（矢量→位图 2x 栅格化、
`bitmapResolution: 2`、中心 ×2；位图→矢量包图、`bitmapResolution: 1`、
空白位图按 master trim 语义转空文档），编辑器内同步切换模式、清撤销栈并
按新格式重导入；当前造型条目被 replace 原地换键后（`currentCostume` 不变）
由素材键 watcher 感知并按新 `dataFormat` 重导会话，修正「SVG 造型之后
PNG 造型不回切位图」。矢量头部第一行平铺「组合/拆散」与「往前放/往后放」，
「放最前面/放最后面」按 master `fixed-tools` 的双形态切换：宽屏（≥1274px，
master `fullSizeEditorMinWidth`）平铺，窄屏收进「更多 ▾」下拉（仅这两项；
面板复用全局 `.menu`/`.menu__item`，行高取 `--t-touch-target`；两套 DOM
常驻、由 `_paint.scss` 的媒体查询切换显隐；禁用态沿用 `order.ts` 的
`canBringForward`/`canSendBackward` 口径），选择工具的属性行
提供复制/粘贴/删除/水平垂直翻转（含 Ctrl+C/V），全部调用 `selection-ops.ts`
现有函数并走
`vectorUndo.push` + 提交链，可用性经 `Selection.onChange` 随选中集刷新；
填充/轮廓/粗细在有选中集时按 master `style-path.js` 语义写进选中图元
叶级元素的 `fill`/`stroke`/`stroke-width`（文本图元同为 fill；渐变态的
填充与轮廓都只改对应 stop，见下节），位图模式
保持作用于当前工具的颜色与粗细。矢量画板中心有可拖的旋转中心十字标记
（VectorCanvas 内置 SVG 覆盖物，样式对拍 master `_makeCrosshair` 双层白黑
十字 + 圆圈、0.75 不透明度；矢量模式只保留这一个 SVG 标记，PaintEditor 的
HTML 标记仅在位图模式渲染；拖动松手 emit `set-rotation-center`，PaintEditor
监听后同步会话中心并向上转发，载荷为画板坐标）；VectorCanvas 换文档时按记录
移除上一次挂载的 root（旧 root 残留导致的双重渲染已正式修复），PaintEditor
侧已删除 `:key` 强制重挂与会话键。变形工具头部另有「点/柄/框选」三个子模式
按钮（`reshapeTool.setMode/getMode`；再点当前项回到默认整件拖动）。位图油漆桶
选透明色时在像素副本上做四邻域洪水擦除（`eraseFloodFillPixels`，等价官方
透明填充）。颜色面板底部的吸管两种模式都可用：位图取 Rust 画板像素；矢量
先把当前文档经 `exportArtboardDocument`（恒 480×360 整板，不按内容裁剪）
栅格化到离屏画布，再按 `pixel-sample.ts` 的 `sampleHexAt` 读像素（透明像素
不改色），取到的颜色按面板当前目标回填填充或轮廓并同步 HSV 滑杆；两种模式
的悬停放大镜共用同一绘制函数（`loupe`，3 倍放大 + 中心取样框 + 颜色环）。

矢量模式以「SVG DOM 即数据模型」实现（`apps/ui/src/editor/paint/vector/`）：

- `document.ts`：`VectorDocument`（根 `<svg viewBox="0 0 480 360">` +
  `<g id="content">`，直接子元素即图元；`getItem` 顶层优先、未命中深度
  遍历子树，支撑双击进组后的组内子元素寻址；`registerItem` 给已在
  content 子树内的元素分配图元 id 而不动 DOM 位置）、`sanitizeSvgString`
  白名单清洗（保留 style/class/`<style>` 并对 CSS 文本剥 @import、外链
  url、expression、javascript:；拒绝 script/foreignObject/a/SMIL/on* 等
  与官方 paper-canvas 同口径）、`exportDocument`（按内容 bbox 输出 SVG
  文本与 rotationCenter，对齐 master `update-image-hoc.jsx`，辅助层整层
  不进产物）、`UndoStack`（content 序列化快照，深度 12）、`Selection`
  （含 `onChange` 变更订阅，供工具在外部清选中/撤销后刷新手柄等叠加物）。
- `tools/`：`VectorTool` 接口的工具框架，9 个矢量工具按官方工具表注册
  （选择/变形/画笔/橡皮/填充/文本/线段/圆/矩形）；每个工具一个文件，在
  `tools/index.ts` 登记一行，未实现工具注册为不可用禁用态。绘制类七件已
  实现：矩形/圆（拖拽预览 + 最小尺寸 + Shift 正方约束，空拖与双空色不生成）、
  线段（Shift 吸附 45° 方向，轮廓色为空回退填充色）、画笔（最小步长采样 +
  RDP 抽稀 ε 随 zoom + Catmull-Rom 拟合为 `fill="none"` 描边 path，点击产
  圆点）、橡皮（受限语义：开放笔画按 `splitPolylineByStroke` +
  `pieceInsideStrokeRatio` 切分删除，闭合填充形按「起点在形内且覆盖 bbox
  ≥ 0.5」整删）、填充（几何 hit-test 命中改 fill/stroke）、文本（画布宿主
  叠 textarea 支持输入法，Enter/点击别处提交、Esc 取消，生成 `<text>`）；
  会话与判定逻辑均为纯函数/纯类（`tests/vector-tools-draw.test.ts` 覆盖）。
- `selection-ops.ts`：选择配套操作库（对拍 master `selection.js`/`group.js`/
  `copy-paste-hoc.jsx`）。上半部纯函数：框选归一化与相交判定、8 手柄 +
  顶部旋转柄的几何命中、Alt 居中缩放矩阵、旋转/拖动角度吸附（45°）、
  方向键微移增量、翻转矩阵、path `d` 规范化解析（H/V/S/T 折算、A 透传）。
  下半部文档操作（结构面接口，可 mock 测试）：`selection-ops.ts` 的
  `copySelection`/`pasteSelection`（内存克隆剪贴板，粘贴偏移
  10×pasteOffset 且重新登记 id）、`flipSelection`（以选中整体 bbox 中心
  为轴镜像叠加 transform）、`groupSelection`/`ungroupSelection`（`<g>`
  包裹/拆包，拆散把组 transform 合并进子元素避免跳位）、
  `deleteSelectionItems`，以及 `canCopy/canPaste/canFlip/canGroup/
  canUngroup/canDelete` 可用性判断——头部按钮接线直接调这些导出。
- `tools/select-tool.ts`：选择工具——点选（`isPointInFill`/`isPointInStroke`
  几何命中取最上层）/Shift 加选/空白框选（虚线预览 + 相交选中）/拖动全部
  选中项（Shift 吸附 45°）/8 圆点手柄缩放（角手柄默认等比，Shift 自由，
  Alt 以中心为支点）/顶部旋转柄（Shift 吸附 45°；视觉为 master
  `bounding-box-tool.js` ARROW_PATH 原样圆形箭头图标 + 1 单位宽连线）/
  方向键微移（Shift ×15，对齐 master `NUDGE_MORE_MULTIPLIER`，mergeKey
  合并为一步撤销）/Ctrl+Cmd+A 全选/双击 `<g>` 组进入组内选择（组内直接
  子元素经 `document.registerItem` 登记 id 并整体选中，组内框选只作用于
  该组子元素，组外空白双击退出选回组、单击清空保持组内态）。手柄画进
  VectorCanvas 预留的 handles 组并按几何距离命中，拖拽过程只
  `requestRender`、松手提交一次。
- `tools/reshape-tool.ts`：变形工具（PM-K13，对拍 master
  `reshape-tool`/`point-tool`/`handle-tool`）——四个子手势
  （`RESHAPE_MODES` 常量 + `setMode`/`getMode` 对外接口：FILL 拖整件、
  POINT/HANDLE 控制点与柄、SELECTION_BOX 框选控制点）；rect 四角点
  （对角固定）、circle/ellipse 四半径点、line 两端点、path 锚点与贝塞尔
  控制柄（拖锚点联动进出柄保形；拖柄默认镜像对侧柄保长反向、Alt 分裂；
  柄只在锚点选中且非全选时可见）、polygon/polyline 点列锚点；段上点击
  加平滑锚点（直段折算为共线柄 C 对、C/Q 走 de Casteljau 切分）、双击
  锚点删除（前后段合并 + 邻柄按 master `HANDLE_RATIO` 调整）、控制点
  Shift 多选/框选（作用于全部顶层图元的路径锚点）与方向键微移；`d`
  解析/序列化用 `selection-ops.ts` 规范化命令。切分/删点/镜像槽位/点列
  解析为纯函数导出（`tests/vector-reshape.test.ts` 覆盖），选择配套见
  `tests/vector-select.test.ts`。
- `order.ts`：图层前置/后置/上移/下移（对齐 master `helper/order.js`），
  驱动头部图层按钮的可用性与排序。
- `VectorCanvas.vue`：SVG 画布容器（viewBox 480×360、棋盘透明底、指针事件
  → 工具、选中集外框可视化，handles 层挂载点由选择/变形工具复用；顶层另挂
  `center` 层绘制可拖的旋转中心十字标记并在松手 emit `set-rotation-center`；
  `render()` 末尾回调 `VectorTool.onRender` 供工具同步重绘叠加物；换文档时
  按记录移除上一次挂载的 root，宿主恒只有一个 svg）。
- `gradient.ts`：**矢量填充/轮廓渐变**（PM-K07，对拍 master
  `lib/gradient-types.js` 与 `helper/style-path.js`）。类型
  `solid/horizontal/vertical/radial`；渐变以根 `<defs>` 里的
  `<linearGradient>/<radialGradient>` + 两个 `stop` 表示，坐标恒
  `userSpaceOnUse`。`createGradientFill` 的口径：horizontal =
  leftCenter→rightCenter、vertical = topCenter→bottomCenter、radial 圆心 =
  传入点或包围盒中心、半径 = max(w,h)/2；长度不足 `minSize`（默认 1e-2）
  时两端各外扩一半；透明色替换为「另一色同 RGB、opacity 0」避免渐变发灰。
  `readGradientState` 只认 2 个 stop（否则两色 MIXED、类型回落 solid），
  线性一律先报 horizontal、端点竖直时以 `vertical` 标记并在选择合并时按首
  项升级；颜色按 fill/stroke 继承链解析（`<g fill="url(#id)">` 下的子图元
  也能读回）。写回入口 `applyGradientToElement`（新形状/油漆桶）、
  `applyGradientColorToElement`（只改对应 stop，另一侧透明时同步 RGB）、
  `applyGradientTypeToElement`（同族改端点、跨族重建、切 solid 压回纯色并
  移除未被引用的渐变定义）与 `swapGradientColorsInElement`；以上入口都接受
  `GradientPaint`（`fill`/`stroke`）参数，轮廓与填充对称。
  `generateSecondaryColor` 对拍 master 的 HSB 规则（色相 −72°；饱和度
  ≤15 或亮度 ≤40 时改亮度翻转），主色为空的兜底色由调用方传令牌值。
  撤销快照由 `document.ts` 扩展为「content + 根级 defs/渐变定义」，导出
  时根级定义一并写入产物，保证渐变创建/改色/改类型都可一步撤销、导出
  不丢 `url(#id)`（轮廓渐变导出为 `stroke="url(#id)"`）。
- `bitmap/gradient.ts`：**位图渐变**（S4，对拍 master `helper/bitmap.js`
  与 `helper/bit-tools/fill-tool.js`）。`readBitmapColorState` 复刻
  `getColorsFromSelection(selectedItems, true)`：位图把 stroke 当 fill 返回，
  描边宽 0 时主色按透明、类型回落 solid、次色保留；多选颜色/类型不一致
  走 MIXED；`thickness = strokeWidth / zoom`。`floodFillMask` 对点击点做
  四邻域同色（含 alpha）洪水填充并裁出命中包围盒；`createMaskedGradientCanvas`
  先把遮罩铺进临时画布、再以 `source-in` 蒙上渐变（与 master
  形状→临时画布→渐变蒙版同向），`drawMaskedGradient` 负责擦除原区域
  （油漆桶）或 source-over 叠加（形状/画笔）。位图油漆桶的径向圆心取
  点击点、线性端点取命中 bbox；矩形/椭圆/画笔的渐变几何取形状/笔触包围盒，
  轮廓形状 `minSize` 取画笔粗细。位图选区读回只按像素取样：单色可还原
  纯色，多色回落 MIXED（位图端不保留渐变元数据）。
- 渐变面板（`PaintEditor.vue` + `_paint.scss`）：矢量工具属于
  `[fill, select, reshape, oval, rect, line]`、位图工具属于
  `[select, fill, ellipse, rect]`（master `GradientToolsModes` 的
  `BIT_SELECT/BIT_FILL/BIT_OVAL/BIT_RECT`）时显示四类型按钮；非 solid 显示
  主/次两个大色块与 swap 按钮，当前激活色块描边高亮（点击色块切换主/次）；
  HSV 三滑杆与吸管只作用于激活色块，透明色块清空当前激活色块（矢量填充
  次色除外）。头部填充色块按钮按类型显示 `linear-gradient`/
  `radial-gradient` 预览，MIXED 显示混色图标；头部轮廓色块同样显示轮廓
  渐变预览。状态为 `fillColor/fillColor2/fillGradientType` 与
  `strokeColor/strokeColor2/strokeGradientType` + 激活色块 `colorIndex` +
  `fillMixed/strokeMixed`（MIXED）+ `fillModeGradientType`（用户最后一次
  显式选择，切到油漆桶时优先采用）。线工具只有轮廓：填充区实际编辑
  `stroke`（头部填充块同步显示轮廓状态）；描边宽 0 时轮廓面板回落 SOLID
  并隐藏次色（保留次色值，加宽后恢复；显式点渐变类型会把 0 宽补到 1）。
  选中集变化经 `Selection.onChange` 回读填充与轮廓；油漆桶保持工具当前色
  （不反写）。新形状（矩形/圆/线）按当前填充/轮廓状态落色，径向圆心取
  包围盒中心、`minSize` 取描边宽度；线工具按线宽外扩垂直渐变端点。
  导入的 `gradientUnits="objectBoundingBox"` 渐变只改 stop 颜色时保留原
  单位；改类型/重算几何时统一切到 `userSpaceOnUse`（0..1 坐标与局部绝对
  坐标不可混用）。
- 已知限制：位图端不保留渐变元数据（绘制完成即像素），位图选区读回只能
  区分纯色/透明/MIXED，线宽（thickness）无法从像素反推；位图形状拖拽预览
  仍是纯色主色、松手才落渐变；非 2-stop 渐变按 MIXED 读回，改色会按 master
  语义压成纯色；渐变导入后的部分透明 stop 在面板只按不透明色显示（alpha
  不进入 HSV 面板）。

保存链：编辑后约 900ms 节流经 `apply` 载荷交给 `EditorView` 的 `applyPaint`；
矢量载荷带 `format: 'vector'` + SVG 文本 + rotationCenter，按当前造型
md5ext 原地覆盖素材并刷缓存重载皮肤，同时把载荷 rotationCenter 写回当前
造型条目（矢量导出按内容 bbox 裁剪了 viewBox，中心不回写则舞台锚点与
画板重进位置错位）。位图↔矢量转换的 `replace: true` 载荷（可选
`bitmapResolution`）走 applyPaint 的 replace 分支：当前造型条目原地换
md5ext/dataFormat/bitmapResolution/rotationCenter，条目位置不变。
上传/随机/库新增的造型名经载荷可选
`name` 传递（上传取文件名去扩展名，随机/库取素材名）。

## 声音编辑器

声音编辑器在 `apps/ui/src/editor/sound/`，布局与文案对齐 master
`sound-editor.jsx`/`sound-tab.jsx`（头部 名称+撤销重做 | 复制/粘贴/新拷贝 | 删除
三组虚线分隔，波形高度随 600:160 SVG 宽高比自适应，底行 播放圆钮 + 9 效果，
卡片时长为三位小数秒；效果名与动作名走 `sound.*` i18n（zh 取 master
`interface/zh-cn.json`，en 取 master `interface/en.json`）。纯逻辑拆两份：
`sound-engine.ts`（选区/剪贴板/撤销栈
状态机、官方 `computeChunkedRMS` 波形电平与 `waveform.jsx` 的贝塞尔路径、
m:ss 时钟与三位小数秒文案）与 `record-model.ts`（录制弹窗相位状态机与
「录制N」命名，前缀由 i18n 传入，单测 `tests/sound-engine.test.ts`、
`tests/sound-editor-record.test.ts`）。效果 DSP 与 WAV 编码走
`tesslo_core.wasm`（`audio-wasm.ts`），破坏性编辑即时经 `apply` 载荷写盘；
上传/随机/录制共用「复制条目→覆盖内容」的插入链路，录制保存名为
`sound.record.namePrefix` + 序号。`RecordSound.vue` 用浏览器原生 `getUserMedia` + `MediaRecorder`
录音（降混单声道，无最长时长上限，与 master `audio-recorder.js` 同口径），
弹窗含 圆形录制钮/计时/试听/重新录制/保存；试听步波形上叠裁剪层
（左右手柄、选区外压暗、`0.0s` 时间标签，对齐 master `audio-trimmer`：
左右柄不越界不交叉、最小间隔 1%），停止录制时按官方 `audio-recorder.js`
口径（分块 RMS、阈值 max/8、首尾 ±2 块）自动预置选区裁掉首尾静音，
「播放」只播选区
（`AudioBufferSourceNode.start(0, offset, duration)`），手柄支持方向键微移
（每步 0.01s、Shift ×10）与 `role="slider"` ARIA；保存按选区切采样后交给现有
WAV 编码链路，只切采样不重采样。自动选区/手柄夹取/最小间隔/切片纯函数在
`trim-model.ts`（单测 `tests/sound-trim.test.ts`）。`navigator.mediaDevices` 缺失或
授权被拒时弹窗内提示并可关闭，新建菜单「录制」项禁用带提示——麦克风权限桥
（鸿蒙真机授权）属 M6，浏览器态以上链路可用、真机链路未验证。

## 舞台列与角色区（EditorView）

舞台列照 master `gui.jsx` 的 `.stage-and-target-wrapper` 结构：舞台头部
（绿旗/停止 + 加速徽标 | 小/大舞台切换组 + 全屏钮，导航条「导出项目」为
master `workbench-nav` 的单按钮形态，点击直开导出对话框）→ 舞台本体 →
底部区 `.target-pane`（左 `SpriteSelector` = 信息面板 + 角色列表 +
添加圆钮，右 `StageSelector` 窄列 = 「舞台」标题 + 背景缩略图卡 + 背景数）。
舞台显示比例照 master `layout-constants`：小舞台 0.5、大舞台 1，窗口
≤1096px 降档 0.85（resize 监听），canvas 后备分辨率仍为 480×360×dpr，
CSS 尺寸随比例缩放；监视器层用固定 480×360 的 scaler 容器随比例整体
`transform: scale`（master `stageSizeToTransform`）。全屏按 master
`getStageDimensions` 由窗口算尺寸，头部变顶部 overlay。

信息面板照 master `sprite-info`：名称胶囊 + 带 x/y 轴图标的两个小输入 +
「显示」双态图标开关（icon--show/hide）+ 大小 + `DirectionPicker.vue`
（数字输入 + 拨盘弹层，弹盘内含旋转方式三选项）；舞台选中时全部禁用。
角色卡照 master `sprite-selector-item`（仅选中卡显示序号徽标与紫色删除
圆钮，删除走 `SpriteDeleteConfirm` 气泡），列表只列角色、支持 HTML5
拖拽排序（舞台不参与），右键菜单为 复制/导出/删除；「导出」经
`buildSprite3` 组装 `.sprite3` 字节后走 `saveDownload`（浏览器模式退回
锚点下载）。添加圆钮照 master `action-menu`：主圆钮（角色/背景图标）点击
开素材库，悬停上方展开 上传/随机/绘制 竖列。监视器在
`editor/monitors/`：`monitor-model.ts`（列表快照合并、列表监视器记录
读写、滑块范围解析，单测 `tests/monitor-model.test.ts`）、`monitor-view.ts`
（工程 monitors + 运行快照 → 监视器视图，编辑器与导出播放器共用）、
`StageMonitors.vue`（监视器层：默认/大字/滑杆 + 列表，交互全部 emit 回宿主）、
`ListMonitor.vue`（master list-monitor 形态，条目就地编辑/增删/拖动改尺寸；
点击、双击或回车进入编辑，Enter 提交并在下方插空行、Shift+Enter 在上方
插空行，Esc 取消，编辑中的行不被运行帧覆盖）、
`SliderRangeMenu.vue`（改变滑块范围，官方解析语义）。列表条目的写入按
运行态分流：运行中经 `StageMonitors.vue` 调 wasm 的 `setListItem` 等
接口直接改运行时（不重启线程，监视器由脏列表增量帧刷新）；停止态仍
回写工程 JSON 并走重载管线。停止与保存（save-gate 通过后、落盘前）各
用 `tesslo_list_items` 整表快照回写一次工程，运行中热改因此不会在保存
后丢失（单测 `tests/list-hot-edit.test.ts`）。
监视器右键菜单文案对齐 master：正常显示 / 大字显示 / 滑杆 /（滑杆态的）改变
滑块范围 / 隐藏；列表监视器菜单只有「隐藏」。舞台内问答条用
`components/QuestionBar.vue`（白底卡片、紫色 ✓ 圆钮、Enter 与点击都提交、
空回答也提交、每次出现清空输入），编辑器与播放器共用，舞台底部由
`.stage-bottom-wrapper`（absolute 贴底、不拦指针）承载。素材改名语义在
`editor/asset-names.ts`：官方 `StringUtil.unusedName` 顺延 +
`Blocks.updateAssetName` 字段同步（背景 BACKDROP 同步全部目标、造型
COSTUME 与声音 SOUND_MENU 同步当前目标，单测
`tests/asset-names.test.ts`）。素材库弹层在 `editor/library/`：
`AssetLibraryModal.vue` 四类（角色/造型/背景/声音）全屏形态 + 标签筛选
chips + 搜索（master `getFilteredData` 规则），筛选纯逻辑拆
`library-filter.ts`/`library-model.ts`/`library-tags.ts`（单测
`tests/library-filter.test.ts`）。

## 工作区字段编辑器组件（fields/）

`apps/ui/src/editor/fields/` 是工作区槽位的 Blockly 风格字段编辑器组件库
（对齐 master scratch-blocks：DropDownDiv 菜单、数值拖动手柄/步进箭头、
角度拨盘、HSV 取色器）。组件均 Teleport 到 body 用 `position: fixed` 摆放，
打开即聚焦并全选，Enter 提交、Esc 取消、点击组件外部 = 提交后关闭，面板
视口内夹取、底部空间不足翻到锚点上方。定位算法在纯模块 `anchor.ts`
（`AnchorRect` 为槽位视口矩形），数值约束/角度吸附/HSV↔RGB 在纯模块
`field-model.ts`（单测 `tests/field-model.test.ts`）；角度提交的换算
（文本 `mod 360 → 负角 +360 → 大于 180 减 360`、拨盘按 `ROUND = 15` 取整再
归一）抽在纯模块 `angle-model.ts`（单测 `tests/angle-model.test.ts`）。五个组件：

- `FieldDropdown.vue`：下拉菜单（props `options/value/anchor`，可选
  `accent` 积木色），emits `select/close`；↑/↓ 移动高亮、Enter 选中；
  **Esc 不关闭面板**（正式版实测：点工作区空白才关）。
- `FieldNumberEditor.vue`：数值编辑（props `value/anchor` + 可选
  `min/max/precision`），emits `commit/cancel/live-change`；左侧手柄上下
  拖动按像素 ±1 实时预览、松手提交，配置了 min/max 时右侧出现上下箭头。
- `FieldTextInput.vue`：文本编辑（props `value/anchor`），emits
  `commit/cancel`。
- `FieldAngle.vue`：角度拨盘（props `value/anchor`，可选 `accent`），emits
  `commit/cancel/live-change`；0° 朝上顺时针、15° 吸附、值域 (-180, 180]，
  拨盘下方带数字输入。
- `FieldColour.vue`：取色器（props `value/anchor`），emits
  `commit/cancel/live-change/eyedropper`；饱和度/亮度/色相三滑杆 + 吸管
  按钮（点击只上报 `eyedropper`，像素取色由接线方实现）。

接线（`EditorView.vue` 的 `openSlot`）：`BlockCanvas.vue` 的 `select-slot`
载荷带 `rect`（槽位视口矩形）与 `accent`（分类色），按 `inputType` 分派——
4/5/6/7（数值）走 `FieldNumberEditor`（5/6 附 min≥0、6/7 整数步进；方向键
±1、Shift ±10 只预览），8（角度）走 `FieldAngle`（提交按 master
`doClassValidation_` 归一 (-180, 180]，写回保持 angle 影子类型 8，否则再次
点同一槽位会退化成普通数值输入），9
（颜色）走 `FieldColour`（提交小写 `#rrggbb`，命名色先归一化成十六进制再写
回工程，吸管经浏览器 EyeDropper API 回填），10（文本）走 `FieldTextInput`；
菜单槽与 FIELD 字段走 `FieldDropdown`
——FIELD 菜单提交写 `fields` 表（静态选项取引擎 `field_options` ABI，文案对齐
core `labels.rs`；广播写回带 ID），影子菜单输入提交写影子块；变量/列表字段
改走数据下拉（重命名/删除入口）。音符槽（music NOTE）仍走 FieldNote 钢琴
弹层。字段编辑器的临时调试页已完成接线使命并删除。

## 工作区布局（列宽拖拽与列折叠）

工作区三列（调色板 / 积木画布 / 舞台）与只读代码侧栏的宽度、折叠状态由用户控制，
偏好键 `tesslo.workspace-layout`（`apps/ui/src/editor/preferences.ts`）落盘。

- **纯逻辑模块** `apps/ui/src/editor/workspace-layout.ts`：列宽常量与夹紧、偏好 JSON
  的解析与序列化、折叠状态解析、边界重合判定（不碰 DOM，可直接被 node:test 引用）。
  关键常量：分类栏 60px（`CATEGORY_COLUMN_WIDTH`）、调色板默认与下限 250px
  （`PALETTE_DEFAULT_WIDTH` / `PALETTE_MIN_WIDTH`，1:1 恒定量）、调色板上限为编辑列宽的
  40%（`PALETTE_MAX_RATIO = 0.4`）、代码列下限 18rem（`CODE_MIN_WIDTH = 288`）、代码列默认
  占编辑列宽 38%（`CODE_DEFAULT_RATIO = 0.38`）、画布最小列宽 18rem
  （`MIN_CANVAS_WIDTH = 288`）、边界重合容差 2px（`BOUNDARY_SHARED_TOLERANCE_PX`）。
- **分隔条组件** `apps/ui/src/editor/WorkspaceSeparator.vue`：`role="separator"` +
  `aria-orientation="vertical"` + `aria-valuenow/min/max`；Pointer Events 拖拽（按下即捕获
  指针，移动按位移换算宽度，抬起提交）与键盘步进（方向键 16px、Shift 64px、Home / End
  到两端）。拖拽期间只上报新宽度，抬手才落状态与持久化。
- **两条可拖拽分隔条**：调色板↔画布、画布↔代码面板；舞台列只折叠、不拖拽。
- **命中区**：鼠标 0.75rem、触屏 3rem（`--t-touch-float`）。1px 视觉线落在列边界上，
  命中区在线两侧的占比由 `--workspace-separator-pad-left/right` 表达：鼠标左 2px、其余
  在右；触屏调色板变体铺在调色板一侧（画布侧只占 2px），触屏代码变体铺在代码面板一侧
  （画布侧只占 2px），触屏且与另一条分隔条共用同一条边界时左右各半。层级
  `calc(var(--t-z-popover) + 1)`，覆盖态下面板盖住画布区时仍能抓到分隔条。
- **列宽模型**（`apps/ui/src/styles/_editor.scss`）：容器上挂 `--palette-width` /
  `--palette-track`（`max(250px, …)`，250px 是恒定量，任何断点不得更窄）与
  `--code-width` / `--code-track`（`minmax(18rem, …)`，默认 38%）；
  `apps/ui/src/styles/_responsive.scss` 的 ≤1200 断点的三条栅格模板用同一组变量。
  调色板上限为编辑列宽 40%；代码列上限 = 编辑列宽 − 分类栏 − 调色板 − 画布最小宽
  （覆盖模式画布最小宽按 0）。代码列宽与 shared 边界判定用的是**实际落下**的调色板
  宽度（夹紧后的值），不是用户想要的宽度 —— 否则编辑列变窄后代码面板会被算得比
  18rem 还窄。
- **覆盖模式**：编辑列宽 < `CODE_SPLIT_MIN_WIDTH`（960px）时代码面板右对齐、宽度取
  `--code-width`，默认盖满画布区；面板盖满画布区时，面板左缘与调色板右缘是同一条
  边界，只渲染代码分隔条。
- **列折叠**：调色板 / 代码面板 / 舞台三列可折叠，收起 = 整列 `display: none`，
  入口在导航栏「布局」下拉。
- **持久化**：存的是用户想要的宽度；窗口尺寸变化只夹紧实际落下的宽度、不写偏好。
  存储不可用时降级为本会话内存态（`preferences.ts` 的 `workspaceLayoutMemory`）。

已知限制：

- **调色板拖不动**：编辑列很窄时调色板上下限重合（都是 250），不可拖宽。
- **命中区重叠**：覆盖模式下两条分隔条只隔几像素时命中区会重叠 —— 代码分隔条在
  上，调色板分隔条可抓区域只剩几像素（该状态下调色板本就不可拖）。
- **只渲染代码分隔条**：覆盖模式下面板盖满画布区时只渲染代码分隔条，此时调色板
  宽度拖不了（需先把代码面板拖窄）。

## 积木工作区交互（BlockCanvas/EditorView）

拖拽语义对齐 master scratch-blocks：调色板积木按下并移动超过 4px 生成拖影
（`BlockPreview` 渲染、按工作区缩放、`--t-shadow-drag` 投影），落到工作区视口
按落点减抓取偏移新建脚本（换算走 `workspace-model.ts` 的
`clientToWorkspace`/`grabOffsetInWorkspace`，单测在
`tests/workspace-model.test.ts`），落到调色板/舞台/其它区域取消，点击仍即添加；
拖影头部连接点命中连接点/替换目标时同样吸附（判定与阈值与工作区拖拽同口径，目标
经 `ghostSnap` 传给画布画发光与剪影），建块与插入同一次提交（单步撤销）；帽子
块只能独立成脚本或接到顶层脚本头的上面（不接在堆叠下、不进 C 形嘴），报告器
与布尔块只进槽位，这两类不参与堆叠吸附；工作区积木拖回调色板删除（只删被拖的
那一段：先脱钩让上方原地保留，再删该段含子树与挂靠注释，一次撤销）。报告器/布尔
拖拽只找数值/文本槽（颜色槽不收），悬停槽位显示白色替换发光，松手嵌入并保留
影子（sb3 三元输入，拖出时还原影子）；从槽位拖出报告器落工作区成为顶层积木，
来源槽位回退影子。堆叠块拖拽按**连接点候选**吸附：候选从积木本体（含内腔几何）
推导，覆盖任意语句积木的底部（追加 / 中间插入）、任意 C 形块的嘴（空嘴 / 插到嘴的最
上面）、任意顶层非帽子头块的顶部（接到它之前）；帽子头块只允许「接到顶层非帽子头块
之上」。判定与阈值在工作区拖拽与调色板拖影之间同口径。参照点走 Blockly 的连接点
口径而非指针位置：被拖段头块左上角（previous 连接点）比底部 / 嘴候选，尾块左下角
（next 连接点）比顶部候选；两个候选距离相近时按 `CONNECTION_PREFERENCE` 粘滞，不至于
每帧来回跳。拖拽中显示黄色堆叠发光 + 黑色 20% 插入剪影 + 连接点高亮（`#fc3`、4px
描边、无填充、半径 2 内在单位）；白色发光只用于报告器进槽位（替换槽位里的报告器）。
`next` 与 `before` 两种落点让落点下方的积木在渲染层让位一个头块高度，`substack`
（嘴内插入）不让位。候选推导在 `apps/ui/src/editor/block-snap.ts`，积木树的拆开 / 插入 /
删除在 `apps/ui/src/editor/block-tree.ts`。跟手
位移由 `block-layout.ts` 的 `translateBlockElement` 统一平移，元素的内腔
（`cavities`，绝对坐标）与 C 形左竖梁装饰条一起搬——只搬 `x`/`y` 会让外框
与内腔脱开，轮廓路径自相交后整块塌成细线。积木删除入口：右键菜单「删除」与
键盘 Delete/Backspace。

按段拖拽与拆开：抓到的块连同它的 next 链（含各自子栈与输入槽里的报告器）一起跟走，
上方的部分原地保留；从头块拖时整段脚本一起走。松手在空白处，被拖段成为独立的顶层
脚本；松手在连接点上，拆开与插入在同一次提交里完成（一步撤销）；拖回调色板或触屏
删除区只删被拖的那一段。拖回原处不提交，撤销栈不留空步骤。命中判定按「谁真的画在
那儿」走：C 形块的外接矩形盖住嘴，但点落在内腔里时命中的是嘴里的积木，所以嘴里的
积木抓得到。

注释完整形态（sb3 `target.comments`，M3-A 模型延续）：顶栏黑 10% 可拖动、
右上 ✕ 删除、左上 ▾ 折叠为顶栏小气泡（`minimized`，图标转向）、右下缩放手柄
（`se-resize`，最小 80×48）、文本域随输入自动增高并在提交时按缩放折算落盘；
聚焦时 Delete/Backspace 删除，右键注释弹「删除注释」菜单；挂靠积木的注释在
SVG 里画引线尾巴（master `dropAnchor`：积木右缘 → 注释顶中下方 16 单位，描边
用分类 secondary）。默认尺寸 190×185（内在单位，真机 18 图 ≈128×125px ÷
0.675）。调色板组标题固定 `--t-text-primary`（#575E75）+ 0.7875rem 加粗。
点阵背景照 master `workspace_grid_drawer` 锚在工作区坐标系：间距 = 40 内在单位
× 当前缩放，偏移 = （视口内衬 − 滚动量 − 内容原点）× 间距取余，因此平移/缩放
时点阵跟着积木一起走（对齐 snap 行为不变）。积木内嵌的 music/pen 图标是 SVG
`<image href>`，CSS 改不了颜色，高对比主题按 `preferences.ts` 的
`activeColorMode` 换成 `icons/high-contrast/{music,pen}.svg`。

## 触屏交互（N2-A / N2-B）

所有触屏改动挂在一个运行时开关后（`apps/ui/src/editor/touch/`），可整体摘除；
关闭时行为与鼠标现状完全一致（所有触屏样式挂 `.editor--touch` 根类，根类只挂
在触屏模式下）。

- **开关**（`touch/touch-mode.ts`）：解析顺序 `?touch=on|off`（URL）>
  偏好层 `tesslo.touch`（宿主 prefs.json，浏览器回退 localStorage；on/off/auto）
    > 媒体查询 `(hover: none) and (pointer: coarse)`。导出非响应式快照
    > `isTouchModeEnabled()`、响应式入口 `useTouchMode()`（返回开关
    > `touchEnabled`、当前档位 `touchSetting` 与跟随 storage 事件与媒体查询变化）
    > 与档位设置器 `setTouchMode('auto'|'on'|'off')`（auto 清除偏好）。编辑器
    > 「设置」菜单提供「触屏模式」三档入口（自动（跟随设备）/ 开 / 关，见
    > EditorView.vue），精细指针设备（如带鼠标/触控板的鸿蒙 PC）可手动开启，
    > 选择即调 `setTouchMode` 并持久化。
- **阈值**（`touch/thresholds.ts`）：鼠标/触屏两套 `InteractionThresholds`
  集中定义，`resolveThresholds(touch)` 取表。拖拽与吸附半径两张表同口径（内在单位）：
  块级吸附 `SNAP_RADIUS = 48`、槽位吸附 `SNAP_SLOT_RADIUS = 68`、拖拽起始
  `DRAG_RADIUS = 3`、候选切换粘滞 `CONNECTION_PREFERENCE = 20`。触屏只放宽指针类
  参数：点击分界 10px、调色板拖出 14px、长按 400ms/10px、双击 300ms/24px；
  鼠标表为点击分界 3px、调色板拖出 4px、长按 500ms/5px。删除区常量（56px 热区、
  12px 内衬、32px 高亮提前量）同文件。
- **手势判定**（`touch/gestures.ts`）：`isDoubleTap`（绿旗双击）与
  `classifyPaletteGesture`（调色板「滚动 vs 拖积木」：总位移未达拖出阈值
  → 待决；达阈值后纵向占主导 → 交给原生滚动；横向占主导 → 拖积木；
  长按成立直接判拖积木）。
- **悬浮撤销/重做**：仅触屏模式渲染在 `.scratch-workspace` 右下角（缩放控件
  左侧、互不遮挡），48px 圆钮（`--t-touch-float`），可用态绑现有
  `canUndo`/`canRedo` 与现有 `undo`/`redo` 快照栈函数。
- **长按上下文菜单（触屏）**：长按 400ms、位移容差 10px（走阈值表）；长按
  期间被按积木有按压态（亮度压暗）；弹出位置钳位进视口
  （`clampMenuPosition`，仅触屏路径）；`.editor--touch` 下菜单项高度提到
  `--t-touch-target`。
- **拖到角落删除区**：触屏拖动工作区积木时右上角出现 56px 删除区
  （`.block-canvas__delete`，垃圾桶图标），拖近高亮、拖入松手删除 —— 复用
  「拖回调色板删除」的同一个 `drag-delete` 事件与 `deleteScriptByDrag` 函数，
  可被悬浮撤销恢复；拖出热区松手取消。
- **舞台手势**：触屏下绿旗双击（≤300ms、24px 容差）切换舞台全屏（等价右上角
  全屏按钮）；第一击照常启动运行，第二击只切全屏不重启。单击仍立即启动。
- **调色板触屏滚动**：`.scratch-palette` 是原生 overflow 滚动；触屏下设
  `touch-action: pan-y` + `overscroll-behavior: contain`（纵向原生惯性滚动）。
  条目按下先进入「待决」手势：纵向位移占主导 → 取消拖出、交给滚动；横向
  占主导或长按成立 → 判成拖出并装非被动 `touchmove` 拦截器接管滚动。
- **双指平移/捏合缩放**：触屏下工作区视口 `touch-action: none`，第二指落下
  即放弃进行中的单指手势进入捏合；以两指中点为锚按距离比连续缩放（范围与
  缩放按钮一致，`nextZoom` 夹取 ZOOM_MIN–ZOOM_MAX），中点位移同时转成画布
  滚动（双指平移）。单指空白处拖动平移画布是既有行为，触屏对齐。
- 单测 `tests/touch-mode.test.ts` 覆盖开关解析顺序、阈值表、双击判定、方向
  判定与删除区命中；CDP 触摸冒烟覆盖拖入/参数/绿旗/长按/删除区/滚动/捏合/
  悬浮按钮尺寸与 `?touch=off` 基线。

### 参数专用软键盘（N2-B）

触屏下点数字/角度/颜色参数不再聚焦文本输入框（避免系统软键盘），改用屏上
输入；开关关闭时仍走原字段编辑器（`FieldNumberEditor` / `FieldAngle` /
`FieldColour`），组件不渲染、样式不命中。

- **数字软键盘**（`touch/TouchKeypad.vue` + 纯函数模型 `touch/keypad-model.ts`）：
  计算器布局 —— 显示区（实时草稿回显）+ 3×4 数字键（`7 8 9 / 4 5 6 / 1 2 3 /
  . 0 −`）+ 右侧动作列（退格、清空、确认 ✓）+ 关闭；键帽与关闭钮 48px
  （`--t-touch-float`），白底卡片投影与悬浮撤销/缩放控件同一语言。
- **草稿规则**（纯函数，`tests/touch-keypad.test.ts` 覆盖全部分支）：小数点
  全局一个；负号只在开头且可切换；前导零折叠（`05 → 5`，`0.` 保留）；最多
  `KEYPAD_MAX_DIGITS`（8）位数字（符号与小数点不计）；退格/清空；空草稿、
  孤立负号/小数点等中间态不算合法。打开时草稿为字段旧值且首次按数字/小数点
  整段替换（对齐文本编辑器「打开即全选」，点 2、5 得 25 而不是 1025），
  退格/清空/负号按当前草稿编辑。角度模式复用同一键盘，预览与提交都按
  (-180, 180] 归一（270 → −90）。
- **提交与取消**：确认走与文本编辑器完全相同的 `commit` 事件
  （`commitFieldNumber` / `commitFieldAngle`），现有 min/precision 约束与
  撤销栈自动生效；确认时草稿为空/非法、关闭键、点键盘外部、Esc 都取消并
  恢复原值。键盘全程不渲染 `<input>`，`document.activeElement` 不会是输入框。
- **槽位实时回显**：草稿合法时，用白底小框覆盖在被编辑槽位上显示规范化后的
  草稿值（`pointer-events: none`，不写工程数据 —— 避免每按一键污染撤销栈），
  确认后由真实工程值接管。
- **定位**（`placeKeypadNearAnchor` 纯函数）：锚在槽位下方，空间不足翻到上方，
  水平居中并整体钳制进视口；面板比视口大时收缩到视口尺寸（720×600 不溢出）。
  打开前若键盘会盖住槽位（或槽位被裁掉），先对槽位 `scrollIntoView` 并用实测
  矩形重新定位。
- **角度**：触屏分支的 `FieldAngle` 不渲染输入框、不聚焦，数值改为只读回显 +
  48px「123」按钮；点按钮把当前拨盘草稿交给数字软键盘（`open-keypad`），
  提交仍走 `commitFieldAngle`（保持 angle 影子类型 8）。拨盘拖动沿用原实现
  （`touch-action: none`，拖动可用、松手提交）。
- **颜色**：触屏分支的 `FieldColour` 自绘三条滑杆（40px 白圆把手、
  `touch-action: none`）替代原生 range 输入（触屏下不渲染任何 `<input>`），
  下方两行常用颜色色块（5×2，40px，点选即提交）；拖动/点选时用覆盖在颜色槽
  上的色块实时回显（同样不写工程数据），点面板外部/Esc 提交当前色。色块的
  数据色以不带 `#` 的六位十六进制存在 `field-model.ts`（样式门禁只允许
  `_tokens.scss` 出现颜色字面量），组件补 `#` 后再用于样式绑定。
- 文案走 i18n（`touch.keypad.*` / `touch.colour.*`，zh-cn 基线 + en
  `satisfies MessageTree`）；单测 `tests/touch-keypad.test.ts` 覆盖按键演算、
  整段替换、预览/提交、角度归一与定位钳位；CDP 触摸冒烟（真实
  `Input.dispatchTouchEvent` → pointerType `touch`）覆盖数字实时回显/确认/
  撤销/取消/退格/小数点/负号、角度 270 → −90 与拨盘同步、颜色滑杆与色块、
  720×600 不溢出与 `?touch=off` 基线。

## 视觉反馈组件（崩溃兜底 / 加载画面 / 告警条）

样式断点分两层：`styles/_responsive.scss` 的 1200/900 是本仓库编辑器的布局
增强断点（master 无对应规则），720/520 移植自 master `workbench-nav.css`
（顶栏标题限宽 24vw、按钮紧凑；520 以下隐藏作品名），1024 移植自 scratch-gui
`menu-bar.css` / `settings-menu.css`（顶栏下拉只留图标）；
`styles/_library.scss` 的 640 移植自 master `launcher.css`（头部收紧、按钮
紧凑、网格加密）与 `ui/dialog.css`（对话框底部按钮竖排 + 全宽），触屏/窄屏
（`hover: none`、`pointer: coarse`、≤720）下卡片操作行加到 3rem。

三个组件按 master 视觉迁移（PM-V04/V05/V07/V08），文案经 i18n 双语
（zh-cn 取 master 与 tesslo-brand 覆盖，en 取 master en 与
`EN_OVERRIDES`）；颜色全部走 `styles/_tokens.scss` 令牌（告警条
`--t-alert-*` 四枚；高对比主题沿用默认值——master 高对比不换 GUI
chrome，只切换积木色盘、积木/槽位/菜单文字、调色板分类文字、字段菜单
悬停底、监视器数值底/文字与 blocks-media 图标变体，口径见
`_tokens.scss` 高对比段）：

- **崩溃兜底** `apps/ui/src/components/ErrorBoundary.vue` +
  `fatal-error.ts`：`onErrorCaptured` 捕获子树错误（返回 false 截停冒泡），
  `fatal-error.ts` 的 `fatalErrorState`（模块级 reactive）+ `reportFatalError()`
  是两条捕获路径共享的上报入口——`app.config.errorHandler`（onErrorCaptured
  覆盖不到的异步错误）也调它；只保留第一条错误，原始错误进控制台，不挂
  window 调试对象。`main.ts` 把 `App` 包在 `ErrorBoundary` 默认插槽里并注册
  `app.config.errorHandler`。崩溃页照 master crash-message：蓝底白字 +
  reload 图标 +「呀，出错了。」+ tesslo-brand 正文「很抱歉，Tesslo 遇到了
  一点问题，请重新载入页面再试试。」+「重新载入」（`location.reload()`）。
- **加载画面** `apps/ui/src/components/LoadingScreen.vue`：props
  `visible: boolean`、`message?`；照 master loader：三块白色积木滑入动画
  （`src/assets/{top,middle,bottom}-block.svg`，`?inline` 内联）、
  2rem 标题、9 条趣味文案按 master 权重随机轮播（`MESSAGE_ROTATE_MS =
  5000`，文案键 `loader.message1..8`，zh-cn 为 `gui.loader.*` 原文、en 取
  master en）；消息窗口带
  `role="status"` + `aria-live="polite"`；纵向位移照 master 的 25px 步进
  （含其原样的轻微裁切怪癖）。`App.vue` 在打开/新建作品期间显示
  （`loadState === 'loading'` 且视图在编辑器），标题打开作品用「载入作品」、
  新建用「新建作品」，编辑器就绪或加载失败时收起；浏览器示例首屏同样走
  这层。RTL 动画变体未做（PM-V11 低优先级）。
- **告警条** `apps/ui/src/components/AlertBar.vue`：props
  `kind: 'save-failed' | 'connection-lost'`、`message: string`、
  `closable?`（默认 true）；emits `retry` / `close`。形态照 master
  scratch-gui alerts 的 warn 条（浅橙底、橙描边、灰加粗正文、圆角、关闭
  圆钮）——master 告警只有橙系，两个 kind 视觉相同，仅按钮文案不同
  （save-failed「重试」`gui.alerts.tryAgain`；connection-lost「重新连接」
  `gui.connection.reconnect`）。master 对告警条无进入/退出过渡，这里同样
  未加。`App.vue` 把宿主保存失败呈现为 `kind="save-failed"` 告警条
  （位于编辑器外壳顶部、菜单栏上方，文案「作品未能保存。」），「重试」
  重跑保存、「关闭」收起；保存门控拒绝（加载中/加载失败/未就绪）是阻塞
  确认类，仍走 AlertDialog。

组件单测 `tests/feedback-components.test.ts` 覆盖 `fatal-error.ts` 契约
（首错保留、任意抛出值归一）。调试页
`apps/ui/harness-feedback.html`（含 `dev-harness/{feedback.ts,
FeedbackHarness.vue}`）已完成接线使命并删除。

## 界面文案本地化（i18n）

壳层（`App.vue` / `library/` / `components/`）与编辑器
（`editor/**`，含造型、声音与素材面板）的用户可见文案经轻量 i18n 模块双语化
（PM-N02 完整本地化口径；master 壳层无英文源，英文为自译，风格对齐 Scratch
官方英文，与 scratch-gui 同源的文案以 master en 与 tesslo-brand
`EN_OVERRIDES` 为准）：

- 模块 `apps/ui/src/i18n/`：`index.ts`（`t(key, params?)` 插值
  `{name}`、`setLocale`、`syncLocaleFromStorage`、`initLocale`、
  `useI18n()` 返回 `{locale, t}`、`useLocale()` 只读语言）、`tree.ts`
  （`MessageKey` / `MessageTree` 类型，由 zh-cn 基准表 `keyof` 展平推导）、
  `messages/zh-cn.ts` 与 `messages/en.ts`（按命名空间分组的嵌套文案表；
  en 用 `satisfies MessageTree` 保证编译期键位对齐）。无第三方依赖；
  未知键返回键名并在开发态 `console.warn`。`t()` 读响应式 locale，
  模板里随语言切换实时重渲染。编辑器文案在 `editor.*` 命名空间（导航、设置、
  页签、角色/舞台面板、调色板分类与积木回退文案、监视器菜单、右键菜单、
  变量/自制积木对话框、素材库与教程 chrome 等）；造型/声音/素材面板另有
  `paint.*`、`sound.*`、`assetPanel.*` 命名空间（工具名与动作复用 master
  `paint-editor` / `interface` 的英文原文，状态提示与确认正文为自译）。
- 语言项只有 `zh-cn` / `en`；偏好存储键 `tesslo.locale` 与
  `editor/preferences.ts` 共用（`loadLocale` / `saveLocale`）。`setLocale`
  持久化 + 更新响应式 locale + 同步 `document.documentElement.lang`
  （`zh-CN` / `en`）；`main.ts` 启动时 `initLocale()` 落 lang。
- 编辑器设置菜单（`EditorView.selectLocale`）调 i18n `setLocale`，是语言切换
  的单一来源；`App.vue` 在视图切到作品库时仍调 `syncLocaleFromStorage()`
  作为其它写入方的兜底。
- 积木引擎的显示语言随 i18n `locale` 传参：工作区与调色板预览
  `layoutBlocks(json, locale)`、分类名 `session.categories(locale)`（色值仍按
  分类 id 查 `CATEGORY_COLORS`）、监视器显示名
  `session.monitorLabel(opcode, params, locale)`、字段菜单
  `session.fieldOptions(field, locale)`（界面层只拼接变量/角色/造型等动态项）、
  音乐下拉 `session.musicMenu(kind, locale)`。
- 切换语言后工作区按 key 重建（重跑布局，保留积木 x/y 与脚本结构，不改工程
  JSON、不重建撤销栈），监视器名/分类名/字段菜单随之更新；调色板按切换前的
  `scrollTop` 恢复滚动位置。
- 被 `node --test` 直接引用的纯 TS 模块（`library/*.ts`、`editor/save-gate.ts`、
  `editor/procedure-model.ts`、`editor/monitors/monitor-view.ts` 等）以相对路径
  导入 i18n（node 不解析 `@/` 别名），i18n 核心对 `window` / `document` 做
  `typeof` 守卫；Vue 组件内用 `@/i18n` 别名。
- 守卫测试 `tests/i18n.test.ts`：zh/en 键深度对齐、占位符集合一致、
  插值与未知键行为、`setLocale` 持久化、`friendly-time` 双语相对时间，
  并递归扫描 `App.vue` / `library/**/*.vue` / `components/**/*.vue` /
  `editor/**/*.vue`（不再排除造型/声音/素材面板）的模板文本节点与
  `title` / `aria-label` / `placeholder` / `alt` 字面属性（出现 CJK 即失败；
  白名单 `CJK_WHITELIST` 显式豁免）。

## 代码视图（只读，N3-C2）

积木 → TypeScript 规范文本的发射器，以及编辑器内的只读代码侧栏。生成物只作
展示、**从不执行**；运行语义仍由 Rust 编译 + VM 承担（N3-C0 前置研究的架构
决策；该研究报告未入库仓库，内容未验证），因此本功能不改变任何执行路径。

- 模块 `apps/ui/src/codeview/`（纯 TS + 一个 Vue 组件，无框架依赖的模块之间用
  相对路径互相 import）：
    - `script-graph.ts`：源级 IR 薄视图。输入是 `Target.blocks` 这棵 sb3 积木树
      （**不是** `compiler::Instr`——那是已下标的执行 IR，从它生成代码等于写反
      编译器），产出帽子脚本列表、过程定义、独立积木堆列表（顶层但没接事件帽子
      的积木堆）、变量/列表的「名→ID」表（本地与全局同名时显示键加 `#ID` 后缀
      消歧）与广播名表。
    - `dialect.ts`：opcode → 方言的单一事实源（是否 await、参数槽名与顺序、
      调用路径、字段分叉），每条标注 Rust 编译器/原语读取该键的来源行号；
      `RUNTIME_OPCODES` 是运行时 165 个唯一 opcode 的全集（调色板 152 + 引擎
      内部 13），`operators_*` 旧别名折叠到正名。
    - `emit-ts.ts`：规范打印器。固定 4 空格缩进、固定槽位顺序；整数不带 `.0`、
      `-0` → `0`、非有限值打印 `Infinity/-Infinity/NaN`；字符串与 JSON 同规则
      转义；下拉字段输出 sb3 **原始存储值**（`_mouse_`、`don't rotate`），不做
      界面标签映射；每条语句上方 `// @b:<encodeURIComponent(ID)>` 锚点，锚点行
      内跟随行内提示；未支持积木打 `// TODO 未支持的积木：<opcode>` 而不静默
      丢弃；顶层但没接事件帽子的独立积木堆也发射（每堆包一个不被调用的 `async`
      函数，运行时不执行它，但代码视图必须显示）。
    - `header.ts`：生成物的固定部件文本源。`FILE_BANNER` 是每个角色文件顶部的
      2 行生成声明横幅；`RUNTIME_MODULE_TEXT` 是运行时契约模块
      `tesslo-runtime.ts` 的全部内容。
    - `line-map.ts`：行号 ↔ 块 ID 双向映射（每个块恰好一个锚点行；语句行归属
      最近的上方锚点），运行高亮按它反查。
    - `CodePanel.vue`：只读侧栏。按行虚拟化渲染（可视区附近 ±12 行）、自写五类
      语法高亮（注释/字符串/数字/关键字/函数名）、行号、“行内提示”与“块 ID”
      两个显示开关、复制（复制面板当前显示的文本）、收起；只显示当前选中角色的
      文件，不显示运行时声明模块文件；打开时从文件开头显示，换角色时滚动位置
      回到文件开头。
- 生成物形态：每个角色一个文件（文件名 `<slug>.ts`，舞台固定 `Stage.ts`），内容是
  2 行生成声明横幅 → 一行 `import { ... } from './tesslo-runtime';`（只含该文件实际
  用到的名字）→ 空行 → 正文（事件脚本注册语句 / 自定义积木
  `async function proc_xxx(rt: TessloRuntime, n: Value)` / 独立积木堆）；正文形态、
  缩进与 `// @b:<编码后的 ID>` 锚点行不变。角色文件只保留自身逻辑，运行时声明一律
  从 `tesslo-runtime` 模块引用，不在角色文件内重复声明。
- 运行时声明模块 `tesslo-runtime.ts`：随角色文件一起产出的系统级声明模块，
  文件名固定，内容是一行中文说明注释 + `export type Value` +
  `export interface TessloRuntime` +
  `export declare function toNumber/toBoolean/toString` +
  `export declare const rt: TessloRuntime;`，接口覆盖方言用到的全部 `rt.*` 成员
  （含 `wait`、`deleteThisClone`）。用普通 `.ts` 而非 `.d.ts`：语料类型检查开了
  `skipLibCheck`，`.d.ts` 里的错误会被跳过。运行时声明随角色文件一起产出：只拷出
  一个角色文件不能过 `tsc --strict`，需连同同目录的 `tesslo-runtime.ts` 一起拷出。
- 方言约束（N3-C0 前置研究 §1.4/§1.5/§2.3 的落地；报告未入库仓库，内容未验证）：
  数值槽包 `toNumber`、文本槽包
  `toString`、布尔槽包 `toBoolean`；比较运算一律 `rt.equals / rt.greaterThan /
  rt.lessThan`（引擎 `compare` 语义：数值优先、字符串大小写不敏感），**禁止**
  生成 `===` 或 `toNumber(...)` 比较；列表下标一律 `rt.listIndex(...)`
  （保留 `all/last/random/any` 哨兵）；`control_stop` 的 `all` / `this script` /
  `other scripts in sprite|stage` 是三种语句（`rt.stopAll()` / `return;` /
  `rt.stopOtherScripts()`）；`control_delete_this_clone` 之后紧跟 `return;`
  （非局部终止）；`looks_sayforsecs` / `looks_thinkforsecs` 同时认官方 `TEXT`
  与旧工程 `MESSAGE`；变量/列表按字段 ID 查表（引擎按 ID 存取），无 ID 的旧
  工程按名字原样输出。
- 覆盖率：运行时 165 个 opcode 全部有方言条目，最小积木构造的发射结果
  **165/165 = 100% 无 TODO**（`tests/codeview-coverage.test.ts` 打印清单，当前
  未覆盖清单为空）。24 个语料里可解析的 21 个项目 / 45 个角色的全部发射结果，
  连同运行时声明模块一起放进同一个 tsc program（`strict` / `noEmit` / `ES2022` /
  `skipLibCheck` / `noUncheckedIndexedAccess`）编译，0 错误；运行时模块自身的类型
  错误也计入（`tests/codeview-corpus-tsc.test.ts`）。另有门禁：按方言表全部 opcode
  构造最小积木的合成工程同样过上述 tsc 检查，防止发射器写出的 `rt.*` 成员在运行时
  模块里没有声明。
- 侧栏位置与开关：编辑器工作区列内与积木画布并排（画布左、代码右）；编辑列
  宽 < `CODE_SPLIT_MIN_WIDTH`（960px）时切换为覆盖显示（代码盖住画布列，调色板与
  舞台保持可见）；开关在舞台头右侧按钮组（`aria-pressed`，图标沿用 `code.svg`）。
- 运行高亮：轮询 `Player.glowThreads()`（帧里线程的 `glowBlock`，停止即空），
  按行映射高亮对应行；发光行离屏时自动带回视野。线程目标标识与核心一致：
  `target.id`，缺省回退角色名（sb3 的 `targets[]` 通常没有 `id`）。
- 与 C3 的边界：本批**不做**解析回积木、代码执行、编辑、代码积木（自由代码）。
  生成物没有 `emitJs` 执行路径；改代码 = 改积木的双向能力与错误门禁留到 C3，
  并以其方言/映射表（`dialect.ts` + `line-map.ts`）为地基。

## 浏览器模式（dev:ui）

`pnpm dev:ui` 起 Vite 开发服务器（`http://localhost:5173`）。`App.vue` 检测不到
Tauri 宿主时 `host` 为 `null`：

- 可用：界面、编辑器交互、积木与舞台——wasm 从 `apps/ui/public/wasm/` 加载，
  需先经 `pnpm build:ui`（或手工同步脚本）生成。
- 不可用：作品库读写、文件选择、导出与外设连接，这些都依赖 Rust 壳的
  Tauri command。

## 构建链路（鸿蒙 HAP）

壳工程方案：ohrs 交叉编译 + hvigor 壳工程打包，全程不经过 Tauri CLI
（`scripts/ohos-*.ts` 都是对工具链的薄封装）：

```text
pnpm build:ui    前端 → apps/ui/dist；wasm 与素材 → apps/ui/public/
ohrs build       Rust 壳 → apps/target/ohrs-dist/arm64-v8a/libtesslo_desktop_lib.so
                 （编译期内嵌 ui/dist），拷到 apps/ohos/entry/libs/arm64-v8a/
ohpm install     在 apps/ohos 里
hvigorw assembleHap --mode module -p product=<p>
                 -p buildMode=<--release 时 release，默认 debug>
```

环境：`OHOS_NDK_HOME` 指向 `<CLT>/sdk/default/openharmony`，子进程 PATH 前置
`<CLT>/bin`（由 `scripts/ohos-common.ts` 拼装）。dev 身份经 `TAURI_CONFIG`
合并 `apps/tauri.dev.conf.json`（编译期内嵌）。

product 由 `apps/ohos/build-profile.json5` 声明（本机文件不入库；模板
`apps/ohos/build-profile.template.json5` 入库）：

| product | 签名           | 说明                                       |
| ------- | -------------- | ------------------------------------------ |
| default | 无             | 未签名 HAP                                 |
| release | release 签名组 | 上架证书与 Profile                         |
| dev     | dev 签名组     | 调试证书（绑定设备 UDID），包名为 dev 身份 |

命令入口与产物路径见 [构建与打包](build.md)。

## 端口

| 端口  | 监听方       | 用途                                                                          |
| ----- | ------------ | ----------------------------------------------------------------------------- |
| 20113 | ArkTS BLE 桥 | Rust `core/src/host/link` 与系统蓝牙之间的命令通道                            |
| 20114 | ArkTS 文件桥 | Rust 宿主与鸿蒙系统文件选择器 / 按 URI 落盘之间的命令通道（见「鸿蒙文件桥」） |

只绑定回环地址。Scratch Link 的 WebSocket 服务由 Rust（`core/src/host/link`）
在宿主进程内提供。

## 启动顺序

1. Tauri 宿主启动，注册 command（`project_*` / `prefs_*` / `link_*` / `host_info` 等）。
2. WebView 加载 `apps/ui/dist`（custom-protocol），页面取 `wasm/tesslo_core.wasm`。
3. 页面先水合偏好（`hydratePreferences`：宿主 `prefs.json` / 浏览器
   localStorage），再创建 `CoreSession`，加载项目，按 `setTimeout(16ms)` 驱动
   tick（ArkWeb 不派发 `requestAnimationFrame`，帧率由核心 `stepTime` 决定）。

## 技术选择

- **Rust 引擎 + wasm 出口**：跨平台同一份语义；原生 CLI 供差分与基准。
- **Tauri 壳**：桌面三系统与鸿蒙共用一份 Tauri 配置与 Rust 宿主；鸿蒙依赖
  社区 fork 提供的 OHOS 版 wry / tao（版本对齐见[构建与打包](build.md)）。
- **pnpm + Node**：包管理走 pnpm（`isolated` 链接器顺带守住包边界），
  脚本与测试直接用 Node 执行 `.ts`，不额外引入构建器。
- **oxlint + oxfmt**：lint 与格式化，随 `pnpm install` 安装，无额外插件依赖。

## 已知遗留

以下为仓库当前存在的过渡产物，如实记录：

- `apps/ui/src/platform/` 提供桌面宿主契约（`desktop.ts`）、偏好层（`prefs.ts`）、
  权限（`permissions.ts`）、音频上下文（`audio-context.ts`）、错误码（`errors.ts`）
  与出口 `index.ts`；作品库的唯一宿主契约是 `DesktopProjectHost`。
- `apps/ohos/assets/tauri.conf.json` 是脚手架遗留快照，不入库，没有代码读它。
- `.github/workflows/` 只有 PR 门禁（`test.yml`）；发布工作流文件当前不在本
  分支，发布规则见 `.agent/release-rule.md`（tag 触发、出未签名 HAP），待按
  规则重建（未验证）。上架签名的 HAP 与 `.app` 由本机 `pnpm ohos:release`
  产出，与 CI 发版是两条独立链路。
- `.tess` 在导出时写出；旧版单文件 `.tess` 也可作为重新关联的输入（零依赖
  STORE 解包成工作区），项目本身仍以目录形式存储在项目库中。
