import { credentialsSchema, type AuthResponse } from "@grounded/shared";
import type { Request, Response } from "express";
import { clearSessionCookie, currentUser, readSessionToken, setSessionCookie } from "../middleware/auth";
import * as authService from "../services/auth.service";

export async function signUp(req: Request, res: Response): Promise<void> {
  const { email, password } = credentialsSchema.parse(req.body);
  const { user, token } = await authService.signUp(email, password);
  setSessionCookie(res, token);
  res.status(201).json({ user } satisfies AuthResponse);
}

export async function logIn(req: Request, res: Response): Promise<void> {
  const { email, password } = credentialsSchema.parse(req.body);
  const { user, token } = await authService.logIn(email, password);
  setSessionCookie(res, token);
  res.json({ user } satisfies AuthResponse);
}

export async function logOut(req: Request, res: Response): Promise<void> {
  await authService.logOut(readSessionToken(req));
  clearSessionCookie(res);
  res.status(204).end();
}

export function getMe(_req: Request, res: Response): void {
  res.json({ user: currentUser(res) } satisfies AuthResponse);
}

export async function deleteAccount(_req: Request, res: Response): Promise<void> {
  await authService.deleteAccount(currentUser(res).id);
  clearSessionCookie(res);
  res.status(204).end();
}
