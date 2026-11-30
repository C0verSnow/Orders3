import { t } from '../i18n';
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
export interface ApiRequestInit extends RequestInit {
  timeoutMs?: number;
}
export async function api<T>(path: string, options: ApiRequestInit = {}): Promise<T> {
  const { timeoutMs, signal: callerSignal, ...rest } = options;
  const timeoutSignal = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
  const signal =
    callerSignal && timeoutSignal
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : callerSignal ?? timeoutSignal;
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...rest,
      signal,
      headers: {
        ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
        ...rest.headers,
      },
    });
  } catch (error) {
    // Let caller-initiated cancellations (e.g. TanStack Query) propagate as AbortError.
    if (callerSignal?.aborted) throw error;
    if (
      timeoutSignal?.aborted ||
      (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      throw new Error(t('连接超时或请求被中断，正在重试'));
    }
    throw error;
  }
  const text = await response.text();
  let payload: Record<string, unknown> = {};
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!response.ok) throw new ApiError(t('请求失败（{0}）', [response.status]), response.status);
      throw new Error(t('服务返回格式异常'));
    }
  }
  if (!response.ok)
    throw new ApiError(
      (typeof payload.error === 'string' && payload.error) || t('请求失败（{0}）', [response.status]),
      response.status,
    );
  return payload as T;
}
export const post = <T,>(path: string, body?: unknown) =>
  api<T>(path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
