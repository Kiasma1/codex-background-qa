#requires -Version 7.2
<#
.SYNOPSIS
Install Background QA for the current Codex user. No administrator rights needed.
.EXAMPLE
pwsh -NoProfile -File ./install.ps1 -CheckOnly
.EXAMPLE
pwsh -NoProfile -File ./install.ps1 -SkillOnly
#>
[CmdletBinding()]
param([switch]$CheckOnly, [switch]$SkillOnly)
$ErrorActionPreference = 'Stop'
$backup = $null
$src = Join-Path $PSScriptRoot 'skills/background-qa'
$setup = Join-Path $src 'scripts/setup.ps1'
if ($CheckOnly) { & $setup -CheckOnly; return }
$target = [IO.Path]::GetFullPath((Join-Path $HOME '.agents/skills/background-qa'))
$legacy = @{
    'FB56FC403150CBEC374A4734F88D2013F75B9E02D2648B769C65A94DF6810975' = 'be75cb8'
    '9FECB97FEA0DAB68D1465682973F6269148014D2A5D6BF01171BB7A006FBE436' = 'windows-retry-preview'
    'ADB6BEE6024D63AA8D906389D1BC5BBC3E79EAFB7A619B5ABF13E8B9346F471B' = 'network-retry-preview'
    '3501BEE65B4D41EC977D9D07ACD1EE4013042332534190BBE8E52611882D5A28' = '6f1587e'
    'D9FCE09D5C8D6A07EBC669B06D7D9BD24A6C1B51DA7D643B48E43E33878DA67A' = 'backup-preview'
    '4A2D8C4D96B8B513C422EEAD0D7B02088E73302F631F3ED8EAEA7B3D629DA228' = 'g5-local'
    '65CD4BA43F01BF17631BA06B19900BC115F6CA28177C8C84E4A8D9AC81D124D2' = 'k3-local'
    '5A3FFBAF28C0D6838B216299DEDEECFECCDD2145D02E4B93F7DCC1FC5989A12F' = 'k5-local'
    'C36A17AD00A1F589532B4070B08EB416C0DAF403D58F993B31AF631CD8F2BA02' = 'g3-local'
    '84C665ED7A5FDD765E74AA55237F0A9B3099124DAF7A50709D7EAFA3F4FC3CCE' = 'preview'
    '59E9733AE978E03AA55B90E74DD1377D52BDE6894C52250FA17CDA93F8598736' = '9d47146'
    '7BE8E703EA864FF8F83A7DDE60C7EFB1A31A3B6F2DADCB99E0565274DE0DDA5E' = '0d99cd2'
    '510FBFCEEEC6DC08307C7FF5EA3DB6D38A68CE82506615C81EE780DECBBE0739' = '634e178'
    'FED4339EBE38867DAF6A1F91CC038CF19EA0CB66747102EB6B2622AB82D10D4E' = 'typex-preview'
}

function Get-SkillDigest([string]$Root) {
    # Exact relative names and LF-normalized text. Never follow an existing link.
    $items = Get-ChildItem -LiteralPath $Root -Force -Recurse
    if ($items | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) {
        throw 'The skill contains linked files or folders. Nothing was replaced.'
    }
    [string[]]$rows = foreach ($item in $items) {
        $relative = [IO.Path]::GetRelativePath($Root, $item.FullName).Replace('\','/')
        if ($item.PSIsContainer) { "$relative/"; continue }
        if ($item.Length -gt 1MB) {throw "Unrecognized local file: $relative"}
        $body = [IO.File]::ReadAllText($item.FullName).Replace("`r`n","`n")
        $sum = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($body))
        "$relative $([Convert]::ToHexString($sum))"
    }
    [Array]::Sort($rows,[StringComparer]::Ordinal)
    $bytes = [Text.Encoding]::UTF8.GetBytes(($rows -join "`n"))
    [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
}

# Only migrate a known, unmodified build. Preserve the entire old tree.
if (Test-Path -LiteralPath $target) {
    if ((Get-Item -LiteralPath $target -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "The installed skill is a link. Update its source instead: $target"
    }
    $digest = Get-SkillDigest $target
    if ($digest -ne (Get-SkillDigest $src)) {
        if (!$legacy.ContainsKey($digest)) { throw "Unrecognized or modified skill. No files changed. Compare with $target" }
        & $setup -CheckOnly
        $backupRoot = [IO.Path]::GetFullPath((Join-Path $HOME '.background-qa-backups'))
        $null = [IO.Directory]::CreateDirectory($backupRoot)
        foreach ($part in @('.agents','.agents/skills','.background-qa-backups')) {
            if ((Get-Item -LiteralPath (Join-Path $HOME $part) -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Linked directory detected: $part. No migration attempted."
            }
        }
        $backup = Join-Path $backupRoot ($legacy[$digest] + '-' + [guid]::NewGuid().ToString('N'))
        if ((Resolve-Path -LiteralPath $target).ProviderPath -ne $target -or
            [IO.Path]::GetDirectoryName($backup) -ne $backupRoot -or
            (Get-SkillDigest $target) -ne $digest) {throw 'Migration path or files changed.'}
        [IO.Directory]::Move($target,$backup)
        Write-Host "Previous skill backed up to $backup"
    }
}
try {
    & $setup -RegisterUser -SkillOnly:$SkillOnly
} catch {
    if ($backup -and !(Test-Path -LiteralPath $target) -and
        (Resolve-Path -LiteralPath $backup).ProviderPath -eq $backup -and
        [IO.Path]::GetDirectoryName($backup) -eq $backupRoot) {
        [IO.Directory]::Move($backup,$target)
        Write-Host 'Restored the previous skill.'
    }
    throw
}
if (!(Test-Path -LiteralPath (Join-Path $target 'SKILL.md')) -or
    (Get-SkillDigest $src) -ne (Get-SkillDigest $target)) { throw 'Installed file verification failed.' }
Write-Host 'Ready. In Codex, try: $background-qa Test the main user journey in the background.' -ForegroundColor Green
