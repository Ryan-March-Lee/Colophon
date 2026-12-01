#ifndef AppVersion
  #error AppVersion is required
#endif

[Setup]
AppId={{96A3374B-A3CB-4CDC-87BD-70A5625DE087}
AppName=Colophon
AppVersion={#AppVersion}
AppVerName=Colophon {#AppVersion}
VersionInfoVersion={#AppVersion}
AppPublisher=Colophon
DefaultDirName={localappdata}\Programs\Colophon
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
OutputDir=..\dist
OutputBaseFilename=Colophon-Setup-{#AppVersion}-windows-x64
SetupIconFile=..\web\favicon.ico
UninstallDisplayIcon={app}\Colophon.exe
AppMutex=Local\Colophon.96A3374B-A3CB-4CDC-87BD-70A5625DE087
CloseApplications=no
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\dist\Colophon\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Registry]
Root: HKCU; Subkey: "Software\Colophon"; ValueType: string; ValueName: "InstallDir"; ValueData: "{app}"; Flags: uninsdeletevalue uninsdeletekeyifempty

[Icons]
Name: "{autoprograms}\Colophon"; Filename: "{app}\Colophon.exe"

[Run]
Filename: "{app}\Colophon.exe"; Description: "{cm:LaunchProgram,Colophon}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Colophon.exe"; Check: IsAppUpdate; Flags: nowait skipifnotsilent

[Code]
function IsAppUpdate: Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), '/COLOPHONUPDATE') = 0 then
    begin
      Result := True;
      Exit;
    end;
end;

function InitializeSetup: Boolean;
var
  Attempt: Integer;
begin
  Result := True;
  if not IsAppUpdate then
    Exit;
  { The old process starts Setup after draining the server and then exits. }
  for Attempt := 1 to 200 do
  begin
    if not CheckForMutexes('Local\Colophon.96A3374B-A3CB-4CDC-87BD-70A5625DE087') then
      Exit;
    Sleep(100);
  end;
  Result := False;
  MsgBox('Colophon is still running. Close it before installing the update.', mbError, MB_OK);
end;
