$ErrorActionPreference = 'Stop'
$repo = (Get-Location).Path
$buildRoot = if ($env:DSH_DESKTOP_BUILD_ROOT) {
  Join-Path $env:DSH_DESKTOP_BUILD_ROOT 'targets/win-x64/unsigned-artifacts'
} else {
  Join-Path $repo 'deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts'
}
$installers = @(Get-ChildItem -LiteralPath $buildRoot -Filter 'CollWe-*-win-x64-unsigned.exe' -File)
if ($installers.Count -ne 1) { throw "Expected one unsigned CollWe installer, found $($installers.Count)" }
$installer = $installers[0]
$testRoot = Join-Path $env:RUNNER_TEMP "collwe-install-$env:GITHUB_RUN_ID-$env:GITHUB_RUN_ATTEMPT"
$installDir = Join-Path $testRoot 'app'
$dataDir = Join-Path $testRoot 'data'
$appDataDir = Join-Path $testRoot 'appdata'
$logDir = Join-Path $repo '.packaging/windows/smoke'
$artifactDir = Join-Path $repo '.packaging/windows/artifacts'
New-Item -ItemType Directory -Force $installDir, $dataDir, $appDataDir, $logDir, $artifactDir | Out-Null
$log = Join-Path $logDir 'installation.txt'

function Install-App {
  $install = Start-Process -FilePath $installer.FullName -ArgumentList @('/S', "/D=$installDir") -Wait -PassThru
  if ($install.ExitCode -ne 0) { throw "Installer failed with exit code $($install.ExitCode)" }
}

function Invoke-DevTools {
  param(
    [Parameter(Mandatory)] [System.Net.WebSockets.ClientWebSocket] $Socket,
    [Parameter(Mandatory)] [string] $Method,
    [hashtable] $Params = @{}
  )
  $script:devToolsRequestId++
  $request = @{ id = $script:devToolsRequestId; method = $Method; params = $Params } | ConvertTo-Json -Compress -Depth 10
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($request)
  $Socket.SendAsync([ArraySegment[byte]]::new($bytes), [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
  $buffer = [byte[]]::new(65536)
  $message = [System.IO.MemoryStream]::new()
  try {
    while ($true) {
      $message.SetLength(0)
      do {
        $receive = $Socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), [Threading.CancellationToken]::None)
        if (-not $receive.Wait([TimeSpan]::FromSeconds(20))) { throw "DevTools request timed out: $Method" }
        $frame = $receive.GetAwaiter().GetResult()
        if ($frame.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) { throw 'DevTools connection closed during a request' }
        $message.Write($buffer, 0, $frame.Count)
      } while (-not $frame.EndOfMessage)
      $response = [System.Text.Encoding]::UTF8.GetString($message.ToArray()) | ConvertFrom-Json -Depth 30
      if ($response.id -eq $script:devToolsRequestId) { break }
    }
    if ($null -ne $response.error) { throw "DevTools command failed: $Method ($($response.error.code))" }
    return $response.result
  } finally { $message.Dispose() }
}

function Invoke-PageExpression {
  param([System.Net.WebSockets.ClientWebSocket] $Socket, [string] $Expression)
  $result = Invoke-DevTools -Socket $Socket -Method 'Runtime.evaluate' -Params @{
    expression = $Expression; awaitPromise = $true; returnByValue = $true; userGesture = $false
  }
  if ($null -ne $result.exceptionDetails) { throw 'Installed product page evaluation failed' }
  return $result.result.value
}

