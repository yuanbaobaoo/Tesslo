# 迭代路线图

> 状态：v1.9（2026-11）· 编号 P1–P6，N 即优先级 · 各迭代完整方案见 [docs/plans/](plans/README.md)

Tesslo v1.0 完成了"Scratch 在 HarmonyOS 上的完整移植"。下一阶段的定位转变：
**从"Scratch 的移植"走向"Scratch 做不到的创作工具"**。

差异化总原则：做 Scratch 官方因设计哲学或平台形态**不做的事**（设备原生
能力、端侧 AI、离线、积木→代码阶梯、触屏优先），而不是在官方已有的
事情上竞争。

## 1. 现状锚点

方案均锚定在仓库现有事实上，避免空中楼阁。下表 2026-11-24 按代码
重核过一遍——原表写于 P1 开工前：三行已过时（扩展库入口、保存方式、
端口表），一行被架构 v4 取代（上游维护期），都已改正；并补了 P1
落地后新增的事实：

| 事实 | 位置 | 对迭代的影响 |
| --- | --- | --- |
| 平台能力桥全部走回环 TCP，无 javaScriptProxy；端口只在 `Ports.ets` 登记（20111 Scratch Link / 20113 BLE 桥 / 20114 素材 / 20117 作品库） | `apps/host/ohos/entry/src/main/ets/` 下的 `ble`、`assets`、`works` 与 `common/{Ports,MiniHttp}.ets` | 新桥（传感器、AI）沿用同一模式：`<域>/` 目录 + `Ports.ets` 登记 + `common/MiniHttp` |
| 引擎是新一代：`scratch-blocks` 2.1.19 是 TypeScript 库，依赖 blockly ^12.4.1，不是 Blockly fork；gui / vm / render 为 13.7.4-svg | `vendor/scratch/*/package.json` | 触屏的底层能力（长按菜单、捏合缩放）已内置，P2 以验证 + 调参为主；引擎无上游同步管道，按绞杀者原则改 |
| 编辑器由产品层装配：主入口挂 `@tesslo/app` 的 `TessloShell`（作品列表 → 编辑器），保存经 `TessloStorage`，导出 .tess / .sb3 / .html；引擎菜单栏经 `menuBarHidden` 隐藏，导航条自绘 | `apps/host/ohos/web/src/index.tsx`、`packages/app/src/editor/editor-pane.tsx` | 撤销 / 重做、Turbo 模式开关、恢复已删除的角色 / 造型 / 声音，目前都没有可见入口（P2 首项）；旧入口 `index.jsx` 只作 `TESSLO_LEGACY=1` 回落 |
| 播放端有独立出口 `./player`（舞台 + 监视器最小树），导出的 HTML 基于它 | `scratch-gui/src/index-player.tsx`、`scratch-gui/package.json` exports | 新的运行态功能（P3 高亮、P6 舞台端）要同时考虑编辑器内与导出文件两种形态 |
| 版本控制现为按作品保存的快照：每次保存前把 `project.json` 与 `tesslo.json` 转存到 `snapshots/`，只留 10 份，素材不进快照；`project.json` 落盘是单行的紧凑 JSON | `ProjectServer.ets` 的 `snapshotCurrent`、`packages/app/src/launcher/snapshots-dialog.tsx` | 没有被 P3 替换：没有 Git 的作品照旧。只有目录里有 `.git` 的作品改由用户自己的 Git 管历史，Tesslo 不再往里写快照 |
| 扩展库入口当前只启用了 music；pen / micro:bit / faceSensing / text2speech / translate / videoSensing 等入口自初版起被注释隐藏，扩展代码仍在 | `scratch-gui/src/lib/libraries/extensions/index.jsx` | 端侧 AI 的起点是"恢复入口 + 替换后端"，不是从零建 |
| 素材 1328 个文件全部离线，AssetServer 本地服务，无外网回退 | `apps/host/ohos/assets/fetched` | 素材本土化 = 元数据中文化 + 增量主题包 |
| deviceTypes 为 tablet / 2in1；已声明 INTERNET / FILE_ACCESS_PERSIST / ACCESS_BLUETOOTH / CAMERA / MICROPHONE | `entry/src/main/module.json5` | 触屏优化有真实设备受众；语音权限已就绪，传感器多免权限 |
| 产品层四包已落地（app / state / formats / platform-adapter）；eslint boundaries 按包枚举，`typecheck:product` / `test:product` 逐包写死 | `packages/*`、`eslint.config.mjs`、根 `package.json` | 新包（codegen、ui、extensions）须同步注册这几处，否则不进门禁 |
| 兼容回归只覆盖格式往返与加载矩阵；行为金测与舞台视觉回归未建；语料 24 个官方固定件是 scratch-vm 的上游测试固定件，不是覆盖九类积木的示例项目 | `tests/compat-*.test.ts`、`tests/corpus/` | 引擎语义改动暂无行为安全网；P3 的"语义保真"需要补示例语料与行为金测 |

