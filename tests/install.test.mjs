import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync,
  rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';

const root = dirname(import.meta.dirname);
const source = join(root, 'skills', 'background-qa');
const installer = join(root, 'install.mjs');
assert.ok(statSync(installer).isFile(), 'install.mjs is required');

function inventory(dir, times = false) {
  return readdirSync(dir, {withFileTypes: true}).map(entry => {
    const file = join(dir, entry.name);
    if (entry.isSymbolicLink()) return [entry.name, 'link', readlinkSync(file)];
    const data = entry.isDirectory() ? inventory(file, times)
      : createHash('sha256').update(readFileSync(file)).digest('hex');
    return [entry.name, data, times ? statSync(file).mtimeMs : null];
  }).sort(([a], [b]) => a.localeCompare(b));
}

function fixture(t) {
  const base = realpathSync(tmpdir());
  const home = mkdtempSync(join(base, 'bgqa 用户 '));
  t.after(() => {
    assert.equal(realpathSync(home), home);
    assert.equal(dirname(home), base);
    rmSync(home, {recursive: true});
  });
  const cwd = join(home, 'unrelated project');
  mkdirSync(cwd);
  const env = {HOME: home, USERPROFILE: home, TMP: home, TEMP: home, TMPDIR: home,
    SystemRoot: process.env.SystemRoot};
  function node(success, ...args) {
    const run = spawnSync(process.execPath, args, {cwd, env, encoding: 'utf8', windowsHide: true, timeout: 15000});
    if (run.error) throw run.error;
    assert.notEqual(run.status, null, run.signal);
    if (!success) assert.doesNotMatch(run.stderr, /(?:ERR_)?MODULE_NOT_FOUND|SyntaxError:/);
    assert.equal(run.status === 0, success, [args.join(' '), run.stderr, run.stdout].join('\n'));
    return run.stdout;
  }
  assert.equal(node(true, '-p', 'require("node:os").homedir()').trim(), home);
  const install = (...args) => node(true, installer, ...args);
  function refuse(...args) {
    const before = inventory(home, true);
    node(false, installer, ...args);
    assert.deepEqual(inventory(home, true), before);
  }
  return {home, node, install, refuse};
}

test('help, missing installs and malformed paths leave the profile untouched', t => {
  const {home, install, refuse} = fixture(t);
  const before = inventory(home, true);
  assert.match(install('--help'), /--skills-dir/);
  assert.deepEqual(inventory(home, true), before);
  refuse('--check');
  refuse('--skills-dir', 'relative');
  refuse('--skills-dir');
  refuse('--unknown');
});

for (const parent of ['.agents/skills', '.claude/skills', '自定义 Host/skill packs']) {
  test(`install, verify and reuse ${parent} from another working directory`, t => {
    const {home, node, install, refuse} = fixture(t);
    const dir = join(home, parent);
    const target = join(dir, 'background-qa');
    const args = parent === '.agents/skills' ? [] : ['--skills-dir', dir];
    refuse(...args, '--check');
    install(...args);
    assert.deepEqual(inventory(target), inventory(source));
    const before = inventory(home, true);
    install(...args, '--check');
    assert.deepEqual(inventory(home, true), before);
    install(...args);
    assert.deepEqual(inventory(target), inventory(source));
    const status = node(true, join(target, 'scripts', 'knowledge-cli.mjs'), 'sync-status');
    assert.equal(JSON.parse(status).status, 'disabled');
    const cli = join(target, 'scripts', 'knowledge-cli.mjs');
    const store = join(home, 'synthetic');
    assert.equal(JSON.parse(node(true, cli, 'init', store)).indexed, 0);
    assert.equal(JSON.parse(node(true, cli, 'check')).patterns, 0);
  });
}

for (const file of ['SKILL.md', 'scripts/local.md']) {
  test(`protect local changes to ${file} during check and reinstall`, t => {
    const {home, install, refuse} = fixture(t);
    install();
    writeFileSync(join(home, '.agents/skills/background-qa', file), 'Keep this edit');
    refuse('--check');
    refuse();
  });
}

test('refuse a linked skill directory and a linked parent', t => {
  const {home, install, refuse} = fixture(t);
  const other = join(home, 'other');
  const dir = join(home, '.agents/skills');
  install('--skills-dir', other);
  mkdirSync(dir, {recursive: true});
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(join(other, 'background-qa'), join(dir, 'background-qa'), type);
  refuse();
  refuse('--check');
  const linked = join(home, 'linked');
  symlinkSync(other, linked, type);
  refuse('--skills-dir', join(linked, 'skills'));
});
