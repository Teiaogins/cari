$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if (Get-Command Set-DisplayResolution -ErrorAction SilentlyContinue) {
  try { Set-DisplayResolution -Width 1920 -Height 1080 -Force | Out-Null }
  catch { Write-Warning "The runner's display mode is fixed; capturing its actual resolution." }
}
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CariWindow {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  public static void Button(bool down) { mouse_event(down ? 2u : 4u, 0, 0, 0, UIntPtr.Zero); }
  public static RECT Bounds(IntPtr hWnd) { RECT r; GetWindowRect(hWnd, out r); return r; }
}
"@
[CariWindow]::SetProcessDPIAware() | Out-Null
$proof = Join-Path $PWD "windows-proof"
New-Item -ItemType Directory -Force $proof | Out-Null
function Save-Desktop([string]$name) {
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $shot = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
  $canvas = [System.Drawing.Graphics]::FromImage($shot)
  $canvas.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $shot.Save((Join-Path $proof "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $canvas.Dispose()
  return $shot
}
function Click-At([int]$x, [int]$y, [int]$times = 1) {
  [CariWindow]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds 150
  for ($i = 0; $i -lt $times; $i++) { [CariWindow]::Button($true); [CariWindow]::Button($false); Start-Sleep -Milliseconds 60 }
  Start-Sleep -Milliseconds 900
}
function Test-Frame([IntPtr]$window) {
  # Real mouse input on the native title bar: colour, drag, double-click, buttons and snapping.
  $r = [CariWindow]::Bounds($window)
  $shot = Save-Desktop "title-bar"
  $brightest = 0
  foreach ($part in 0.3, 0.4, 0.5, 0.6, 0.7) {
    $pixel = $shot.GetPixel([int]($r.Left + ($r.Right - $r.Left) * $part), $r.Top + 14)
    $brightest = [Math]::Max($brightest, [Math]::Max($pixel.R, [Math]::Max($pixel.G, $pixel.B)))
  }
  $shot.Dispose()
  if ($brightest -gt 64) { throw "The title bar is not dark (brightest channel $brightest)" }
  $middle = [int](($r.Left + $r.Right) / 2)
  [CariWindow]::SetCursorPos($middle, $r.Top + 14) | Out-Null
  Start-Sleep -Milliseconds 150
  [CariWindow]::Button($true)
  foreach ($step in 1..12) { [CariWindow]::SetCursorPos($middle - 5 * $step, $r.Top + 14 + 2 * $step) | Out-Null; Start-Sleep -Milliseconds 25 }
  [CariWindow]::Button($false)
  Start-Sleep -Milliseconds 600
  $moved = [CariWindow]::Bounds($window)
  if ([Math]::Abs($moved.Left - ($r.Left - 60)) -gt 12) { throw "Dragging the title bar did not move Cari ($($r.Left) to $($moved.Left))" }
  Click-At ([int](($moved.Left + $moved.Right) / 2)) ($moved.Top + 14) 2
  if (![CariWindow]::IsZoomed($window)) { throw "Double-clicking the title bar did not maximize Cari" }
  (Save-Desktop "maximized").Dispose()
  $big = [CariWindow]::Bounds($window)
  Click-At ($big.Right - 78) ($big.Top + 20)
  if ([CariWindow]::IsZoomed($window)) { throw "The restore button did not work" }
  $now = [CariWindow]::Bounds($window)
  Click-At ($now.Right - 78) ($now.Top + 14)
  if (![CariWindow]::IsZoomed($window)) { throw "The maximize button did not work" }
  [CariWindow]::ShowWindow($window, 9) | Out-Null
  Start-Sleep -Milliseconds 700
  $now = [CariWindow]::Bounds($window)
  Click-At ($now.Right - 125) ($now.Top + 14)
  if (![CariWindow]::IsIconic($window)) { throw "The minimize button did not work" }
  [CariWindow]::ShowWindow($window, 9) | Out-Null
  [CariWindow]::SetForegroundWindow($window) | Out-Null
  Start-Sleep -Milliseconds 700
  foreach ($event in @(0x5B, 0), @(0x25, 0), @(0x25, 2), @(0x5B, 2)) { [CariWindow]::keybd_event($event[0], 0, $event[1], [UIntPtr]::Zero) }
  Start-Sleep -Milliseconds 1200
  (Save-Desktop "snapped").Dispose()
  $half = [CariWindow]::Bounds($window)
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $snapped = [Math]::Abs($half.Left) -le 12 -and $half.Bottom -ge $screen.Bottom - 12 -and ($half.Right - $half.Left) -lt $screen.Width * 0.75
  if (!$snapped) { throw "Win+Left did not snap Cari: $($half.Left),$($half.Top),$($half.Right),$($half.Bottom)" }
  @{ brightest_title_bar_channel = $brightest; drag = $true; double_click_maximize = $true; restore_button = $true; maximize_button = $true; minimize_button = $true; snap_left = $true } | ConvertTo-Json | Out-File "$proof/title-bar.json"
}
$env:CARI_PROOF_DIR = $proof
$env:CARI_UPDATE_TEST_FEED = "http://127.0.0.1:18379/latest"
$env:CARI_MUSIC_TEST_DIR = Join-Path $PWD "music-fixture"
$env:CARI_SMOKE_PHASE = ""
# Never reuse a developer's profile for signed-out proof.
$profilePath = Join-Path $env:APPDATA "com.cari.player"
if (Test-Path $profilePath) { Remove-Item -Force -Recurse $profilePath }
$fixture = Start-Process node -ArgumentList "tools/update-fixture.mjs" -PassThru -RedirectStandardOutput "$proof/update-fixture.log"
$player = $null
try {
  $installer = Get-Item $env:CARI_BASE_INSTALLER
  if (!$installer) { throw "No Windows setup executable was built" }
  $installDir = Join-Path $env:LOCALAPPDATA "CariSmoke"
  $installProcess = Start-Process $installer.FullName -ArgumentList "/S", "/D=$installDir" -Wait -PassThru
  if ($installProcess.ExitCode -ne 0) { throw "NSIS install failed: $($installProcess.ExitCode)" }
  $installed = Join-Path $installDir "cari.exe"
  if (!(Test-Path $installed)) { throw "The installer did not install cari.exe at $installed" }
  "Installed successfully with NSIS into a clean per-user directory." | Out-File "$proof/install.txt"
  $player = Start-Process $installed -ArgumentList "--smoke-test" -PassThru
  $deadline = (Get-Date).AddSeconds(600)
  foreach ($stage in @("setup", "ready", "home", "folder", "lyrics", "about", "cloudflare", "audius", "update-negative", "update-downloaded", "install-ready", "updated")) {
    $report = Join-Path $proof "$stage.json"
    while (!(Test-Path $report)) {
      if (Test-Path "$proof/failure.json") { throw (Get-Content "$proof/failure.json" -Raw) }
      if (Test-Path "$proof/update-install-failed.json") { throw (Get-Content "$proof/update-install-failed.json" -Raw) }
      if ((Get-Date) -gt $deadline) { throw "Timed out waiting for the real Cari window: $stage" }
      if ($player.HasExited -and $stage -ne "updated") { throw "Cari exited early: $($player.ExitCode)" }
      Start-Sleep -Milliseconds 250
    }
    if ($stage -eq "updated") {
      $player = Get-Process cari | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
      if (!$player) { throw "The updated Cari did not reopen a native window" }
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
    if ($stage -eq "home" -and (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
      & ffmpeg -hide_banner -loglevel error -y -f gdigrab -framerate 12 -i desktop -t 8 -vf "scale=1280:-2" -c:v libx264 -preset ultrafast "$proof/motion.mp4"
      if ($LASTEXITCODE -eq 0) {
        & ffmpeg -hide_banner -loglevel error -y -i "$proof/motion.mp4" -vf "fps=0.5,scale=400:-1,tile=4x1" -frames:v 1 "$proof/motion-frames.png"
        & ffmpeg -hide_banner -loglevel error -y -i "$proof/motion.mp4" -vf "fps=8,scale=960:-1:flags=lanczos" "$proof/motion.gif"
      } else { Write-Warning "Desktop recording was unavailable; actual window stills remain in the artifact." }
      $global:LASTEXITCODE = 0
    }
    if ($stage -eq "setup" -or $stage -eq "ready" -or $stage -eq "install-ready") {
      $target = Get-Content $report -Raw | ConvertFrom-Json
      $origin = [CariWindow+POINT]::new()
      $rect = [CariWindow+RECT]::new()
      [CariWindow]::ClientToScreen($player.MainWindowHandle, [ref]$origin) | Out-Null
      [CariWindow]::GetClientRect($player.MainWindowHandle, [ref]$rect) | Out-Null
      $x = [int]($origin.X + $target.client_x * ($rect.Right - $rect.Left) / $target.viewport_width)
      $y = [int]($origin.Y + $target.client_y * ($rect.Bottom - $rect.Top) / $target.viewport_height)
      [CariWindow]::SetCursorPos($x, $y) | Out-Null
      [CariWindow]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
      [CariWindow]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 100
    }
    New-Item -ItemType File -Force "$proof/$stage.ack" | Out-Null
  }
  $homeReport = Get-Content "$proof/home.json" -Raw | ConvertFrom-Json
  if (!$homeReport.signed_out -or $homeReport.paused -or $homeReport.current_time -lt 1 -or $homeReport.decoded_signal_rms -lt 0.0001) { throw "Signed-out original audio playback was not proven" }
  $source = Get-Content "$proof/cloudflare.json" -Raw | ConvertFrom-Json
  if ($source.paused -or $source.current_time -lt 1 -or $source.decoded_signal_rms -lt 0.0001) { throw "Cari source v1 fixture playback through the native cache was not proven" }
  $negative = Get-Content "$proof/update-negative.json" -Raw | ConvertFrom-Json
  if ($negative.cases.Count -ne 4 -or @($negative.cases | Where-Object { !$_.refused -or $_.remaining_files -ne 0 }).Count -ne 0) { throw "Updater negative cases did not all refuse and delete" }
  $updatedReport = Get-Content "$proof/updated.json" -Raw | ConvertFrom-Json
  if ($updatedReport.version -ne "0.1.2" -or !$updatedReport.reopened_after_installer -or $updatedReport.visible_version -notmatch "0\.1\.2") { throw "The new version was not installed and reopened" }
  $audiusReport = Get-Content "$proof/audius.json" -Raw | ConvertFrom-Json
  if (!$audiusReport.proven) { "Live Audius playback NOT fully proven. See audius.json for exactly which search/play/seek/next checks succeeded or failed. This does not claim working playback." | Tee-Object "$proof/AUDIUS-NOT-PROVEN.txt" }
  Test-Frame $player.MainWindowHandle
  (New-Object -ComObject Shell.Application).MinimizeAll()
  Start-Sleep -Milliseconds 1500
  (Save-Desktop "desktop").Dispose()
  [CariWindow]::ShowWindow($player.MainWindowHandle, 9) | Out-Null
  $player.CloseMainWindow() | Out-Null
  if (!$player.WaitForExit(10000)) { throw "Cari did not close normally for the session-cleanup check" }
  if (!$audiusReport.session_directory -or (Test-Path $audiusReport.session_directory)) { throw "The Audius session cache was not deleted when Cari closed" }
  "Normal Windows app close removed the Audius session cache directory. Crash leftovers are separately cleared before startup." | Out-File "$proof/session-cleanup.txt"
  "Passed: clean NSIS installation; signed-out decoded demo, indexed tagged music and source-v1 playback; seek; four unsafe updates refused with empty download folders; verified in-app update installs and reopens Cari 0.1.2. Live Audius outcome is separate in audius.json. Real Windows screenshots captured. Protocol and update feeds are loopback fixtures, not deployed services. No physical-speaker or target-PC FPS claim." | Out-File "$proof/RESULT.txt"
} finally {
  if ($player -and !$player.HasExited) { Stop-Process -Id $player.Id -Force }
  if ($fixture -and !$fixture.HasExited) { Stop-Process -Id $fixture.Id -Force }
}
