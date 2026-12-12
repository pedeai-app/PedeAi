import { Router } from "express";
import purchaseController from "../controllers/purchaseController";
import { authMiddleware } from "../middlewares/authMiddleware";
import { requirePermission } from "../middlewares/permissionMiddleware";
import { validate } from "../middlewares/validate";
import { createPurchaseValidator, listPurchasesValidator, purchaseIdValidator } from "../validators/purchaseValidator";
import { Permission } from "../enum/Permission";

const router = Router();

// Compra nao se altera nem se apaga: so lanca e consulta.
router.use(authMiddleware, requirePermission(Permission.REGISTER_PURCHASE));

router.get('/', validate(listPurchasesValidator), purchaseController.list);
router.get('/:id', validate(purchaseIdValidator), purchaseController.getById);
router.post('/', validate(createPurchaseValidator), purchaseController.create);

export default router;
