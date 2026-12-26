#requires -Version 7.2
# Exercise clean install, reinstall, local edits and a known upgrade without downloads.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$base = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$profileDir = Join-Path $base ('bgqa test-' + [guid]::NewGuid().ToString('N'))
$source = Split-Path -Parent $PSScriptRoot
$target = Join-Path $profileDir '.agents/skills/background-qa'
$pwsh = Join-Path $PSHOME 'pwsh.exe'
$prior = $env:USERPROFILE
function Invoke-TestInstaller {
    $log = & $pwsh -NoProfile -NonInteractive -File (Join-Path $source 'install.ps1') -SkillOnly 2>&1
    if ($LASTEXITCODE) {throw ($log -join [Environment]::NewLine)}
    if (($log -join ' ') -notmatch 'Ready\.') { throw 'No installation receipt' }
}
function Set-TestProfile([string]$Path) {
    $null = [IO.Directory]::CreateDirectory($Path)
    $env:USERPROFILE = $Path
    $childHome = & $pwsh -NoProfile -NonInteractive -Command 'Write-Output $HOME'
    if ($childHome -ne $Path) {throw 'Could not isolate the test user profile.'}
}
function Get-TestInventory([string]$Root) {
    $items = Get-ChildItem -LiteralPath $Root -File -Recurse -Force | ForEach-Object {
        [IO.Path]::GetRelativePath($Root, $_.FullName) + ' ' + (Get-FileHash -LiteralPath $_.FullName).Hash
    }
    ($items | Sort-Object) -join "`n"
}
function Assert-InstallRefused([string]$Root) {
    $before = Get-TestInventory $Root
    $log = & $pwsh -NoProfile -NonInteractive -File (Join-Path $source 'install.ps1') -SkillOnly 2>&1
    if (!$LASTEXITCODE -or ($log -join ' ') -notmatch 'Unrecognized or modified' -or
        (Get-TestInventory $Root) -cne $before) {throw 'Local edit protection failed.'}
    # Do not leak an expected nonzero exit to the enclosing GitHub Actions step.
    $global:LASTEXITCODE = 0
}
function Test-PriorUpgrade([string]$Commit) {
    $tree = "${Commit}:skills/background-qa"
    if (!(Test-Path -LiteralPath (Join-Path $source '.git')) -or !(Get-Command git.exe -ErrorAction SilentlyContinue)) {
        Write-Host 'SKIP: upgrade fixture requires a local Git clone.'
        return
    }
    git.exe -C $source cat-file -e $tree 2>$null
    if ($LASTEXITCODE) {
        Write-Host "SKIP: upgrade fixture requires local history containing $Commit."
        $global:LASTEXITCODE = 0
        return
    }
    $zip = Join-Path $profileDir "$Commit.zip"
    git.exe -C $source archive --format=zip --output=$zip $tree
    if ($LASTEXITCODE) {throw 'Could not export the prior skill.'}
    $custom = Join-Path $profileDir "custom-$Commit"
    Set-TestProfile $custom
    $modified = Join-Path $custom '.agents/skills/background-qa'
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $modified)
    Set-Content -LiteralPath (Join-Path $modified 'local.txt') -Value 'Keep this extra file.'
    Assert-InstallRefused $modified
    $user = Join-Path $profileDir "upgrade-$Commit"
    Set-TestProfile $user
    $installed = Join-Path $user '.agents/skills/background-qa'
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $installed)
    $old = Get-TestInventory $installed
    Invoke-TestInstaller
    $backups = @(Get-ChildItem -LiteralPath (Join-Path $user '.background-qa-backups') -Directory)
    if ($backups.Count -ne 1 -or (Get-TestInventory $backups[0].FullName) -cne $old -or
        (Get-TestInventory $installed) -cne (Get-TestInventory (Join-Path $source 'skills/background-qa'))) {
        throw 'Upgrade failed to preserve the earlier skill or install the current files.'
    }
    Write-Host "PASS: custom files protected, upgrade from $Commit and full backup verification."
}
try {
    Set-TestProfile $profileDir
    Invoke-TestInstaller
    $doc = Join-Path $target 'SKILL.md'
    if (!(Test-Path -LiteralPath $doc) -or (Test-Path -LiteralPath (Join-Path $profileDir '.background-qa'))) {
        throw 'Expected only user skill files.'
    }
    Invoke-TestInstaller
    $cli = Join-Path $target 'scripts/knowledge-cli.mjs'
    $state = & node $cli sync-status | ConvertFrom-Json
    if ($LASTEXITCODE -or $state.status -ne 'disabled') {throw 'Backup must start disabled.'}
    $store = Join-Path $profileDir 'QA store'
    if ((& node -p 'require("os").homedir()') -ne $profileDir) {throw 'Node profile is not isolated.'}
    $init = & node $cli init $store | ConvertFrom-Json
    if ($LASTEXITCODE -or $init.indexed -ne 0) {throw 'Failed to initialize an empty knowledge store.'}
    $second = Join-Path $profileDir 'Other store'
    $null = & node $cli init $second 2>&1
    if (!$LASTEXITCODE -or (Test-Path -LiteralPath $second)) {throw 'Existing configuration was not protected.'}
    $state = & node $cli check | ConvertFrom-Json
    if ($LASTEXITCODE -or $state.patterns -ne 0 -or $state.version -ne $init.version) {throw 'Knowledge check failed.'}
    $start = & node $cli begin $source --build fixture | ConvertFrom-Json
    if ($LASTEXITCODE -or !$start.session) {throw 'Could not start a QA session.'}
    $sample = '{"build":"fixture","reviewed":false,"checks":[{"id":"INIT","expect":"Local store opens","status":"pass","evidence":"Empty store verified"}]}'
    $done = $sample | & node $cli finish $start.session - | ConvertFrom-Json
    if ($LASTEXITCODE) {throw 'Could not close a QA session.'}
    if ($done.backup.status -ne 'disabled' -or (Test-Path -LiteralPath (Join-Path $profileDir '.background-qa/knowledge-backup.json'))) {throw 'Backup enabled without consent.'}
    $audit = & node $cli audit $start.session | ConvertFrom-Json
    if ($LASTEXITCODE -or !$audit.ok) {throw 'Could not audit a QA session.'}
    Write-Host 'PASS: new knowledge store, configuration protection and round-trip QA session.'
    Add-Content -LiteralPath $doc -Value 'Local edit for preservation test.'
    Assert-InstallRefused $target
    Write-Host 'PASS: clean installation, reinstall, local edit protection.'
    Test-PriorUpgrade 'c49bb8acd98d7621f1294b9b8cb4c3fd64789ea6'
    Test-PriorUpgrade '9d47146cab36df885eb178d11e93b8a7a8d01e6e'
    Test-PriorUpgrade '0d99cd2d46b8170c39778daeb2c64b186e210fc1'
    Test-PriorUpgrade '634e17868efb79c68106b4aa72a3978378a26a52'
    Test-PriorUpgrade '6f1587ee4ad38af84a27e93385c93354af6c8995'
    Test-PriorUpgrade '13a52e99ea37950545283a2088a2ecaff2032873'
    Test-PriorUpgrade 'be75cb81e9a22a60310c48eecc91650e1d8c3fe5'
} finally {
    $env:USERPROFILE = $prior
    if ((Resolve-Path -LiteralPath $profileDir).ProviderPath -eq $profileDir -and
        [IO.Path]::GetDirectoryName($profileDir) -eq $base -and
        [IO.Path]::GetFileName($profileDir) -match '^bgqa test-[a-f0-9]{32}$' -and
        !((Get-Item -LiteralPath $profileDir).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $profileDir -Recurse -Force
    }
}
