/**
 * 结构化 JSON 日志：一行一条，带 requestId，可直接被 pm2/docker/ELK 采集。
 * 红线：**不记录密码、令牌、cookie、正文内容**——redact 做键名兜底，调用方也不许传。
 */
type Level = 'debug' | 'info' | 'warn' | 'error';

const REDACT_KEYS = new Set([
  'password', 'passwordhash', 'newpassword', 'token', 'accesstoken', 'refreshtoken',
  'authorization', 'cookie', 'set-cookie', 'secret', 'jwtsecret', 'invite', 'text', 'raw',
]);

function redact(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object' || depth > 4) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = REDACT_KEYS.has(k.toLowerCase()) ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}

function emit(level: Level, msg: string, fields?: Record<string, unknown>): void {
  const line = {
    ts: new Date().toISOString(),
    level,
    msg,
    ...(fields ? (redact(fields) as Record<string, unknown>) : {}),
  };
  const text = JSON.stringify(line);
  if (level === 'error') process.stderr.write(text + '\n');
  else process.stdout.write(text + '\n');
}

export const logger = {
  debug: (msg: string, f?: Record<string, unknown>) => {
    if (process.env.LOG_LEVEL === 'debug') emit('debug', msg, f);
  },
  info: (msg: string, f?: Record<string, unknown>) => emit('info', msg, f),
  warn: (msg: string, f?: Record<string, unknown>) => emit('warn', msg, f),
  error: (msg: string, f?: Record<string, unknown>) => emit('error', msg, f),
};
