import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.mjs';
import { nowIso } from './db.mjs';

const integrityCache = new Map();

export function verifyBackupFile(filePath) {
  let conn = null;
  try {
    conn = new DatabaseSync(filePath, { readOnly: true });
    const row = conn.prepare('PRAGMA integrity_check(1);').get();
    const msg = row ? String(Object.values(row)[0] || '') : '';
    const ok = msg.toLowerCase() === 'ok';
    return { ok, message: ok ? 'ok' : (msg || '校验失败'), checkedAt: nowIso() };
  } catch (error) {
    return { ok: false, message: error.message || '无法打开备份文件', checkedAt: nowIso() };
  } finally {
    if (conn) {
      try { conn.close(); } catch { /* ignore */ }
    }
  }
}

export function createBackup(db, { label = '' } = {}) {
  mkdirSync(config.backupDir, { recursive: true });
  try {
    db.exec('PRAGMA optimize;');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // 忽略检查点失败
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeLabel = String(label || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const name = `learning-coach-${stamp}${safeLabel ? `-${safeLabel}` : ''}.db`;
  const target = join(config.backupDir, name);
  const escapedTarget = target.replace(/'/g, "''");
  try {
    // 使用 SQLite 原生事务一致热备，兼顾 WAL 并发与内存库测试隔离
    db.exec(`VACUUM INTO '${escapedTarget}';`);
  } catch (err) {
    if (config.dbFile !== ':memory:' && existsSync(config.dbFile)) {
      copyFileSync(config.dbFile, target);
    } else {
      return { ok: false, reason: err?.message || '数据库备份失败' };
    }
  }

  const integrity = verifyBackupFile(target);
  const counts = {};
  for (const table of ['courses', 'pack_versions', 'exercises', 'participants', 'attempts', 'scores', 'samples']) {
    try {
      counts[table] = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    } catch {
      counts[table] = null;
    }
  }
  const manifest = { createdAt: nowIso(), file: name, counts, mode: config.mode, integrity };
  writeFileSync(join(config.backupDir, `${name}.json`), JSON.stringify(manifest, null, 2), 'utf8');
  return { ok: true, file: target, name, size: statSync(target).size, integrity, manifest };
}

export function listBackups() {
  if (!existsSync(config.backupDir)) return [];
  return readdirSync(config.backupDir)
    .filter((name) => name.endsWith('.db'))
    .map((name) => {
      const full = join(config.backupDir, name);
      const stat = statSync(full);
      const modifiedAt = stat.mtime.toISOString();
      let integrity = null;
      const manifestPath = `${full}.json`;
      if (existsSync(manifestPath)) {
        try {
          const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
          if (parsed && parsed.integrity && typeof parsed.integrity.ok === 'boolean') {
            integrity = parsed.integrity;
          }
        } catch { /* ignore */ }
      }
      if (!integrity) {
        const cacheKey = `${name}:${stat.size}:${modifiedAt}`;
        if (integrityCache.has(cacheKey)) {
          integrity = integrityCache.get(cacheKey);
        } else {
          integrity = verifyBackupFile(full);
          if (integrityCache.size > 100) integrityCache.clear();
          integrityCache.set(cacheKey, integrity);
        }
      }
      return {
        name,
        path: full,
        size: stat.size,
        modifiedAt,
        integrityOk: Boolean(integrity?.ok),
        integrityMessage: integrity?.message || '',
      };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

/** 清理自动备份（带 -auto.db 后缀），只保留最近 keep 份，不动手动或迁移前备份。 */
export function pruneAutoBackups({ keep = 7 } = {}) {
  const safeKeep = Math.max(1, Number(keep) || 7);
  const autos = listBackups().filter((item) => item.name.endsWith('-auto.db'));
  let removed = 0;
  for (const old of autos.slice(safeKeep)) {
    try {
      rmSync(old.path, { force: true });
      rmSync(`${old.path}.json`, { force: true });
      removed += 1;
    } catch {
      // 忽略清理失败
    }
  }
  return { kept: Math.min(autos.length, safeKeep), removed };
}

/** 执行一次自动备份并按保留份数裁剪。 */
export function runAutoBackup(db, { keep = 7 } = {}) {
  const created = createBackup(db, { label: 'auto' });
  if (!created.ok) return created;
  const pruned = pruneAutoBackups({ keep });
  return { ...created, pruned };
}

/**
 * 启动检查：若尚无 -auto.db 自动备份，或最近一份自动备份距今超过 maxAgeMs（默认 24h），立即补跑一次。
 * 解决非 24 小时常驻（本地/桌面每日启停）场景下定时备份永不触发的问题。
 */
export function ensureRecentAutoBackup(db, { keep = 7, maxAgeMs = 24 * 3600 * 1000, now = Date.now() } = {}) {
  const latestAuto = listBackups().find((item) => item.name.endsWith('-auto.db')) || null;
  if (latestAuto) {
    const ageMs = now - Date.parse(latestAuto.modifiedAt);
    if (Number.isFinite(ageMs) && ageMs < maxAgeMs) {
      return { ok: true, skipped: true, latest: latestAuto.name, ageMs };
    }
  }
  const res = runAutoBackup(db, { keep });
  return { ...res, skipped: false };
}

export function restoreBackup(sourcePath) {
  if (!existsSync(sourcePath)) throw new Error(`备份文件不存在：${sourcePath}`);
  if (!config.dbFile.endsWith('.db')) throw new Error('当前数据库路径不支持恢复');
  const safeName = basename(sourcePath);
  if (!safeName.endsWith('.db')) throw new Error('只能从 .db 备份恢复');
  const check = verifyBackupFile(sourcePath);
  if (!check.ok) {
    throw new Error(`备份文件完整性校验未通过，已中止恢复：${check.message || '非有效 SQLite 数据库'}`);
  }
  if (existsSync(config.dbFile)) {
    copyFileSync(config.dbFile, `${config.dbFile}.before-restore`);
  }
  copyFileSync(sourcePath, config.dbFile);
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${config.dbFile}${suffix}`;
    if (existsSync(sidecar)) {
      try {
        // 恢复后旧的 WAL 会使数据不一致，直接清掉
        rmSync(sidecar);
      } catch {
        // 忽略
      }
    }
  }
  return { restoredFrom: sourcePath, target: config.dbFile };
}
