import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { HttpError, clearCookie, setCookie } from '../http.mjs';
import { nowIso } from '../db.mjs';
import { anonymousLearnerCode } from '../auth.mjs';
import { LEARNER_COOKIE, LEARNER_COOKIE_MAX_AGE, signLearnerCookie } from '../domain/learner-session.mjs';
import { consentSnapshot, CONSENT_TEXT_VERSION } from '../domain/consent.mjs';
import { assertLearnerCookieUsable, getLearner, publicLearner } from './shared.mjs';
import { config } from '../config.mjs';

// 激活码错误次数限制：防止拿编号去猜激活码
const claimAttempts = new Map();
const CLAIM_WINDOW_MS = 10 * 60 * 1000;
const CLAIM_MAX = 5;

function claimKey(ctx) {
  return `${ctx.ipHash}:${String(ctx.body?.code || '').trim().toUpperCase()}`;
}

function isClaimLocked(ctx) {
  const key = claimKey(ctx);
  const record = claimAttempts.get(key);
  if (!record) return false;
  if (Date.now() - record.first > CLAIM_WINDOW_MS) {
    claimAttempts.delete(key);
    return false;
  }
  return record.count >= CLAIM_MAX;
}

function recordClaimFailure(ctx) {
  const key = claimKey(ctx);
  const now = Date.now();
  const record = claimAttempts.get(key);
  if (!record || now - record.first > CLAIM_WINDOW_MS) {
    if (claimAttempts.size > 5000) claimAttempts.clear();
    claimAttempts.set(key, { first: now, count: 1 });
    return false;
  }
  record.count += 1;
  return record.count >= CLAIM_MAX;
}

function clearClaimFailures(ctx) {
  claimAttempts.delete(claimKey(ctx));
}

function hashPin(pin) {
  const salt = randomBytes(16).toString('base64url');
  const key = scryptSync(String(pin), salt, 32).toString('base64url');
  return `${salt}.${key}`;
}

