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
# The installer is kept the moment it exists. A later check that fails must
# not throw away a build that already produced an installer.
$hash = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
Copy-Item -LiteralPath $installer.FullName -Destination $artifactDir -Force
"$hash  $($installer.Name)" | Set-Content -LiteralPath (Join-Path $artifactDir 'SHA256SUMS.txt')
$stageManifest = Get-Content -LiteralPath (Join-Path $env:COLLWE_PRODUCT_STAGE 'collwe-manifest.json') -Raw | ConvertFrom-Json
$stageManifest | Add-Member -NotePropertyName sha256 -NotePropertyValue $hash
$stageManifest | Add-Member -NotePropertyName installer -NotePropertyValue $installer.Name
$stageManifest | Add-Member -NotePropertyName runId -NotePropertyValue $env:GITHUB_RUN_ID
$stageManifest | Add-Member -NotePropertyName runAttempt -NotePropertyValue $env:GITHUB_RUN_ATTEMPT
$stageManifest | Add-Member -NotePropertyName nodeVersion -NotePropertyValue (node --version)
$stageManifest | Add-Member -NotePropertyName pnpmVersion -NotePropertyValue (pnpm --version)
$stageManifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $artifactDir 'manifest.json')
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

  # Electron announces its loopback DevTools endpoint on stderr. The
  # DevToolsActivePort file is written by some builds only, so the
  # announcement is the primary source and the file is the fallback. The
  # failure message carries the stderr tail, because that is where the next
  # failure would explain itself.
  $debugPort = 0
  $deadline = (Get-Date).AddMinutes(2)
  while ((Get-Date) -lt $deadline -and $debugPort -lt 1) {
    $stderrText = ''
    try { $stderrText = (Get-Content -LiteralPath $stderrLog -Raw) } catch {}
    $announced = [regex]::Match($stderrText, 'DevTools listening on ws://127\.0\.0\.1:(\d+)/')
    if ($announced.Success) {
      $parsed = 0
      if ([int]::TryParse($announced.Groups[1].Value, [ref]$parsed) -and $parsed -ge 1 -and $parsed -le 65535) { $debugPort = $parsed }
    }
    if ($debugPort -lt 1) {
      $activePortFile = Get-ChildItem -LiteralPath $appDataDir -Filter 'DevToolsActivePort' -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($null -ne $activePortFile) {
        $portLines = @(Get-Content -LiteralPath $activePortFile.FullName)
        $parsed = 0
        if ($portLines.Count -ge 1 -and [int]::TryParse($portLines[0], [ref]$parsed) -and $parsed -ge 1 -and $parsed -le 65535) { $debugPort = $parsed }
      }
    }
    if ($debugPort -lt 1) { Start-Sleep -Seconds 1 }
  }
  if ($debugPort -lt 1) {
    $stderrText = ''
    try { $stderrText = (Get-Content -LiteralPath $stderrLog -Raw) } catch {}
    throw "Installed Electron did not expose its loopback-only smoke DevTools endpoint. stderr tail: $stderrText"
  }
  $debugOrigin = "http://127.0.0.1:$debugPort"
  $debugTargets = @()
  $deadline = (Get-Date).AddMinutes(1)
  while ((Get-Date) -lt $deadline -and $debugTargets.Count -eq 0) {
    try {
      $raw = Invoke-RestMethod -Uri "$debugOrigin/json/list" -TimeoutSec 5
      # The endpoint answers with a JSON array, and that array can arrive as
      # one element or as many. The list is flattened before a target is
      # picked, because a target that is still an array cannot be cast to a
      # Uri and the whole array would be passed to the cast.
      foreach ($entry in @($raw)) {
        if ($entry -is [System.Array]) { $debugTargets += @($entry) } else { $debugTargets += $entry }
      }
    } catch { Start-Sleep -Seconds 1 }
  }
  if ($debugTargets.Count -eq 0) { throw 'Installed Electron DevTools endpoint did not enumerate a window' }
  $pages = @($debugTargets | Where-Object { $_.type -eq 'page' })
  $target = @($pages | Where-Object { $_.url -eq 'dsh-app://app/' } | Select-Object -First 1)[0]
  if ($null -eq $target) {
    $target = @($pages | Where-Object { $_.url -eq 'about:blank' } | Select-Object -First 1)[0]
    if ($null -eq $target) { throw 'Installed Electron has no primary application window available for the product UI check' }
  }
  $socket = [System.Net.WebSockets.ClientWebSocket]::new()
  $socket.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(20)
  try {
    $socket.ConnectAsync([Uri]($target.webSocketDebuggerUrl), [Threading.CancellationToken]::None).WaitAsync([TimeSpan]::FromSeconds(15)).GetAwaiter().GetResult()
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
    # The canvas launcher publishes the address it really started. The Host
    # route is the only source of that address, so the smoke never names a
    # port of its own.
    $canvasUrl = $null
    $canvasProblem = ''
    $deadline = (Get-Date).AddMinutes(3)
    while ((Get-Date) -lt $deadline -and -not $canvasUrl) {
      $canvasState = Invoke-PageExpression -Socket $socket -Expression "(async () => { try { const r = await fetch('/api/infinite-canvas/status', { credentials: 'same-origin', cache: 'no-store' }); const b = await r.json(); return { status: r.status, state: b.state || '', url: b.url || '', error: b.error || '' } } catch (e) { return { status: 0, state: 'unreadable', url: '', error: String((e && e.message) || e) } } })()"
      if ($canvasState.state -eq 'ready' -and $canvasState.url) { $canvasUrl = $canvasState.url }
      elseif ($canvasState.state -eq 'error' -or $canvasState.state -eq 'stopped') {
        $canvasProblem = "state=$($canvasState.state) error=$($canvasState.error)"
        break
      }
      else { Start-Sleep -Seconds 3 }
    }
    if (-not $canvasUrl) {
      # The workbench explains itself in its own log. That log is kept with the
      # diagnostics so the next failure says why instead of only that the
      # address never appeared.
      $canvasLog = Join-Path $dataDir 'infinite-canvas-data/service.log'
      $canvasTail = ''
      try { $canvasTail = (Get-Content -LiteralPath $canvasLog -Tail 40) -join " | " } catch {}
      try { Copy-Item -LiteralPath $canvasLog -Destination (Join-Path $logDir 'canvas-service.log') -ErrorAction SilentlyContinue } catch {}
      throw "Installed Host did not publish a ready Infinite Canvas address. $canvasProblem canvas log: $canvasTail"
    }

    $api = Invoke-PageExpression -Socket $socket -Expression @'
(async () => {
  const rows = []
  for (const path of ['/api/mlh/mount.js', '/api/mlh/presentation.css', '/api/longterm/board', '/api/collwe/maas/session', '/api/collwe/models', '/api/open-design/status', '/api/infinite-canvas/status']) {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' })
    const body = await response.text()
    let state = ''
    let daemonUrl = ''
    let canvasUrl = ''
    let mcpRegistered = false
    let mcpUrl = ''
    let signedIn = false
    let apiKeyBound = false
    let provider = ''
    let modelCount = 0
    let goalCount = 0
    try {
      const payload = JSON.parse(body)
      if (path.endsWith('/status')) {
        state = payload.state || ''
        daemonUrl = payload.daemonUrl || ''
        canvasUrl = payload.url || ''
        if (payload.mcp) {
          mcpRegistered = payload.mcp.registered === true
          mcpUrl = payload.mcp.url || ''
        }
      }
      if (path === '/api/collwe/maas/session') {
        signedIn = payload.signedIn === true
        apiKeyBound = payload.apiKeyBound === true
        provider = payload.provider || ''
      }
      if (path === '/api/collwe/models') {
        const categories = payload.categories || {}
        modelCount = ['text', 'image', 'video'].reduce((sum, key) => sum + (Array.isArray(categories[key]) ? categories[key].length : 0), 0)
      }
      if (path === '/api/longterm/board') {
        goalCount = Array.isArray(payload.goals) ? payload.goals.length : 0
      }
    } catch {}
    rows.push({ path, status: response.status, bodyLength: body.length, contentType: response.headers.get('content-type') || '', state, daemonUrl, canvasUrl, mcpRegistered, mcpUrl, signedIn, apiKeyBound, provider, modelCount, goalCount })
  }
  return rows
})()
'@
    $daemon = $null
    $account = $null
    $catalog = $null
    foreach ($route in $api) {
      if ($route.status -ne 200 -or $route.bodyLength -lt 20) { throw "Installed Host API check failed for $($route.path) (HTTP $($route.status))" }
      $expectedType = if ($route.path.EndsWith('.js')) { 'javascript' } elseif ($route.path.EndsWith('.css')) { 'text/css' } else { 'application/json' }
      if ($route.contentType -notlike "*$expectedType*") { throw "Installed Host returned an unexpected content type for $($route.path)" }
      if ($route.path -eq '/api/open-design/status') {
        if ($route.state -ne 'ready') { throw "Installed OpenDesign is not ready ($($route.state))" }
        $daemon = $route.daemonUrl
      }
      if ($route.path -eq '/api/infinite-canvas/status') {
        if ($route.state -ne 'ready') { throw "Installed Infinite Canvas is not ready ($($route.state))" }
        if ($route.canvasUrl -ne $canvasUrl) { throw "Installed Host published two Infinite Canvas addresses ($($route.canvasUrl) and $canvasUrl)" }
        if (-not $route.mcpRegistered) { throw 'Installed Host did not register the canvas MCP server' }
        if ($route.mcpUrl -ne "$canvasUrl/mcp") { throw "Installed canvas MCP server points at the wrong address ($($route.mcpUrl))" }
      }
      if ($route.path -eq '/api/collwe/maas/session') { $account = $route }
      if ($route.path -eq '/api/collwe/models') { $catalog = $route }
    }
    if (-not $account.provider) { throw 'Installed Host did not report the CollWe account provider' }
    "Installed account route: provider=$($account.provider) signedIn=$($account.signedIn) apiKeyBound=$($account.apiKeyBound)" | Add-Content -LiteralPath $log
    "Installed unified model directory: $($catalog.modelCount) models routable in the real catalog" | Add-Content -LiteralPath $log
    'Installed dsh-app product shell rendered; authenticated Host served CollWe assets, Task data, model and account routes, and OpenDesign status' | Add-Content -LiteralPath $log

    # A real goal, a real DSH session and a real task. The session is created
    # by the installed Host itself, and the task carries the executor and the
    # reviewer roles the product really runs with.
    $created = Invoke-PageExpression -Socket $socket -Expression @'
(async () => {
  const destination = 'Prove the installed Host owns a real DSH session and a real task'
  const contract = {
    version: 1,
    destination,
    background: 'Acceptance of the product after the installer started it',
    constraints: 'No paid call is made.',
    deliverables: 'smoke.txt',
    allowedConclusions: 'PASS,REVISE,REJECT,BLOCKED',
    criteria: [{ id: 'C1', text: 'The installed Host creates a real goal, a real DSH session and a real task.' }],
  }
  const post = async (path, body) => {
    const response = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: response.status, body: await response.text() }
  }
  const goal = await post('/api/longterm/goals', { title: 'Windows install smoke', goal: destination, contract })
  let goalView = null
  try { goalView = JSON.parse(goal.body) } catch {}
  if (!goalView || typeof goalView.id !== 'string') return { ok: false, stage: 'goal', status: goal.status, body: goal.body.slice(0, 400) }
  const task = await post('/api/longterm/tasks', { title: 'Windows install smoke task', objective: 'Record the installed task, its DSH session and its reviewer role', longTermId: goalView.id })
  let taskView = null
  try { taskView = JSON.parse(task.body) } catch {}
  return {
    ok: true,
    goalId: goalView.id,
    taskStatus: task.status,
    taskId: taskView && taskView.taskId ? taskView.taskId : '',
    taskError: taskView && taskView.error ? taskView.error : task.body.slice(0, 400),
  }
})()
'@
    if (-not $created.ok) { throw "Installed Host could not create a real goal (HTTP $($created.status)): $($created.body)" }
    if ($created.taskStatus -ne 200 -or -not $created.taskId) { throw "Installed Host could not create a real task (HTTP $($created.taskStatus)): $($created.taskError)" }
    $boardExpression = @'
