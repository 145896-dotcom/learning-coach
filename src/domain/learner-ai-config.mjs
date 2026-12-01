// 学生自配 AI API（BYOK）：AES-256-GCM 静态加密存储、安全脱敏展示、读取与清除。

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { nowIso } from '../db.mjs';
import { ensureLearnerCookieSecret } from './learner-session.mjs';
import { providerById, validateApiBaseUrl } from '../ai/providers.mjs';

function deriveKey(db) {
  const secret = ensureLearnerCookieSecret(db);
  return createHash('sha256').update(`byok-aes256:${secret}`).digest();
}

export function encryptApiKey(db, plain) {
  const text = String(plain || '').trim();
  if (!text) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(db), iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptApiKey(db, stored) {
  const raw = String(stored || '').trim();
  if (!raw) return '';
  const parts = raw.split('.');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const enc = Buffer.from(parts[2], 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(db), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function maskApiKey(plain) {
  const text = String(plain || '').trim();
  if (!text) return '';
  if (text.length <= 8) return `${text.slice(0, 2)}****`;
  return `${text.slice(0, 4)}****${text.slice(-4)}`;
}

/** 读取学生已保存的脱敏配置（绝不返回明文密钥）。 */
export function getPublicLearnerAiConfig(db, learnerId) {
  if (!learnerId) return null;
  const row = db.prepare('SELECT * FROM learner_ai_configs WHERE learner_id = ?').get(learnerId);
  if (!row) return null;
  const provider = providerById(row.provider);
  return {
    provider: row.provider,
    providerName: provider?.name || row.provider,
    protocol: row.protocol,
    baseUrl: row.base_url,
    model: row.model,
    hasKey: Boolean(row.api_key_enc),
    keyHint: row.key_hint || '',
    enabled: Boolean(row.enabled),
    updatedAt: row.updated_at,
  };
}

/** 仅供服务端 AI 客户端内部调用：读取解密后的连接参数。 */
export function resolveLearnerAiConfig(db, learnerId) {
  if (!db || !learnerId) return null;
  let row;
  try {
    row = db.prepare('SELECT * FROM learner_ai_configs WHERE learner_id = ? AND enabled = 1').get(learnerId);
  } catch {
    return null;
  }
  if (!row || !row.base_url || !row.model) return null;
  const provider = providerById(row.provider);
  const apiKey = decryptApiKey(db, row.api_key_enc);
  if (!apiKey && !provider?.keyOptional) return null;
  return {
    provider: row.provider,
    protocol: row.protocol || provider?.protocol || 'openai',
    baseUrl: row.base_url,
    model: row.model,
    apiKey: apiKey || 'local-no-key',
  };
}

/** 保存或更新学生的 AI API 配置。留空 apiKey 时保留已保存的旧密钥。 */
export function saveLearnerAiConfig(db, learnerId, input = {}) {
  const providerId = String(input.provider || 'deepseek').trim();
  const provider = providerById(providerId);
  if (!provider) return { ok: false, reason: `不支持的供应商：${providerId}` };

  const baseUrlInput = String(input.baseUrl ?? provider.baseUrl ?? '').trim();
  const allowLocalhost = Boolean(provider.allowLocalhost);
  const urlCheck = validateApiBaseUrl(baseUrlInput, { allowLocalhost });
  if (!urlCheck.ok) return { ok: false, reason: urlCheck.reason };

  const model = String(input.model || provider.models[0] || '').trim().slice(0, 120);
  if (!model) return { ok: false, reason: '请填写要使用的模型名称' };

  const existing = db.prepare('SELECT * FROM learner_ai_configs WHERE learner_id = ?').get(learnerId);
  const incomingKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  let apiKeyEnc = existing?.api_key_enc || '';
  let keyHint = existing?.key_hint || '';
  if (incomingKey) {
    apiKeyEnc = encryptApiKey(db, incomingKey);
    keyHint = maskApiKey(incomingKey);
  }
  if (!apiKeyEnc && !provider.keyOptional) {
    return { ok: false, reason: `请填写 ${provider.name} 的 API Key` };
  }

  const protocol = input.protocol === 'anthropic' || provider.protocol === 'anthropic' ? 'anthropic' : 'openai';
  const enabled = input.enabled === undefined ? 1 : (input.enabled ? 1 : 0);
  const now = nowIso();

  db.prepare(`
    INSERT INTO learner_ai_configs (learner_id, provider, protocol, base_url, model, api_key_enc, key_hint, enabled, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(learner_id) DO UPDATE SET
      provider = excluded.provider,
      protocol = excluded.protocol,
      base_url = excluded.base_url,
      model = excluded.model,
      api_key_enc = excluded.api_key_enc,
      key_hint = excluded.key_hint,
      enabled = excluded.enabled,
      updated_at = excluded.updated_at
  `).run(learnerId, provider.id, protocol, urlCheck.url, model, apiKeyEnc, keyHint, enabled, now);

  // 配好自己的 API 并启用时，自动开启本学习者的 consent_model，免去二次开关困惑
  if (enabled) {
    db.prepare('UPDATE learners SET consent_model = 1, consent_at = COALESCE(consent_at, ?) WHERE id = ?').run(now, learnerId);
  }

  return { ok: true, config: getPublicLearnerAiConfig(db, learnerId) };
}

export function deleteLearnerAiConfig(db, learnerId) {
  db.prepare('DELETE FROM learner_ai_configs WHERE learner_id = ?').run(learnerId);
  return { ok: true };
}
