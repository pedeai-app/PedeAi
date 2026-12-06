import { Router } from 'express';
import operatorController from '../controllers/operatorController';
import { authMiddleware } from '../middlewares/authMiddleware';
import { roleMiddleware } from '../middlewares/roleMiddleware';
import { validate } from '../middlewares/validate';
import {
    grantPermissionValidator,
    operatorIdValidator,
    revokePermissionValidator,
    setPinValidator,
} from '../validators/operatorValidator';
import { Role } from '../enum/Role';

const router = Router();

// PIN e permissoes de quem trabalha na loja: so ADMIN. MANAGE_REGISTRATIONS nao
// basta, senao um CASHIER com ela concederia permissoes a si mesmo.
router.use(authMiddleware, roleMiddleware(Role.ADMIN));

router.get('/', operatorController.list);
router.put('/:id/pin', validate(setPinValidator), operatorController.setPin);
router.get('/:id/permissions', validate(operatorIdValidator), operatorController.listPermissions);
router.post('/:id/permissions', validate(grantPermissionValidator), operatorController.grantPermission);
router.delete('/:id/permissions/:permission', validate(revokePermissionValidator), operatorController.revokePermission);

export default router;
