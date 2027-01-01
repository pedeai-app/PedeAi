import { Router } from "express";
import posController from "../controllers/posController";
import { authMiddleware, requirePosToken } from "../middlewares/authMiddleware";
import { validate } from "../middlewares/validate";
import { posOrderStatusValidator, posProductValidator, syncValidator } from "../validators/posValidator";

const router = Router();

// Conversa com o PDV do balcao (PedeAi#91), so com o token dele.
router.use(authMiddleware, requirePosToken);

router.get("/catalog", posController.catalog);
router.post("/sync", validate(syncValidator), posController.sync);
router.get("/categories", posController.listCategories);
router.post("/products", validate(posProductValidator), posController.registerProduct);
router.get("/orders", posController.listOrders);
router.patch("/orders/:orderId/status", validate(posOrderStatusValidator), posController.changeOrderStatus);

export default router;
