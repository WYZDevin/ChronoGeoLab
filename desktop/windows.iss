[Setup]
AppId=io.github.wyzdevin.ChronoGeoLab.Beta
AppName=ChronoGeoLab Beta
AppVersion={#AppVersion}
VersionInfoVersion={#BaseVersion}.0
AppPublisher=ChronoGeoLab
AppPublisherURL=https://github.com/WYZDevin/ChronoGeoLab
DefaultDirName={localappdata}\Programs\ChronoGeoLab Beta
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
OutputDir=dist\release
SetupIconFile=ChronoGeoLab.ico
UninstallDisplayIcon={app}\ChronoGeoLab.exe
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern

[Files]
Source: "dist\ChronoGeoLab\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\ChronoGeoLab Beta"; Filename: "{app}\ChronoGeoLab.exe"

[Run]
Filename: "{app}\ChronoGeoLab.exe"; Description: "Open ChronoGeoLab"; Flags: nowait postinstall skipifsilent