## 2. 迭代总览

六个迭代，编号即优先级；方案内不再分期，任务清单即执行顺序：

| 编号 | 方案 | 一句话定位 | 规模 | 前置 |
| --- | --- | --- | --- | --- |
| P1 | [作品管理](plans/P1-works.md) | 作品库 + 快照版本 + 一键导出单文件 HTML（已交付，2026-11-24） | L | 无 |
| P2 | [触屏交互](plans/P2-touch.md) | 单指完成全部核心编辑操作 | S–M | 无 |
| P3 | [Git 项目支持 + 积木与 TS 一体两面](plans/P3-features.md) · [Rust 引擎架构](plans/P3-engine.md) | 兼容用户自己的 Git（识别 Git 项目，不内置 Git）；积木与 TS 代码一体两面；Rust 自研运行引擎（双出口） | XL | 无 |
| P4 | [端侧能力](plans/P4-ondevice.md) | 传感器积木 + 语音/视觉端侧化，离线可用 | L | 无 |
| P5 | [素材本土化](plans/P5-assets-l10n.md) | 素材中文化 + 中文搜索 + 本土主题包 | S–M | 无 |
| P6 | [超级终端积木](plans/P6-super-device.md) | 跨设备：手机手柄、手表传感器 | XL | P1（已交付）、P4 |

规模口径（单人开发）：S ≤ 2 周，M = 2–4 周，L = 4–8 周，XL ≥ 8 周。

## 3. 依赖与并行

```text
P1 作品管理 ──→ P6 超级终端（作品库地基）
P4 端侧能力 ──→ P6 超级终端（传感器数据协议复用）
P2 触屏 / P3 Git 项目支持 + 一体两面 / P5 素材：相互独立，可灵活插排
```

- **P1 已交付**（2026-11-24，存储可靠这条底线已落地）；**P2** 与
  任何方案无代码耦合，随时可开。
- **P3** 独立，排 P2 后，不拆分。内部顺序是两个技术验证 spike 并行
  先行 → Git 项目的识别与兼容 → 调用用户环境里的 Git（Git 管理工具）
  → 一体两面。Git 部分与一体两面互不依赖，人手多时可以并行。
  "一体两面"替换的是引擎的执行路径，即架构文档 §13.1 的 T2，以行为
  金测为前置条件。
- **P2 与 P3 共用的两件事**：界面组件继续放 `packages/app/src/ui`
  （已定）；引擎嵌入面的扩充都要登记到 `engine-rewrite.md`。
- **P5 编号靠后但可全程并行**：纯内容型工作（词条、索引、素材包），
  不占开发主线，碎片时间推进即可。
- **P6 最后做**：依赖 P1 与 P4 两层地基，且需常态化双真机测试；
  开工前先做分布式权限调研 spike，不过关则调整形态。

## 4. 横切原则

1. **模块化边界**：Tesslo 扩展积木走引擎 extension API（出于自有
   模块化考虑，非迁就上游）；宿主新能力一律回环服务模式
   （`Ports.ets` 统一登记），ArkWeb 与 ArkTS 之间不引入第二套桥机制。
2. **兼容引擎绞杀者管理**：内嵌 Scratch 系代码是 .sb3 兼容引擎
   （`vendor/scratch/`），非上游——无同步管道，上游仅作
   规格参考（跟踪其安全公告）；模块改动/重写在
   `docs/engine-rewrite.md` 登记，重写由兼容回归体系兜底。详见
   [IDE 架构](ide-architecture.md)。
