# 快速上手

[English](./getting-started.md) | 简体中文

本指南将带你从一台全新的电脑开始，完成第一次时空分析。最简单的方式是使用
**Docker Desktop**，它会为你运行前端和后端——无需安装 Python、Node.js
或任何 GIS 软件。

## 第 1 步——安装 Docker Desktop

1. 从 <https://www.docker.com/products/docker-desktop/> 下载
   **Docker Desktop**（Windows、Mac 或 Linux）并安装。
2. 打开 Docker Desktop，等待其显示 **"Docker Desktop is running"**。

::: warning 保持 Docker 处于运行状态
每次启动应用时，Docker Desktop 都必须处于运行状态。如果它已关闭，
第 2 步中的命令会报 "cannot connect" 错误。
:::

## 第 2 步——启动应用

应用以两个现成的 Docker 镜像发布。两种方式任选其一；它们启动的是同一套
前端和后端。

### 方案 A——在 Docker Desktop 中操作（无需终端）

1. 在 Docker Desktop 顶部的**搜索栏**中搜索
   **`yongzwu/chronogeolab-backend`**，点击 **Pull**。
2. 再搜索 **`yongzwu/chronogeolab-frontend`**，同样点击 **Pull**。
3. 在 **Images** 标签页中，点击 **chronogeolab-backend** 旁边的 **Run**（▶）。
   在 **Optional settings** 中设置：
   - **Container name:** `cgl-backend`
   - **Host port:** `8000`
4. 对 **chronogeolab-frontend** 执行同样的操作，设置为：
   - **Container name:** `cgl-frontend`
   - **Host port:** `5173`

现在两个容器都会在 **Containers** 标签页中显示为 **Running**，之后你可以
在该页面启动或停止它们。

### 方案 B——两条命令

::: details 如何打开终端？
- **Windows：** 点击**开始**，输入 `powershell`，按回车。
- **Mac：** 按 **Cmd + Space**，输入 `Terminal`，按回车。
- **Linux：** 打开你的**终端**应用。

这些命令在任何目录下都能运行。
:::

依次运行以下命令：

```bash
docker run -d --name cgl-backend -p 8000:8000 yongzwu/chronogeolab-backend:latest
docker run -d --name cgl-frontend -p 5173:80 yongzwu/chronogeolab-frontend:latest
```

每条命令执行成功后会打印一个容器 ID。

::: tip 首次启动较慢
首次启动需要下载镜像，可能耗时几分钟。如果看到
**"name is already in use"**，说明容器已经存在——请改为在
**Containers** 标签页中启动它。如果要安装新版本，请按下面的更新步骤操作，
不要只重启旧容器。
:::

### 更新已有安装

即使 `latest` 镜像已经更新，Docker 也不会自动替换现有容器。在 Docker Desktop
中停止并删除 `cgl-backend` 和 `cgl-frontend`，重新拉取两个镜像，再用相同端口
重复方案 A。容器本身不保存状态，删除容器不会删除你上传的数据集或项目文件。

也可以在终端中拉取镜像并重建两个容器：

```bash
docker pull yongzwu/chronogeolab-backend:latest
docker pull yongzwu/chronogeolab-frontend:latest
docker rm -f cgl-backend cgl-frontend
docker run -d --name cgl-backend -p 8000:8000 yongzwu/chronogeolab-backend:latest
docker run -d --name cgl-frontend -p 5173:80 yongzwu/chronogeolab-frontend:latest
```

## 第 3 步——打开应用

访问 <http://localhost:5173>，在地图右侧找到 **Select Analysis Tool**（选择分析工具）面板。

没有数据文件也可以试用。在空工作区里点击 **Try a sample trip**，再点 **Run Analysis**，就能看到一段模拟的 30 分钟步行轨迹。高度代表时间，停下时轨迹会垂直上升。点 **New Analysis** 可回到工具列表。

![空工作区中的示例行程入口](/getting-started/initial-page.png)

## 第 4 步——运行你的第一个时空分析

接下来，使用项目提供的 CSV 文件绘制一条三维 GPS 轨迹，再基于它构建时空棱柱（Space-Time Prism）。

### 将轨迹可视化为 3D

