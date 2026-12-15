import { api, esc, toast } from './http-client.js';
import { qrSvgHtml } from './qr-svg.js';

const ROCKET_SVG = '<svg class="ico deploy-rocket-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg>';

let hubData = null;
let hubLoading = false;
let hubError = '';
let hubQrMode = 'auto'; // auto | lan | public | local
let hubPollTimer = null;
let hubCountdownTimer = null;
let hubEventsBound = false;

export function deployButtonHtml({ label = '一键部署', hidden = false } = {}) {
  if (hidden) return '';
  return `<button type="button" class="btn btn-sm btn-deploy-cta" data-action="open-deploy" title="一键完成环境检测、开启校园网/Wi-Fi 扫码共享与公网分享链接"><span class="deploy-live-dot" aria-hidden="true"></span>${ROCKET_SVG}<span class="deploy-cta-label">${esc(label)}</span></button>`;
}

function stopTimers() {
  if (hubPollTimer) { clearInterval(hubPollTimer); hubPollTimer = null; }
  if (hubCountdownTimer) { clearInterval(hubCountdownTimer); hubCountdownTimer = null; }
}

function formatRemaining(expiresAt) {
  if (!expiresAt) return '';
  const diff = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  if (diff <= 0) return '即将到期，建议重新开启';
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  return `剩余约 ${m} 分 ${String(s).padStart(2, '0')} 秒`;
}

function ensureTimers() {
  if (hubData?.tunnel?.status === 'starting') {
    if (!hubPollTimer) {
      hubPollTimer = setInterval(() => {
        refreshDeployStatus({ silent: true }).catch(() => {});
      }, 1400);
    }
  } else if (hubPollTimer) {
    clearInterval(hubPollTimer);
    hubPollTimer = null;
  }

  if (hubData?.tunnel?.status === 'running' && hubData.tunnel.expiresAt) {
    if (!hubCountdownTimer) {
      hubCountdownTimer = setInterval(() => {
        const el = document.getElementById('deploy-tunnel-ttl');
        if (!el || !hubData?.tunnel?.expiresAt) {
          clearInterval(hubCountdownTimer);
          hubCountdownTimer = null;
          return;
        }
        el.textContent = formatRemaining(hubData.tunnel.expiresAt);
      }, 1000);
    }
  } else if (hubCountdownTimer) {
    clearInterval(hubCountdownTimer);
    hubCountdownTimer = null;
  }
}

function activeQrTarget(data) {
  if (!data) return { url: '', label: '' };
  const pub = data.tunnel?.status === 'running' ? data.tunnel.publicUrl : '';
  const lan = data.lanActive ? ((data.boundLanUrls || data.lanUrls || [])[0] || '') : '';
  const loc = data.localUrl || data.currentOriginUrl || '';

  if (hubQrMode === 'public' && pub) return { url: pub, label: '公网分享二维码（任意网络可扫）' };
  if (hubQrMode === 'lan' && lan) return { url: lan, label: '校园网 / 同 Wi-Fi 扫码直连' };
  if (hubQrMode === 'local' && loc) return { url: loc, label: '本机访问地址' };
  if (pub) return { url: pub, label: '公网分享二维码（任意网络可扫）' };
  if (lan) return { url: lan, label: '校园网 / 同 Wi-Fi 扫码直连' };
  return { url: loc, label: '当前本机访问地址' };
}

