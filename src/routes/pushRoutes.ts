import { Router } from "express";
import pushController from "../controllers/pushController";
import { authMiddleware, rejectApiTokenWith } from "../middlewares/authMiddleware";
import { validate } from "../middlewares/validate";
import { subscribeValidator, unsubscribeValidator } from "../validators/pushValidator";

export const API_TOKEN_PUSH_DENIED = "Token de API não recebe avisos.";

const router = Router();

// Avisos do navegador (ADR-0005 §2.7). Qualquer usuario logado assina para si;
// o que cada um recebe depende do papel. Token de API nao tem navegador.
router.use(authMiddleware, rejectApiTokenWith(API_TOKEN_PUSH_DENIED));

router.get('/public-key', pushController.publicKey);
router.post('/subscriptions', validate(subscribeValidator), pushController.subscribe);
router.delete('/subscriptions', validate(unsubscribeValidator), pushController.unsubscribe);

export default router;
