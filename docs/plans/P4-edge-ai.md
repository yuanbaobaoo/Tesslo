# P4：端侧能力（传感器积木 + 端侧 AI）

> 优先级 4 · 规模 L（4–8 周）· 前置：P2 第 1 项（WebView 权限回调）
> · 内部顺序：先传感器（免权限、独立可交付）后 AI（共用桥骨架）
> · 状态：待开工 · 锚点以 2026-12-03 的代码与真机验收为准

## 目标

1. **传感器积木**：平板本机传感器（加速度 / 陀螺仪 / 方向）成为积木输入源——
   倾斜控制角色、晃动触发事件，零外设零网络；
2. **端侧 AI**：把依赖云端代理或桌面浏览器 API 的语音 / 视觉扩展替换为系统端侧
   能力，飞行模式全功能可用（Scratch 官方走云端 AI，端侧是 Tesslo 的差异位）。

两部分共用同一套「平台能力桥」骨架与真机摸底流程，故合为一个迭代。

## 现状与锚点（2026-12-03）

- **宿主通道**：Tauri command（`apps/src/lib.rs` 共 49 条）是唯一出口；前端只在
  `apps/ui/src/platform` 调 `@tauri-apps/api`。ArkTS 侧现成先例是 BLE 桥
  （`apps/ohos/entry/src/main/ets/ble/BleTcpBridge.ets`，回环端口 20113，
  Rust 一侧对接在 `core/src/host/link/ohos.rs`）。
- **偏好层**：`prefs_read` / `prefs_write`（`prefs.json`）已就绪，可直接承载
  传感器开关、音色、ASR 语言等设置；**不要用 localStorage**（ArkWeb 已实测禁用）。
- **权限现状**：已声明 `INTERNET`、`ACCESS_BLUETOOTH`、`MICROPHONE`；但 WebView
  内 `getUserMedia` 被 `onPermissionRequest` 默认拒绝（P2 第 1 项解决）。
  加速度 / 陀螺仪 / 方向 / 旋转矢量免权限。
- **积木注册**：新积木在 `core/src` 注册 opcode + 方言表登记，经 wasm ABI 暴露给
  前端；中英文案同步（引擎已支持 `Locale` 参数）。
- **AI 扩展现状**：旧内嵌扩展库（text2speech / speech2text / faceSensing /
  videoSensing）已随旧引擎删除，当前引擎中不存在，需要从零实现。
- **素材**：1328 个离线素材文件（`resources/media/`），主题包机制未做（P5）。

## 架构约束

- 扩展积木实现落 Rust 核心（`core/src`），前端经 wasm ABI 调用；嵌入面（ABI、
  帧协议）的扩充以 [architecture-engine.md](../architecture-engine.md) 为准。
- 宿主数据（传感器 / AI）到达积木的通道开工时定：Tauri command 推送、回环
  WS/HTTP（沿用 BLE 桥形态，端口预留 20115 传感器 / 20116 TTS·ASR）二选一。
- HarmonyOS 专有能力只在宿主层；桌面（Tauri）没有对应能力时，相关积木要有
  降级表现（灰化 + 提示）。
- 导出的执行文件（.html）没有宿主：含传感器 / 端侧 AI 积木的作品导出后要降级
  或提示。

## 技术设计

### 统一桥骨架

- 回环 WS / HTTP 混合服务（端口沿用预留：20115 传感器推送、20116 TTS / ASR
  请求-响应 + 流式）；端口与登记方式随当前壳形态定。
- 推理 / 采集在 ArkTS 独立线程，结果异步回灌，不阻塞 VM 主循环。

### 传感器部分

- 传感器服务落 `apps/ohos` 的 ArkTS 侧（结构参考 `BleTcpBridge.ets`）：
  `@ohos.sensor` 订阅，原始 50Hz 聚合为 20Hz 事件流；连接即订阅、断连即退订
  （无连接不耗电，hilog 留痕）；消息格式：

```json
{
    "source": "local",
    "type": "sensor",
    "sensor": "accel|gyro|orientation",
    "x": 0.1,
    "y": -0.2,
    "z": 0.98,
    "ts": 1763000000000
}
```

