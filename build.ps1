#Requires -Version 5.1
# Windows installer build. GitHub Actions installs the same dependencies separately.
param(
    [string]$Version = "1.0.0",
    [string]$Python = "",
    [switch]$SkipDependencies
)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# Interpreter: activated conda env, then conda env "colophon", then legacy .venv, then PATH
$candidates = @()
if ($env:CONDA_PREFIX) { $candidates += (Join-Path $env:CONDA_PREFIX "python.exe") }
$conda = Get-Command conda -ErrorAction SilentlyContinue
if ($conda) {
    $condaBase = & conda info --base 2>$null
    if ($condaBase -and (Test-Path $condaBase)) {
        $candidates += (Join-Path $condaBase "envs\colophon\python.exe")
    }
}
$candidates += (Join-Path $PSScriptRoot ".venv\Scripts\python.exe")

if (!$Python) {
    $Python = "python"
    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) { $Python = (Resolve-Path $candidate).Path; break }
    }
}

$compiler = Get-Command ISCC.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
if (!$compiler) {
    foreach ($root in @((Join-Path $env:LOCALAPPDATA "Programs"), ${env:ProgramFiles(x86)}, $env:ProgramFiles)) {
        if (!$root) { continue }
        $candidate = Join-Path $root "Inno Setup 6\ISCC.exe"
        if (Test-Path -LiteralPath $candidate) { $compiler = $candidate; break }
    }
}
if (!$compiler) { throw "Inno Setup 6 (ISCC.exe) was not found." }

if (!$SkipDependencies) {
    & $Python -m pip install --disable-pip-version-check -q -r requirements.txt pyinstaller
    if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed." }
}
& $Python packaging/release_assets.py prepare $Version
if ($LASTEXITCODE -ne 0) { throw "Build metadata generation failed." }
& $Python scripts/generate_api_types.py --check
if ($LASTEXITCODE -ne 0) { throw "Generated API artifacts are stale." }
& node scripts/build-web.mjs
if ($LASTEXITCODE -ne 0) { throw "Static frontend build failed." }
& $Python -m PyInstaller --noconfirm --clean Colophon.spec
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed." }

& $compiler /Qp "/DAppVersion=$Version" "packaging\Colophon.iss"
if ($LASTEXITCODE -ne 0) { throw "Inno Setup compilation failed." }
Write-Host "Done: dist\Colophon-Setup-$Version-windows-x64.exe"
