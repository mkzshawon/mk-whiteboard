# Builds the MK Whiteboard installer (MK-Whiteboard-Setup-<version>.exe) on a Windows computer.
# Run this once in pada-desktop; the result is in pada-desktop\dist and can be copied with a pendrive.
#   powershell -ExecutionPolicy Bypass -File build-installer.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# 1. Node.js is needed only to build (not on the computer where the installer is run)
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Installing Node.js (LTS) with winget ..."
  winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements
  Write-Host "Node.js installed. Open a new PowerShell window and run this script again."
  exit 0
}

# 2. the whisper program and the models must be in place
foreach ($f in @("whisper\whisper-cli.exe", "models\ggml-base.en.bin")) {
  if (-not (Test-Path $f)) { throw "Missing $f - copy it into pada-desktop first." }
}

# 3. build
npm install
npm run dist

$exe = Get-ChildItem dist -Filter "MK-Whiteboard-Setup-*.exe" | Select-Object -First 1
if ($exe) {
  Write-Host ""
  Write-Host "Installer ready: $($exe.FullName)"
  Write-Host "Copy this one file to a pendrive and run it on any Windows computer."
} else {
  Write-Host "The installer was not created. Read the messages above."
}
