import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { ApiError } from '../utils/ApiError.js';
import {
  generateRefreshToken,
  hashToken,
  parseDurationMs,
  signAccessToken,
} from '../utils/jwt.js';

const BCRYPT_ROUNDS = 12;
const DEFAULT_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  createdAt: Date;
}

export interface AuthTokensResult {
  user: SafeUser;
  accessToken: string;
  refreshToken: string;
}

function toSafeUser(user: {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  createdAt: Date;
}): SafeUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    createdAt: user.createdAt,
  };
}

async function issueTokens(
  user: SafeUser,
  userAgent?: string
): Promise<AuthTokensResult> {
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    name: user.name,
  });

  const refreshToken = generateRefreshToken();
  const refreshMs = parseDurationMs(env.JWT_REFRESH_EXPIRES_IN, DEFAULT_REFRESH_MS);

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + refreshMs),
      userAgent: userAgent?.slice(0, 255),
    },
  });

  return { user, accessToken, refreshToken };
}

export async function registerUser(
  input: { email: string; password: string; name: string },
  userAgent?: string
): Promise<AuthTokensResult> {
  const normalizedEmail = input.email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    throw ApiError.conflict('An account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const created = await prisma.user.create({
    data: {
      email: normalizedEmail,
      passwordHash,
      name: input.name.trim(),
    },
  });

  return issueTokens(toSafeUser(created), userAgent);
}

export async function loginUser(
  input: { email: string; password: string },
  userAgent?: string
): Promise<AuthTokensResult> {
  const normalizedEmail = input.email.toLowerCase().trim();
  const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (!user) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  const valid = await bcrypt.compare(input.password, user.passwordHash);
  if (!valid) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  return issueTokens(toSafeUser(user), userAgent);
}

export async function refreshSession(
  rawRefreshToken: string,
  userAgent?: string
): Promise<AuthTokensResult> {
  const tokenHash = hashToken(rawRefreshToken);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!existing) {
    throw ApiError.unauthorized('Invalid refresh token');
  }

  if (existing.revokedAt) {
    // Token reuse detected: revoke all active tokens for this user.
    await prisma.refreshToken.updateMany({
      where: { userId: existing.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw ApiError.unauthorized('Refresh token has been revoked');
  }

  if (existing.expiresAt < new Date()) {
    throw ApiError.unauthorized('Refresh token expired');
  }

  const user = toSafeUser(existing.user);
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    name: user.name,
  });
  const refreshToken = generateRefreshToken();
  const refreshMs = parseDurationMs(env.JWT_REFRESH_EXPIRES_IN, DEFAULT_REFRESH_MS);
  const now = new Date();

  // Claim the old token and create its replacement in one transaction.
  // The conditional update makes rotation single-use under concurrent requests.
  const rotated = await prisma.$transaction(async (tx) => {
    const revokeResult = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: now },
    });

    if (revokeResult.count !== 1) {
      // A competing request already consumed this token. Revoke the entire
      // active token family in this committed transaction.
      await tx.refreshToken.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      return false;
    }

    await tx.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(now.getTime() + refreshMs),
        userAgent: userAgent?.slice(0, 255),
      },
    });

    return true;
  });

  if (!rotated) {
    throw ApiError.unauthorized('Refresh token has already been used');
  }

  return { user, accessToken, refreshToken };
}

export async function logoutSession(rawRefreshToken?: string): Promise<void> {
  if (!rawRefreshToken) return;
  const tokenHash = hashToken(rawRefreshToken);
  // Logout is an intentional session termination, not a rotated-token replay.
  // Deleting the one token prevents later stale-cookie requests from revoking
  // the user's other active sessions.
  await prisma.refreshToken.deleteMany({
    where: { tokenHash },
  });
}

export async function getUserProfile(userId: string): Promise<SafeUser> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw ApiError.notFound('User not found');
  }
  return toSafeUser(user);
}

export async function changeUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw ApiError.notFound('User not found');
  }

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) {
    throw ApiError.badRequest('Current password is incorrect');
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    }),
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
}


export interface UserSession {
  id: string;
  userAgent: string | null;
  createdAt: Date;
  expiresAt: Date;
  isCurrent: boolean;
}

export async function updateUserProfile(
  userId: string,
  input: { name?: string; email?: string; currentPassword?: string }
): Promise<SafeUser> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw ApiError.notFound('User not found');
  }

  const data: { name?: string; email?: string } = {};

  if (input.name !== undefined) {
    data.name = input.name.trim();
  }

  if (input.email !== undefined) {
    const normalizedEmail = input.email.toLowerCase().trim();

    if (normalizedEmail !== user.email) {
      if (!input.currentPassword) {
        throw ApiError.badRequest('Current password is required to change your email');
      }

      const valid = await bcrypt.compare(input.currentPassword, user.passwordHash);
      if (!valid) {
        throw ApiError.badRequest('Current password is incorrect');
      }

      const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (existing && existing.id !== userId) {
        throw ApiError.conflict('An account with this email already exists');
      }

      data.email = normalizedEmail;
    }
  }

  try {
    const updated = await prisma.user.update({
      where: { id: userId },
      data,
    });
    return toSafeUser(updated);
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    ) {
      throw ApiError.conflict('An account with this email already exists');
    }
    throw error;
  }
}

export async function getUserSessions(
  userId: string,
  currentRefreshToken?: string
): Promise<UserSession[]> {
  const currentTokenHash = currentRefreshToken ? hashToken(currentRefreshToken) : null;
  const sessions = await prisma.refreshToken.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: {
      id: true,
      tokenHash: true,
      userAgent: true,
      createdAt: true,
      expiresAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  return sessions.map((session) => ({
    id: session.id,
    userAgent: session.userAgent,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    isCurrent: currentTokenHash !== null && session.tokenHash === currentTokenHash,
  }));
}

export async function revokeUserSession(
  userId: string,
  sessionId: string,
  currentRefreshToken?: string
): Promise<boolean> {
  const session = await prisma.refreshToken.findFirst({
    where: { id: sessionId, userId, revokedAt: null },
    select: { id: true, tokenHash: true },
  });

  if (!session) {
    throw ApiError.notFound('Active session not found');
  }

  // Remove explicitly revoked sessions instead of marking them as rotated.
  // The refresh flow treats a reused rotated token as a possible replay and
  // revokes the token family; a deliberately revoked device must not trigger
  // that behavior when it next attempts to refresh.
  const result = await prisma.refreshToken.deleteMany({
    where: { id: sessionId, userId, revokedAt: null },
  });

  if (result.count !== 1) {
    throw ApiError.notFound('Active session not found');
  }

  return Boolean(
    currentRefreshToken && session.tokenHash === hashToken(currentRefreshToken)
  );
}