1. **加载轨迹。** 下载
   <a href="/ChronoGeoLab/example_1.csv" download="example_1.csv">example_1.csv</a>
   ——一位用户一天的 GPS 轨迹（约 800 个点，一次 家 → 活动 → 家 的出行）。
   打开 **Data** 面板，选择 **Upload → CSV File** 并上传该文件。在
   **Map Coordinate Columns**（坐标列映射）步骤中，**longitude**、
   **latitude** 和 **altitude** 列会被自动识别；确认后完成即可。

   ![上传数据](/getting-started/data-source.png)
   ![映射坐标列](/getting-started/map-columns.png)

   内置的个人示例包含精确的真实坐标和时间戳。请将其视为敏感数据；
   在重新分发或展示可识别地点之前，请确认已获得适当授权。

2. **选择工具。** 在 **Select Analysis Tool**（选择分析工具）界面中，
   选择 **3D Trajectory**。

   ![选择 3D Trajectory 工具](/getting-started/select-tool.png)

3. **检查日期时间列。** 在 **Input data** 中选择刚才上传的文件。应用会自动识别本示例中的 `dataTime` 列，
   保持默认即可。该字段定义了垂直方向的时间轴。使用自己的数据时，
   请选择存储时间戳的那一列。首次运行可以保留 **Optional settings** 中的默认值。

   ![检查日期时间列](/getting-started/tool-setting.png)

4. **运行并探索。** 点击 **Run Analysis**，然后**按住鼠标右键拖拽**旋转地图，
   直到垂直时间轴进入视野。将鼠标悬停在任意点上即可查看该点的数值。

   ![可视化后的轨迹](/getting-started/visualized-trajectory.png)

### 构建时空棱柱

1. **设置锚点。** 在地图上点击家的位置放置**起始锚点**，再点击其中一个
   停留点放置**结束锚点**。棱柱将展示此人在这两个点之间可能到达的时空范围。
   选点后，地图会立即显示红色 **A** 和蓝色 **B**。在对应行点击
   **Clear**，再点地图即可重选该锚点。

   ![选择家的位置作为起始锚点](/getting-started/select-home-anchor.png)
   ![选择一个活动停留点作为结束锚点](/getting-started/select-end-anchor.png)

2. **配置参数。** 点击 **Build Space-Time Prism** 打开右侧面板。默认的 **Classic**
   允许按给定的速度上限向任意方向移动。**Network-based** 沿有方向和通行限制的
   道路计算可达范围。**Network + Hull** 沿用相同的路网规则，将锚点吸附到
   可通行道路上，不扣接入时间。展开 **Road network and speed** 可上传路网或调整速度。
   切换模式会保留两个锚点，方便用同一段时间比较结果。

   ![使用自定义路网的棱柱出行设置](/getting-started/prism-travel-settings.png)

3. **生成棱柱。** 点击 **Start Building**。Classic 显示两个时间锥的交集和地面上的
   椭圆投影。Network-based 显示每段可达道路的最早到达和最晚离开时间。
   Network + Hull 用半透明凸包连接各时刻的路网切片。取消勾选 **3D convex hull**
   即可查看内部路段。凸包可能覆盖不可达的街区，导出结果只记录道路、切片和锚点等
   分析数据。Original 还会显示潜在停留时间热力图。

   驾车和公交模式下，**Road detail** 会同步调整地面、三维道路和切片播放。
   **Automatic** 在路网密集时自动隐藏支路，**Main roads** 进一步精简，
   **All roads (slower)** 恢复完整道路。切换时无需重新计算，凸包、统计和导出
   始终使用完整可达路网。

   ![时空棱柱结果](/getting-started/stp-result.png)

4. **进一步观察。** 在 Classic、Network-based 和 Network + Hull 的结果面板里，通过 **Display**
   切换连续棱柱、分层切片和可播放的 **Single slice**。打开 **Focused 3D view**
   可以单独调整时间轴高度，点击 **Export prism GeoJSON** 可导出完整结果。
   使用 Original 时，点击地图左下角的 **Focused 3D View**。它会放大棱柱，
   并展示两个锚点之间每个时间切片上的潜在路径区域。按住右键拖拽可以改变
   视角，也可以点击播放按钮观看棱柱随时间变化的动画。

   ![Focused 3D View](/getting-started/stp-focused.png)

接下来，试试其他工具：
[时空核密度估计（STKDE）](/tools/stkde) 和
[时空立方体（Space-Time Cube）](/tools/space-time-cube)。
