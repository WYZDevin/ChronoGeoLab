# ChronoGeoLab 桌面 Beta

[下载 v1.1.0-beta.2](https://github.com/WYZDevin/ChronoGeoLab/releases/tag/v1.1.0-beta.2) 时按系统和处理器选择文件。桌面程序自带界面和 Python 分析服务，无需单独安装 Python、Node.js 或 Docker。

| 系统 | 文件名后缀 | 使用方式 |
| --- | --- | --- |
| Windows x64 | `Windows-x64-Setup.exe` | 安装到当前用户的目录，从开始菜单启动 |
| Windows x64 便携版 | `Windows-x64-portable.exe` | 直接运行单文件 EXE，无需安装 |
| macOS 15 及以上，Apple 芯片 | `macOS-arm64.dmg` | 打开磁盘映像，将应用拖入 Applications |
| macOS 15 及以上，Intel | `macOS-x86_64.dmg` | 打开磁盘映像，将应用拖入 Applications |

Mac 的芯片类型可在“关于本机”中查看。Windows 需要 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)。
本次 Windows 包没有发布者数字签名，Mac 应用仅使用本地临时签名，未经 Apple 公证。系统可能提示风险或阻止启动。
请从项目发布页下载，核对 `SHA256SUMS.txt` 中对应文件的 SHA-256，并遵守所在机构的软件安装要求。

## 在 Beta 2 试算环境暴露

1. 打开 **Space-Time Cube → Use sample trip**，选择 **Estimated person-minutes**，勾选 **This dataset covers one person**，点击 **Run Analysis**。
2. 展开 **Polygon exposure**，点击 **Use sample polygons**，选择 `pm25`，再点击 **Run polygon exposure**。模拟步行的均值约为 15 µg/m³。改选 `noise_db`，能量平均约为 59.73 dB。
3. 点击 **Polygon exposure CSV** 导出结果。时空棱柱中可用同一面板查看路网的潜在暴露。潜在停留时间不能证明实际到访，示例中的环境读数均为模拟值。

## Windows 单文件便携版

以普通用户身份打开 `*-Windows-x64-portable.exe`。无需复制旧包的 `_internal` 文件夹。每次启动时需要将组件释放到系统临时目录，请预留足够空间。首次打开可能需要等待片刻。

已发布的 Beta 1 ZIP 使用文件夹形式。若日志中显示 `Failed to resolve Python.Runtime.Loader.Initialize`，说明 Windows 加载 .NET 组件时失败。部分系统会将下载来源标记传递给解压出的 DLL。可改用同版安装程序或单文件便携版。无需关闭系统保护或修改全局 .NET 配置。

## 数据与网络

程序使用 pywebview 显示工作区，Waitress 只监听本机 `127.0.0.1` 的随机端口，退出窗口后关闭服务。
底图、在线道路查询和可选的 OpenRouter 调用需要联网。路网棱柱可使用自备的道路 GeoJSON。
可在工具中选择一个 ID 或查看所有 ID。群体研究可导出质量或暴露 CSV，再用界面提供的 Python 示例处理。
请在关闭窗口前导出项目备份，尤其是在升级版本前。请勿将工作区当作唯一的数据副本。

桌面程序会在下列目录保存日志、分析预设和路网缓存。如选择保存 OpenRouter 密钥，完整密钥以明文保存在该目录的 `openrouter.key`，可在界面点击 **Clear key** 删除。分享问题报告时请勿附上密钥或原始个人轨迹。

- Windows 使用 `%LOCALAPPDATA%\ChronoGeoLab`
- macOS 使用 `~/Library/Application Support/ChronoGeoLab`
- Linux 开发环境使用 `~/.local/share/ChronoGeoLab`

## 在目标系统构建

构建时需要同时打包对应的前端、GIS 服务和模拟环境面示例。
`--smoke-test` 会读取本地示例并验证潜在停留时间、路长和切片暴露。

需要 Python 3.12、Node.js 24 和 uv。Windows x64 构建机还需要 Inno Setup 6.3 以上的 6.x 版本和 WebView2，Mac 构建机需要 Xcode Command Line Tools。请在仓库根目录运行以下命令。

```sh
uv sync --project desktop --locked --python 3.12
uv run --project desktop --locked python -m pytest desktop/tests -v
uv run --project desktop --locked python desktop/build.py --window-test
```

脚本安装前端依赖，使用同源 API 构建界面，通过 PyInstaller 打包，将可分发文件保存到 `desktop/dist/release/`。版本号由 `desktop/release.py` 指定。已有前端依赖时可加 `--skip-install`。
GitHub Actions 的 **Desktop packages** 会在推送至 `codex/desktop-beta-*` 或 `codex/windows-desktop-*` 分支时运行，前者构建三类原生包，后者仅构建 Windows 包。工作流不会自动发布版本。

Windows 验证覆盖带下载来源标记的独立便携 EXE、临时安装、运行和卸载。Mac 验证覆盖磁盘映像校验、只读挂载、应用签名完整性和可执行文件架构。
`--smoke-test` 检查首页、Python 示例、健康状态、工具列表、助手参数校验和四类本地计算，不发送模型请求。构建选项 `--window-test` 另会打开Windows 便携和安装版本或挂载映像中的 Mac 应用，确认工作区加载后关闭。该选项需要图形会话。
Linux 可运行无窗口验证，生成的 Linux 包仅供开发检查。

```sh
uv run --project desktop --locked python desktop/main.py --smoke-test
uv run --project desktop --locked python desktop/main.py
```

建议实机试用时再检查 3D 地图旋转缩放、中文路径导入、地图和报告下载、项目恢复及重启。发生问题时可查看上述目录中的 `desktop.log`。
