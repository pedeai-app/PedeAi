import { Router } from "express";
import stockMovementController from "../controllers/stockMovementController";
import { authMiddleware } from "../middlewares/authMiddleware";
import { requirePermission } from "../middlewares/permissionMiddleware";
import { validate } from "../middlewares/validate";
import { createAdjustmentValidator, listStockMovementsValidator } from "../validators/stockMovementValidator";
import { Permission } from "../enum/Permission";

const router = Router();

// Movimentacao nao se altera nem se apaga: so consulta e ajuste compensatorio.
router.use(authMiddleware, requirePermission(Permission.MANAGE_REGISTRATIONS));

router.get('/', validate(listStockMovementsValidator), stockMovementController.list);
router.post('/adjustments', validate(createAdjustmentValidator), stockMovementController.adjust);

export default router;
