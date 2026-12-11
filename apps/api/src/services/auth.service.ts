import type { User } from "@grounded/shared";
import { asSystem, Prisma } from "../db/prisma";
import { HttpError } from "../errors";
import { hashPassword, verifyAgainstNoAccount, verifyPassword } from "../lib/passwords";
import * as userRepository from "../repositories/user.repository";
import * as sessionService from "./session.service";

interface SignedIn {
  user: User;
  token: string;
}

const UNIQUE_VIOLATION = "P2002";

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === UNIQUE_VIOLATION;
}

export async function createUser(email: string, passwordHash: string): Promise<User> {
  try {
    return await asSystem((tx) => userRepository.insertUser(tx, email, passwordHash));
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new HttpError(409, "email_taken", "An account with this email already exists.");
    }
    throw err;
  }
}

export async function signUp(email: string, password: string): Promise<SignedIn> {
  const user = await createUser(email, await hashPassword(password));
  return { user, token: await sessionService.startSession(user.id) };
}

export async function logIn(email: string, password: string): Promise<SignedIn> {
  const found = await asSystem((tx) => userRepository.findUserByEmail(tx, email));
  const passwordMatches = found
    ? await verifyPassword(password, found.passwordHash)
    : await verifyAgainstNoAccount(password);
  if (!found || !passwordMatches) {
    throw new HttpError(401, "invalid_credentials", "Incorrect email or password.");
  }
  return { user: { id: found.id, email: found.email }, token: await sessionService.startSession(found.id) };
}

export async function logOut(token: string | undefined): Promise<void> {
  if (token) await sessionService.endSession(token);
}

export async function deleteAccount(userId: string): Promise<void> {
  await asSystem((tx) => userRepository.deleteUser(tx, userId));
}
