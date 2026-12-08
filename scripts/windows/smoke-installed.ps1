$ErrorActionPreference = 'Stop'
$repo = (Get-Location).Path
$buildRoot = Join-Path $repo 'deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts'
$installers = @(Get-ChildItem -LiteralPath $buildRoot -Filter 'CollWe-*-win-x64-unsigned.exe' -File)
if ($installers.Count -ne 1) { throw "Expected one unsigned CollWe installer, found $($installers.Count)" }
$installer = $installers[0]
$testRoot = Join-Path $env:RUNNER_TEMP "collwe-install-$env:GITHUB_RUN_ID-$env:GITHUB_RUN_ATTEMPT"
$installDir = Join-Path $testRoot 'app'
$dataDir = Join-Path $testRoot 'data'
$logDir = Join-Path $repo '.packaging/windows/smoke'
$artifactDir = Join-Path $repo '.packaging/windows/artifacts'
New-Item -ItemType Directory -Force $installDir, $dataDir, $logDir, $artifactDir | Out-Null
$log = Join-Path $logDir 'installation.txt'

function Install-App {
  $install = Start-Process -FilePath $installer.FullName -ArgumentList @('/S', "/D=$installDir") -Wait -PassThru
  if ($install.ExitCode -ne 0) { throw "Installer failed with exit code $($install.ExitCode)" }
}
Install-App
$exe = Join-Path $installDir 'CollWe.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw 'Installer did not produce CollWe.exe in the selected directory' }
"Silent installation created CollWe.exe" | Set-Content -LiteralPath $log
$env:DSH_HOME = $dataDir
$process = Start-Process -FilePath $exe -PassThru
try {
  $profile = Join-Path $dataDir 'profiles/desktop/package.json'
  $deadline = (Get-Date).AddMinutes(3)
  while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $profile)) {
    if ($process.HasExited) { throw "Installed application exited with code $($process.ExitCode)" }
    Start-Sleep -Seconds 2
    $process.Refresh()
  }
  if (-not (Test-Path -LiteralPath $profile)) { throw 'Installed application did not initialize the desktop profile' }
  $profileManifest = Get-Content -LiteralPath $profile -Raw | ConvertFrom-Json
  foreach ($bundle in @('@local/dsh-wayfinder', '@local/dsh-collwe-models', '@local/dsh-open-design', '@local/dsh-infinite-canvas')) {
    if ($bundle -notin $profileManifest.dsh.profile.bundles) { throw "Installed profile lacks $bundle" }
  }
  Start-Sleep -Seconds 15
  $process.Refresh()
  if ($process.HasExited) { throw "Installed application exited with code $($process.ExitCode)" }
  'Installed process remained alive and desktop profile contains all four CollWe bundles' | Add-Content -LiteralPath $log
} finally {
  if (-not $process.HasExited) {
    & taskkill.exe /PID $process.Id /T /F | Out-Null
  }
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
