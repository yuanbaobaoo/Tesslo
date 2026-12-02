# 发布（Release）签名详解

本文解释 Tesslo 上架签名的完整原理与流程：签名材料各自是什么、构建时发生什么、
密码存在哪、出问题怎么排查。操作层面的速查见 [构建与打包](build.md) 的「常用命令」一节。

## 为什么应用必须签名

HarmonyOS 不允许安装未签名应用，商店（AGC）也只接受**发布签名**的 App 包。签名同时解决三件事：

| 问题                 | 靠什么解决                                                |
| -------------------- | --------------------------------------------------------- |
| 你是谁（发布者身份） | 私钥签名 + 华为签发的证书证明"这把私钥属于你"             |
| 包有没有被改         | 签名覆盖包内容，改动后签名失效                            |
| 谁允许你发布这个应用 | 华为签发的发布 Profile（授权文件，绑定证书与 bundleName） |

签名工具是 CLT 自带的 `hap-sign-tool.jar`（Java 实现），由 hvigor 在构建时自动调用，
用户不需要直接接触它。

## 签名材料的七个角色

申请/配置签名时会出现这些概念，一一对应关系如下：

| 材料         | 文件/字段           | 是什么                                                     | 备注                                                                                                                   |
| ------------ | ------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 密钥对       | ——                  | EC P-256 公私钥对，发布者身份的根本                        | 私钥绝不离开密钥库                                                                                                     |
| 密钥库       | `storeFile`（.p12） | PKCS#12 容器，装着私钥（可装多把）                         | **最高机密**，泄露=别人能冒充你签名                                                                                    |
| 密钥库密码   | `storePassword`     | 打开 p12 文件的密码                                        | 必须填 **DevEco 密文格式**（`pnpm ohos:sign:encrypt` 生成，明文不可用）；keyPassword 与其相同                          |
| 密钥别名     | `keyAlias`          | 指明用库里哪把私钥                                         | 即 `pnpm ohos:sign:keygen` 的证书名称；也可用 `keytool -list` 查询                                                     |
| 证书签名请求 | `.csr`              | 申请证书时上传给 AGC 的中间产物                            | 公开信息；**构建不用它**，只是申请流程的"门票"                                                                         |
| 发布证书     | `certpath`（.cer）  | 与私钥配对的公钥证书，华为 CBG 签发                        | 公开材料；内容是三级链：Huawei CBG Root CA G2 → Developer Relations CA G2 → 你的证书                                   |
| 发布 Profile | `profile`（.p7b）   | 华为签名的授权文件，声明"某证书可发布某 bundleName 的应用" | 内容含 developer-id、bundle-name、app-identifier、内嵌发布证书、APL；**签名时嵌入包内**，有效期受华为控制（证书 3 年） |
| 签名算法     | `signAlg`           | `SHA256withECDSA`，与 EC P-256 密钥配套                    | 固定值                                                                                                                 |

签名时的取用关系：

```
storeFile + storePassword        打开密钥库
keyAlias + keyPassword           取出私钥
私钥 + signAlg                   对包内容签名
certpath                         证书随签名一并校验/关联
profile                          嵌入包内（授权凭证）
```

验证链（设备安装 / AGC 收包时）：包内签名 → 用证书公钥验签 → 证书链上溯到华为根 CA
→ 证书与 Profile 内嵌证书一致 → Profile 的 bundle-name 与应用一致。任何一环不符都会被拒。

## 叶子证书（-leaf.cer）是什么

`hap-sign-tool` 的 `certpath` 只接受**单证书文件**，且解析时取文件里的第一张证书。
AGC 直接下载的 `.cer` 天然只含一张证书，直接可用；但手工拼接/某些导出方式得到的
`.cer` 是整条证书链、且华为根 CA 排在最前面——直接用会取到根 CA，报"证书与密钥不匹配"。

AGC 直接下载的 `.cer` 若只含一张证书，`certpath` 直接填它；若是证书链，把其中
**你的证书**（非 CA 那张）单独存成一个文件（如 `<名称>-leaf.cer`），`certpath`
填这个单证书文件。

关于 `-leaf.cer` 的定性：

- **派生缓存，不是临时文件，构建完不删**。它被 `build-profile.json5` 的签名
  配置引用着，删了也无害（重跑上面的命令即可重建），但没有必要；
- **不含任何密钥**，只是公开证书的副本，无保密需求；
- 生成一次长期复用；AGC 换发新证书后重跑该命令覆盖刷新即可。

## 两套签名配置：dev（调试）与 release（上架）

`apps/ohos/build-profile.json5`（本机文件，不入 git）里并存两组在用的 signingConfig：

