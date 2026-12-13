<div align="center">

# ChronoGeoLab

**一个面向时间地理学可视化、时空分析与基于移动性的暴露研究的开源工具箱。**

上传轨迹数据，在本地运行时空分析，并在交互式 3D 地图上探索结果——无需编写任何代码。

[![Documentation](https://img.shields.io/badge/docs-online-2563eb)](https://wyzdevin.github.io/ChronoGeoLab/)
[![License: MIT](https://img.shields.io/badge/license-MIT-eab308.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.0.1-16a34a)](https://github.com/WYZDevin/ChronoGeoLab/releases)
[![Built with deck.gl](https://img.shields.io/badge/built%20with-deck.gl-000000)](https://deck.gl/)

📖 [文档](https://wyzdevin.github.io/ChronoGeoLab/) · 🚀 [快速上手](https://wyzdevin.github.io/ChronoGeoLab/guide/getting-started.zh) · 🧭 [分析工具](https://wyzdevin.github.io/ChronoGeoLab/tools/)

[English](README.md) | 简体中文

<img src="docs/public/screenshots/3d-trajectory.png" alt="ChronoGeoLab 渲染的 3D 时空轨迹" width="90%">

</div>

---

## ChronoGeoLab 是什么？

ChronoGeoLab 将原始移动数据（**CSV** 或 **GeoJSON** 格式的 GPS 轨迹）转化为
可解读的时间地理学可视化。它专为研究人类移动性、活动空间和环境暴露的研究者、
学生和分析人员而构建：导入一条轨迹，选择一个工具，即可在交互式 3D 地图上
解读分析结果。

应用由本地 React 界面和 Python 分析服务组成。当前版本的所有分析工具都需要后端；
推荐的 Docker 方式可用一条命令同时启动两个服务。

在轨迹、时空核密度和时空立方体中选好 ID 列后，可保留 **All IDs** 查看全体，或选 **One ID** 分析一个人。原有多人地图、统计和报告均可继续使用。工具列表的 **Group analysis in Python** 提供[分组统计示例](app/front-end/public/examples/group_analysis.py)，下载后用 Python 3.10 及以上版本读取质量或暴露 CSV，无需安装其他包。批量计算可用 [Python 接口](docs/guide/python-mcp.md)。

## 功能特性

| 工具 | 展示内容 |
|------|---------|
| **3D 轨迹（3D Trajectory）** | 将个体路径绘制为 3D 带状图——地图平面表示空间，垂直轴表示时间。 |
| **时空棱柱（Space‑Time Prism）** | 两个带时间的锚点之间可达的路段、端点可停留秒数和路网切片的三维凸包。 |
| **时空核密度估计（STKDE）** | 通过时空核密度估计，同时揭示空间*和*时间维度上的活动热点。 |
| **时空立方体（Space‑Time Cube）** | 在三维时空网格中查看轨迹点数、累计人分钟和去重人数，或沿每个人的轨迹[测算动态环境暴露](docs/tools/space-time-cube.md#measure-dynamic-exposure)。 |

## 快速上手

运行 ChronoGeoLab 最快的方式是使用 Docker，它会同时启动地图界面和分析后端。

### 1. 安装 Docker Desktop

安装 [Docker Desktop](https://docs.docker.com/get-docker/)（已内置 Compose v2）。
这是运行本应用的唯一前置条件。

> **不熟悉命令行？** 完全不需要用到它。
> [快速上手指南](https://wyzdevin.github.io/ChronoGeoLab/guide/getting-started.zh)
> 会带你完全通过 **Docker Desktop 图形界面**（方案 A——无需终端）安装并运行
> ChronoGeoLab。按照指南操作后，直接跳到下方的
> [第 3 步](#3-运行你的第一个分析)。

### 2. 启动应用

在项目根目录下运行：

```bash
docker compose up --build
```

构建完成后，打开 **http://localhost:5173**。后端运行在
`http://localhost:8000`，并会自动完成连接。停止所有服务：

```bash
docker compose down
```

### 3. 运行你的第一个分析

1. **上传数据。** 点击 **Upload**，选择一个内置示例——
   [`demo-datasets/individual/example_1.csv`](demo-datasets/individual/example_1.csv)
   （一位真实用户一天的轨迹，约 800 个 GPS 点）。ChronoGeoLab 会自动识别
   经度、纬度、高程和时间列，无需手动映射字段。
2. **可视化路径。** 选择 **3D Trajectory** 并运行——这一天的路线会升起为
   一条可环绕、平移和缩放的 3D 带状轨迹。
3. **构建时空棱柱。** 选好两个带时间的锚点，选择出行方式，点击 **Start Building**。
   **Network + Hull** 将锚点吸附到道路上，并用三维凸包展示各时刻的可达路段。
   悬停在道路上可查看两端的时间窗，点击 **Export prism GeoJSON** 可导出计算结果。
4. **分享地图。** 点击地图右上角的 **Export HTML**。双击下载的文件，在左下角的 **Legend**（图例）中勾选要显示的图层。将鼠标移到轨迹、地点或道路上即可查看属性，也可以离线浏览完整数据表。
5. **导出高清图片。** 在工作台或导出的 HTML 地图中点击 **Export PNG**，选择长边 2048 或 4096 像素及是否包含图例。图片保留当前视角、可见图层、比例尺和底图署名，可直接插入报告或幻灯片。

<div align="center">
<img src="docs/public/getting-started/visualized-trajectory.png" alt="可视化后的 3D 轨迹" width="49%">
<img src="docs/public/getting-started/stp-result.png" alt="时空棱柱分析结果" width="49%">
</div>

📖 附带截图的完整分步教程：**[快速上手 →](https://wyzdevin.github.io/ChronoGeoLab/guide/getting-started.zh)**

## 使用你自己的数据

ChronoGeoLab 支持读取 **CSV** 和 **GeoJSON**。只有两个字段是必需的；其余字段
均为可选，但提供后可解锁更多工具：

| 字段 | 必需 | 说明 |
|------|:----:|------|
| **位置** | ✅ | `longitude` + `latitude` 列（CSV）或 GeoJSON `Point`。若存在 `altitude` 列则会被使用。 |
| **时间戳** | ✅ | Unix 秒数或 ISO 日期时间列。 |
| 用户 / 轨迹 ID | — | 区分多个用户或多条轨迹，避免它们被合并。 |
| 停留 / 地点标签 | — | 按活动对轨迹点分组（居家、工作、访问某地）。 |
| 环境数值 | — | 暴露测量值，例如噪声、污染或温度。 |

上传时列会被自动识别。完整格式说明见
[数据准备指南](https://wyzdevin.github.io/ChronoGeoLab/guide/data-format)，
更多示例数据（单人单日数据及一套 30 位用户的合成数据集）见
[`demo-datasets/`](demo-datasets/)。

### 隐私与网络访问

在标准本地配置中，分析数据只在浏览器和本地 Flask 服务之间传输。但应用仍会向
CARTO、Esri 或 Mapbox 请求底图瓦片；道路网络棱柱也可能向公共 OpenStreetMap
Overpass 服务查询所选区域。个人示例轨迹包含精确的真实坐标和时间戳，请将其视为
敏感数据，并在重新分发前确认已获得适当授权。

### AI 分析助手预览

点击顶部 **AI Assistant**，上传含时间戳的轨迹数据后，可用 **Path + stays** 试用轨迹和停留分析。要用自然语言规划分析，请在 **AI configuration** 中输入[个人 OpenRouter 密钥](https://openrouter.ai/settings/keys)，并选择支持工具调用的模型。网页版本把密钥保存在当前浏览器，桌面版保存在当前系统用户的应用数据目录。应用会记住密钥，点击 **Clear key** 可删除。每次确认提问后，密钥会经过面板显示的 GIS 后端转发给 OpenRouter。发送前可预览问题、字段代号和上一次确认的参数。请避免在问题中输入敏感信息。

可以直接用中文提问，例如“用步行模式生成时空棱柱，最短停留 2 分钟，分 7 个时间切片”。核对方案后点击 **Open Prism Explorer**，在地图上确认两个带时间的锚点，再点击 **Start Building**。棱柱可直接从地图选点，锚点坐标和时间只在 GIS 计算时提交给后端。轨迹和格网分析则在核对参数后点击 **Run analysis**。详见[配置、隐私与测试数据](docs/guide/assistant.md)。

### Python、Jupyter 与 MCP

在 Python 中调用 [`compute_pna`](docs/tools/space-time-prism.md#compute-the-potential-network-area-in-python) 可直接获取可达路段和端点时间窗。需要锚点和时间切片时，可调用 [`compute_stp`](docs/tools/space-time-prism.md#compute-a-prism-directly-in-python) 计算路网时空棱柱。[PNA 示例](python/examples/compute_pna.py) 和 [STP 示例](python/examples/compute_stp.py) 使用同一份本地路网，均可离线运行，无需启动服务。

通过 [Python、Jupyter 或本地 MCP](docs/guide/python-mcp.md) 调用轨迹与停留分析、时空核密度、时空立方体和时空棱柱。支持轨迹质量评估、动态暴露测算、批量比较和交互地图导出。可直接打开[示例 Notebook](python/examples/quickstart.ipynb) 使用合成数据试跑。直接调用 HTTP 接口的客户端也可使用 [OpenAPI](docs/reference/api.md#calling-analyses-from-ai-clients)。

## Windows 和 macOS 桌面 Beta

[下载 v1.1.0-beta.1](https://github.com/WYZDevin/ChronoGeoLab/releases/tag/v1.1.0-beta.1)。Windows x64 可选择安装程序或便携 ZIP，macOS 15 及以上按 Apple 芯片或 Intel 选择 DMG。
程序内置分析服务，Windows 需安装 WebView2。Windows 包无发布者签名，Mac 应用未经 Apple 公证。详见[安装与打包指南](desktop/README.md)。

## 本地运行（开发模式）

需要 **Node.js**（版本固定在 `package.json` 中）、**Python ≥ 3.12** 以及
[**uv**](https://docs.astral.sh/uv/getting-started/installation/)。

**前端**

```bash
cd app/front-end
cp ../../.env.example .env     # 可选：设置 VITE_MAPBOX_API_KEY 以启用卫星底图
npm install
npm run dev                    # Vite 开发服务器 → http://localhost:5173
```

**后端**（当前版本运行分析所必需）

```bash
cd app/back-end
uv sync                                # 安装依赖
uv run flask --app app run -p 8000     # 启动 Flask → http://localhost:8000
uv run pytest tests/                   # 运行测试套件
```

前端通过 `/api/v1/health` 检测后端。没有后端时仍可浏览界面，
但分析工具会保持禁用状态，直到 API 可用。

<details>
<summary><b>架构与技术栈</b></summary>

```mermaid
flowchart TD
    subgraph Frontend ["前端（React + deck.gl）"]
        CSV["CSV / GeoJSON 上传"] --> Resolver["ExecutionResolver"]
        Resolver --> API["backendApiService（HTTP）"]
        API --> Norm["backend-normalizer"] --> Results
        Results --> DeckMap["deck.gl + maplibre 地图"]
    end
    subgraph Backend ["后端（Flask API）"]
        Flask["/api/v1/tools/:id/execute"] --> Tool["tool.execute()（geopandas + shapely）"]
        Tool --> GeoJSON["GeoJSON + runMeta"]
    end
    API -->|POST| Flask
    GeoJSON -->|JSON| Norm
```

| 层级 | 技术 |
|------|------|
| 界面 | React 18 + TypeScript、Vite 6、Tailwind CSS 4、Radix UI / shadcn/ui |
| 地图 | deck.gl 9、react‑map‑gl 7、maplibre‑gl 4 |
| 状态管理 | Redux Toolkit |
| 地理空间计算（浏览器备用实现，当前禁用） | Turf.js 7 |
| 后端 | Flask 3、geopandas 1.x、Shapely 2、SciPy |
| 工具链（Python） | uv |

完整细节：[架构参考](https://wyzdevin.github.io/ChronoGeoLab/reference/architecture)
· [API 参考](https://wyzdevin.github.io/ChronoGeoLab/reference/api)
· [部署](https://wyzdevin.github.io/ChronoGeoLab/reference/deployment)。
发布到 Docker Hub 的说明见 [DEPLOY.md](DEPLOY.md)。

</details>

## 文档

完整文档站点位于 **[wyzdevin.github.io/ChronoGeoLab](https://wyzdevin.github.io/ChronoGeoLab/)**（源文件在 [`docs/`](docs/) 目录）：

- [快速上手](https://wyzdevin.github.io/ChronoGeoLab/guide/getting-started.zh) —— 安装并运行你的第一个分析
- [数据准备](https://wyzdevin.github.io/ChronoGeoLab/guide/data-format) —— 支持的格式与字段
- [分析工具](https://wyzdevin.github.io/ChronoGeoLab/tools/) —— 每个工具的参数及其背后的算法
- [架构](https://wyzdevin.github.io/ChronoGeoLab/reference/architecture) 与 [API](https://wyzdevin.github.io/ChronoGeoLab/reference/api) —— 面向开发者
- [参与贡献](https://wyzdevin.github.io/ChronoGeoLab/contributing/) —— 如何贡献代码（无论是否借助 AI 智能体）

## 参与贡献

欢迎任何形式的贡献——无论来自人类还是 AI 编程智能体。请先阅读
[`CONTRIBUTING.md`](CONTRIBUTING.md)，了解环境搭建、验证方法和 PR 要求。

### 使用 AI 参与贡献

ChronoGeoLab 遵循 [AGENTS.md](https://agents.md) 标准，因此大多数编程智能体
会自动读取项目规则：

- **Codex、Cursor、Copilot coding agent、Jules 及大多数其他智能体**会自行读取
  [`AGENTS.md`](AGENTS.md) 以及位于
  [`app/front-end/`](app/front-end/AGENTS.md) 和
  [`app/back-end/`](app/back-end/AGENTS.md) 的嵌套指南——无需任何配置。
- **Claude Code** 读取 `CLAUDE.md`，它会导入 `AGENTS.md`。
- **其他任何智能体**——请以这句话开始会话：
  *"Read `AGENTS.md` and the nested `AGENTS.md` files before making changes."*

每个 `AGENTS.md` 都是一份目录：硬性规则在前，随后是智能体所需的全部资料指引——
包括[添加或更新分析工具](https://wyzdevin.github.io/ChronoGeoLab/contributing/adding-a-tool)的分步操作手册。

你需要对智能体产出的内容负责：审查 diff、运行验证检查，并如实填写 PR 模板。

## 引用

如果你在研究、教学、出版物、演讲或衍生软件中使用了 ChronoGeoLab，
请引用它（另见 [`CITATION.cff`](CITATION.cff)）：

```bibtex
@software{wu_wang_2026_chronogeolab,
  author  = {Wu, Devin Yongzhao and Wang, Jue},
  title   = {ChronoGeoLab: An open toolkit for time-geographic visualization,
             space-time analysis, and mobility-based exposure research},
  version = {1.0.1},
  year    = {2026},
  note    = {Computer software},
  url     = {https://github.com/WYZDevin/ChronoGeoLab/}
}
```

## 致谢与许可证

由 **[GISPark Lab](https://juewang.space/#GISPARKLAB)** 开发——Devin Yongzhao Wu 和 Jue Wang。

基于 [MIT 许可证](LICENSE)发布。Copyright © 2026 Devin Yongzhao Wu and Jue Wang.
