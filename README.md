# Kagura Studio

一个**离线可用、完全开源**的安卓音乐制作 App（类 GarageBand 工作流）。单文件 HTML + Web Audio 引擎，套一层原生 WebView 壳打包成 APK；不需要 Gradle、不需要 Android Studio、不需要联网。

**📖 详细图文教程（含 6 个可跟做的示例）见 [docs/使用说明.md](docs/使用说明.md)**；示例工程文件在 [examples/](examples/)，通过 App 菜单「导出 / 导入工程」粘贴导入。

**✨ v3.0 新增智能打磨与全过程追溯**：一键六维质检、自动修正粗糙处、版本快照与中间音频回放；[改进范围 / 核心功能 / 验收标准 / 实测数据](docs/v3.0-音质打磨与制作追溯.md)。

**🧭 v3.1 新增首次使用分步引导**：7 步实操带你从空白工程做出第一首歌并导出 WAV，目标高亮、真实操作检测、一键灵感、随时跳过与重开。

## 功能

- **15 种离线乐器**：加性非谐原声钢琴、FM 电钢 Rhodes、Karplus-Strong 原声/电吉他与原声贝斯、弦乐合奏（JS DSP 实时生成采样缓冲）；风琴、合成贝斯、铺底、拨弦、主音、钟琴；808 与原声两套 12 件鼓组；**人声采样**（录音自动截段 + 基音检测，键盘弹奏变调）。

## 界面预览

| 多轨编排 | 钢琴卷帘 |
|---|---|
| ![编排](docs/images/02-tracks.png) | ![卷帘](docs/images/03-roll.png) |

| Live Loops 与智能鼓机 | 混音台与效果器 |
|---|---|
| ![现场](docs/images/06-live.png) | ![混音](docs/images/07-mix.png) |

| 人声采样（v2.2） | 时间线剪辑（v2.2） |
|---|---|
| ![采样](docs/images/13-sampler.png) | ![时间线](docs/images/14-timeline.png) |

| 全半音和弦模式（v2.3） | 卷帘和弦叠加（v2.3） |
|---|---|
| ![和弦](docs/images/15-chord.png) | ![卷帘和弦](docs/images/16-chord-roll.png) |

| 智能打磨 · 初稿 87 分（v3.0） | 智能打磨 · 成品 96 分（v3.0） |
|---|---|
| ![打磨前](docs/images/17-studio.png) | ![打磨后](docs/images/18-polished.png) |

| 首次使用入口（v3.1） | 7 步实操引导（v3.1） |
|---|---|
| ![入口](docs/images/01-welcome.png) | ![引导](docs/images/19-onboard.png) |

- **多轨编排**：4 小节 × 16 分音符步进网格，静音 / 独奏 / 轨序调整 / 音量，撤销重做；音高条 −/+ 切八度覆盖 C1–B6 全部 12 半音，开「和弦」可叠多声部和弦。
- **钢琴卷帘**：点空格加音符、拖动改位置与音高（拖到已有音符格自动交换，不丢音符）、拖右缘改时值、和弦叠加与单音删除、力度编辑、量化、复制/清空小节。
- **滑动连奏**：键盘与鼓垫支持按住滑动连续触发（刮奏 / 连敲）。
- **时间线剪辑（PR 式）**：轨道泳道显示音频波形块与乐句块，点标尺定位分割点，拖动移动、边缘修剪、分割、复制、删除，撤销/重做实时重绘。
- **每轨效果链**：高通 + 低/中/高 EQ、压缩、失真、延迟、混响，带旁通开关；鼓/贝斯/和声/主音分组总线、sidechain 闪避、母带三段 EQ + 胶水压缩 + 限幅 + 软削波 + 实时频谱；离线两遍自动归一化保证试听与成品响度一致。
- **智能打磨与制作追溯（v3.0）**：六维音质评分（混音/音色/层次/节奏/和声/旋律）、实时失衡告警、一键迭代修复调外音与和声碰撞、频段倾斜、声像与段落起伏；全程录制操作日志、版本快照与中间音频，支持逐版试听、顺序回放、A/B 对比、回滚与制作报告导出。
- **Live Loops 与智能鼓机**：16 格现场循环按小节对齐叠加，可一键固化为普通轨道；6 种风格按密度生成鼓轨；12 个内置循环乐段。
- **录音与导出**：麦克风录音写入时间线（多 clip 可叠加修剪）；工程可导出/导入 JSON 文本（见 `examples/`）；OfflineAudioContext 离线渲染立体声 WAV，安卓端自动存到 `Music/Kagura Studio`。
- **设置与引导**：跟随系统 / 固定竖屏 / 固定横屏（横屏双列布局）；4 套工程模板；**首次使用 7 步实操引导**（建工程 → 鼓点 → 低音 → 卷帘旋律 → 试听 → 质检打磨 → 导出 WAV，带目标高亮、真实操作检测、一键灵感与跳过重开）与内置帮助；自动本地保存并兼容 v1 工程迁移。

