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
DefaultGroupName=Colophon
DisableDirPage=no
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
Name: "{autoprograms}\{cm:UninstallProgram,Colophon}"; Filename: "{uninstallexe}"

[UninstallDelete]
Type: files; Name: "{userdesktop}\Colophon.lnk"

[Run]
Filename: "{app}\Colophon.exe"; Description: "{cm:LaunchProgram,Colophon}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Colophon.exe"; Check: IsAppUpdate; Flags: nowait skipifnotsilent

[Code]
var
  DesktopCheckBox: TNewCheckBox;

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

procedure InitializeWizard;
begin
  { Shown only on the final page, right above the "Launch" checkbox. }
  DesktopCheckBox := TNewCheckBox.Create(WizardForm);
  DesktopCheckBox.Parent := WizardForm.FinishedPage;
  DesktopCheckBox.Caption := '在桌面创建 Colophon 快捷方式';
  DesktopCheckBox.Width := WizardForm.RunList.Width;
  DesktopCheckBox.Left := WizardForm.RunList.Left;
  DesktopCheckBox.Top := WizardForm.RunList.Top - ScaleY(32);
  DesktopCheckBox.Height := ScaleY(17);
  DesktopCheckBox.Checked := True;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep <> ssDone then
    Exit;
  { In-place updates keep the existing shortcut and must not rewrite the desktop. }
  if IsAppUpdate then
    Exit;
  if (DesktopCheckBox = nil) or DesktopCheckBox.Checked then
    CreateShellLink(ExpandConstant('{userdesktop}\Colophon.lnk'), 'Colophon',
      ExpandConstant('{app}\Colophon.exe'), '', ExpandConstant('{app}'), '', 0, SW_SHOWNORMAL);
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

function InitializeUninstall: Boolean;
var
  Attempt: Integer;
begin
  Result := True;
  for Attempt := 1 to 20 do
  begin
    if not CheckForMutexes('Local\Colophon.96A3374B-A3CB-4CDC-87BD-70A5625DE087') then
      Exit;
    Sleep(100);
  end;
  Result := False;
  MsgBox('Colophon 正在运行，请先关闭程序窗口再卸载。', mbError, MB_OK);
end;

