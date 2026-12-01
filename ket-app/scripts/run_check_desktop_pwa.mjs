// 桌面 PWA「新开页面 + 云端掉线」修复校验（离线内存执行，rolldown 打包）
// 覆盖：start_url 带 sharecode / 运行时补码纯函数 / 跨标签页会话锁 / 集成点
import { rolldown } from 'rolldown';
import { readFileSync } from 'fs';

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) pass++;
  else { fail++; console.log('  FAIL:', label); }
}

async function load(entry) {
  const b = await rolldown({ input: entry });
  const { output } = await b.generate({ format: 'esm' });
  return import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'));
}

const S = await load('src/utils/sharecode.ts');
const L = await load('src/utils/sessionLock.ts');

// ---- 1. sharecode 域名判定 ----
ok(S.isHostedDomain('ketzxt-99302.app.workbuddy.host') === true, '线上托管域名需补码');
ok(S.isHostedDomain('sub.app.workbuddy.host') === true, '托管子域需补码');
ok(S.isHostedDomain('APP.WORKBUDDY.HOST') === true, '域名判定忽略大小写');
ok(S.isHostedDomain('localhost') === false, '本地预览不补码');
ok(S.isHostedDomain('127.0.0.1') === false, '127.0.0.1 不补码');
ok(S.isHostedDomain('xjhod.github.io') === false, 'GitHub Pages 备用不补码');
ok(S.isHostedDomain('app.workbuddy.host.evil.com') === false, '相似伪装域名不补码');

// ---- 2. withShareCode 补码纯函数 ----
ok(S.withShareCode('https://ketzxt-99302.app.workbuddy.host/') ===
   'https://ketzxt-99302.app.workbuddy.host/?sharecode=ILJMMGGVHE', '裸路径补码');
ok(S.withShareCode('https://ketzxt-99302.app.workbuddy.host/?foo=1') ===
   'https://ketzxt-99302.app.workbuddy.host/?foo=1&sharecode=ILJMMGGVHE', '保留已有 query');
ok(S.withShareCode('https://ketzxt-99302.app.workbuddy.host/#/vocabulary') ===
   'https://ketzxt-99302.app.workbuddy.host/?sharecode=ILJMMGGVHE#/vocabulary', '保留 hash 路由');
ok(S.withShareCode('https://ketzxt-99302.app.workbuddy.host/?sharecode=ABC') === null,
   '已有 sharecode 不覆盖');
ok(S.withShareCode('https://ketzxt-99302.app.workbuddy.host/?sharecode=') ===
   'https://ketzxt-99302.app.workbuddy.host/?sharecode=ILJMMGGVHE', '空 sharecode 补默认值');
ok(S.withShareCode('http://localhost:5173/') === null, '本地预览 URL 不补码');
ok(S.withShareCode('not a url') === null, '非法 URL 安全返回 null');
ok(S.DEFAULT_SHARE_CODE === 'ILJMMGGVHE', '默认分享码与线上一致');

// ---- 3. 会话锁常量与 Web Locks 探测 ----
ok(L.SESSION_LOCK_NAME === 'ket-cloud-session-restore', '锁名稳定');
ok(L.LEASE_KEY === 'ket-cloud-session-lease', '租约键稳定');
ok(L.hasWebLocks({ locks: { request() {} } }) === true, '探测到 Web Locks');
ok(L.hasWebLocks({}) === false, '无 Web Locks 走降级');
ok(L.hasWebLocks(undefined) === false, 'nav 缺失走降级');

// ---- 4. localStorage 租约锁纯函数（mock storage） ----
function makeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const st = makeStorage();
const now = 1_000_000;
ok(L.readLease(st) === null, '初始无租约');
ok(L.tryAcquireLease(st, 'ownerA', now) === true, 'ownerA 拿到租约');
ok(L.isLeaseHeldBy(st, 'ownerA', now) === true, 'ownerA 持有中');
ok(L.isLeaseHeldBy(st, 'ownerA', now + L.LEASE_TTL_MS + 1) === false, '租约过期后不再持有');
ok(L.tryAcquireLease(st, 'ownerB', now + 100) === false, 'ownerA 未过期时 ownerB 抢不到');
ok(L.tryAcquireLease(st, 'ownerA', now + 200) === true, 'ownerA 可重入');
// 过期抢占用独立 storage：重入会刷新过期时间，避免两条时间线互相干扰
const stLease = makeStorage();
ok(L.tryAcquireLease(stLease, 'ownerX', now) === true, 'ownerX 拿到租约');
ok(L.tryAcquireLease(stLease, 'ownerY', now + L.LEASE_TTL_MS + 1) === true, '过期后 ownerY 可抢占');
ok(L.isLeaseHeldBy(stLease, 'ownerX', now + L.LEASE_TTL_MS + 2) === false, '抢占后 ownerX 不再持有');
// 释放：仅 owner 本人可释放
L.releaseLease(stLease, 'ownerX'); // 非持有者释放，应无效
ok(L.isLeaseHeldBy(stLease, 'ownerY', now + L.LEASE_TTL_MS + 2) === true, '非持有者释放无效');
L.releaseLease(stLease, 'ownerY');
ok(L.readLease(stLease) === null, 'ownerY 释放后无租约');
// 坏 JSON 容错
st.setItem(L.LEASE_KEY, '{bad json');
ok(L.readLease(st) === null, '损坏租约当无锁');

// ---- 5. withSessionLock 降级路径：临界区串行（单 owner 语义） ----
{
  const st2 = makeStorage();
  let ran = 0;
  const res = await L.withSessionLock(async () => { ran++; return 42; }, st2, {});
  ok(res === 42 && ran === 1, '降级锁内任务执行并返回结果');
  ok(L.readLease(st2) === null, '降级锁执行后释放租约');
}

// ---- 6. 构建/源码文本断言（防止改回裸 start_url 或漏接） ----
const viteCfg = readFileSync('vite.config.ts', 'utf8');
ok(/start_url:\s*`\$\{BASE_PATH\}\?sharecode=ILJMMGGVHE`/.test(viteCfg), 'start_url 拼 sharecode');
ok(/scope:\s*BASE_PATH/.test(viteCfg), 'scope 仍为纯路径 BASE_PATH');

const mainTsx = readFileSync('src/main.tsx', 'utf8');
const ensureIdx = mainTsx.indexOf('ensureShareCode();');
const fetchIdx = mainTsx.indexOf('forceUpdateIfStale()');
ok(ensureIdx > -1, 'main.tsx 调用 ensureShareCode');
ok(ensureIdx < fetchIdx, '补码在缓存探针之前执行');

const cloudAuth = readFileSync('src/utils/cloudAuth.ts', 'utf8');
ok(cloudAuth.includes('withSessionLock('), '会话恢复接入互斥锁');
ok(cloudAuth.includes('() => getCloudSession()'), '锁内仅包住会话读取');

const distManifest = (() => { try { return readFileSync('dist/manifest.webmanifest', 'utf8'); } catch { return ''; } })();
if (distManifest) {
  ok(distManifest.includes('sharecode=ILJMMGGVHE'), '构建产物 manifest 含 sharecode');
}

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
