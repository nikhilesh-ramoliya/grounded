import { Router } from "express";
import * as documentController from "../controllers/document.controller";
import { receiveFile } from "../middleware/upload";

export const documentRoutes: Router = Router();

documentRoutes.get("/", documentController.listDocuments);
documentRoutes.post("/", receiveFile, documentController.uploadDocument);
documentRoutes.get("/:id", documentController.getDocument);
documentRoutes.delete("/:id", documentController.deleteDocument);
documentRoutes.post("/:id/retry", documentController.retryDocument);
documentRoutes.post("/:id/restore", documentController.restoreDocument);
documentRoutes.get("/:id/file", documentController.downloadFile);
documentRoutes.get("/:id/pages/:pageNo", documentController.getPage);
