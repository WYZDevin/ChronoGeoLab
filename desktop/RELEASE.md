ChronoGeoLab now bundles its interactive workspace and local analysis engine for Windows and macOS. No separate Python, Node.js or Docker installation is needed to run the app.

## Choose a download

| System | File ending | First launch |
| --- | --- | --- |
| Windows x64 | `Windows-x64-Setup.exe` | Install for your user account and launch from Start. |
| Windows x64, portable | `Windows-x64-portable.zip` | Extract the entire folder and open `ChronoGeoLab.exe`. Keep `_internal` beside it. |
| macOS 15+, Apple silicon | `macOS-arm64.dmg` | Open the image and drag ChronoGeoLab to Applications. |
| macOS 15+, Intel | `macOS-x86_64.dmg` | Open the image and drag ChronoGeoLab to Applications. |

Windows requires [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/). On Mac, check **About This Mac** to identify your chip. Each download has a checksum in `SHA256SUMS.txt`.

**Signing status**  Windows packages have no publisher signature. Mac apps are ad hoc signed and have no Apple notarization. Your operating system or organization may warn or block launch.

## What to try

- Choose **One ID** to inspect a person's trajectory, density or space-time cube. Keep **All IDs** for group maps, including person-minutes and distinct people.
- Export quality and exposure CSV reports. The downloadable Python example shows how to compare groups with your own ID mapping.
- Explore a network space-time prism between two timed anchors using local GeoJSON roads or an online road query.
- Save a project backup, restore it and export PNG or interactive HTML maps.

## Beta notes

- Save a backup before closing the app or updating. Older prism configurations using classic or PASTA modes need to be recreated with two timed anchors.
- Map tiles, online road queries and optional OpenRouter calls need internet access. If you save an OpenRouter key, it is stored in a local plaintext file. Use **Clear key** to remove it.
- [Report a problem](https://github.com/WYZDevin/ChronoGeoLab/issues) with your OS, chip type and steps to reproduce. Please omit keys and personal trajectories.

[中文安装说明与数据保存位置](https://github.com/WYZDevin/ChronoGeoLab/blob/v1.1.0-beta.1/desktop/README.md)
