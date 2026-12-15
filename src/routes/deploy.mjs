import { HttpError } from '../http.mjs';
import { audit } from '../db.mjs';
import {
  assertDeployWriteOriginAndJson,
  createDesktopShortcut,
  getDeployStatus,
  isDirectLocalOrAdmin,
  runOneClickDeploy,
  setTunnelPasscodeEnabled,
  setWindowsAutoStart,
  startPublicTunnel,
  stopExtraLanListeners,
  stopPublicTunnel,
  verifyAndIssueSharePasscode,
} from '../deploy-service.mjs';

const unlockAttempts = new Map();
const UNLOCK_WINDOW_MS = 10 * 60 * 1000;
const UNLOCK_MAX_FAILS = 10;

function isUnlockRateLimited(ipKey) {
  const now = Date.now();
  const rec = unlockAttempts.get(ipKey);
  if (!rec || now - rec.first > UNLOCK_WINDOW_MS) return false;
  return rec.fails >= UNLOCK_MAX_FAILS;
}

function recordUnlockFail(ipKey) {
  const now = Date.now();
  const rec = unlockAttempts.get(ipKey);
  if (!rec || now - rec.first > UNLOCK_WINDOW_MS) {
    if (unlockAttempts.size > 5000) unlockAttempts.clear();
    unlockAttempts.set(ipKey, { first: now, fails: 1 });
  } else {
    rec.fails += 1;
  }
}

function assertDeployWriteAllowed(ctx) {
  if (!isDirectLocalOrAdmin(ctx)) {
    throw new HttpError(403, 'deploy_forbidden', '仅限本机直连（localhost）或管理员账号执行一键部署操作');
  }
  const originCheck = assertDeployWriteOriginAndJson(ctx);
  if (!originCheck.ok) {
    const status = originCheck.code === 'unsupported_media_type' ? 415 : 403;
    throw new HttpError(status, originCheck.code, originCheck.message);
  }
}

export default function register(router) {
  router.get('/api/deploy/status', async (ctx) => getDeployStatus(ctx.db, ctx));

  router.post('/api/deploy/one-click', async (ctx) => {
    assertDeployWriteAllowed(ctx);
    const enableLan = ctx.body?.enableLan !== false;
    return runOneClickDeploy(ctx.db, ctx, { enableLan });
  });

  router.post('/api/deploy/lan', async (ctx) => {
    assertDeployWriteAllowed(ctx);
    const action = String(ctx.body?.action || '').trim().toLowerCase();
    if (action !== 'start' && action !== 'stop') {
      throw new HttpError(400, 'invalid_action', '请明确传入 action："start" 或 "stop"');
    }
    if (action === 'stop') {
      stopExtraLanListeners();
      return getDeployStatus(ctx.db, ctx);
    }
    return runOneClickDeploy(ctx.db, ctx, { enableLan: true });
  });

  router.post('/api/deploy/tunnel', async (ctx) => {
    assertDeployWriteAllowed(ctx);
    const action = String(ctx.body?.action || '').trim().toLowerCase();
    if (action !== 'start' && action !== 'stop' && action !== 'passcode') {
      throw new HttpError(400, 'invalid_action', '请明确传入 action："start"、"stop" 或 "passcode"');
    }
    const statusBefore = getDeployStatus(ctx.db, ctx);
    let tunnel;
    if (action === 'stop') {
      unlockAttempts.clear();
      tunnel = stopPublicTunnel();
    } else if (action === 'passcode') {
      tunnel = setTunnelPasscodeEnabled(Boolean(ctx.body?.enabled));
    } else {
      unlockAttempts.clear();
      const passcodeEnabled = ctx.body?.passcodeEnabled !== false;
      tunnel = startPublicTunnel({ port: statusBefore.port, passcodeEnabled });
    }
    const actor = ctx.user
      ? { actorKind: ctx.user.role, actorName: ctx.user.username }
      : { actorKind: 'local', actorName: 'localhost' };
    try {
      audit(ctx.db, {
        ...actor,
        action: `deploy_tunnel_${action}`,
        target: `port:${statusBefore.port}`,
        detail: { provider: tunnel.provider, status: tunnel.status, passcodeEnabled: tunnel.passcodeEnabled },
      });
    } catch { /* ignore */ }
    return {
      ...getDeployStatus(ctx.db, ctx),
      tunnel,
    };
  });

  router.post('/api/deploy/share-unlock', async (ctx) => {
    const ipKey = String(ctx.ipHash || 'unknown');
    if (isUnlockRateLimited(ipKey)) {
      throw new HttpError(429, 'too_many_attempts', '口令输错次数过多，请 10 分钟后再试');
    }
    const res = verifyAndIssueSharePasscode(ctx.res, ctx.body?.code, { isHttps: ctx.isHttps });
    if (!res.ok) {
      recordUnlockFail(ipKey);
      throw new HttpError(401, 'invalid_share_passcode', res.message || '口令不正确');
    }
    unlockAttempts.delete(ipKey);
    return { ok: true };
  });

  router.post('/api/deploy/desktop-shortcut', async (ctx) => {
    assertDeployWriteAllowed(ctx);
    const result = await createDesktopShortcut();
    if (!result.ok) throw new HttpError(400, 'shortcut_unsupported', result.reason || '创建失败');
    return result;
  });

  router.post('/api/deploy/autostart', async (ctx) => {
    assertDeployWriteAllowed(ctx);
    if (typeof ctx.body?.enabled !== 'boolean') {
      throw new HttpError(400, 'invalid_autostart', '请传入布尔字段 enabled');
    }
    const result = await setWindowsAutoStart(ctx.body.enabled);
    if (!result.ok) throw new HttpError(400, 'autostart_unsupported', result.reason || '设置失败');
    return { ...getDeployStatus(ctx.db, ctx), autoStart: result };
  });
}
