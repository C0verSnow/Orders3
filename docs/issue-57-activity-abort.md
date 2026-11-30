# Issue #57：前端状态轮询出现 `Fetch is aborted` 的原因与修复

## 1. 远端 Docker 状态检查（192.168.1.245）

- 容器 `orders-dashboard` 运行正常（`Up 2 weeks (healthy)`，CPU `0.04%`，内存约 `80 MiB`）。
- 宿主机本机访问 `http://127.0.0.1:61748/api/activity` 和 `/api/status` 均正常响应，说明后端服务本身没有崩溃或卡死。

## 2. 为什么界面会报错 `Fetch is aborted`

问题出在前端 `apps/web/src/app.tsx` 里的 `activity` 轮询查询和 `apps/web/src/services/api.ts`：

1. **没有把 TanStack Query 的取消信号传给 `fetch`**：`queryFn` 自己新建了 3 秒超时的 `AbortSignal.timeout(3000)`，没有接管 Query 传入的 `signal`。当 3 秒超时触发，或者 Safari 在切后台、休眠唤醒、SSH 隧道抖动时主动中断请求，`fetch` 会抛出 `AbortError: Fetch is aborted`。因为 Query 自己的 `signal` 并没有取消，它就会把这次中断当成一次真实请求失败。
2. **设置了 `retry: false` 且超时只有 3 秒**：`/api/activity` 每 600ms 轮询一次，只要有一次超过 3 秒或被浏览器中断，没有任何重试就会立刻报错，导致整个工作台变成“连接暂时中断 / 等待重新连接”。
3. **浏览器底层报错原文直接透传到界面**：`api()` 没有区分“调用方主动取消”和“超时/浏览器中断”，把 Safari 原生的英文 `Fetch is aborted` 直接展示在页面上。

## 3. 修复内容

- **`apps/web/src/services/api.ts`**：
  - 支持传入 `timeoutMs`，通过 `AbortSignal.any` 合并调用方 `signal` 与超时信号。
  - 若是调用方自己取消（`callerSignal.aborted`），原样抛出让 TanStack Query 静默取消；若是超时或浏览器中断，抛出可翻译的友好提示 `连接超时或请求被中断，正在重试`。
  - 统一先读文本再解析 JSON，避免网关返回非 JSON 页面时直接报 `SyntaxError`。
- **`apps/web/src/app.tsx`**：
  - `activity` 查询接收并透传 `{ signal }`，超时放宽到 `8000ms`。
  - 非 `4xx/5xx` 的瞬时网络/中断错误自动重试最多 2 次（间隔 `300ms`）；真实服务端错误（如 `503`）仍然立即暴露，不影响“重新读取状态”的错误反馈。
- **`apps/web/src/messages.ts` & `scripts/check-settings.mjs`**：
  - 补充中英文翻译，并在浏览器回归中增加“单次请求中断自动恢复”和“持续中断不透传 `Fetch is aborted` 原文”的验证。
