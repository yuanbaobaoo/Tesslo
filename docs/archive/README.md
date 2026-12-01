# 归档文档

这里放**已删除子系统**的历史文档，只作追溯用，不描述当前状态。

| 文档                                        | 描述的对象                                                           | 何时失效                                    |
| ------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------- |
| [IDE 架构演进](ide-architecture.md)         | React 产品层（`packages/app` / `state` / `ui`）、webpack、ArkTS 三壳 | R6 删除旧产品层后                           |
| [编辑器移植](editor-port.md)                | `vendor/scratch` 源码内嵌与 webpack 打包                             | `vendor/scratch` 删除后                     |
| [ArkWeb 宿主](arkweb-host.md)               | ArkTS 宿主与素材服务（20114）                                        | `apps/host` 删除后                          |
| [Scratch Link 移植](link-port.md)           | C# Scratch Link / NativeAOT / NAPI                                   | Link 改由 Rust `packages/host::link` 实现后 |
| [引擎重写登记册](engine-rewrite.md)         | 绞杀者模式下的模块删除/替换记录                                      | `vendor/scratch` 删除后                     |
| [dev:ohos 首次运行](dev-ohos-onboarding.md) | 旧 `dev:ohos` 一键部署流程                                           | 改为 `bun run build:desktop:ohos` 后        |

当前架构见 [架构](../architecture.md)，构建与设备验证见
[构建与打包](../build.md) 与 [真机验证](../device-testing.md)。

归档文档里的相互链接按**当时**的目录书写，指向的文件可能已不存在（例如被归档文档内
引用的 `permissions.md` 从未入库）。这些断链保留原样，不做修补。