|        | `dev`                                                                 | `release`                           |
| ------ | --------------------------------------------------------------------- | ----------------------------------- |
| 用途   | 真机开发调试（dev 身份，与正式版共存）                                | 商店上架                            |
| 包名   | `io.github.yuanbaobaoo.tesslo.dev`                                    | `io.github.yuanbaobaoo.tesslo`      |
| 材料   | DevEco / devecocli 生成的调试证书与 Profile（华为账号登录，绑定设备） | AGC 申请的发布三件套（`.env` 提供） |
| 谁在用 | `pnpm ohos:build --app.product dev`（`ohos:run` 自动走此链路）        | `pnpm ohos:release`                 |
| 产出   | debug 模式 signed HAP                                                 | release 模式 signed App             |

hvigor 的签名选择挂在 **product**（`products[].signingConfig` 引用名字）而不是
buildMode 上——`buildModeSet` 只管编译行为（混淆、调试信息），签名是另一条正交的
轴；且签名组没有"切换签名"的命令行参数，只能随 product 声明，所以选择证书的
参数就是 product 名（新增一组证书 = 在 `build-profile.json5` 加一个
signingConfig 和一个引用它的 product）。因此按 product 分开：
`dev`（调试签名，dev 构建链路使用）与 `release`（上架签名，
`pnpm ohos:release --app.product <名称>` 以 `-p product=<名称>` 选择，默认
release）；`default` product 只出未签名包，不挂任何签名组。构建全程不改写
build-profile.json5；
模板 `apps/ohos/build-profile.template.json5`（入库）声明三个 product，本机的
`apps/ohos/build-profile.json5`（不入 git）按模板配置。

调试签名只给 dev 身份用，是因为自动签名每次生成都会删除并重建账号共用的
`auto_debug` 调试证书，两个包名各用一套自动签名材料会互相顶掉。dev 签名的生成
条件与重签方式：`pnpm ohos:sign --app.product dev`（缺失/失效或 `--resign` 时调
`devecocli signature generate --product dev`；devecocli 只读 app.json5 的
原始包名，期间临时换名并还原），见[构建与打包](build.md)的「常用命令」一节。

## 端到端流程

### 首次从零开始

```text
① pnpm ohos:sign:keygen 生成本地材料
     交互式输入：证书名称（文件名、密钥别名与证书 CN——CN 只是本地自签证书
     的占位主题，AGC 签发时会按账号重新生成，与应用包名无关）、密码
     （不回显，输两遍）
     产物：当前目录 .certs/<名称>.p12（0600）与 <名称>.csr（申请证书用的
     中间产物，构建不用）；.certs/ 含私钥，已入 .gitignore
     同名重跑需 --force 并确认（会作废用旧密钥签发的证书）

② AGC 签发（发布证书/Profile 只能由 AGC 签发；DevEco / devecocli 的 signature
   generate 仅覆盖调试签名，日常开发用它即可）
     「证书管理」上传 CSR → 申请【发布证书】→ 下载 .cer
     「Profile 管理」申请【发布】Profile（选该证书 + 本应用）→ 下载 .p7b

③ 手工维护 build-profile.json5（本机文件，不入 git；入库模板
   `apps/ohos/build-profile.template.json5` 已内置三个 product：default 不挂
   签名、release 挂 release 组、dev 挂 dev 组）
     signingConfigs 加 release 条目：certpath / storeFile / profile 填三个材料
     路径（certpath 必须是单证书文件，证书链需自行拆出叶子，见下节）；keyAlias
     即第①步的证书名称；keyPassword / storePassword 填密码密文（hvigor 只认
     DevEco 密文格式，`pnpm ohos:sign:encrypt` 生成——第①步 keygen 也会直接
     输出——两处同一串）；给 release product 加 signingConfig: 'release' 一行
     换材料、换密码：直接编辑这个文件

④ 打包上架产物：`pnpm ohos:release`（默认 release product；签名 HAP +
   assembleApp 的 .app）

⑤ AGC 网站 → 我的项目 → 版本管理 → 上传软件包（.app）
```

### 日常构建

`pnpm ohos:build --app.product <名称> [--release]`：ohrs 编译后按 product 用 hvigor
打包（`hvigorw assembleHap -p product=<p> -p buildMode=<...>`，buildMode 由
`--release` 决定，默认 debug），签名由本机 `apps/ohos/build-profile.json5` 的
product 配置决定——脚本本身不调用签名逻辑。换材料、换密码直接编辑该文件；
`pnpm ohos:sign --app.product <名称>`（dev 以外的 product）只校验配置。

### 命令矩阵