function renderHubHtml() {
  const d = hubData;
  const pubUrl = d?.tunnel?.status === 'running' ? d.tunnel.publicUrl : '';
  const tunnelStatus = d?.tunnel?.status || 'stopped';
  const qr = activeQrTarget(d);
  const lanList = d?.lanActive ? (d.boundLanUrls?.length ? d.boundLanUrls : (d.lanUrls || [])) : [];
  const ttlText = pubUrl && d?.tunnel?.expiresAt ? formatRemaining(d.tunnel.expiresAt) : '';

  return `
  <div class="modal deploy-modal" role="dialog" aria-modal="true" aria-label="一键部署中心">
    <div class="deploy-modal-head">
      <div class="deploy-head-title">
        <span class="deploy-head-badge">${ROCKET_SVG}</span>
        <div>
          <h3>一键部署与即刻分享</h3>
          <p class="tiny muted" style="margin:2px 0 0">零命令行 · 自动完成环境自检、题库就绪与局域网/公网分享</p>
        </div>
      </div>
      <button type="button" class="btn btn-sm btn-ghost" data-deploy-act="close" aria-label="关闭">✕</button>
    </div>

    ${hubError ? `<div class="notice notice-danger" style="margin-bottom:14px">${esc(hubError)}</div>` : ''}

    ${hubLoading && !d ? `
      <div class="deploy-loading">
        <div class="boot-spinner"></div>
        <div>
          <strong>正在一键部署并检查运行环境…</strong>
          <div class="tiny muted">自动检测 Node 环境、题库完整度与网络共享状态</div>
        </div>
      </div>` : d ? `
      <div class="deploy-check-strip">
        ${(d.checks || []).map((c) => `
          <div class="deploy-check-pill ${c.ok ? 'is-ok' : 'is-warn'}">
            <span>${c.ok ? '✓' : '!'}</span>
            <span>${esc(c.label)}</span>
          </div>`).join('')}
      </div>

      <div class="deploy-grid">
        <div class="deploy-qr-card">
          <div class="deploy-qr-frame">
            ${qr.url ? qrSvgHtml(qr.url, { size: 154, label: qr.label }) : '<div class="empty">暂无地址</div>'}
          </div>
          <div class="tiny muted" style="margin-top:8px;text-align:center">${esc(qr.label)}</div>
          ${(pubUrl && lanList.length) ? `
          <div class="row tight" style="justify-content:center;margin-top:8px">
            <button type="button" class="btn btn-xs ${qr.url === lanList[0] ? 'btn-primary' : 'btn-ghost'}" data-deploy-act="qr-source" data-mode="lan">局域网码</button>
            <button type="button" class="btn btn-xs ${qr.url === pubUrl ? 'btn-primary' : 'btn-ghost'}" data-deploy-act="qr-source" data-mode="public">公网码</button>
          </div>` : ''}
        </div>

        <div class="deploy-info-col">
          <div class="row" style="justify-content:space-between;align-items:center">
            <span class="deploy-section-label">即刻访问地址（点一下即可复制）</span>
            ${d.canToggleLan ? `
              <button type="button" class="btn btn-xs ${d.lanActive ? 'btn-ghost' : 'btn-primary'}" data-deploy-act="toggle-lan" data-mode="${d.lanActive ? 'stop' : 'start'}">
                ${d.lanActive ? '关闭局域网共享' : '开启局域网共享'}
              </button>` : ''}
          </div>

          ${d.lanActive && lanList.length ? `
            <div class="tiny muted" style="margin:-4px 0 2px">提示：开启期间，同一 Wi-Fi / 校园网下的设备均可访问下方地址。</div>
            ${lanList.slice(0, 2).map((u, idx) => `
              <div class="deploy-url-row is-highlight">
                <div style="min-width:0">
                  <div class="tiny muted">${idx === 0 ? '📶 校园网 / 同 Wi-Fi（手机平板扫码或直连）' : '📶 备用局域网地址'}</div>
                  <div class="mono small deploy-url-text">${esc(u)}</div>
                </div>
                <button type="button" class="btn btn-xs btn-primary" data-deploy-act="copy" data-text="${esc(u)}">复制链接</button>
              </div>`).join('')}
          ` : `
            <div class="deploy-url-row">
              <div class="tiny muted">${(d.lanErrors || []).length
                ? `局域网端口绑定失败（${esc(d.lanErrors.map((e) => `${e.ip}:${e.code}`).join(' / '))}），请检查端口占用或系统防火墙。`
                : '当前仅本机可访问，隐私更安全；需要手机或同学扫码时点击上方「开启局域网共享」。'}</div>
            </div>`}

          <div class="deploy-url-row">
            <div style="min-width:0">
              <div class="tiny muted">💻 本机直连</div>
              <div class="mono small deploy-url-text">${esc(d.localUrl)}</div>
            </div>
            <div class="row tight">
              <button type="button" class="btn btn-xs" data-deploy-act="copy" data-text="${esc(d.localUrl)}">复制</button>
              <a class="btn btn-xs btn-ghost" href="/staff.html">教学端</a>
              <a class="btn btn-xs btn-ghost" href="/ops.html">运维台</a>
            </div>
          </div>

          ${d.canControlHost ? `
          <div class="deploy-tunnel-box">
            <div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
              <div>
                <strong class="small">🌐 外网公网临时链接</strong>
                <div class="tiny muted">${tunnelStatus === 'running'
                  ? `已通过 ${esc(d.tunnel.provider || '免费隧道')} 开放外网访问${ttlText ? ` · <span id="deploy-tunnel-ttl" class="mono">${esc(ttlText)}</span>` : ''}`
                  : tunnelStatus === 'starting'
                    ? esc(d.tunnel.message || '正在打通公网 HTTPS 链接…')
                    : '链接对拿到网址的人可见（Pinggy 免费版约 60 分钟后失效），默认开启 6 位口令防陌生人蹭用'}</div>
              </div>
              ${tunnelStatus === 'running' || tunnelStatus === 'starting' ? `
                <button type="button" class="btn btn-sm btn-danger" data-deploy-act="toggle-tunnel" data-mode="stop">${tunnelStatus === 'starting' ? '取消连接' : '关闭公网链接'}</button>
              ` : `
                <button type="button" class="btn btn-sm btn-deploy-cta" data-deploy-act="toggle-tunnel" data-mode="start">🌐 一键开公网链接</button>
              `}
            </div>
            ${pubUrl ? `
              <div class="deploy-url-row is-public" style="margin-top:10px">
                <span class="mono small deploy-url-text">${esc(pubUrl)}</span>
                <div class="row tight">
                  <button type="button" class="btn btn-xs btn-primary" data-deploy-act="copy" data-text="${esc(pubUrl)}">复制公网链接</button>
                  <a class="btn btn-xs" href="${esc(pubUrl)}" target="_blank" rel="noopener">打开</a>
                </div>
              </div>
              <div class="row" style="justify-content:space-between;align-items:center;margin-top:8px;gap:8px;flex-wrap:wrap;padding:8px 10px;background:var(--surface-2);border-radius:8px">
                <div class="small">
                  🔒 访问口令保护：${d.tunnel.passcodeEnabled
                    ? `<strong class="mono" style="letter-spacing:0.14em;color:var(--accent)">${esc(d.tunnel.passcode || '')}</strong>`
                    : '<span class="muted">已关闭（任意外网访客直达）</span>'}
                </div>
                <div class="row tight">
                  ${d.tunnel.passcodeEnabled && d.tunnel.passcode ? `<button type="button" class="btn btn-xs" data-deploy-act="copy" data-text="${esc(d.tunnel.passcode)}">复制口令</button>` : ''}
                  <button type="button" class="btn btn-xs btn-ghost" data-deploy-act="toggle-passcode" data-enabled="${d.tunnel.passcodeEnabled ? '0' : '1'}">${d.tunnel.passcodeEnabled ? '关闭口令' : '开启口令'}</button>
                </div>
              </div>` : ''}
            ${tunnelStatus === 'error' && d.tunnel?.message ? `
              <div class="tiny" style="color:var(--danger);margin-top:8px">${esc(d.tunnel.message)}</div>` : ''}
          </div>` : `
          <div class="tiny muted" style="padding:8px 10px;background:var(--surface-2);border-radius:8px">
            当前正通过远程/局域网浏览，可直接扫码或复制链接分享给同学；如需开启公网隧道请在宿主机本机页面操作。
          </div>`}

          ${d.firewallCmd ? `
          <details class="tiny muted" style="background:var(--surface-2);padding:8px 10px;border-radius:8px">
            <summary style="cursor:pointer;font-weight:560">📱 手机扫码打不开？点击查看 Windows 防火墙放行提示</summary>
            <div style="margin-top:6px;line-height:1.6">
              1. 确认手机与电脑连在同一个 Wi-Fi，且校园网未开启 AP 客户端隔离；<br>
              2. 若被 Windows 防火墙拦截，可以管理员身份打开终端粘贴下方放行命令（仅放行专用网络端口 ${esc(d.port)}）：
              <div class="row tight" style="margin-top:6px;justify-content:space-between;background:var(--surface);padding:6px 8px;border-radius:6px">
                <code class="mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.firewallCmd)}</code>
                <button type="button" class="btn btn-xs" data-deploy-act="copy" data-text="${esc(d.firewallCmd)}">复制命令</button>
              </div>
            </div>
          </details>` : ''}
        </div>
      </div>

      <div class="deploy-modal-foot">
        <div class="row tight" style="flex-wrap:wrap">
          ${d.canControlHost && d.platform === 'win32' ? `
            <button type="button" class="btn btn-sm" data-deploy-act="shortcut">📌 桌面快捷图标</button>
            <button type="button" class="btn btn-sm ${d.autoStartEnabled ? 'btn-primary' : ''}" data-deploy-act="toggle-autostart" data-enabled="${d.autoStartEnabled ? '0' : '1'}">⚡ 开机自启：${d.autoStartEnabled ? '已开' : '未开'}</button>` : ''}
          ${d.canControlHost ? `
            <button type="button" class="btn btn-sm btn-ghost" data-deploy-act="rerun">↻ 重新检测</button>` : ''}
          <a class="btn btn-sm btn-ghost" href="${esc(d.renderDeployUrl)}" target="_blank" rel="noopener">☁️ Render 云部署</a>
          <button type="button" class="btn btn-sm btn-ghost" data-deploy-act="copy" data-text="${esc(d.dockerComposeCmd || d.dockerCmd)}">🐳 Docker 一键命令</button>
        </div>
        <button type="button" class="btn btn-sm btn-primary" data-deploy-act="close">完成</button>
      </div>` : ''}
  </div>`;
}

