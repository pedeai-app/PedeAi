import { Router, Request, Response, NextFunction } from 'express';
import deliveryController from '../controllers/deliveryController';
import { authAllowingTemporaryPassword, authMiddleware } from '../middlewares/authMiddleware';
import { roleMiddleware } from '../middlewares/roleMiddleware';
import { deliveryLimiter } from '../middlewares/rateLimiter';
import { validate } from '../middlewares/validate';
import { deliveryConfigValidator, quoteValidator, reverseGeocodeValidator } from '../validators/deliveryValidator';
import { Role } from '../enum/Role';

const router = Router();

// Rota publica que mostra mais ao admin: so autentica quando vem token.
const optionalAuth = (req: Request, res: Response, next: NextFunction) =>
    req.headers.authorization ? authAllowingTemporaryPassword(req, res, next) : next();

router.get('/config', optionalAuth, deliveryController.getConfig);
router.put('/config', authMiddleware, roleMiddleware(Role.ADMIN), validate(deliveryConfigValidator), deliveryController.saveConfig);

// Publicas (o carrinho calcula o frete sem conta) e com limite proprio: cada chamada
// gasta a cota do mapa.
router.post('/quote', deliveryLimiter, validate(quoteValidator), deliveryController.quote);
router.post('/reverse-geocode', deliveryLimiter, validate(reverseGeocodeValidator), deliveryController.reverseGeocode);

export default router;