| 命令                                                            | 产物与用途                                                                                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm ohos:build --app.product dev`（或任意挂签名组的 product） | `apps/ohos/entry/build/<product>/outputs/<target>/*-signed.hap`；签名随本机 `build-profile.json5` 的 product                          |
| `pnpm ohos:release [--app.product <名称>]`                      | 签名 HAP + `apps/ohos/build/outputs/<product>/` 下的 `*-signed.app`（hvigor `assembleApp`；release 默认为 `ohos-release-signed.app`） |

`.app` 不是"另一种应用"，而是上架容器：assembleApp 以 release 配置**从头构建**签名
HAP 后连同 `pack.info` 打包成 `.app`。所以 release HAP 就在 `.app` 里，不单独产出。

## 构建内部步骤（`pnpm ohos:build`）

```text
壳工程方案（scripts/ohos-build.ts 薄封装，不经过 Tauri CLI）
├─ pnpm build:ui：wasm/素材同步 + Vite 构建（Rust 壳编译期内嵌 apps/ui/dist）
├─ ohrs build --arch arm64 [--release] --dist target/ohrs-dist --
│    --features custom-protocol：Rust 壳编成 .so，
│    拷进 apps/ohos/entry/libs/arm64-v8a/（只拷 .so）
│    dev 身份经 TAURI_CONFIG 合并 apps/tauri.dev.conf.json（编译期内嵌）
└─ ohpm install + hvigorw assembleHap -p product=<p> -p buildMode=<...>：
     签名随 build-profile.json5 的 product 声明；hvigor 内部调 hap-sign-tool：
     p12 私钥签名 + 证书 + Profile 嵌入；密码/路径/材料配对错误会在此阶段暴露
```

上架 `.app` 由 `pnpm ohos:release --app.product <名称>` 在签名 HAP 之后执行
`hvigorw assembleApp --mode project -p product=<名称> -p buildMode=release`。

## 安全模型：密码与私钥放在哪

| 东西                          | 位置                    | 保护                                                                                                                           |
| ----------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 私钥                          | `.env` 指向的 `.p12` 内 | 建议 0600 权限；**p12 + 密码 = 你的发布身份**                                                                                  |
| 密码（keygen 输入）           | 只在终端                | 不回显、不进 shell 历史、不上命令行参数（keytool 走 0600 临时文件）                                                            |
| 密码（落盘）                  | `build-profile.json5`   | 以 DevEco 密文格式填入（本机 material 密钥加密，与 DevEco Studio 同一套，hvigor 只认此格式）；文件建议 chmod 600，已 gitignore |
| CSR / .cer / -leaf.cer / .p7b | `.env` 指向的路径       | 全部是公开材料，无保密需求                                                                                                     |

红线：**不要提交 p12 与 build-profile.json5，不要把 p12+密码发给任何人**。
泄露后唯一补救是上 AGC 吊销证书，重新生成密钥对并重新申请证书/Profile。

## 常见问题排查

| 现象                                       | 原因                                             | 处理                                                                                                   |
| ------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `product 'release' 未在 … products 里声明` | 缺上架 product 声明                              | 按本文档端到端流程第③步：products 加条目 + applyToProducts 加名字                                      |
| hvigor 报 00303116（password length < 32） | 密码字段填了明文                                 | build-profile 只认 DevEco 密文格式；`pnpm ohos:sign:encrypt` 生成后替换 keyPassword/storePassword 两处 |
| hvigor 签名阶段报密码/密钥库错误           | build-profile.json5 里的密码与 p12 不符          | 核对 release 配置里两处密码字段                                                                        |
| hvigor 报证书与密钥不匹配                  | p12 与 certpath 不是一对，或 certpath 用了证书链 | 确认三件套同属一次申请；certpath 用单证书（叶子）文件                                                  |
| 签名/上传时报 Profile 与应用不匹配         | 拿错了 Profile（别的应用/调试型）                | 去 AGC 重新申请本应用的**发布** Profile 并更新 profile 路径                                            |
| 上传 AGC 被拒：证书/Profile 类型不对       | 用调试材料签了包                                 | 确认走的是 `pnpm ohos:release`（release 签名链路），HAP 调试包不能上传                                 |
| 证书/Profile 过期                          | 发布证书 3 年，Profile 有独立有效期              | AGC 重新申请（证书未换则密钥库不动），并更新 certpath/profile 路径                                     |
| 想换 p12 密码                              | ——                                               | 重新 keygen（`--force`）+ 重申证书/Profile，或直接改 build-profile.json5 里两处密码字段                |

## 真机验证上架包

上架前想验证"商店将收到的确切内容"，从 `.app` 解出 HAP 安装（即包内 release HAP）：

```sh
cd apps/ohos/build/outputs/release
unzip -o ohos-release-signed.app -d app-extract
find app-extract -name '*-signed.hap'     # 包内的 release 签名 HAP
hdc install app-extract/<解出的 HAP 路径>
```
