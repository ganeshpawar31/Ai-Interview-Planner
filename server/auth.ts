import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  createUser,
  getDemoUser,
  getUserByEmail,
  getUserById,
  getWorkspaceForUser,
  toStudentProfile,
  type UserRow,
} from './db';
import { generateSessionToken, hashSessionToken, verifyPassword } from './security';
import type { DegreeTrack, DifficultyLevel, TargetRole } from '../src/types/planner';

const SESSION_COOKIE_NAME = 'aip_session';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export interface AuthenticatedRequest extends Request {
  user?: UserRow;
  sessionTokenHash?: string;
}

function parseCookies(headerValue: string | undefined): Record<string, string> {
  if (!headerValue) return {};
  const result: Record<string, string> = {};
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function setSessionCookie(res: Response, token: string): void {
  const isProd = process.env.NODE_ENV === 'production';
  const maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isProd && process.env.COOKIE_SECURE === 'true') {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

function createSession(db: DatabaseSync, userId: string): string {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expiresAt, now.toISOString());

  return token;
}

export function attachAuthMiddleware(db: DatabaseSync) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (!rawToken) {
      next();
      return;
    }

    const tokenHash = hashSessionToken(rawToken);
    const session = db
      .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as { user_id: string; expires_at: string } | undefined;

    if (!session) {
      next();
      return;
    }

    if (new Date(session.expires_at).getTime() <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      next();
      return;
    }

    const user = getUserById(db, session.user_id);
    if (user) {
      req.user = user;
      req.sessionTokenHash = tokenHash;
    }
    next();
  };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  next();
}

export function createAuthRouter(db: DatabaseSync): Router {
  const router = express.Router();

  router.post('/register', (req, res) => {
    const body = (req.body || {}) as {
      fullName?: string;
      email?: string;
      password?: string;
      degreeTrack?: DegreeTrack;
      college?: string;
      graduationYear?: string;
      targetRole?: TargetRole;
      difficulty?: DifficultyLevel;
      weeklyHoursGoal?: number;
    };

    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';
    const fullName = (body.fullName || '').trim();

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (!fullName) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }

    const existing = getUserByEmail(db, email);
    if (existing) {
      res.status(409).json({
        error: 'An account with this email already exists. Please sign in instead.',
      });
      return;
    }

    const user = createUser(db, {
      email,
      password,
      fullName,
      degreeTrack: body.degreeTrack || 'MCA',
      college: body.college || 'Campus Placement Track',
      graduationYear: body.graduationYear || '2026',
      targetRole: body.targetRole || 'Software Engineer',
      difficulty: body.difficulty || 'Fresher',
      weeklyHoursGoal: Number(body.weeklyHoursGoal) || 10,
    });

    const token = createSession(db, user.id);
    setSessionCookie(res, token);

    const workspace = getWorkspaceForUser(db, user.id);
    res.status(201).json({
      profile: toStudentProfile(user),
      workspace,
    });
  });

  router.post('/login', (req, res) => {
    const body = (req.body || {}) as { email?: string; password?: string };
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = getUserByEmail(db, email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({
        error: 'Email or password did not match. Try registering or use the Demo Student Profile.',
      });
      return;
    }

    const token = createSession(db, user.id);
    setSessionCookie(res, token);

    const workspace = getWorkspaceForUser(db, user.id);
    res.json({
      profile: toStudentProfile(user),
      workspace,
    });
  });

  router.post('/demo', (_req, res) => {
    const demoUser = getDemoUser(db);
    if (!demoUser) {
      res.status(500).json({ error: 'Demo profile is not initialized.' });
      return;
    }

    const token = createSession(db, demoUser.id);
    setSessionCookie(res, token);

    const workspace = getWorkspaceForUser(db, demoUser.id);
    res.json({
      profile: toStudentProfile(demoUser),
      workspace,
    });
  });

  router.post('/logout', (req: AuthenticatedRequest, res) => {
    if (req.sessionTokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  router.get('/me', (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ error: 'Not authenticated.' });
      return;
    }
    res.json({ profile: toStudentProfile(req.user) });
  });

  return router;
}
