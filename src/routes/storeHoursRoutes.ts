import { Router } from 'express';
import storeHoursController from '../controllers/storeHoursController';
import { authMiddleware } from '../middlewares/authMiddleware';
import { requirePermission } from '../middlewares/permissionMiddleware';
import { validate } from '../middlewares/validate';
import { saveStoreHoursValidator } from '../validators/storeHoursValidator';
import { Permission } from '../enum/Permission';

const router = Router();

router.get('/', storeHoursController.get);
// Configuracao da loja, como os outros cadastros da gestao; grava em logs_auditoria.
router.put('/', authMiddleware, requirePermission(Permission.MANAGE_REGISTRATIONS), validate(saveStoreHoursValidator), storeHoursController.save);

export default router;