function renderModalIntoDom() {
  let backdrop = document.getElementById('deploy-hub-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'deploy-hub-backdrop';
    backdrop.className = 'modal-backdrop';
    backdrop.dataset.deployAct = 'backdrop';
    document.body.appendChild(backdrop);
  }
  backdrop.innerHTML = renderHubHtml();
}

export function closeDeployHub() {
  stopTimers();
  const backdrop = document.getElementById('deploy-hub-backdrop');
  if (backdrop) backdrop.remove();
}

async function refreshDeployStatus({ silent = false } = {}) {
  try {
    const res = await api('/api/deploy/status');
    hubData = res;
    hubError = '';
    ensureTimers();
    if (document.getElementById('deploy-hub-backdrop')) renderModalIntoDom();
  } catch (err) {
    if (!silent) {
      hubError = err.message || '获取部署状态失败';
      if (document.getElementById('deploy-hub-backdrop')) renderModalIntoDom();
    }
  }
}

async function runDeployNow() {
  hubLoading = true;
  hubError = '';
  renderModalIntoDom();
  try {
    hubData = await api('/api/deploy/one-click', { method: 'POST', body: { enableLan: true } });
    toast(hubData.lanActive ? '一键部署完成：本机与局域网已就绪' : '环境自检完成，请查看上方状态', hubData.ready ? 'ok' : '');
  } catch (err) {
    if (err.status === 403) {
      await refreshDeployStatus();
    } else {
      hubError = err.message || '一键部署失败';
      await refreshDeployStatus({ silent: true });
    }
  } finally {
    hubLoading = false;
    ensureTimers();
    if (document.getElementById('deploy-hub-backdrop')) renderModalIntoDom();
  }
}