- `scratch3_tesslo_sensors` 扩展（积木实现落 Rust 核心）：hat（当平板被倾斜 /
  被晃动 / 翻转时）+ reporter（倾斜角前后 / 左右、旋转角、加速度峰值）；
  手势去抖参考 microbit gesture；reporter 读最新缓存按 VM 帧取数，不轮询。
- 前端扩展库入口 + zh-CN / en-US 词条 + 图标；传感器缺失 / 连接失败时积木灰化。
- 协议预留 `source: local|remote` 字段，供 P6 复用。

### AI 部分

- 第 0 步真机摸底，产出《AI 扩展现状表》：

| 扩展         | 预期                                 | 结论 |
| ------------ | ------------------------------------ | ---- |
| text2speech  | 云代理 / speechSynthesis，离线不可用 | 待测 |
| speech2text  | webkitSpeechRecognition，ArkWeb 无   | 待测 |
| faceSensing  | 浏览器端模型已随包，帧率待测         | 待测 |
| videoSensing | getUserMedia 本地分析，预期可用      | 待测 |

- AiServer 能力接口：`tts.synthesize`（Core Speech Kit `textToSpeech`，文本 +
  音色 → 音频）、`asr.start/event/stop`（`AsrController` 端侧识别，中文优势）。
- 扩展改造只换实现后端、积木形状不变（项目与官方互通不受影响）：text2speech
  走 AiServer 与音色映射；speech2text 用 AsrController 实现。
- faceSensing：帧率 ≥ 15fps 则保留，不达标换 Vision Kit / MindSpore Lite；关键点
  走 AiServer 通道；translate 一期仅标注「离线不可用」。
- 麦克风并发：ASR 与声音录制面板先到先得 + 明确提示，不死锁抢麦。
- 系统 Kit 自带模型不入包；自备模型放 rawfile 并记录体积。

## 任务拆解

传感器（先做，独立可交付）：

- [ ] 传感器服务骨架：端口登记、WS 服务、订阅与退订
- [ ] 20Hz 聚合与消息协议联调（Web 端临时页验证数据流）
- [ ] 传感器积木（Rust 核心注册 + 前端入口）：hat / reporter + 去抖 + 注册通路
- [ ] 前端扩展库入口 + 词条 + 图标 + 灰化提示
- [ ] 样例工程：倾斜走迷宫
- [ ] 真机验证：360° 读数单调连续；卸载扩展后订阅确已取消

AI（后接，依赖 P2 第 1 项）：

- [ ] Kit 对 API 26 支持矩阵核查（不支持的能力直接降级）
- [ ] AI 四扩展的积木与扩展库入口从零实现
- [ ] 现状摸底表（四扩展真机离线测试）
- [ ] AiServer 骨架：tts.synthesize / asr 会话接口
- [ ] text2speech 后端替换 + 音色映射
- [ ] speech2text 端侧实现
- [ ] 麦克风并发互斥策略
- [ ] faceSensing 帧率摸底与决策（保留 / 换端侧）
- [ ] 飞行模式全链路验证 + 延迟实测

## 验收标准

传感器：

- [ ] 倾斜迷宫全程零外设、零网络可玩
- [ ] reporter 读数平滑无跳变；无连接时不订阅（hilog 证据 + 耗电无感知差异）

AI：

- [ ] 飞行模式下角色朗读中文、语音识别驱动积木全功能可用
- [ ] TTS 首响 < 500ms、ASR 端到端 < 1.5s（真机中位数）
- [ ] 与声音录制面板同时使用不死锁、不抢麦

## 风险与备注

- **权限前置**：P2 第 1 项未完成前，AI 语音链路无法真机联调；先做传感器。
- **机型差异**：传感器种类 / 精度不同，连接时探测并逐项灰化。
- **Kit 支持矩阵**：先查再开工；结论不过关的能力降级排期。
- **桥形态二选一**：Tauri command 推送 vs 回环 WS；开工前按数据频率与阻塞特性定，
  避免高频率事件占满 IPC。
- **可选不承诺**：本机生成素材（文生图 / 音效），成熟后再评估。
