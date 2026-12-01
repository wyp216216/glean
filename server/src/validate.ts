import type { Request } from 'express';
import { z } from 'zod';
import { AppError, ErrorCode } from './errors.js';

/**
 * 边界校验：所有外部输入（body / query / params）都先过 zod，**绝不信任客户端**。
 * 校验失败返回 422 + 字段级 details（只暴露字段名与原因，不回显原始值）。
 */
export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const issues = r.error.issues.slice(0, 8).map((i) => ({
    field: i.path.join('.') || '(root)',
    message: i.message,
  }));
  throw new AppError(ErrorCode.VALIDATION_FAILED, '入参校验未通过', issues);
}

export const body = <T extends z.ZodTypeAny>(schema: T, req: Request): z.infer<T> => parse(schema, req.body);
export const query = <T extends z.ZodTypeAny>(schema: T, req: Request): z.infer<T> => parse(schema, req.query);
export const params = <T extends z.ZodTypeAny>(schema: T, req: Request): z.infer<T> => parse(schema, req.params);

// ---------- 常用字段 ----------
export const zEmail = z.string().trim().toLowerCase().min(3).max(190).email('邮箱格式不正确');
export const zPassword = z
  .string()
  .min(10, '密码至少 10 位')
  .max(200, '密码过长')
  .refine((v) => /[a-zA-Z]/.test(v) && /[0-9]/.test(v), '密码需同时包含字母与数字');

/** 文档相对路径：禁绝对路径、禁 .. 段、禁反斜杠、禁控制字符；长度上限 400 */
export const zRelPath = z
  .string()
  .min(1)
  .max(400)
  .refine((p) => !p.startsWith('/') && !p.startsWith('\\'), '路径不能是绝对路径')
  .refine((p) => !/[\\]/.test(p), '路径请用 / 分隔')
  .refine((p) => !p.split('/').includes('..') && !p.split('/').includes('.'), '路径不能包含 . 或 .. 段')
  .refine((p) => !/[\u0000-\u001f]/.test(p), '路径含非法字符')
  .refine((p) => !p.endsWith('/'), '路径不能以 / 结尾');

export const zCuid = z.string().min(10).max(40).regex(/^[A-Za-z0-9_-]+$/, 'id 格式不正确');
