#requires -Version 7.0
# Optional Windows-only runtime provisioning. No admin or service registration.
[CmdletBinding()]
param([switch]$RegisterUser, [switch]$SkillOnly, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false # Check expected nonzero exits ourselves.
$src = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $HOME '.background-qa'
$dest = Join-Path $HOME '.agents\skills\background-qa'
$exeName = 'agent-workspace-windows.exe'
$hash = 'B440AA2344081D768AC0576DF506E882475BA33566496C35CE8BA18A35DE246E'
$files = @('SKILL.md','agents/openai.yaml','references/web.md','references/windows.md',
  'references/vision.md','references/windows-review.md','scripts/setup.ps1','scripts/selftest.mjs',
  'scripts/web.mjs','scripts/workspace.mjs','scripts/windows.mjs','scripts/vision.mjs','scripts/package-lock.json',
  'scripts/typex.mjs','scripts/typex_input.py','scripts/coverage.mjs','scripts/regression.mjs',
  'scripts/regression.test.mjs','scripts/workflow.mjs','scripts/report.mjs','scripts/workflow.test.mjs',
  'references/independent-qa.md','references/regression.md','references/knowledge.md',
  'scripts/knowledge.mjs','scripts/knowledge-cli.mjs','scripts/knowledge.test.mjs',
  'scripts/qa-session.mjs','scripts/knowledge-defaults.json',
  'scripts/knowledge-backup.mjs','scripts/knowledge-backup.test.mjs')
function Confirm-SkillFiles([string]$dir) {
  foreach ($file in $files) {
    $from = Join-Path $src $file
    $to = Join-Path $dir $file
    if (!(Test-Path -LiteralPath $to -PathType Leaf)) { throw "Incomplete skill directory. Missing file: $to" }
    if ((Get-Item -LiteralPath $to -Force).LinkType -or
      (Get-FileHash -LiteralPath $from).Hash -ne (Get-FileHash -LiteralPath $to).Hash) {
      throw "Different skill content. No overwrite: $to"
    }
  }
}
function Invoke-QaNode {
  & $node @args
  if ($LASTEXITCODE) {throw "Node check failed ($LASTEXITCODE)"}
}
function Confirm-QaLock([string]$file) {
  $lock = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json -AsHashtable
  if ($lock.name -ne 'background-qa-runtime' -or !$lock.packages -or
      $lock.packages['node_modules/agent-browser'].version -ne '0.45.1' -or
      $lock.packages['node_modules/@midscene/core'].version -ne '1.21.2') {
    throw "Unexpected runtime package versions in $file. No packages changed."
  }
}
function Confirm-QaPackages {
  # Match vision.mjs: load the CommonJS exports from the pinned core, even in an ESM project.
  $probe = @'
const { createRequire } = require('node:module');
const { resolve, dirname } = require('node:path');
const { statSync } = require('node:fs');
try {
  const core = resolve('node_modules/@midscene/core/package.json');
  const load = createRequire(core);
  if (load(core).version !== '1.21.2' ||
      load(resolve('node_modules/agent-browser/package.json')).version !== '0.45.1')
    throw Error('Package versions differ from the pinned versions.');
  const missing = [];
  const cli = '@agent-browser/cli-win32-x64-msvc';
  const candidates = [cli+'/bin/agent-browser.exe', 'agent-browser/node_modules/'+cli+'/bin/agent-browser.exe',
    'agent-browser/bin/agent-browser-win32-x64.exe'];
  if (!candidates.some(p => statSync(resolve('node_modules',p),{throwIfNoEntry:false})?.size))
    missing.push(cli+'@0.45.1');
  const shared = createRequire(load.resolve('@midscene/shared/common'));
  const sharp = shared.resolve('sharp');
  const native = '@img/sharp-win32-x64';
  const version = shared(resolve(dirname(sharp),'../package.json')).optionalDependencies[native];
  try { createRequire(sharp).resolve(native+'/sharp.node'); }
  catch { missing.push(native+'@'+version); }
  if (missing.length) console.log(missing.join(' '));
  else {
    shared('sharp');
    const { Agent } = load('@midscene/core/agent');
    const { defineActionTap, defineActionKeyboardPress } = load('@midscene/core/device');
    const { runWithMidsceneRunDir } = load('@midscene/shared/common');
    if (![Agent,defineActionTap,defineActionKeyboardPress,runWithMidsceneRunDir].every(f => typeof f === 'function'))
      throw Error('Midscene CommonJS export mismatch.');
  }
} catch (err) { console.error(err.message.split('\n')[0]); process.exitCode = 1; }
'@
  $repair = $false
  for ($pass = 0; $pass -le 2; $pass++) {
    $result = ($probe | & $node --input-type=commonjs - 2>&1) -join ' '
    $code = $LASTEXITCODE
    if (!$code -and !$result) { Write-Host 'Verified local npm runtime and native packages.'; return }
    $extra = @()
    if (!$code -and !$repair -and $result -match '^@(?:agent-browser/cli-win32-x64-msvc|img/sharp-win32-x64)@\d+\.\d+\.\d+( @img/sharp-win32-x64@\d+\.\d+\.\d+)?$') {
      # npm can skip optional platform packages even after a successful install.
      Write-Host "Repairing missing native dependencies: $result"
      $repair = $true
      $extra = @('--no-save') + ($result -split ' ')
    } elseif (!$code -or $pass -gt 0) {
      throw "Cannot verify dependencies in $runtime. Check Node x64 and npm optional packages. $result"
    } else { Write-Host "Preparing pinned npm packages in $runtime" }
    $npm = (Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (!$npm) { throw 'Missing npm.cmd. Install Node.js 24 x64 with npm and reopen PowerShell.' }
    & $npm install --ignore-scripts --include=optional --prefer-offline --no-audit --no-fund --fetch-retries=1 --registry=https://registry.npmjs.org @extra
    if ($LASTEXITCODE) {throw "npm install failed ($LASTEXITCODE). Check registry access and write permissions for $runtime, then retry."}
  }
}
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne 'X64') {
  throw 'This setup helper is for Windows x64. Web tests can also use the manual runtime described in references/web.md.'
}
$node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (!$node) {throw 'Missing node.exe. Install Node.js 24 x64 and reopen PowerShell.'}
Confirm-SkillFiles $src
$bundledLock = Join-Path $PSScriptRoot 'package-lock.json'
Confirm-QaLock $bundledLock
Invoke-QaNode -e "const [a,b]=process.versions.node.split('.').map(Number);if (process.arch!=='x64'||!(a>=24 || (a===22 && b>=12)))throw Error('Use Node x64 22.12+ LTS or 24+')"
Invoke-QaNode (Join-Path $PSScriptRoot 'selftest.mjs')
Invoke-QaNode (Join-Path $PSScriptRoot 'regression.test.mjs')
Invoke-QaNode (Join-Path $PSScriptRoot 'workflow.test.mjs')
if ($CheckOnly) {
  Invoke-QaNode (Join-Path $PSScriptRoot 'knowledge.test.mjs')
  Invoke-QaNode (Join-Path $PSScriptRoot 'knowledge-backup.test.mjs')
  Write-Host 'Local files and offline checks passed. No install requested.'
  return
}

if ($RegisterUser) {
  if (Test-Path -LiteralPath $dest) {
    if ((Get-Item -LiteralPath $dest -Force).LinkType) { throw 'Existing skill link, not changing it.' }
    Confirm-SkillFiles $dest
  } else {
    $parent=Split-Path -Parent $dest
    $null = [IO.Directory]::CreateDirectory($parent)
    $new = Join-Path $parent ('.bgqa-stage-'+[guid]::NewGuid().ToString('N'))
    foreach ($file in $files) {
      $to=Join-Path $new $file
      $null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to))
      [IO.File]::Copy((Join-Path $src $file),$to,$false)
    }
    Confirm-SkillFiles $new
    [IO.Directory]::Move($new,$dest)
    Confirm-SkillFiles $dest
  }
  Write-Host "Verified user files: $dest"
}
if ($SkillOnly) { Write-Host 'Skill checks complete. Runtime setup skipped.'; return }
if ($env:BGQA_RUNTIME -and [IO.Path]::GetFullPath($env:BGQA_RUNTIME) -ne $runtime) {
  throw 'Custom BGQA_RUNTIME set. Prepare its dependencies manually or unset it for this session.'
}
if ($env:BGQA_BROWSER_EXE -or $env:BGQA_CHROME_EXE -or $env:BGQA_WORKSPACE_EXE) {
  throw 'Custom executable overrides set. Refusing automatic setup.'
}
$null=[IO.Directory]::CreateDirectory($runtime)
if ((Get-Item -LiteralPath $runtime -Force).LinkType) {throw 'Runtime must be a dedicated local directory.'}
$marker=Join-Path $runtime 'package.json'
$pkg='{"name":"background-qa-runtime","private":true,"dependencies":{"agent-browser":"0.45.1","@midscene/core":"1.21.2"}}'
if (Test-Path -LiteralPath $marker) {
  if ((Get-Content -LiteralPath $marker -Raw).Trim() -cne $pkg) { throw "Unmanaged package.json at $marker" }
} else {
  if (Get-ChildItem -LiteralPath $runtime -Force) {throw "Not an empty runtime: $runtime"}
  [IO.File]::WriteAllText($marker,$pkg)
}
$priorRuntime=$env:BGQA_RUNTIME
Push-Location -LiteralPath $runtime
try {
  $env:BGQA_RUNTIME=$runtime
  $lockPath = Join-Path $runtime 'package-lock.json'
  if (!(Test-Path -LiteralPath $lockPath)) { [IO.File]::Copy($bundledLock,$lockPath,$false) }
  if ((Get-Item -LiteralPath $lockPath -Force).LinkType) {throw "Cannot use a linked runtime lock: $lockPath"}
  Confirm-QaLock $lockPath
  Confirm-QaPackages
  $exe=Join-Path $runtime $exeName
  if (!(Test-Path -LiteralPath $exe)) {
    $temp=Join-Path $runtime ([guid]::NewGuid().ToString('N')+'.part')
    Write-Host 'Fetching agent-workspace-windows v0.3.0 from GitHub Releases...'
    try {
      Invoke-WebRequest -Uri "https://github.com/agent-sh/agent-workspace-windows/releases/download/v0.3.0/$exeName" -OutFile $temp -TimeoutSec 120
      if ((Get-FileHash -LiteralPath $temp -Algorithm SHA256).Hash -ne $hash) {throw 'Download mismatch. File not activated.'}
      [IO.File]::Move($temp,$exe)
    } catch { throw "Could not install $exeName in $runtime. $($_.Exception.Message)" }
    finally { if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force } }
  }
  $receipt = Invoke-QaNode (Join-Path $PSScriptRoot 'windows.mjs') doctor
  if (($receipt -join ' ') -notmatch 'Verified workspace v0\.3\.0') {
    throw 'Missing Windows verification receipt. Run node scripts/windows.mjs doctor from the skill directory.'
  }
  Write-Host $receipt
  $web = Join-Path $PSScriptRoot 'web.mjs'
  $present = & $node $web doctor 2>&1
  if ($LASTEXITCODE) {
    if (($present -join ' ') -notmatch 'Chrome for Testing') {throw ($present -join ' ')}
    Write-Host 'Installing a dedicated Chrome for Testing. No browser will open.'
    & $node $web install
    if ($LASTEXITCODE) {throw "Chrome for Testing download failed. Keep $runtime and retry with node `"$web`" install after checking network access. See references/web.md for BGQA_CHROME_EXE offline setup."}
    $present = Invoke-QaNode $web doctor
  }
  $receipt = ($present -join ' ') | ConvertFrom-Json
  if (!$receipt.ready -or $receipt.version -ne '0.45.1' -or !$receipt.chrome) {
    throw 'Missing browser verification receipt. Run node scripts/web.mjs doctor from the skill directory.'
  }
  Write-Host "Chrome for Testing verified: $($receipt.chrome)"
  Write-Host 'Runtime verified. No foreground test or model request performed.'
} finally { $env:BGQA_RUNTIME=$priorRuntime; Pop-Location }
