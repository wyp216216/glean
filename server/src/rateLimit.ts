import type { RequestHandler } from 'express';
import { tooMany } from './errors.js';

/**
 * 进程内滑动窗口限流（单实例够用；多实例部署时换成 Redis，接口不变）。
 * 用于：登录/注册（防撞库）、上传（防灌盘）。
 */
interface Hit {
  count: number;
  resetAt: number;
}

export function rateLimit(opts: { name: string; max: number; windowMs: number; key?: (ip: string) => string }): RequestHandler {
  const hits = new Map<string, Hit>();
  let lastSweep = Date.now();

  return (req, res, next) => {
    const now = Date.now();
    // 惰性清扫：每 60s 清一次过期桶，避免 Map 无限增长
    if (now - lastSweep > 60_000) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      lastSweep = now;
    }

    const ip = (req.ip || 'unknown') + '|' + opts.name + '|' + (opts.key ? opts.key(req.ip || 'unknown') : '');
    const cur = hits.get(ip);
    if (!cur || cur.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + opts.windowMs });
      res.setHeader('X-RateLimit-Limit', String(opts.max));
      res.setHeader('X-RateLimit-Remaining', String(opts.max - 1));
      return next();
    }

    cur.count += 1;
    const remaining = Math.max(0, opts.max - cur.count);
    res.setHeader('X-RateLimit-Limit', String(opts.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(cur.resetAt / 1000)));
    if (cur.count > opts.max) {
      res.setHeader('Retry-After', String(Math.ceil((cur.resetAt - now) / 1000)));
      return next(tooMany());
    }
    next();
  };
}
