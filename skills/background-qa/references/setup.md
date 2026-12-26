# 环境检查

从技能目录执行 `node scripts/register.mjs --check-source` 可离线检查分发文件。仅在用户要求安装时执行 `node scripts/register.mjs`，默认注册到 `~/.agents/skills/background-qa`。其他宿主可加 `--skills-dir "<技能父目录的绝对路径>"`，复查用同一命令加 `--check`。按路径直接使用可信副本也可，无须重复安装。

Windows x64 推荐 Node.js 24 和 PowerShell 7。在本技能目录运行 `pwsh -NoProfile -File scripts/setup.ps1 -CheckOnly` 可离线自检。只有明确要求部署时才运行 `pwsh -NoProfile -File scripts/setup.ps1`，依赖位于用户目录下的 `.background-qa`。`-RegisterUser` 可从本地目录将这份技能安装到当前用户的 `.agents/skills/background-qa`，识别到受支持的旧版时先保留完整备份，手改或未知版本原位保留。`-SkillOnly` 跳过依赖下载。自检、版本检查与真实端到端测试分开报告。
