// F12 提醒：48 小时复测到期/进入迟测窗口/缺测，生成站内提醒；可选企微 webhook／SMTP。
// - 去重靠 notifications.dedupe_key UNIQUE，同一提醒只出现一次。
// - 学生关闭非必要提醒（learners.notify_opt_out=1）后不再生成。
// - 外部通道默认关闭；发送失败只记录，不阻塞主流程。

import { connect as tlsConnect } from 'node:tls';
import { connect as netConnect } from 'node:net';
import { nowIso } from '../db.mjs';
import { config } from '../config.mjs';
import { retestGate } from './retest.mjs';

export function notificationChannels() {
  return {
    inapp: true,
    wecom: Boolean(config.notify.wecomWebhook),
    smtp: Boolean(config.notify.smtp.host && config.notify.smtp.user && config.notify.smtp.to),
  };
}

function insertNotification(db, { learnerId, kind, dedupeKey, title, body }) {
  const external = notificationChannels().wecom || notificationChannels().smtp;
  const info = db.prepare(`INSERT INTO notifications (learner_id, kind, dedupe_key, title, body, channel, sent_at, created_at)
                           VALUES (?, ?, ?, ?, ?, 'inapp', ?, ?)
                           ON CONFLICT(dedupe_key) DO NOTHING`)
    .run(learnerId, kind, dedupeKey, title, body, external ? null : nowIso(), nowIso());
  return Number(info.changes) > 0 ? Number(info.lastInsertRowid) : null;
}

function fmtReadableTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 扫描到期复测并生成提醒（幂等）。
 * @returns {{created:number, skippedOptOut:number, scanned:number}}
 */
export function generateNotifications(db, now = new Date()) {
  const rows = db.prepare(`
    SELECT ps.participant_id, ps.training_end_at, p.anon_code, p.course_id, p.allocation,
           c.name AS course_name, l.id AS learner_id, l.notify_opt_out
    FROM pilot_sessions ps
    JOIN participants p ON p.id = ps.participant_id
    LEFT JOIN courses c ON c.code = p.course_id
    LEFT JOIN learners l ON l.participant_id = p.id
    WHERE ps.training_end_at IS NOT NULL AND p.allocation = 'assigned'
  `).all();
  let created = 0;
  let skippedOptOut = 0;
  for (const row of rows) {
    if (!row.learner_id) continue;
    if (row.notify_opt_out) { skippedOptOut += 1; continue; }
    const gate = retestGate({ trainingEndAt: row.training_end_at, now });
    if (!gate.dueAt) continue;
    const exists = db.prepare("SELECT 1 AS ok FROM attempts WHERE participant_id = ? AND stage = 'retest_first'").get(row.participant_id);
    if (exists) continue;
    const nowMs = now.getTime();
    const dueMs = new Date(gate.dueAt).getTime();
    const lateUntilMs = new Date(gate.lateUntil).getTime();
    const onTimeUntilMs = new Date(gate.onTimeUntil).getTime();
    const cname = row.course_name || row.course_id;
    let kind = null;
    let title = '';
    let body = '';
    if (nowMs < dueMs) continue;
    if (nowMs > lateUntilMs) {
      kind = 'retest_missing';
      title = '复测已超过迟测窗口';
      body = `《${cname}》的独立复测已超过迟测窗口，系统会按缺测记录；请联系助教说明情况。`;
    } else if (nowMs > onTimeUntilMs) {
      kind = 'retest_late';
      title = '复测已进入迟测窗口';
      body = `《${cname}》的复测已超过应测时刻，现在提交会标注“迟测”（判定不变）；迟测窗口截止 ${fmtReadableTime(gate.lateUntil)}。`;
    } else {
      kind = 'retest_due';
      title = '48 小时复测已到时间';
      body = `《${cname}》的独立复测已开放；按时提交截至 ${fmtReadableTime(gate.onTimeUntil)}。`;
    }
    const dedupeKey = `retest:${kind}:${row.participant_id}:${gate.dueAt}`;
    if (insertNotification(db, { learnerId: row.learner_id, kind, dedupeKey, title, body })) created += 1;
  }

  // 同时扫描自主学习里程碑（course_milestones），让所有自学学生满 48h 也能收到站内提醒
  const hasMilestones = Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'course_milestones'").get());
  let milestoneScanned = 0;
  if (hasMilestones) {
    const msRows = db.prepare(`
      SELECT cm.id, cm.learner_id, cm.course_id, cm.completed_at, c.name AS course_name, l.notify_opt_out
      FROM course_milestones cm
      LEFT JOIN courses c ON c.code = cm.course_id
      JOIN learners l ON l.id = cm.learner_id
      WHERE cm.completed_at IS NOT NULL AND cm.retest_attempt_id IS NULL
    `).all();
    milestoneScanned = msRows.length;
    for (const row of msRows) {
      if (row.notify_opt_out) { skippedOptOut += 1; continue; }
      const gate = retestGate({ trainingEndAt: row.completed_at, now });
      if (!gate.dueAt) continue;
      const exists = db.prepare("SELECT 1 AS ok FROM attempts WHERE learner_id = ? AND course_id = ? AND stage = 'retest_first'")
        .get(row.learner_id, row.course_id);
      if (exists) continue;
      const nowMs = now.getTime();
      const dueMs = new Date(gate.dueAt).getTime();
      const lateUntilMs = new Date(gate.lateUntil).getTime();
      const onTimeUntilMs = new Date(gate.onTimeUntil).getTime();
      if (nowMs < dueMs) continue;
      const cname = row.course_name || row.course_id;
      let kind = 'retest_due';
      let title = '48 小时留存测验已自动开放';
      let body = `你在《${cname}》的独立留存测验已到时间，按时提交截至 ${fmtReadableTime(gate.onTimeUntil)}。`;
      if (nowMs > lateUntilMs) {
        kind = 'retest_missing';
        title = '本次留存测验窗口已过';
        body = `你在《${cname}》的 48 小时留存测验已超过迟测窗口，可继续在课程中刷题巩固。`;
      } else if (nowMs > onTimeUntilMs) {
        kind = 'retest_late';
        title = '留存测验已进入迟测窗口';
        body = `你在《${cname}》的留存测验已过按时窗口，现在仍可提交（迟测截止 ${fmtReadableTime(gate.lateUntil)}）。`;
      }
      const dedupeKey = `milestone:${kind}:${row.learner_id}:${row.course_id}:${gate.dueAt}`;
      if (insertNotification(db, { learnerId: row.learner_id, kind, dedupeKey, title, body })) created += 1;
    }
  }
  return { created, skippedOptOut, scanned: rows.length + milestoneScanned };
}

