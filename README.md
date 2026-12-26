# ChronoGeoLab desktop v1.1.0-beta.2

[Downloads](https://github.com/WYZDevin/ChronoGeoLab/releases/tag/v1.1.0-beta.2) · [中文安装与构建说明](desktop/README.md) · [Changelog](CHANGELOG.md)

Beta 2 adds polygon-based environmental exposure to **Space-Time Cube** and **Space-Time Prism**. The Windows portable download is now a single EXE. All four desktop packages include the analysis engine and run without a separate Python, Node.js or Docker installation.

[中文安装说明与试算步骤](https://github.com/WYZDevin/ChronoGeoLab/blob/v1.1.0-beta.2/desktop/README.md)

## What's new

- Estimate environmental conditions along a reconstructed path by time spent in each polygon, including stops. Export pooled and per-person values, coverage and weights to CSV.
- Explore potential exposure on reachable roads by length, potential dwell time and time slice. The model shows where a visit was possible. It cannot establish that a person visited a location.
- Load static or hourly UTC polygon readings. Use arithmetic means for concentrations or energy means for sound levels.
- Compare density slices on a shared grid with STKDE. Weight observations by elapsed time or give each person equal weight.
- Run the Windows portable app from one file. This addresses a Beta 1 startup failure when Windows marked unpacked .NET components as downloaded files.

## Choose a download

| System | File ending | First launch |
| --- | --- | --- |
| Windows x64 | `Windows-x64-Setup.exe` | Install for your user account and launch from Start. |
| Windows x64, portable | `Windows-x64-portable.exe` | Run the EXE directly. Allow time for components to unpack into the temporary folder. |
| macOS 15+, Apple silicon | `macOS-arm64.dmg` | Open the image and drag ChronoGeoLab to Applications. |
| macOS 15+, Intel | `macOS-x86_64.dmg` | Open the image and drag ChronoGeoLab to Applications. |

Windows requires [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/). On Mac, check **About This Mac** to identify your chip. Each download has a checksum in `SHA256SUMS.txt`.

**Signing status**  Windows packages have no publisher signature. Mac apps are ad hoc signed and have no Apple notarization. Your operating system or organization may warn or block launch.

## Try a simulated walk

1. Open **Space-Time Cube → Use sample trip**, choose **Estimated person-minutes**, check **This dataset covers one person** and click **Run Analysis**.
2. Open **Polygon exposure → Use sample polygons**. Choose `pm25` and click **Run polygon exposure**. The 30-minute walk averages about 15 µg/m³.
3. Switch to `noise_db` and run again for an energy average of about 59.73 dB. Both indicators use simulated readings.

## Beta notes

- Save a backup before closing the app or updating. Older prism configurations using classic or PASTA modes need to be recreated with two timed anchors.
- The source archive contains the desktop app, web interface, local GIS engine and simulated examples. It excludes the development history and recorded individual trips.
- Map tiles, online road queries and optional OpenRouter calls need internet access. If you save an OpenRouter key, it is stored in a local plaintext file. Use **Clear key** to remove it.
- [Report a problem](https://github.com/WYZDevin/ChronoGeoLab/issues) with your OS, chip type and steps to reproduce. Please omit keys and personal trajectories.

[Changelog](https://github.com/WYZDevin/ChronoGeoLab/blob/v1.1.0-beta.2/CHANGELOG.md)

## Build from this snapshot

The source tree is self-contained for the desktop build. It includes a
[simulated walk](demo-datasets/sample-walk.csv), [sample roads](python/examples/roads.geojson) and [simulated environmental polygons](app/front-end/public/examples/polygon-exposure.geojson).

Install Python 3.12, Node.js 24 and uv. Windows builds also require Inno
Setup 6.3 or later in the 6.x series and WebView2. For macOS builds, use
Xcode Command Line Tools. Run these commands in a graphical session on
the target platform.

```sh
uv sync --project desktop --locked --python 3.12
uv run --project desktop --locked python -m pytest desktop/tests -v
uv run --project desktop --locked python desktop/build.py --window-test
```

The build writes packages to `desktop/dist/release/`. See the
[desktop workflow](.github/workflows/desktop-windows.yml) for runner details.
