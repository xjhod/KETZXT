/**
 * 跨标签页会话互斥锁
 *
 * 问题背景（2026-12-01 实测定位）：
 *   桌面 PWA 每次点击会新开一个页面，多个标签页并存。每个页面启动时都调
 *   restoreCloudSession() → getCloudSession() → SDK getSession() → ensure()。
 *   SDK 的 access token 临近过期（阈值 90s）时会触发续期，而 refresh token
 *   是**轮换制**：旧句柄换一次新 token 后立即失效。多个页面用同一个旧句柄
 *   同时续期 → 一个成功、其余拿到 invalid_grant → SDK abandon() 清掉共享的
 *   localStorage 会话槽 → 本地还显示已登录、云端却掉线。
 *
 * 解决：会话恢复/续期全程加跨标签页互斥锁。先拿锁的页面完成续期并把新 token
 * 写回共享槽，后拿锁的页面 getSession() 读到的已是新会话（未临近过期），
 * 不会重复续期，竞争消失。
 *
 * 优先用 Web Locks API（同一 origin 所有标签页原生互斥，Chrome/Edge/Safari 支持），
 * 不支持时降级为 localStorage 租约锁（带 owner + 过期时间，防崩溃死锁）。
 */

/** 锁名（Web Locks 与降级共用） */
export const SESSION_LOCK_NAME = 'ket-cloud-session-restore';

/** 降级租约在 localStorage 里的键 */
export const LEASE_KEY = 'ket-cloud-session-lease';

/** 租约默认有效期（毫秒）——续期网络请求再多也不会这么久 */
export const LEASE_TTL_MS = 15000;

/** 降级轮询间隔（毫秒） */
const POLL_INTERVAL_MS = 50;

/** 降级等待上限（毫秒），超时后直接执行，避免异常时永久卡死 */
const POLL_TIMEOUT_MS = 8000;

/** 最小 storage 接口（便于测试注入 mock） */
export interface LockStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface Lease {
  owner: string;
  expiresAt: number;
}

/** 生成标签页唯一 owner 标识 */
export function makeLockOwner(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 读取租约（无效 JSON / 缺字段一律当无锁） */
export function readLease(storage: LockStorage, key = LEASE_KEY): Lease | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (typeof v?.owner === 'string' && typeof v?.expiresAt === 'number') return v;
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * 尝试获取租约。
 * 返回 true 表示拿到锁（写入了自己的 owner）；false 表示锁被别人持有且未过期。
 * 自己已持有（未过期）时返回 true，可重入。
 */
export function tryAcquireLease(
  storage: LockStorage,
  owner: string,
  now: number,
  ttlMs = LEASE_TTL_MS,
  key = LEASE_KEY,
): boolean {
  const cur = readLease(storage, key);
  if (cur && cur.expiresAt > now && cur.owner !== owner) return false;
  try {
    storage.setItem(key, JSON.stringify({ owner, expiresAt: now + ttlMs }));
  } catch {
    // 存储不可用时无法互斥，放行（总比卡死登录好）
    return true;
  }
  return true;
}

/** 释放租约：仅当仍由自己持有时删除，避免误删别人的锁 */
export function releaseLease(storage: LockStorage, owner: string, key = LEASE_KEY): void {
  const cur = readLease(storage, key);
  if (cur && cur.owner === owner) {
    try {
      storage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

/** 租约是否仍由自己持有（未过期） */
export function isLeaseHeldBy(
  storage: LockStorage,
  owner: string,
  now: number,
  key = LEASE_KEY,
): boolean {
  const cur = readLease(storage, key);
  return !!cur && cur.owner === owner && cur.expiresAt > now;
}

/** 带 request 方法的锁对象（Web Locks 的最小形态） */
export interface LockNavigator {
  locks?: { request: (...args: any[]) => any };
}

/** 判断环境是否支持 Web Locks（便于测试注入） */
export function hasWebLocks(nav: LockNavigator | undefined): boolean {
  return typeof nav?.locks?.request === 'function';
}

/**
 * 在会话互斥锁内执行异步任务。
 *
 * @param fn      临界区任务（会话读取 + 可能的续期）
 * @param storage 降级用的 storage（生产传 window.localStorage，测试传 mock）
 * @param nav     用于探测 Web Locks（生产传 window.navigator，测试传 mock）
 */
export async function withSessionLock<T>(
  fn: () => Promise<T>,
  storage: LockStorage,
  nav: LockNavigator | undefined,
): Promise<T> {
  // 首选 Web Locks：原生跨标签页互斥，无需轮询
  if (hasWebLocks(nav)) {
    return nav!.locks!.request(SESSION_LOCK_NAME, async () => fn());
  }

  // 降级：localStorage 租约轮询
  const owner = makeLockOwner();
  const start = Date.now();
  while (!tryAcquireLease(storage, owner, Date.now())) {
    if (Date.now() - start >= POLL_TIMEOUT_MS) break; // 超时兜底放行
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  try {
    return await fn();
  } finally {
    releaseLease(storage, owner);
  }
}
