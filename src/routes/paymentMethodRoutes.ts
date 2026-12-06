import { Router } from 'express';
import paymentMethodController from '../controllers/paymentMethodController';
import { authMiddleware } from '../middlewares/authMiddleware';
import { requirePermission } from '../middlewares/permissionMiddleware';
import { validate } from '../middlewares/validate';
import {
    createPaymentMethodValidator,
    paymentMethodIdValidator,
    updatePaymentMethodValidator,
} from '../validators/paymentMethodValidator';
import { Permission } from '../enum/Permission';

const router = Router();

// Cadastro da gestao: ADMIN ou quem recebeu MANAGE_REGISTRATIONS. Toda alteracao
// grava em logs_auditoria na mesma transacao.
router.use(authMiddleware, requirePermission(Permission.MANAGE_REGISTRATIONS));

router.get('/', paymentMethodController.list);
router.get('/:id', validate(paymentMethodIdValidator), paymentMethodController.getById);
router.post('/', validate(createPaymentMethodValidator), paymentMethodController.create);
router.put('/:id', validate(updatePaymentMethodValidator), paymentMethodController.update);
router.delete('/:id', validate(paymentMethodIdValidator), paymentMethodController.deactivate);

export default router;