export function encodeMimeHeader(value) {
  const str = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!str || /^[\x20-\x7e]+$/.test(str)) return str;
  return `=?UTF-8?B?${Buffer.from(str, 'utf8').toString('base64')}?=`;
}

async function sendWecomWebhook(url, content, { fetchImpl = globalThis.fetch } = {}) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ msgtype: 'text', text: { content } }),
  });
  if (res && res.ok === false) throw new Error(`WeCom HTTP ${res.status}`);
  if (res && typeof res.text === 'function') {
    const raw = await res.text().catch(() => '');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.errcode === 'number' && parsed.errcode !== 0) {
          throw new Error(`WeCom errcode ${parsed.errcode}: ${parsed.errmsg || '发送被拒'}`);
        }
      } catch (err) {
        if (String(err?.message || '').startsWith('WeCom ')) throw err;
      }
    }
  }
}

function smtpSend({ host, port, user, pass, to, subject, text }) {
  return new Promise((resolvePromise, reject) => {
    const implicitTls = Number(port) === 465;
    const socket = implicitTls
      ? tlsConnect({ host, port: Number(port), servername: host })
      : netConnect({ host, port: Number(port) });
    let buffer = '';
    let step = 0;
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('SMTP 超时')); }, 15000);
    const finish = (error) => { clearTimeout(timer); socket.destroy(); if (error) reject(error); else resolvePromise(true); };
    const commands = [
      `EHLO learning-coach`,
      `AUTH LOGIN`,
      Buffer.from(user).toString('base64'),
      Buffer.from(pass).toString('base64'),
      `MAIL FROM:<${user}>`,
      `RCPT TO:<${to}>`,
      'DATA',
      `MIME-Version: 1.0\r\nSubject: ${encodeMimeHeader(subject)}\r\nFrom: <${user}>\r\nTo: <${to}>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n.`,
      'QUIT',
    ];
    socket.on(implicitTls ? 'secureConnect' : 'connect', () => {});
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1] || '';
      if (!/^\d{3} /.test(last)) return;
      const code = Number(last.slice(0, 3));
      if (code >= 400) { finish(new Error(`SMTP ${code}: ${last.slice(4)}`)); return; }
      buffer = '';
      if (step >= commands.length) { finish(null); return; }
      socket.write(`${commands[step]}\r\n`);
      step += 1;
      if (step === commands.length) setTimeout(() => finish(null), 300);
    });
    socket.on('error', (error) => finish(error));
  });
}

