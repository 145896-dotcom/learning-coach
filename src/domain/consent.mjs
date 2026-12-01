// 同意文本与当前版本。学生端展示、consent_events 记录都引用同一版本号。

export const CONSENT_TEXT_VERSION = '2026-11-29-v2';

export const CONSENT_TEXTS = {
  share: '我同意保存本人的匿名作答、订正与 48 小时留存测验记录，用于生成个人掌握度、错题复习队列与每周 AI 学情诊断书。记录不可覆盖，可随时导出或彻底删除。',
  model: '我同意将作答内容发送至我配置的 AI 模型接口（BYOK）用于苏格拉底追问、微讲义、同构例题拆解与开放题判分；关闭时自动回退到本地规则引擎。',
  audio: '我同意在需要时上传语音作业并交给所选模型转写；音频默认不长期保存。',
  notify: '我同意接收站内学习提醒（48 小时留存测验到期等）；可以随时关闭。',
};

export const CONSENT_PURPOSES = Object.keys(CONSENT_TEXTS);

export function consentSnapshot(learner) {
  return {
    share: Boolean(learner?.consent_share),
    model: Boolean(learner?.consent_model),
    audio: false,
    notify: !Boolean(learner?.notify_opt_out),
    textVersion: CONSENT_TEXT_VERSION,
    consentedAt: learner?.consent_at || null,
    texts: CONSENT_TEXTS,
  };
}
