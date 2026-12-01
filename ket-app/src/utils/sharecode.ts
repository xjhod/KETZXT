/**
 * 分享门 sharecode 运行时兜底
 *
 * 背景：线上站点由 WorkBuddy 托管平台保护，分享门要求 URL 带 ?sharecode=：
 *   - 裸路径（无 sharecode）实测返回 403「链接不完整」页
 *   - 只有带 ?sharecode=ILJMMGGVHE 才是真正的应用页
 *
 * PWA 桌面图标按 manifest 的 start_url 打开。旧版 start_url 是裸 '/'，
 * 已经安装到桌面的图标会把这个旧值固化下来 —— 即便部署新版 manifest，
 * 老图标仍用旧 start_url 打开。此外用户也可能直接访问裸域名。
 *
 * 因此在应用启动最早期做一次静默修正：仅当处于 WorkBuddy 托管域名、
 * 且 URL 缺 sharecode 时，用 history.replaceState 补上，地址栏不变视觉、
 * 不触发页面重载。这样后续所有 API 请求（同源 fetch 带 cookie）和
 * 会话恢复都在「带 sharecode 的规范 URL」下进行。
 *
 * 纯函数部分可独立校验；副作用（replaceState）只在 ensureShareCode() 里做。
 */

/** 线上默认分享码（与 cloudAuth.ts 的 CLOUD_SITE_URL 保持一致） */
export const DEFAULT_SHARE_CODE = 'ILJMMGGVHE';

/** 需要 sharecode 的托管域名（含其所有子域） */
const HOSTED_DOMAIN = 'app.workbuddy.host';

/**
 * 是否是需要 sharecode 的 WorkBuddy 托管域名。
 * 本地预览（localhost/127.0.0.1）与 GitHub Pages 备用地址返回 false —— 它们不走分享门。
 */
export function isHostedDomain(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === HOSTED_DOMAIN || h.endsWith('.' + HOSTED_DOMAIN);
}

/**
 * 计算补全 sharecode 后的 URL 字符串；若无需修改则返回 null。
 *
 * 规则：
 *   1. 非托管域名 → null（不动本地预览 / GitHub Pages）
 *   2. 已有非空 sharecode → null（尊重 URL 里已有的值）
 *   3. 缺 sharecode → 返回补上后的完整 URL，保留其它 query 与 hash
 *
 * @param href 完整 URL（如 window.location.href）
 */
export function withShareCode(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!isHostedDomain(url.hostname)) return null;
  if (url.searchParams.get('sharecode')) return null;
  url.searchParams.set('sharecode', DEFAULT_SHARE_CODE);
  return url.toString();
}

/**
 * 启动早期调用：若当前 URL 处于托管域名且缺 sharecode，静默补上。
 * replaceState 不重载页面、不改变 hash 路由（HashRouter 的路由在 # 后，URL.toString 会保留）。
 */
export function ensureShareCode(): void {
  if (typeof window === 'undefined') return;
  try {
    const next = withShareCode(window.location.href);
    if (next && next !== window.location.href) {
      window.history.replaceState(window.history.state, '', next);
    }
  } catch {
    /* 存储/历史 API 受限时静默跳过，不影响应用启动 */
  }
}