/**
 * 把未发送的站内提醒发到外部通道（若配置）。
 * @returns {Promise<{sent:number, failed:number, channels:object}>}
 */
export async function dispatchNotifications(db, { fetchImpl = globalThis.fetch, limit = 20 } = {}) {
  const channels = notificationChannels();
  const result = { sent: 0, failed: 0, channels };
  if (!channels.wecom && !channels.smtp) return result;
  const rows = db.prepare("SELECT * FROM notifications WHERE sent_at IS NULL AND channel = 'inapp' ORDER BY id LIMIT ?").all(limit);
  for (const row of rows) {
    try {
      if (channels.wecom && typeof fetchImpl === 'function') {
        await sendWecomWebhook(config.notify.wecomWebhook, `【学习陪练】${row.title}\n${row.body}`, { fetchImpl });
        db.prepare("UPDATE notifications SET channel = 'wecom', sent_at = ? WHERE id = ?").run(nowIso(), row.id);
      } else if (channels.smtp) {
        await smtpSend({ ...config.notify.smtp, subject: `【学习陪练】${row.title}`, text: row.body });
        db.prepare("UPDATE notifications SET channel = 'smtp', sent_at = ? WHERE id = ?").run(nowIso(), row.id);
      }
      result.sent += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

export async function notificationCycle(db, options = {}) {
  const generated = generateNotifications(db, options.now || new Date());
  const dispatched = await dispatchNotifications(db, options);
  return { ...generated, ...dispatched };
}

/** 通道自检：只发一条测试消息，不写库。 */
export async function testChannels({ fetchImpl = globalThis.fetch } = {}) {
  const channels = notificationChannels();
  const results = [];
  const text = `【学习陪练】提醒通道自检（${nowIso()}）。收到说明配置可用。`;
  if (channels.wecom) {
    try {
      await sendWecomWebhook(config.notify.wecomWebhook, text, { fetchImpl });
      results.push({ channel: 'wecom', ok: true });
    } catch (error) {
      results.push({ channel: 'wecom', ok: false, message: error.message });
    }
  }
  if (channels.smtp) {
    try {
      await smtpSend({ ...config.notify.smtp, subject: '学习陪练提醒通道自检', text });
      results.push({ channel: 'smtp', ok: true });
    } catch (error) {
      results.push({ channel: 'smtp', ok: false, message: error.message });
    }
  }
  if (!results.length) results.push({ channel: 'inapp', ok: true, message: '未配置外部通道，站内提醒可用' });
  return { ok: results.every((r) => r.ok), channels, results };
}

export function listNotifications(db, learnerId, { limit = 30 } = {}) {
  const rows = db.prepare('SELECT * FROM notifications WHERE learner_id = ? ORDER BY id DESC LIMIT ?').all(learnerId, limit);
  const unread = db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE learner_id = ? AND read_at IS NULL').get(learnerId).n;
  return {
    unread,
    items: rows.map((row) => ({
      id: row.id, kind: row.kind, title: row.title, body: row.body, channel: row.channel,
      sentAt: row.sent_at, readAt: row.read_at, createdAt: row.created_at,
    })),
  };
}

export function markNotificationsRead(db, learnerId, { id = null } = {}) {
  const at = nowIso();
  if (id) {
    const info = db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND learner_id = ? AND read_at IS NULL').run(at, Number(id), learnerId);
    return { updated: Number(info.changes) };
  }
  const info = db.prepare('UPDATE notifications SET read_at = ? WHERE learner_id = ? AND read_at IS NULL').run(at, learnerId);
  return { updated: Number(info.changes) };
}