## 目录结构

```
kagura-studio/
├── src/
│   ├── template.html         # 界面骨架与样式
│   ├── app.js                # 音频引擎、采样合成、分组总线、卷帘、Live Loops、交互
│   ├── onboarding.js         # 首次使用 7 步实操引导与高亮/进度/完成检测
│   ├── quality.js            # 六维质检、自主打磨、制作日志与版本回放
│   └── build.js              # 四段式构建：注入数据生成单文件 index.html
├── app/src/main/
│   ├── AndroidManifest.xml
│   ├── java/com/kagura/studio/MainActivity.java   # WebView + 原生桥接
│   ├── res/                  # 图标、主题、字符串
│   └── assets/index.html     # 构建产物（可直接粘进 WebView）
├── scripts/
│   ├── gen_icons.py          # 生成 minSdk 21 PNG 回退图标
│   ├── verify.cjs            # Edge 无头浏览器全量交互验证
│   ├── probe.cjs             # 8 项边界修复复现校验
│   ├── compose.cjs           # 真实创作《Rainy Neon》并做音频指标分析
│   ├── quality.cjs           # 质检 / 打磨 / 录制 / 回放 / 回滚 / 实时守护验收
│   ├── onboarding.cjs        # 首次使用 7 步引导全流程与跳过/重开验收
│   └── diag.cjs / diag-v3.cjs# 逐轨电平 / 实时播放与 FFT 诊断
└── build-native.sh           # 无 Gradle 七步 APK 构建脚本
```

## 构建

### 1. 生成单文件 HTML

```bash
node src/build.js
```

产物同时写入 `app/src/main/assets/index.html` 和 `output/KaguraStudio.html`。直接用浏览器打开后者即可试用全部功能。

### 2. 准备工具链（不随仓库提交大体积 jar）

在 `toolchain/` 下放四个文件：

| 文件 | 来源 |
|---|---|
| `aapt2-8.13.2-14304508-windows.jar` | `com.google.android.tools:aapt2:8.13.2-14304508` |
| `android-all.jar` | `org.robolectric:android-all:14-robolectric-10818077` |
| `r8-8.13.25.jar` | `com.android.tools:r8:8.13.25` |
| `apksig-8.7.3.jar` | `com.android.tools.build:apksig:8.7.3` |

需要 JDK 17+、Python 3（生成回退图标需 Pillow）、Node.js 18+。

### 3. 打包签名 APK

```bash
python scripts/gen_icons.py
bash build-native.sh
```

脚本会依次执行：解压 aapt2 → 编译资源 → aapt2 link（写入 versionCode/versionName）→ javac → d8 → 打包 dex + assets → apksig 签名。首次运行会在 `signing/` 生成 keystore，请自行保管，**切勿提交到仓库**。

## 验证

```bash
node scripts/verify.cjs    # 13 组全功能回归
node scripts/probe.cjs     # 8 项边界修复复现校验
node scripts/compose.cjs   # 真实创作《Rainy Neon》+ 导出 WAV/工程 + 音频质量分析
node scripts/diag-v3.cjs   # 实时播放、运行异常与 FFT 频段口径
node scripts/quality.cjs   # 质检、一键打磨、过程录制、回放、回滚与实时守护
node scripts/onboarding.cjs # 首次使用 7 步引导全流程、跳过与重开
```

使用 Edge 无头浏览器以 `file://` 在 390×844 手机视口走通欢迎引导、播放、编排、卷帘、乐器、滑奏、采样变调、时间线、Live Loops、混音、打磨与过程追溯、设置/模板/帮助、工程导入导出与 WAV 导出，断言 0 个未捕获 JS 异常。可通过 `EDGE_PATH` 指定本机浏览器路径。

## 技术说明

- 所有音色由 Web Audio 与 JavaScript DSP 在本地合成，不含任何第三方商业采样，可自由分发。
- 工程数据存于 WebView 的 localStorage，不联网、不上传、不跨设备同步。
- 安卓原生桥 `NativeAudio` 提供：麦克风录音（`MediaRecorder`）、录音数据回传、WAV 保存到 Music 目录、屏幕方向锁定；`AndroidManifest.xml` 已声明 `RECORD_AUDIO`，运行时动态申请。
- 这不是 GarageBand 的逐功能复刻：Alchemy、智能弦乐、Amp Designer、AUv3 插件与苹果商用采样库不在本项目范围内。

## 许可

[MIT](LICENSE) — 可自由使用、修改、分发，保留版权声明即可。