(async () => {
  const response = await fetch('/api/longterm/board?id=__GOAL__', { credentials: 'same-origin', cache: 'no-store' })
  const payload = await response.json()
  const goal = payload.goal || {}
  const tasks = Array.isArray(goal.tasks) ? goal.tasks : []
  const task = tasks[0] || {}
  return {
    dshSessionId: goal.dshSessionId || '',
    ownerSessionId: goal.ownerSessionId || '',
    taskCount: tasks.length,
    taskPhase: task.phase || '',
    executorRole: task.executor ? task.executor.role : '',
    reviewerRole: task.reviewer ? task.reviewer.role : '',
    reviewerSkills: task.reviewer && Array.isArray(task.reviewer.skills) ? task.reviewer.skills.join(',') : '',
    attemptBudget: task.attemptBudget || 0,
    attemptCount: task.attemptCount || 0,
  }
})()
'@
    $boardExpression = $boardExpression -replace '__GOAL__', $created.goalId
    $taskState = $null
    $deadline = (Get-Date).AddMinutes(3)
    while ((Get-Date) -lt $deadline) {
      $taskState = Invoke-PageExpression -Socket $socket -Expression $boardExpression
      if ($taskState.dshSessionId) { break }
      Start-Sleep -Seconds 3
    }
    if (-not $taskState.dshSessionId) { throw 'Installed Host did not create a real DSH session for the smoke goal' }
    if ($taskState.taskCount -lt 1) { throw 'Installed Host did not record the smoke task' }
    if ($taskState.executorRole -ne 'executor') { throw "Installed task has no executor role ($($taskState.executorRole))" }
    if ($taskState.reviewerRole -ne 'reviewer') { throw "Installed task has no reviewer role ($($taskState.reviewerRole))" }
    if ($taskState.reviewerSkills -notlike '*independent-review*') { throw "Installed reviewer does not carry the independent-review skill ($($taskState.reviewerSkills))" }
    "Installed DSH session $($taskState.dshSessionId) owns the smoke task with executor and reviewer roles (attempt budget $($taskState.attemptBudget))" | Add-Content -LiteralPath $log

    $canvas = Invoke-RestMethod -Uri "$canvasUrl/health" -TimeoutSec 15
    if (-not $canvas.ok -or $canvas.protocolVersion -ne 12) { throw 'Installed Infinite Canvas service failed its health check' }
    "Installed Infinite Canvas responded on the address the Host published, and its MCP server was registered on that address" | Add-Content -LiteralPath $log
    $manifest = Get-Content -LiteralPath (Join-Path $installDir 'resources/collwe/collwe-manifest.json') -Raw | ConvertFrom-Json
    $runtime = Join-Path $dataDir "collwe-runtime/$($manifest.collweCommit)"
    $installedNode = Join-Path $runtime 'node24/node.exe'
    & $installedNode (Join-Path $repo 'scripts/windows/verify-creative-projects.mjs') $runtime $daemon $testRoot $canvasUrl | Tee-Object -FilePath $log -Append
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

Copy-Item -LiteralPath $log -Destination $artifactDir -Force
