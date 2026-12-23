#requires -Version 7.2
# Exercise a clean profile, a second install and local-edit protection without downloads.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$base = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$profileDir = Join-Path $base ('bgqa test-' + [guid]::NewGuid().ToString('N'))
$null = [IO.Directory]::CreateDirectory($profileDir)
$source = Split-Path -Parent $PSScriptRoot
$target = Join-Path $profileDir '.agents/skills/background-qa'
$pwsh = Join-Path $PSHOME 'pwsh.exe'
$prior = $env:USERPROFILE
function Invoke-TestInstaller {
    $log = & $pwsh -NoProfile -NonInteractive -File (Join-Path $source 'install.ps1') -SkillOnly 2>&1
    if ($LASTEXITCODE) {throw ($log -join [Environment]::NewLine)}
    if (($log -join ' ') -notmatch 'Ready\.') { throw 'No installation receipt' }
}
try {
    $env:USERPROFILE = $profileDir
    $childHome = & $pwsh -NoProfile -NonInteractive -Command 'Write-Output $HOME'
    if ($childHome -ne $profileDir) {throw 'Could not isolate the test user profile.'}
    Invoke-TestInstaller
    $doc = Join-Path $target 'SKILL.md'
    if (!(Test-Path -LiteralPath $doc) -or (Test-Path -LiteralPath (Join-Path $profileDir '.background-qa'))) {
        throw 'Expected only user skill files.'
    }
    Invoke-TestInstaller
    Add-Content -LiteralPath $doc -Value 'Local edit for preservation test.'
    $before = (Get-FileHash -LiteralPath $doc).Hash
    $log = & $pwsh -NoProfile -NonInteractive -File (Join-Path $source 'install.ps1') -SkillOnly 2>&1
    if (!$LASTEXITCODE -or ($log -join ' ') -notmatch 'Unrecognized or modified' -or
        (Get-FileHash -LiteralPath $doc).Hash -ne $before) {throw 'Local edit protection failed.'}
    # The last child must fail to protect the edit. Do not leak its expected
    # nonzero exit code to an enclosing pwsh GitHub Actions step.
    $global:LASTEXITCODE = 0
    Write-Host 'PASS: clean installation, reinstall, local edit protection.'
} finally {
    $env:USERPROFILE = $prior
    if ((Resolve-Path -LiteralPath $profileDir).ProviderPath -eq $profileDir -and
        [IO.Path]::GetDirectoryName($profileDir) -eq $base -and
        [IO.Path]::GetFileName($profileDir) -match '^bgqa test-[a-f0-9]{32}$' -and
        !((Get-Item -LiteralPath $profileDir).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $profileDir -Recurse -Force
    }
}
