import { Router } from 'express';
import apiTokenController from '../controllers/apiTokenController';
import { authMiddleware, rejectApiToken } from '../middlewares/authMiddleware';
import { roleMiddleware } from '../middlewares/roleMiddleware';
import { apiTokenCreationLimiter } from '../middlewares/rateLimiter';
import { validate } from '../middlewares/validate';
import { apiTokenIdParamValidator, createApiTokenValidator } from '../validators/apiTokenValidator';
import { Role } from '../enum/Role';

const router = Router();

// Tokens de API do proprio admin (ADR-0003). So a sessao do JWT gerencia token:
// quem tem um token vazado nao cria outro nem revoga os do dono.
router.use(authMiddleware, rejectApiToken, roleMiddleware(Role.ADMIN));

router.get('/', apiTokenController.list);
router.post('/', apiTokenCreationLimiter, validate(createApiTokenValidator), apiTokenController.create);
// Revoga em vez de apagar: a linha fica, com revogadoEm.
router.delete('/:id', validate(apiTokenIdParamValidator), apiTokenController.revoke);

export default router;
