<p align="center">
  <img src="docs/banner.svg" alt="Background QA for AI agents — Run tests. Keep your desktop." width="100%">
</p>

<p align="center">
  <a href="https://github.com/Kiasma1/agent-background-qa/actions/workflows/qa.yml"><img src="https://github.com/Kiasma1/agent-background-qa/actions/workflows/qa.yml/badge.svg" alt="Windows QA"></a>
  <img src="https://img.shields.io/badge/Agent_Skills-background--qa-165D98?style=flat" alt="Agent Skills • background-qa">
  <img src="https://img.shields.io/badge/Node.js-24-24775E?style=flat" alt="Node.js 24 recommended">
  <img src="https://img.shields.io/badge/Windows_runtime-PowerShell_7.2%2B-34476B?style=flat" alt="Windows runtime • PowerShell 7.2+">
</p>

<p align="center"><strong>Give your agent a user journey to test while you keep working.</strong></p>

<p align="center">
  <a href="#install">Install</a>　·　<a href="#independent-qa-and-regression">QA</a>　·　<a href="#cross-project-qa-knowledge">Knowledge</a>　·　<a href="#private-github-backups">Backups</a>　·　<a href="#non-intrusive-agentic-development">Vision</a>　·　<a href="#first-run">First run</a>　·　<a href="#boundaries">Boundaries</a>　·　<a href="README.zh-CN.md">简体中文</a>
</p>

---

`background-qa` is a skill for AI agent harnesses. It looks for existing project tests first. It can use a fresh headless browser or a hidden Windows desktop when a task requires interaction. If isolation is uncertain, it skips that path, runs the remaining checks, and tells you what it could not verify.

> Use `background-qa` to check the settings page on my local test server. Edit a name, cancel and reload. Then save it and check that the backend received exactly one write. Use synthetic data and leave my desktop alone.

## Install

### Choose a skill directory