Install-App
$exe = Join-Path $installDir 'CollWe.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw 'Installer did not produce CollWe.exe in the selected directory' }
"Silent installation created CollWe.exe" | Set-Content -LiteralPath $log
$env:DSH_HOME = $dataDir
$previousAppData = $env:APPDATA
$env:APPDATA = $appDataDir
$stdoutLog = Join-Path $logDir 'installed-stdout.txt'
$stderrLog = Join-Path $logDir 'installed-stderr.txt'
$process = Start-Process -FilePath $exe -ArgumentList @('--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0') -PassThru -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog
try {
  $profile = Join-Path $dataDir 'profiles/desktop/package.json'
  $deadline = (Get-Date).AddMinutes(3)
  while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $profile)) {
    if ($process.HasExited) { throw "Installed application exited with code $($process.ExitCode)" }
    Start-Sleep -Seconds 2
    $process.Refresh()
  }
  if (-not (Test-Path -LiteralPath $profile)) { throw 'Installed application did not initialize the desktop profile' }
  # The product runtime is installed into the profile before the Host starts, and
  # that install copies the whole product payload. The profile file exists
  # before the copy finishes, so the readiness signal is the manifest carrying
  # the four CollWe bundles, not the presence of the file.
  $required = @('@local/dsh-wayfinder', '@local/dsh-collwe-models', '@local/dsh-open-design', '@local/dsh-infinite-canvas')
  $profileManifest = $null
  $deadline = (Get-Date).AddMinutes(20)
  while ((Get-Date) -lt $deadline -and $null -eq $profileManifest) {
    if ($process.HasExited) { throw "Installed application exited with code $($process.ExitCode)" }
    try {
      $candidate = Get-Content -LiteralPath $profile -Raw | ConvertFrom-Json
      $selected = @($candidate.dsh.profile.bundles)
      if (@($required | Where-Object { $_ -notin $selected }).Count -eq 0) { $profileManifest = $candidate }
    } catch {}
    if ($null -eq $profileManifest) { Start-Sleep -Seconds 5 }
  }
  if ($null -eq $profileManifest) {
    $seen = ''
    try { $seen = (Get-Content -LiteralPath $profile -Raw) } catch {}
    $out = ''
    try { $out = (Get-Content -LiteralPath $stdoutLog -Raw) } catch {}
    $err = ''
    try { $err = (Get-Content -LiteralPath $stderrLog -Raw) } catch {}
    throw "Installed profile did not receive the CollWe bundles. Manifest: $seen`nstdout: $out`nstderr: $err"
  }
  Start-Sleep -Seconds 15
  $process.Refresh()
  if ($process.HasExited) { throw "Installed application exited with code $($process.ExitCode)" }
  'Installed process remained alive and desktop profile contains all four CollWe bundles' | Add-Content -LiteralPath $log

  $activePortFile = $null
  $deadline = (Get-Date).AddMinutes(2)
  while ((Get-Date) -lt $deadline -and $null -eq $activePortFile) {
    $activePortFile = Get-ChildItem -LiteralPath $appDataDir -Filter 'DevToolsActivePort' -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $activePortFile) { Start-Sleep -Seconds 1 }
  }
  if ($null -eq $activePortFile) { throw 'Installed Electron did not expose its loopback-only smoke DevTools endpoint' }
  $portLines = @(Get-Content -LiteralPath $activePortFile.FullName)
  $debugPort = 0
  if ($portLines.Count -lt 1 -or -not [int]::TryParse($portLines[0], [ref]$debugPort) -or $debugPort -lt 1 -or $debugPort -gt 65535) {
    throw 'Installed Electron wrote an invalid DevTools port marker'
  }
  $debugOrigin = "http://127.0.0.1:$debugPort"
  $debugTargets = @()
  $deadline = (Get-Date).AddMinutes(1)
  while ((Get-Date) -lt $deadline -and $debugTargets.Count -eq 0) {
    try { $debugTargets = @(Invoke-RestMethod -Uri "$debugOrigin/json/list" -TimeoutSec 5) } catch { Start-Sleep -Seconds 1 }
  }
  if ($debugTargets.Count -eq 0) { throw 'Installed Electron DevTools endpoint did not enumerate a window' }
  $target = $debugTargets | Where-Object { $_.type -eq 'page' -and $_.url -eq 'dsh-app://app/' } | Select-Object -First 1
  if ($null -eq $target) {
    $target = $debugTargets | Where-Object { $_.type -eq 'page' -and $_.url -eq 'about:blank' } | Select-Object -First 1
    if ($null -eq $target) { throw 'Installed Electron has no primary application window available for the product UI check' }
  }
  $socket = [System.Net.WebSockets.ClientWebSocket]::new()
  $socket.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(20)
  try {
    $socket.ConnectAsync([Uri]$target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).WaitAsync([TimeSpan]::FromSeconds(15)).GetAwaiter().GetResult()
    $script:devToolsRequestId = 0
    $null = Invoke-DevTools -Socket $socket -Method 'Page.enable'
    $null = Invoke-DevTools -Socket $socket -Method 'Runtime.enable'
    if ($target.url -eq 'about:blank') {
      $null = Invoke-DevTools -Socket $socket -Method 'Page.navigate' -Params @{ url = 'dsh-app://app/' }
    }
    $ui = $null
    $deadline = (Get-Date).AddMinutes(2)
    while ((Get-Date) -lt $deadline -and $null -eq $ui) {
      try {
        $ui = Invoke-PageExpression -Socket $socket -Expression '(() => ({ href: location.href, ready: document.readyState, productShell: !!document.querySelector("[data-mlh-product-shell=true]") }))()'
        if ($ui.href -ne 'dsh-app://app/' -or $ui.ready -ne 'complete' -or -not $ui.productShell) { $ui = $null }
      } catch { $ui = $null }
      if ($null -eq $ui) { Start-Sleep -Seconds 2 }
    }
    if ($null -eq $ui) { throw 'Installed dsh-app://app did not render the CollWe product shell' }
    $api = Invoke-PageExpression -Socket $socket -Expression @'
(async () => {
  const rows = []
  for (const path of ['/api/mlh/mount.js', '/api/mlh/presentation.css', '/api/longterm/board', '/api/collwe/maas/session', '/api/collwe/models', '/api/open-design/status']) {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' })
    const body = await response.text()
    let state = ''
    let daemonUrl = ''
    if (path.endsWith('/status')) {
      try {
        const runtime = JSON.parse(body)
        state = runtime.state || ''
        daemonUrl = runtime.daemonUrl || ''
      } catch {}
    }
    rows.push({ path, status: response.status, bodyLength: body.length, contentType: response.headers.get('content-type') || '', state, daemonUrl })
  }
  return rows
})()
'@
    $daemon = $null
    foreach ($route in $api) {
      if ($route.status -ne 200 -or $route.bodyLength -lt 20) { throw "Installed Host API check failed for $($route.path) (HTTP $($route.status))" }
      $expectedType = if ($route.path.EndsWith('.js')) { 'javascript' } elseif ($route.path.EndsWith('.css')) { 'text/css' } else { 'application/json' }
      if ($route.contentType -notlike "*$expectedType*") { throw "Installed Host returned an unexpected content type for $($route.path)" }
      if ($route.path -eq '/api/open-design/status') {
        if ($route.state -ne 'ready') { throw "Installed OpenDesign is not ready ($($route.state))" }
        $daemon = $route.daemonUrl
      }
    }
    'Installed dsh-app product shell rendered; authenticated Host served CollWe assets, Task data, model and account routes, and OpenDesign status' | Add-Content -LiteralPath $log
    $canvas = Invoke-RestMethod -Uri 'http://127.0.0.1:17371/health' -TimeoutSec 15
    if (-not $canvas.ok -or $canvas.protocolVersion -ne 12) { throw 'Installed Infinite Canvas service failed its health check' }
    'Installed Infinite Canvas responded on its loopback endpoint' | Add-Content -LiteralPath $log
    $manifest = Get-Content -LiteralPath (Join-Path $installDir 'resources/collwe/collwe-manifest.json') -Raw | ConvertFrom-Json
    $runtime = Join-Path $dataDir "collwe-runtime/$($manifest.collweCommit)"
    $installedNode = Join-Path $runtime 'node24/node.exe'
    & $installedNode (Join-Path $repo 'scripts/windows/verify-creative-projects.mjs') $runtime $daemon $testRoot | Tee-Object -FilePath $log -Append
    if ($LASTEXITCODE -ne 0) { throw 'Installed creative project smoke failed' }
    $screenshot = Invoke-DevTools -Socket $socket -Method 'Page.captureScreenshot' -Params @{ format = 'png' }
    if (-not $screenshot.data) { throw 'Installed product did not return a window screenshot' }
    [System.IO.File]::WriteAllBytes((Join-Path $logDir 'installed-window.png'), [Convert]::FromBase64String($screenshot.data))

  } finally { $socket.Dispose() }
} finally {
  if (-not $process.HasExited) {
    & taskkill.exe /PID $process.Id /T /F | Out-Null
  }
  if ($null -eq $previousAppData) { Remove-Item Env:APPDATA -ErrorAction SilentlyContinue } else { $env:APPDATA = $previousAppData }
}
$marker = Join-Path $dataDir 'collwe-upgrade-marker.txt'
Set-Content -LiteralPath $marker -Value 'preserve'
Install-App
if (-not (Test-Path -LiteralPath $marker)) { throw 'Upgrade removed the user data directory' }
'Same-path upgrade preserved a user-data marker' | Add-Content -LiteralPath $log

$hash = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
Copy-Item -LiteralPath $installer.FullName -Destination $artifactDir
"$hash  $($installer.Name)" | Set-Content -LiteralPath (Join-Path $artifactDir 'SHA256SUMS.txt')
$manifest = Get-Content -LiteralPath (Join-Path $env:COLLWE_PRODUCT_STAGE 'collwe-manifest.json') -Raw | ConvertFrom-Json
$manifest | Add-Member -NotePropertyName sha256 -NotePropertyValue $hash
$manifest | Add-Member -NotePropertyName installer -NotePropertyValue $installer.Name
$manifest | Add-Member -NotePropertyName runId -NotePropertyValue $env:GITHUB_RUN_ID
$manifest | Add-Member -NotePropertyName runAttempt -NotePropertyValue $env:GITHUB_RUN_ATTEMPT
$manifest | Add-Member -NotePropertyName nodeVersion -NotePropertyValue (node --version)
$manifest | Add-Member -NotePropertyName pnpmVersion -NotePropertyValue (pnpm --version)
$manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $artifactDir 'manifest.json')
Copy-Item -LiteralPath $log -Destination $artifactDir
