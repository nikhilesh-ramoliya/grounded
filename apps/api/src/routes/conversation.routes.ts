import { Router } from "express";
import * as conversationController from "../controllers/conversation.controller";

export const conversationRoutes: Router = Router();

conversationRoutes.get("/", conversationController.listConversations);
conversationRoutes.post("/", conversationController.createConversation);
conversationRoutes.get("/:id", conversationController.getConversation);
conversationRoutes.delete("/:id", conversationController.deleteConversation);
conversationRoutes.post("/:id/messages", conversationController.askQuestion);
