import { Router } from "express";
import * as authController from "../controllers/auth.controller";
import { requireUser } from "../middleware/auth";

export const authRoutes: Router = Router();

authRoutes.post("/signup", authController.signUp);
authRoutes.post("/login", authController.logIn);
authRoutes.post("/logout", authController.logOut);
authRoutes.get("/me", requireUser, authController.getMe);
authRoutes.delete("/account", requireUser, authController.deleteAccount);
