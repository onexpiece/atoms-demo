import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { ApiError, ErrCode, tokenPayloadSchema, type TokenPayload } from '@atoms/protocol';
import type { AppConfig } from './config.js';

export function signToken(cfg: AppConfig, payload: Omit<TokenPayload, 'iat' | 'exp'>): string {
  return jwt.sign(payload, cfg.JWT_SECRET, { expiresIn: cfg.JWT_TTL_SEC });
}

export function verifyToken(cfg: AppConfig, token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, cfg.JWT_SECRET);
    return tokenPayloadSchema.parse(decoded);
  } catch {
    throw new ApiError(ErrCode.UNAUTHORIZED, '身份验证错误');
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}