**[Download and extract the ZIP](https://github.com/Kiasma1/agent-background-qa/archive/refs/heads/main.zip)** or clone the repository. The installer uses built-in [Node.js 24](https://nodejs.org/) modules and registers the skill without installing a browser or calling a model.

~~~sh
git clone --depth 1 https://github.com/Kiasma1/agent-background-qa.git
cd agent-background-qa
~~~

Choose one method for your harness. For a shared skills directory, run these commands from the repository root.

~~~sh
node install.mjs
node install.mjs --check
~~~

The default destination is `~/.agents/skills/background-qa`. The read-only `--check` verifies the installed files.

| Harness capability | How to use the skill |
| --- | --- |
| Reads the shared skills directory | Versions of [Codex](https://learn.chatgpt.com/docs/build-skills), [Gemini CLI](https://geminicli.com/docs/cli/skills/), [OpenCode](https://opencode.ai/docs/skills/) and [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills) that support this path can use the default installation. Start a new session and ask for `background-qa`. In Codex you can also name it with `$background-qa` |
| Reads a different skills directory | Pass the absolute **parent directory** of the skill to `--skills-dir`. For example, run `node install.mjs --skills-dir "$HOME/.claude/skills"` for [Claude Code](https://code.claude.com/docs/en/skills). Append `--check` to the same command to verify it |
| Reads files and runs commands without skill discovery | Give the agent the absolute path to a trusted local [SKILL.md](skills/background-qa/SKILL.md). Ask it to read that file and resolve scripts and references relative to its directory |
| Cannot run commands | Ask for a plan and a list of steps that remain unexecuted |

Discovery depends on your harness version, configuration and permissions. Native project tests can run with the project’s own tools. For browser interaction, follow the [web guide](skills/background-qa/references/web.md). Hidden Windows desktops require the Windows runtime below.

### Windows x64 runtime

With [PowerShell 7.2+](https://aka.ms/powershell) and [Node.js 24 x64 with npm](https://nodejs.org/) installed, double-click [Install.cmd](Install.cmd) or run this command from the repository root. No administrator privileges or model API key are required.

~~~powershell
pwsh -NoProfile -File .\install.ps1
~~~

To use a custom skills directory, append `-SkillsDir "$HOME/.claude/skills"` or another absolute path. When setup prints `Ready.`, start a new session in your harness.

The installer runs offline checks and registers the skill by default at `$HOME\.agents\skills\background-qa` for this user. It uses `$HOME\.background-qa` for npm dependencies, the verified Windows workspace executable and a dedicated Chrome for Testing. It skips npm lifecycle scripts and checks the workspace binary against a pinned SHA-256 digest.

The installer backs up a recognized, unmodified older version to `$HOME\.background-qa-backups` before upgrading it. A modified or unknown skill is left in place. From the extracted repository, use one of these commands to check, install offline or retry an interrupted download.

```powershell
# Validate files and run offline tests
pwsh -NoProfile -File .\install.ps1 -CheckOnly

# Register the skill without downloading tools
pwsh -NoProfile -File .\install.ps1 -SkillOnly

# Install or resume setup
pwsh -NoProfile -File .\install.ps1
```

### Independent QA and regression

When the harness can delegate without sharing development context, the main agent starts an independent QA agent. Otherwise, label the run a self-test. [Record black-box observations](skills/background-qa/references/independent-qa.md) before sharing implementation details. Each project owns its inventory, cases, defect records and [trusted adapter](skills/background-qa/references/regression.md). Track blocked and untested scenarios separately, even when every automated test passes.

### Optional Kiri desktop

For Chromium tasks that need a Linux desktop, follow the [kiri-desktop instructions](https://github.com/Kiasma1/kiri-desktop) to set up a dedicated test environment. Install both skills under the same user-level skills directory. Background QA skips Kiri and AIO during installation and still prefers headless checks for routine web tests.

> Use `background-qa` with `kiri-desktop` to download a sample report from the approved test site. Verify the contents of the new file and rule out a stale download. Leave my desktop alone.

## Cross-project QA knowledge

A confirmed defect can guide the next project’s tests. For example, a search field may submit a query while someone is choosing a Chinese input candidate. After review, the steps and expected result can become a reusable check for other search fields.

| Stage | What the agent does | What the report shows |
| --- | --- | --- |
| Before testing | Match the feature inventory, changes and tags to reviewed scenarios | Suggested checks and their scope |
| During testing | Record independent black-box observations before consulting past findings | Executed, blocked and untested checks |
| After testing | Save a redacted summary and verify the run receipt | Reuse and candidates awaiting review |

**First-time setup**　The knowledge store is optional. In PowerShell, enter the absolute path to your installed skill folder ending in `background-qa`. Use `init` once with a new local directory. It records the location in `$HOME/.background-qa/knowledge.json`. If a store is already configured, run only `check`.

~~~powershell
$skill = Read-Host 'Absolute path of the background-qa skill directory'
$cli = Join-Path $skill 'scripts/knowledge-cli.mjs'
node $cli init "$HOME\qa-knowledge-base"
node $cli check
~~~

The store starts empty. Reports and screenshots stay with their projects. Projects share the local store within your user account. GitHub backups are optional. Without a configured store, product tests can continue with knowledge coverage marked unavailable.

**Daily use**　Run `background-qa` in the project. Connected projects keep their regression adapters. For other projects with a configured knowledge store, the agent uses `begin → finish → audit` without changing each project’s `AGENTS.md`. Tests run outside these entry points need explicit integration.

~~~powershell
node $cli plan . --tags ime,search
node $cli queue
node $cli pending
node $cli backup
~~~

Use `plan` to preview suggestions, `queue` for candidates, `pending` for incomplete sessions and `backup` for a local snapshot. See the [session and recovery guide](skills/background-qa/references/knowledge.md) (Chinese).

### Private GitHub backups

**Off by default.** Installing the skill or initializing a local store leaves knowledge data on your machine. Enabling backups immediately uploads the current snapshot. Review descriptions and other free text first. All projects using the same local store share the destination.

1. Initialize the local store as shown above. Install [GitHub CLI](https://cli.github.com/), sign in to GitHub.com and choose a dedicated private repository where you can commit directly. Skip repository creation if you have one already.

~~~powershell
gh auth login --hostname github.com
gh repo create my-qa-backups --private --add-readme
~~~

2. Replace `OWNER/REPO` with your own repository, such as `your-account/my-qa-backups`. Reuse `$cli` from the PowerShell setup above. A `synced` result means the remote commit was verified. `unchanged` means the same content was already present.

~~~powershell
node $cli backup-enable OWNER/REPO
node $cli sync-status
~~~

3. Use `background-qa` as usual. After QA results or review decisions are recorded, changed knowledge triggers a commit with updated files, a snapshot and `LATEST`. A new run counts as a change even if it finds no bugs. Replaying the same receipt skips the commit.

| Task | Command |
| --- | --- |
| Check the last verified state locally | `node $cli sync-status` |
| Check GitHub and retry pending changes | `node $cli sync` |
| Stop uploads and retain local and remote history | `node $cli backup-disable` |

Backups include redacted scenarios, evidence digests, candidates, usage records, categories, matching rules and fixtures. Raw project reports, screenshots, source code, user settings and credentials stay local. GitHub CLI manages authentication. Check access to your private repository before enabling uploads.

**Temporary connection failures retry during the same QA run.** On a timeout, interrupted connection or temporary GitHub service error, enabled backups wait 1, 2 and 4 seconds before up to three additional attempts. Each attempt checks the private repository and remote snapshot first. If the commit succeeded but the response was lost, verification completes without another write.

Local results are preserved. If retries run out, the backup remains `pending`. Run `node $cli sync` immediately or let the next recorded run catch up. Fix authentication and permission errors before retrying. Uploads stop if the repository becomes public, the destination changes or remote records conflict. To restore, download the snapshot named by `LATEST` from `archive/` and run `node $cli restore <snapshot.json> <new-folder>` followed by `node $cli check --root <new-folder>`. The active store stays unchanged.

## Non-Intrusive Agentic Development

> I want to watch a video, play a game or browse the web while my agent writes the code, builds and runs the app, finds bugs, fixes them and checks for regressions. When the work is ready, I get the result. The mouse, keyboard and window focus stay with me.

That’s the workflow we want to build. **Background QA is the testing part.** It follows user journeys, reproduces failures and collects evidence. Coding, builds, fixes and delivery belong to the wider workflow.

![How Agent Background QA fits into Non-Intrusive Agentic Development](docs/workflow.en.svg)

[View SVG](docs/workflow.en.svg) · [Mermaid source](docs/workflow.en.mmd)

Suppose you’re editing a document while your agent checks whether exporting twice overwrites an existing file. It can run the export command twice on a disposable sample, compare the file contents and inspect both exit codes. Your editor stays untouched. Checking whether the **Cancel** button on the overwrite dialog works requires a separate test window. If the agent can’t isolate one, it reports that check as unverified.

**An agent can use my computer’s resources without interrupting my use of the computer.**

## First run

For connected projects, the agent runs the reviewed project adapter after edits and builds. Use `node qa/regression/run.mjs auto` for change-based selection, `watch` for session-only monitoring, and `release` for a full delivery check. Each run creates an offline HTML report and a JSON receipt. Independent acceptance is coordinated separately.

For release checks, the trusted [adapter](skills/background-qa/references/regression.md) must provide the expected reviewer, task, round, scope, required cases and local evidence directory independently of the receipt. A self-test, missing proof or unresolved finding keeps the release pending or blocked. Visual acceptance remains a separate decision.

Pass the full result of `trigger` to `runSuite` to widen an empty automatic quick selection. Manual results are verified one case at a time before sealing. For optional local UI review, see [proof export](skills/background-qa/references/regression.md#可选的界面评审交接). An export never starts another run or syncs a knowledge store.

[Coordinating UI and functional checks](docs/review-handoff.md) · [Local integration test](tests/review-bridge.mjs)

Knowledge reports distinguish stable, stale and unknown adoption. The optional [source review](skills/background-qa/references/knowledge.md#追加经过复核的独立来源) command previews a local change before applying it. Upgrade every reader, writer and backup client before adding a source. Older clients cannot read the new records.

After full Windows setup or the [manual browser setup](skills/background-qa/references/web.md), run this browser check from the repository root. It starts a temporary loopback server, saves a synthetic note, reloads the page, verifies the note and closes the test session.

```powershell
node tests/web-smoke.mjs
```

For tasks that need no browser, you can go straight to your project and ask in plain language.

- **Web** — `Use background-qa to exercise the empty state, retry and reload paths on the local test server. Check the persisted result.`
- **Windows** — `Use background-qa to test save and reopen with a disposable document. Use offscreen checks if another instance is running.`
- **CLI** — `Use background-qa to try Unicode paths, empty input and duplicate exports. Check exit codes and make sure the first file survives.`

A report separates reproduced defects, observations that need confirmation and blocked checks. For each reproducible failure, expect the environment, minimal steps, expected and actual results, reproduction count and local evidence paths. Fixes are opt-in.

## Boundaries

| Path | Purpose | Default behavior |
| --- | --- | --- |
| Native project tests | CLIs, APIs, file readback, offscreen output | Prefer existing, trusted test entry points |
| [agent-browser 0.45.1](https://github.com/vercel-labs/agent-browser) | Web interaction and visual evidence | New headless session with a dedicated browser. Localhost or 127.0.0.1 by default |
| [Kiri + AIO](https://github.com/Kiasma1/kiri-desktop) | Linux GUI interactions, Chromium windows and downloads | Optional. Localhost refers to the container. Check allowed destinations and isolation separately |
| [agent-workspace-windows 0.3.0](https://github.com/agent-sh/agent-workspace-windows) | Classic Windows test builds | Requires a trusted independent instance. Binds actions to one process and window. No viewer |
| [TypeX test](skills/background-qa/references/windows.md#typex-整段输入与重开) | Checks synthetic text against the draft, saved file, version history and reopened document | Optional. Supply a trusted test build, Node.js 24 and Python 3.12. Test IME candidate selection separately |
| [Midscene.js 1.21.2](https://github.com/web-infra-dev/midscene) | Optional visual actions and assertions in a hidden window | Off until you approve sending the test screenshots and task to the configured model for that run |

> [!IMPORTANT]
> A hidden desktop still has your account's file and network permissions and may share the clipboard. Use trusted builds and disposable data. For real clipboard operations, single-instance apps or uncertain isolation, use a disposable VM with host sharing disabled. Screenshots and logs may contain sensitive data. Review them before sharing.

### Troubleshooting

- **Chrome download failed.** Check access to GitHub Releases, npm, `googlechromelabs.github.io` and `storage.googleapis.com`. Re-run the full setup from the repository. For a trusted offline Chrome for Testing binary, set `BGQA_CHROME_EXE` to its absolute path for the test process and run `node skills/background-qa/scripts/web.mjs doctor`.
- **Evidence only.** A completed action does not prove that the application saved the correct state. Verify the screenshot, saved file or test backend. Offline checks use mocks and do not test real GUI or model interactions.
- **Remove the skill.** End its test sessions, then move the installed `background-qa` folder outside your harness’s skills directory. Remove the dedicated runtime only if nothing else needs it. Check upstream workspace logs by run ID.

[Skill instructions](skills/background-qa/SKILL.md) · [Installer](install.ps1) · [Offline tests](skills/background-qa/scripts/selftest.mjs) · [Windows review](skills/background-qa/references/windows-review.md) · [Report an issue](https://github.com/Kiasma1/agent-background-qa/issues)

The detailed operator references and skill instructions are in Chinese. The examples above use English prompts.
