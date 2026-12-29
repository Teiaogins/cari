$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if (Get-Command Set-DisplayResolution -ErrorAction SilentlyContinue) {
  Set-DisplayResolution -Width 1600 -Height 1000 -Force | Out-Null
}
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CariWindow {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$proof = Join-Path $PWD "windows-proof"
New-Item -ItemType Directory -Force $proof | Out-Null
$env:CARI_PROOF_DIR = $proof
$env:CARI_UPDATE_TEST_FEED = "http://127.0.0.1:18379/latest"
# Never reuse a developer's profile for signed-out proof.
$profilePath = Join-Path $env:APPDATA "com.cari.player"
if (Test-Path $profilePath) { Remove-Item -Force -Recurse $profilePath }
$fixture = Start-Process node -ArgumentList "tools/update-fixture.mjs" -PassThru -RedirectStandardOutput "$proof/update-fixture.log"
$player = $null
try {
  $installer = Get-ChildItem "src-tauri/target/release/bundle/nsis/*setup.exe" | Select-Object -First 1
  if (!$installer) { throw "No Windows setup executable was built" }
  $installDir = Join-Path $env:LOCALAPPDATA "CariSmoke"
  $installProcess = Start-Process $installer.FullName -ArgumentList "/S", "/D=$installDir" -Wait -PassThru
  if ($installProcess.ExitCode -ne 0) { throw "NSIS install failed: $($installProcess.ExitCode)" }
  $installed = Join-Path $installDir "cari.exe"
  if (!(Test-Path $installed)) { throw "The installer did not install cari.exe at $installed" }
  "Installed successfully with NSIS into a clean per-user directory." | Out-File "$proof/install.txt"
  $player = Start-Process $installed -ArgumentList "--smoke-test" -PassThru
  $deadline = (Get-Date).AddSeconds(180)
  foreach ($stage in @("home", "lyrics", "about", "youtube")) {
    $report = Join-Path $proof "$stage.json"
    while (!(Test-Path $report)) {
      if (Test-Path "$proof/failure.json") { throw (Get-Content "$proof/failure.json" -Raw) }
      if ((Get-Date) -gt $deadline) { throw "Timed out waiting for the real Cari window: $stage" }
      if ($player.HasExited) { throw "Cari exited early: $($player.ExitCode)" }
      Start-Sleep -Milliseconds 250
    }
    $player.Refresh()
    [CariWindow]::ShowWindow($player.MainWindowHandle, 9) | Out-Null
    [CariWindow]::SetForegroundWindow($player.MainWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 500
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $bitmap.Save((Join-Path $proof "$stage.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose(); $bitmap.Dispose()
    Get-Content $report
    New-Item -ItemType File -Force "$proof/$stage.ack" | Out-Null
  }
  $home = Get-Content "$proof/home.json" -Raw | ConvertFrom-Json
  if (!$home.signed_out -or $home.paused -or $home.current_time -lt 1) { throw "Signed-out original audio playback was not proven" }
  $youtube = Get-Content "$proof/youtube.json" -Raw | ConvertFrom-Json
  if (!$youtube.proven) { "YouTube signed-out playback NOT proven. See youtube.json and youtube.png. This is reported as a source limitation, not hidden." | Tee-Object "$proof/YOUTUBE-NOT-PROVEN.txt" }
  "Signed-out bundled original playback passed. Real Windows window screenshots captured." | Out-File "$proof/RESULT.txt"
} finally {
  if ($player -and !$player.HasExited) { Stop-Process -Id $player.Id -Force }
  if ($fixture -and !$fixture.HasExited) { Stop-Process -Id $fixture.Id -Force }
}
