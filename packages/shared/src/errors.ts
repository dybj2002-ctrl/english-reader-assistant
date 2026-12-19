/**
 * 错误码唯一来源（与 Rust 侧 api/error.rs 常量一致，由契约测试锁定）。
 * ER-1011 ~ ER-1014 在 /v1/ai/* 上一律为 HTTP 200 业务态，用 data.status + data.errorCode 表达。
 */
export const ER = {
  OK: 'ER-0000',
  UNAUTHORIZED: 'ER-1001',
  PAIR_CODE_INVALID: 'ER-1002',
  PAIR_CODE_EXPIRED: 'ER-1003',
  VERSION_UNSUPPORTED: 'ER-1004',
  ORIGIN_NOT_ALLOWED: 'ER-1005',
  PAYLOAD_TOO_LARGE: 'ER-1006',
  VALIDATION_FAILED: 'ER-1007',
  NOT_FOUND: 'ER-1008',
  CONFLICT: 'ER-1009',
  RATE_LIMITED: 'ER-1010',
  AI_NOT_CONFIGURED: 'ER-1011',
  AI_QUOTA_EXCEEDED: 'ER-1012',
  AI_UPSTREAM_ERROR: 'ER-1013',
  AI_TIMEOUT: 'ER-1014',
  INTERNAL: 'ER-1015',
} as const;

export type ErrorCode = (typeof ER)[keyof typeof ER];

export const ER_USER_MESSAGE: Record<ErrorCode, string> = {
  [ER.OK]: '成功',
  [ER.UNAUTHORIZED]: '未授权：请重新配对桌面端',
  [ER.PAIR_CODE_INVALID]: '配对码不正确，请核对桌面端显示的数字',
  [ER.PAIR_CODE_EXPIRED]: '配对码已过期或已使用，请在桌面端重新生成',
  [ER.VERSION_UNSUPPORTED]: '扩展与桌面端版本不兼容，请升级',
  [ER.ORIGIN_NOT_ALLOWED]: '来源校验未通过，已断开连接',
  [ER.PAYLOAD_TOO_LARGE]: '请求内容过大，请拆小批次',
  [ER.VALIDATION_FAILED]: '提交的数据格式不正确',
  [ER.NOT_FOUND]: '内容不存在或已被删除',
  [ER.CONFLICT]: '状态已变化，操作未执行',
  [ER.RATE_LIMITED]: '请求过于频繁，请稍后重试',
  [ER.AI_NOT_CONFIGURED]: '未配置 AI 模型，无法生成结构拆解',
  [ER.AI_QUOTA_EXCEEDED]: '今日 AI 额度已用完，可在桌面端设置中调整',
  [ER.AI_UPSTREAM_ERROR]: 'AI 服务返回异常，请稍后重试',
  [ER.AI_TIMEOUT]: 'AI 请求超时，请稍后重试',
  [ER.INTERNAL]: '内部错误，请查看本地日志',
};

/** HTTP 状态码对应表（AI 四码为 200 业务态） */
export const ER_HTTP_STATUS: Record<ErrorCode, number> = {
  [ER.OK]: 200,
  [ER.UNAUTHORIZED]: 401,
  [ER.PAIR_CODE_INVALID]: 401,
  [ER.PAIR_CODE_EXPIRED]: 401,
  [ER.VERSION_UNSUPPORTED]: 426,
  [ER.ORIGIN_NOT_ALLOWED]: 403,
  [ER.PAYLOAD_TOO_LARGE]: 413,
  [ER.VALIDATION_FAILED]: 422,
  [ER.NOT_FOUND]: 404,
  [ER.CONFLICT]: 409,
  [ER.RATE_LIMITED]: 429,
  [ER.AI_NOT_CONFIGURED]: 200,
  [ER.AI_QUOTA_EXCEEDED]: 200,
  [ER.AI_UPSTREAM_ERROR]: 200,
  [ER.AI_TIMEOUT]: 200,
  [ER.INTERNAL]: 500,
};

export function userMessageOf(code: string): string {
  return (ER_USER_MESSAGE as Record<string, string>)[code] ?? '发生未知错误';
}

/** 业务态中是否自动重试一次（仅 retryable=true） */
export function shouldAutoRetry(data: { status?: string; retryable?: boolean; errorCode?: string }): boolean {
  if (data.status === 'done') return false;
  if (data.errorCode === ER.AI_NOT_CONFIGURED || data.errorCode === ER.AI_QUOTA_EXCEEDED) return false;
  return data.retryable === true;
}