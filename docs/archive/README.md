# 归档文档

这里放**已失效的历史文档**（已删除子系统的设计、已完成迭代的方案与执行记录），
只作追溯用，不描述当前状态。

| 文档                                             | 描述的对象                                                           | 何时失效                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [IDE 架构演进](ide-architecture.md)              | React 产品层（`packages/app` / `state` / `ui`）、webpack、ArkTS 三壳 | R6 删除旧产品层后                                                    |
| [编辑器移植](editor-port.md)                     | `vendor/scratch` 源码内嵌与 webpack 打包                             | `vendor/scratch` 删除后                                              |
| [ArkWeb 宿主](arkweb-host.md)                    | ArkTS 宿主与素材服务（20114）                                        | `apps/host` 删除后                                                   |
| [Scratch Link 移植](link-port.md)                | C# Scratch Link / NativeAOT / NAPI                                   | Link 改由 Rust `packages/host::link` 实现后                          |
| [引擎重写登记册](engine-rewrite.md)              | 绞杀者模式下的模块删除/替换记录                                      | `vendor/scratch` 删除后                                              |
| [dev:ohos 首次运行](dev-ohos-onboarding.md)      | 旧 `dev:ohos` 一键部署流程                                           | 手工脚本构建链路取代后                                               |
| [P1 作品管理方案](p1-works.md)                   | P1 作品管理方案（旧 ArkTS 宿主时期）                                 | P1 交付（2026-11-24）且作品库改由 Rust 项目库 + Tauri command 实现后 |
| [P3 执行期进度](p3-progress-2026-12.md)          | P3 执行期进度与待办快照                                              | 快照定格于 2026-12-01，进度以现行文档为准后                          |
| [仓库收敛方案](repo-consolidation-2026-12.md)    | `packages/` 时代的仓库收敛方案与执行记录                             | `packages/` 目录删除后                                               |
| [P3 引擎交接](p3-engine-handoff-2026-12.md)      | P3 引擎交接记录与 Tauri-OHOS 验证记录（2026-11-30 至 2026-12-01）    | 交接完成后留档                                                       |
| [Scratch 界面对标日志](ui-parity-log-2026-12.md) | Scratch 界面对标的真机修复记录                                       | 修复完成后留档                                                       |

当前架构见 [架构](../architecture.md)，构建与设备验证见
[构建与打包](../build.md) 与 [真机验证](../device-testing.md)。

归档文档里的相互链接按**当时**的目录书写，指向的文件可能已不存在（例如被归档文档内
引用的 `permissions.md` 从未入库）。这些断链保留原样，不做修补。
