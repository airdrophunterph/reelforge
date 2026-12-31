[Setup]
AppId=ReelForge.Desktop
AppName=ReelForge
AppVersion=0.2.0
AppPublisher=ReelForge contributors
AppPublisherURL=https://github.com/airdrophunterph/reelforge
DefaultDirName={localappdata}\Programs\ReelForge
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
UninstallDisplayIcon={app}\ReelForge.exe
OutputDir=..\release\v020
OutputBaseFilename=ReelForge-Windows-x64
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
[Files]
Source: "..\release\v020\ReelForge.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\release\v020\tools\*"; DestDir: "{app}\tools"; Flags: ignoreversion
[Icons]
Name: "{userprograms}\ReelForge"; Filename: "{app}\ReelForge.exe"; WorkingDir: "{app}"
[Run]
Filename: "{app}\ReelForge.exe"; WorkingDir: "{app}"; Flags: nowait skipifsilent
