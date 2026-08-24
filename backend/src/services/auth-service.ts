import { Prisma } from "@prisma/client";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { userRepository } from "../repositories/user-repository.js";
import { conflict, unauthorized } from "../utils/errors.js";
import type { LoginBody, RegisterBody } from "../validation/auth-schemas.js";

export type PublicUser = {
  id: string;
  email: string;
  name: string;
  createdAt: Date;
};

export type AuthResult = {
  user: PublicUser;
  token: string;
  tokenType: "Bearer";
  expiresIn: string;
};

// Precomputed hash so missing-user login still pays bcrypt.compare cost.
const TIMING_HASH = "$2b$10$CwTycUXWue0Thq9StjUM0uJ8iYlQZQ8v8m0qH0kQ1aXkqF8yQ0K2a";

function toPublicUser(user: { id: string; email: string; name: string; createdAt: Date }): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    createdAt: user.createdAt,
  };
}

function signToken(user: { id: string; email: string }): string {
  return jwt.sign({ sub: user.id, email: user.email }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  });
}

function toAuthResult(user: { id: string; email: string; name: string; createdAt: Date }): AuthResult {
  return {
    user: toPublicUser(user),
    token: signToken(user),
    tokenType: "Bearer",
    expiresIn: env.JWT_EXPIRES_IN,
  };
}

export const authService = {
  async register(input: RegisterBody): Promise<AuthResult> {
    const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);
    try {
      const user = await userRepository.create({
        email: input.email,
        passwordHash,
        name: input.name,
      });
      return toAuthResult(user);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw conflict("EMAIL_ALREADY_EXISTS", "An account with this email already exists");
      }
      throw error;
    }
  },

  async login(input: LoginBody): Promise<AuthResult> {
    const user = await userRepository.findByEmail(input.email);
    const matches = await bcrypt.compare(input.password, user?.passwordHash ?? TIMING_HASH);
    if (!user || !matches) {
      throw unauthorized("Invalid email or password");
    }
    return toAuthResult(user);
  },

  async getMe(userId: string): Promise<PublicUser> {
    const user = await userRepository.findById(userId);
    if (!user) {
      throw unauthorized("User is no longer valid");
    }
    return toPublicUser(user);
  },
};
