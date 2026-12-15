// 一键发布打包脚本：check-state -> 全量测试 -> UTF-8 标志位 zip -> 全新临时目录解压复测
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const skipTests = args.includes('--skip-tests');

function getArg(flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : '';
}

function shortGitHash() {
  try {
    const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  } catch { /* not a git repo */ }
  return '';
}

const defaultName = (() => {
  const hash = shortGitHash();
  const base = basename(ROOT);
  return hash ? `${base}-${hash}.zip` : `${base}.zip`;
})();
const outZip = resolve(ROOT, getArg('--out') || join('..', defaultName));

function runStep(title, cmd, cmdArgs, cwd = ROOT) {
  console.log(`\n==> ${title}`);
  execFileSync(cmd, cmdArgs, { cwd, stdio: 'inherit' });
}

if (!skipTests) {
  runStep('1/4 前端状态声明静态检查', process.execPath, ['scripts/check-state.mjs']);
  runStep('2/4 全量自动化测试', process.execPath, ['--test']);
} else {
  console.log('\n==> 已跳过测试（--skip-tests），直接打包');
}

console.log(`\n==> 3/4 打包 UTF-8 兼容发布压缩包 -> ${outZip}`);
const pyScript = `
import os, sys, zipfile
from pathlib import Path

src_dir = Path(sys.argv[1])
out_zip = Path(sys.argv[2])
tmp_zip = out_zip.with_suffix(out_zip.suffix + '.tmp')

exclude_dirs = {'runtime', 'node_modules', '.git', 'backups'}
exclude_files = {
    '.env',
    'data/learning-coach.db',
    'data/learning-coach.db-wal',
    'data/learning-coach.db-shm',
    'data/demo-credentials.txt',
    'data/server.log',
    'data/server.err.log',
    'data/runtime-port.txt',
}

if tmp_zip.exists():
    tmp_zip.unlink()

count = 0
with zipfile.ZipFile(tmp_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for root, dirs, files in os.walk(src_dir):
        rel_root = Path(root).relative_to(src_dir)
        dirs[:] = [d for d in sorted(dirs) if d not in exclude_dirs and not (rel_root == Path('data') and d == 'backups')]
        for fname in sorted(files):
            full = Path(root) / fname
            rel_posix = (rel_root / fname).as_posix()
            if rel_posix in exclude_files or rel_posix.startswith('data/backups/'):
                continue
            zf.write(full, arcname=rel_posix)
            count += 1

os.replace(tmp_zip, out_zip)
with zipfile.ZipFile(out_zip, 'r') as zf:
    info = zf.getinfo('一键部署.cmd')
    assert (info.flag_bits & 0x800) != 0, 'ZIP UTF-8 flag missing on 一键部署.cmd'
print(f'Packed {count} files -> {out_zip}')
`;

execFileSync('python', ['-c', pyScript, ROOT, outZip], { cwd: ROOT, stdio: 'inherit' });

console.log('\n==> 4/4 全新临时目录解压复测（模拟另一台电脑开箱）');
const tmpExtract = mkdtempSync(join(tmpdir(), 'lc-release-verify-'));
try {
  execFileSync('python', ['-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', outZip, tmpExtract], { stdio: 'inherit' });
  if (!existsSync(join(tmpExtract, '一键部署.cmd'))) {
    throw new Error('解压后根目录缺少 一键部署.cmd');
  }
  execFileSync(process.execPath, ['scripts/check-state.mjs'], { cwd: tmpExtract, stdio: 'inherit' });
  execFileSync(process.execPath, ['--test', 'tests/v20-one-click-deploy.test.mjs'], { cwd: tmpExtract, stdio: 'inherit' });
  const mb = (statSync(outZip).size / (1024 * 1024)).toFixed(2);
  console.log(`\n✓ 发布包验收通过：${outZip} (${mb} MB)`);
} finally {
  rmSync(tmpExtract, { recursive: true, force: true });
}
