import { Router } from "express";
import reportController from "../controllers/reportController";
import { authMiddleware } from "../middlewares/authMiddleware";
import { requirePermission } from "../middlewares/permissionMiddleware";
import { validate } from "../middlewares/validate";
import { dashboardValidator } from "../validators/reportValidator";
import { Permission } from "../enum/Permission";

const router = Router();

router.get('/dashboard', authMiddleware, requirePermission(Permission.VIEW_REPORTS), validate(dashboardValidator), reportController.dashboard);

export default router;