3. **第三方协议**：新增第三方代码入库前过一遍协议（GPL 兼容性）。
4. **权限最小化**：沿用蓝牙"用到才申请"模型；传感器优先免权限 API；
   AI 类能力申请时机与扩展加载绑定，拒绝常驻采集。
5. **性能预算**：新增常驻服务内存 < 10MB；传感器事件流 ≤ 20Hz；
   端侧推理不阻塞 VM 主循环（异步回灌）。
6. **文档即决策记录**：本路线图随迭代滚动修订，方向级变更在文末
   变更记录登记原因。

## 变更记录

| 日期 | 版本 | 变更 |
| --- | --- | --- |
| 2026-11-16 | v1 | 初版：8 方向梳理与版本节奏提案 |
| 2026-11-16 | v1.1 | 导出方案定稿：保留导出，移除导出物标注相关内容（维护者决定） |
| 2026-11-16 | v1.2 | 导出统一为自包含 HTML 单文件（引擎 + 素材全内联），移除 .sb3 / HAP 导出层 |
| 2026-11-17 | v1.3 | 8 方向拆分为独立方案；优先级定为 P1: 触屏/作品库/导出、P2: 双视图、P3: 素材/传感器/端侧AI、P4: 超级终端 |
| 2026-11-17 | v1.4 | 编号统一为 P1–P6（N 即优先级），废弃方向编号；作品库+导出合并为 P1、传感器+端侧 AI 合并为 P4、素材本土化独立为 P5；方案内取消分期阶段 |
| 2026-11-17 | v1.5 | 架构立场反转：Scratch 系代码定位为 .sb3 兼容引擎（绞杀者模式，无上游同步管道）；横切原则 1/2 相应改写，详见 IDE 架构 v4 |
| 2026-11-18 | v1.6 | D9 修订：放弃 ArkUI-X，宿主层改为三原生壳（harmony ArkWeb 永久主线 + Android/iOS 原生 WebView 壳），详见 IDE 架构 v6 |
| 2026-11-18 | v1.7 | 目录归位：apps/tesslo 整体迁至 apps/host/ohos（git mv 保历史），三壳对称布局定形 |
| 2026-11-24 | v1.8 | P1 交付后重锚定。现状锚点表按代码重核：改正三行（扩展库入口只启用了 music、保存已由 TessloStorage 接管、端口表补 20117），移除"上游进入维护期"一行（理由已被架构 v4 的"无同步管道"取代），播放模式一行更新为 P1 新增的 `./player` 出口，新增产品层包注册点 / 回归体系覆盖范围两行。P2 / P3 重写现状锚点与技术设计（P2：原方案把引擎写成 Blockly fork，实际长按与捏合已内置、阈值写死在引擎、撤销 / 重做无可见入口；P3：逐块高亮信号不存在，需在 VM 新增）；P4–P6 补 P1 后生效的架构约束；各方案状态见 [plans/README.md](plans/README.md)。同时修正文档头部一直停在 v1.4 的问题 |
| 2026-11-25 | v1.9 | P3 并入对 Git 的支持，并从"积木-代码双视图"改为"积木与 TS 一体两面"，规模 M–L → XL。Git 部分（维护者当日纠正后的口径）：不强制每个作品都是 Git 仓库，也不内置 Git；目录含 `.git` 的作品识别为 Git 项目，激活管理工具，历史交给用户自己的 Git，Tesslo 不再往里写快照；没有 Git 的作品沿用 P1 快照。"执行 Git"是调用用户环境里的 Git，不内置；通路有 `zcode-ohos` 的真机实证，Tesslo 自己的原生实现与权限签名待验证。一体两面：代码可直接修改并运行，执行的是编译出的代码（即架构文档 §13.1 的 T2）；输出语言定为 TypeScript；允许积木表达不了的自由代码（代码积木）；以行为金测为前置条件。P3 不拆分，待定项按建议定案。现状锚点表增"现有版本控制"一行 |
