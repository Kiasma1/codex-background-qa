#requires -Version 7.2
<#
.SYNOPSIS
Install Background QA for the current user. No administrator rights needed.
.EXAMPLE
pwsh -NoProfile -File ./install.ps1 -CheckOnly
.EXAMPLE
pwsh -NoProfile -File ./install.ps1 -SkillOnly -SkillsDir "$HOME/.claude/skills"
#>
[CmdletBinding()]
param([switch]$CheckOnly, [switch]$SkillOnly, [string]$SkillsDir)
$ErrorActionPreference = 'Stop'
$setup = Join-Path $PSScriptRoot 'skills/background-qa/scripts/setup.ps1'
& $setup -RegisterUser -CheckOnly:$CheckOnly -SkillOnly:$SkillOnly -SkillsDir $SkillsDir
if (!$CheckOnly) {
    Write-Host 'Ready. Ask your agent to use background-qa for a user journey in the background.' -ForegroundColor Green
}