function bindGlobalEvents() {
  if (hubEventsBound) return;
  hubEventsBound = true;

  document.addEventListener('click', async (event) => {
    const backdrop = document.getElementById('deploy-hub-backdrop');
    if (!backdrop) return;
    if (event.target === backdrop) {
      closeDeployHub();
      return;
    }
    const el = event.target.closest('[data-deploy-act]');
    if (!el || !backdrop.contains(el)) return;
    const act = el.dataset.deployAct;

    if (act === 'close') {
      closeDeployHub();
      return;
    }
    if (act === 'copy') {
      const text = el.dataset.text || '';
      if (!text) return;
      let copied = false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch { /* fallback below */ }
      if (!copied) {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
          document.body.appendChild(ta);
          ta.select();
          copied = Boolean(document.execCommand && document.execCommand('copy'));
          ta.remove();
        } catch { copied = false; }
      }
      toast(copied ? '已复制到剪贴板' : text, copied ? 'ok' : '');
      return;
    }
    if (act === 'qr-source') {
      hubQrMode = el.dataset.mode || 'auto';
      renderModalIntoDom();
      return;
    }
    if (act === 'rerun') {
      await runDeployNow();
      return;
    }
    if (act === 'toggle-lan') {
      const mode = el.dataset.mode === 'stop' ? 'stop' : 'start';
      el.disabled = true;
      try {
        hubData = await api('/api/deploy/lan', { method: 'POST', body: { action: mode } });
        hubError = '';
        toast(mode === 'stop' ? '已关闭局域网共享，当前仅本机可访问' : (hubData.lanActive ? '局域网共享已开启' : '局域网开启失败，请查看状态提示'), hubData.lanActive ? 'ok' : '');
        renderModalIntoDom();
      } catch (err) {
        hubError = err.message || '切换局域网共享失败';
        renderModalIntoDom();
      }
      return;
    }
    if (act === 'toggle-tunnel') {
      const mode = el.dataset.mode === 'stop' ? 'stop' : 'start';
      el.disabled = true;
      try {
        hubData = await api('/api/deploy/tunnel', { method: 'POST', body: { action: mode, passcodeEnabled: true } });
        hubError = '';
        if (mode === 'stop') {
          hubQrMode = 'auto';
          toast('已关闭公网分享链接');
        } else {
          hubQrMode = 'public';
          toast('正在打通公网分享链接，请稍候…');
        }
        ensureTimers();
        renderModalIntoDom();
      } catch (err) {
        hubError = err.message || '公网隧道操作失败';
        renderModalIntoDom();
      }
      return;
    }
    if (act === 'toggle-passcode') {
      const enabled = el.dataset.enabled === '1';
      el.disabled = true;
      try {
        hubData = await api('/api/deploy/tunnel', { method: 'POST', body: { action: 'passcode', enabled } });
        toast(enabled ? '已开启 6 位访问口令保护' : '已关闭口令保护，外网访客可直接打开');
        renderModalIntoDom();
      } catch (err) {
        toast(err.message || '切换口令失败', 'error');
      }
      return;
    }
    if (act === 'toggle-autostart') {
      const enabled = el.dataset.enabled === '1';
      el.disabled = true;
      try {
        hubData = await api('/api/deploy/autostart', { method: 'POST', body: { enabled } });
        toast(enabled ? '已开启开机后台自启（仅本机监听）' : '已关闭开机后台自启', 'ok');
        renderModalIntoDom();
      } catch (err) {
        toast(err.message || '设置开机自启失败', 'error');
      }
      return;
    }
    if (act === 'shortcut') {
      el.disabled = true;
      try {
        await api('/api/deploy/desktop-shortcut', { method: 'POST', body: {} });
        toast('已在桌面创建「学习陪练」快捷图标', 'ok');
      } catch (err) {
        toast(err.message || '创建快捷方式失败', 'error');
      } finally {
        el.disabled = false;
      }
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.getElementById('deploy-hub-backdrop')) {
      closeDeployHub();
    }
  });
}

export function openDeployHub() {
  bindGlobalEvents();
  hubQrMode = 'auto';
  void runDeployNow();
}

export function initDeployHubAutoOpen({ disabled = false } = {}) {
  if (disabled) return;
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.get('deploy') === '1') {
      u.searchParams.delete('deploy');
      const next = `${u.pathname}${u.search}${u.hash}`;
      window.history.replaceState(null, '', next || '/');
      openDeployHub();
    }
  } catch { /* ignore */ }
}