function verifyPin(pin, stored) {
  const parts = String(stored || '').split('.');
  if (parts.length !== 2) return false;
  const actual = scryptSync(String(pin), parts[0], 32);
  const expected = Buffer.from(parts[1], 'base64url');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function createLearner(db, code, participantId) {
  const info = db.prepare(`INSERT INTO learners (anon_code, participant_id, consent_share, consent_model, is_demo, created_at, last_seen_at)
                           VALUES (?, ?, 0, 0, ?, ?, ?)`)
    .run(code, participantId ?? null, config.mode === 'demo' ? 1 : 0, nowIso(), nowIso());
  return db.prepare('SELECT * FROM learners WHERE id = ?').get(Number(info.lastInsertRowid));
}

function touchLearner(db, learner) {
  db.prepare('UPDATE learners SET last_seen_at = ? WHERE id = ?').run(nowIso(), learner.id);
}

export default function registerSession(router) {
  router.post('/api/student/session', async (ctx) => {
    const wanted = typeof ctx.body?.code === 'string' ? ctx.body.code.trim().toUpperCase() : '';
    const claim = typeof ctx.body?.claim === 'string' ? ctx.body.claim.trim().toUpperCase() : '';
    const pin = typeof ctx.body?.pin === 'string' ? ctx.body.pin.trim() : '';
    let learner = null;

    if (wanted) {
      learner = ctx.db.prepare('SELECT * FROM learners WHERE UPPER(anon_code) = ?').get(wanted) || null;

      if (learner) {
        // 已设置保护口令（PIN）的通行码：跨设备或未持有有效 cookie 时必须校验 PIN，防他人盗刷 BYOK API Key
        if (learner.pin_hash && (!ctx.learner || ctx.learner.id !== learner.id)) {
          if (isClaimLocked(ctx)) {
            throw new HttpError(429, 'too_many_attempts', '口令尝试次数过多，请 10 分钟后再试。');
          }
          if (!pin || !verifyPin(pin, learner.pin_hash)) {
            const tooMany = recordClaimFailure(ctx);
            throw new HttpError(tooMany ? 429 : 403, tooMany ? 'too_many_attempts' : 'pin_required', tooMany
              ? '口令尝试次数过多，请 10 分钟后再试。'
              : '该学习通行码已开启保护口令，请输入口令后再进入。');
          }
          clearClaimFailures(ctx);
        }
        // 已绑定受试者的编号：只有本机（cookie 对得上）或带激活码才能进，
        // 否则光输入编号就能冒用别人的记录和复测权限。
        if (learner.participant_id && (!ctx.learner || ctx.learner.id !== learner.id)) {
          const participant = ctx.db.prepare('SELECT * FROM participants WHERE id = ?').get(learner.participant_id);
          const expected = String(participant?.claim_code || '').toUpperCase();
          if (!expected) throw new HttpError(409, 'claim_not_issued', '这个编号还没有发放激活码，请联系助教。');
          if (isClaimLocked(ctx)) {
            throw new HttpError(429, 'too_many_attempts', '激活码尝试次数过多，请 10 分钟后再试。');
          }
          if (claim !== expected) {
            const tooMany = recordClaimFailure(ctx);
            throw new HttpError(tooMany ? 429 : 403, tooMany ? 'too_many_attempts' : 'claim_required', tooMany
              ? '激活码尝试次数过多，请 10 分钟后再试。'
              : '这是助教分配的受试者编号，需要输入激活码（助教在分配编号时一并给你）。');
          }
          clearClaimFailures(ctx);
          ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(nowIso(), 'student', learner.anon_code, 'claim_existing_learner', String(learner.id), '{}');
        }
      } else {
        const participant = ctx.db.prepare('SELECT * FROM participants WHERE UPPER(anon_code) = ?').get(wanted);
        if (participant) {
          const expected = String(participant.claim_code || '').toUpperCase();
          if (!expected) throw new HttpError(409, 'claim_not_issued', '这个编号还没有发放激活码，请联系助教。');
          if (isClaimLocked(ctx)) {
            throw new HttpError(429, 'too_many_attempts', '激活码尝试次数过多，请 10 分钟后再试。');
          }
          if (claim !== expected) {
            const tooMany = recordClaimFailure(ctx);
            throw new HttpError(tooMany ? 429 : 403, tooMany ? 'too_many_attempts' : 'claim_required', tooMany
              ? '激活码尝试次数过多，请 10 分钟后再试。'
              : '这是助教分配的受试者编号，需要输入激活码（助教在分配编号时一并给你）。');
          }
          clearClaimFailures(ctx);
          learner = createLearner(ctx.db, participant.anon_code, participant.id);
          ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(nowIso(), 'student', participant.anon_code, 'claim_participant', String(participant.id), '{}');
        }
      }

      if (!learner) throw new HttpError(404, 'code_not_found', '没有这个匿名编号。可以留空，让系统生成一个新的。');
    } else {
      learner = createLearner(ctx.db, anonymousLearnerCode(), null);
    }
    touchLearner(ctx.db, learner);
    setCookie(ctx.res, LEARNER_COOKIE, signLearnerCookie(ctx.db, learner.anon_code), {
      maxAge: LEARNER_COOKIE_MAX_AGE,
      secure: ctx.config.mode === 'pilot' && ctx.isHttps,
    });
    return { learner: publicLearner(learner, ctx.db), created: !wanted };
  });

  router.post('/api/student/session/clear', async (ctx) => {
    // 只清除本机的编号指针与草稿；服务端的匿名记录仍然保留，避免误删试点数据
    const learner = ctx.learner;
    clearCookie(ctx.res, LEARNER_COOKIE);
    if (learner) {
      ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nowIso(), 'student', learner.anon_code, 'clear_local_drafts', 'learner', '{}');
    }
    return { ok: true, note: '本机编号与草稿已清除；用原编号重新进入可以接着上次的记录。' };
  });

  router.get('/api/student/bootstrap', async (ctx) => {
    // 旧 cookie（未签名或签名已失效）要明确告诉前端“重新输入编号”，而不是静默当成新访客
    assertLearnerCookieUsable(ctx);
    const learner = getLearner(ctx, { required: false });
    if (learner) touchLearner(ctx.db, learner);
    const courses = ctx.db.prepare('SELECT * FROM courses ORDER BY sort_order').all();

    // 批量查出所有活跃题包与各题包训练题数，消除 16 门课循环里的 N+1 查询
    const activePacks = ctx.db.prepare(`
      SELECT p.*
      FROM pack_versions p
      WHERE p.status IN ('published', 'paused')
      ORDER BY p.course_id, p.version_no DESC
    `).all();
    const packByCourse = new Map();
    for (const p of activePacks) {
      if (!packByCourse.has(p.course_id)) packByCourse.set(p.course_id, p);
    }

    const trainingCounts = new Map();
    if (packByCourse.size > 0) {
      const ids = [...packByCourse.values()].map((p) => p.id);
      const placeholders = ids.map(() => '?').join(',');
      const countRows = ctx.db.prepare(`
        SELECT pack_version_id, COUNT(*) AS n
        FROM exercises
        WHERE pack_version_id IN (${placeholders}) AND role = 'training'
        GROUP BY pack_version_id
      `).all(...ids);
      for (const r of countRows) trainingCounts.set(r.pack_version_id, r.n);
    }

    const attemptedByPack = new Map();
    if (learner && packByCourse.size > 0) {
      const ids = [...packByCourse.values()].map((p) => p.id);
      const placeholders = ids.map(() => '?').join(',');
      const doneRows = ctx.db.prepare(`
        SELECT pack_version_id, COUNT(DISTINCT exercise_id) AS n
        FROM attempts WHERE learner_id = ? AND stage = 'first' AND pack_version_id IN (${placeholders})
        GROUP BY pack_version_id
      `).all(learner.id, ...ids);
      for (const r of doneRows) attemptedByPack.set(r.pack_version_id, r.n);
    }

    const result = courses.map((course) => {
      const pack = packByCourse.get(course.code) || null;
      return {
        code: course.code,
        name: course.name,
        status: course.status,
        summary: course.summary,
        pack: pack ? { versionId: pack.id, versionNo: pack.version_no, status: pack.status, label: pack.label, requiresSignoff: Boolean(pack.requires_signoff) } : null,
        trainingCount: pack ? (trainingCounts.get(pack.id) || 0) : 0,
        attemptedCount: pack ? (attemptedByPack.get(pack.id) || 0) : 0,
      };
    });
    return {
      learner: learner ? publicLearner(learner, ctx.db) : null,
      courses: result,
      demo: ctx.config.mode === 'demo',
      publicDemo: ctx.config.publicDemo,
      consentTextVersion: CONSENT_TEXT_VERSION,
      serverTime: nowIso(),
    };
  });

  router.post('/api/student/consent', async (ctx) => {
    const learner = getLearner(ctx);
    // 部分字段更新：没传的保持原值，传了的写 consent_events；当前状态仍在 learners 上
    const share = ctx.body?.share === undefined ? Boolean(learner.consent_share) : Boolean(ctx.body.share);
    const model = ctx.body?.model === undefined ? Boolean(learner.consent_model) : Boolean(ctx.body.model);
    const notify = ctx.body?.notify === undefined ? !Boolean(learner.notify_opt_out) : Boolean(ctx.body.notify);
    const textVersion = String(ctx.body?.textVersion || CONSENT_TEXT_VERSION);
    ctx.db.prepare('UPDATE learners SET consent_share = ?, consent_model = ?, notify_opt_out = ?, consent_at = ? WHERE id = ?')
      .run(share ? 1 : 0, model ? 1 : 0, notify ? 0 : 1, nowIso(), learner.id);
    const record = ctx.db.prepare('INSERT INTO consent_events (learner_id, purpose, granted, text_version, actor, at) VALUES (?, ?, ?, ?, ?, ?)');
    const at = nowIso();
    if (Boolean(learner.consent_share) !== share) record.run(learner.id, 'share', share ? 1 : 0, textVersion, 'student', at);
    if (Boolean(learner.consent_model) !== model) record.run(learner.id, 'model', model ? 1 : 0, textVersion, 'student', at);
    if ((!learner.notify_opt_out) !== notify) record.run(learner.id, 'notify', notify ? 1 : 0, textVersion, 'student', at);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(at, 'student', learner.anon_code, 'consent', 'learner', JSON.stringify({ share, model, notify, textVersion }));
    const fresh = ctx.db.prepare('SELECT * FROM learners WHERE id = ?').get(learner.id);
    return { learner: publicLearner(fresh, ctx.db), consent: consentSnapshot(fresh) };
  });

  // 设置或清除通行码保护口令（PIN），防止他人凭通行码盗刷个人 AI API Key
  router.post('/api/student/pin', async (ctx) => {
    const learner = getLearner(ctx);
    const pin = typeof ctx.body?.pin === 'string' ? ctx.body.pin.trim() : '';
    // 已设置口令时，修改或清除口令必须先核验当前旧口令（防公用机未退出时被篡改）
    if (learner.pin_hash) {
      const pinCtx = { ipHash: ctx.ipHash, body: { code: `PIN:${learner.anon_code}` } };
      if (isClaimLocked(pinCtx)) {
        throw new HttpError(429, 'too_many_attempts', '口令核验尝试次数过多，请 10 分钟后再试。');
      }
      const currentPin = typeof ctx.body?.currentPin === 'string' ? ctx.body.currentPin.trim() : '';
      if (!currentPin || !verifyPin(currentPin, learner.pin_hash)) {
        const tooMany = recordClaimFailure(pinCtx);
        throw new HttpError(tooMany ? 429 : 403, tooMany ? 'too_many_attempts' : 'current_pin_required', tooMany
          ? '口令核验尝试次数过多，请 10 分钟后再试。'
          : '修改或关闭保护口令前，请先输入当前口令');
      }
      clearClaimFailures(pinCtx);
    }
    if (!pin) {
      ctx.db.prepare("UPDATE learners SET pin_hash = '' WHERE id = ?").run(learner.id);
      const fresh = ctx.db.prepare('SELECT * FROM learners WHERE id = ?').get(learner.id);
      return { ok: true, hasPin: false, learner: publicLearner(fresh, ctx.db) };
    }
    if (pin.length < 4 || pin.length > 20) {
      throw new HttpError(400, 'invalid_pin', '保护口令长度请设为 4–20 位字符');
    }
    ctx.db.prepare('UPDATE learners SET pin_hash = ? WHERE id = ?').run(hashPin(pin), learner.id);
    const fresh = ctx.db.prepare('SELECT * FROM learners WHERE id = ?').get(learner.id);
    return { ok: true, hasPin: true, learner: publicLearner(fresh, ctx.db) };
  });
}
