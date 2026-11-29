// 同意文本与当前版本。学生端展示、consent_events 记录都引用同一版本号。

export const CONSENT_TEXT_VERSION = '2026-11-29-v2';

export const CONSENT_TEXTS = {
  share: '我同意把本次匿名作答、订正与复测记录计入试点教学研究；记录不可覆盖，教师只看汇总与匿名数据。我可以随时撤回，撤回后不再新增落库。',
  model: '我同意把作答内容交给外部 AI 模型用于追问与判分（当前为国内厂商接口）；不勾选时只用教师审核的固定规则，判不了的部分转人工。我可以随时撤回。',
  audio: '我同意在需要时上传语音作业并交给外部模型转写；音频默认不长期保存。',
  notify: '我同意接收站内学习提醒（复测到期等）；可以随时关闭非必要提醒。',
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
