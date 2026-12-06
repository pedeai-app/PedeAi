import { Router } from 'express';
import holidayController from '../controllers/holidayController';
import { authMiddleware } from '../middlewares/authMiddleware';
import { requirePermission } from '../middlewares/permissionMiddleware';
import { validate } from '../middlewares/validate';
import {
    createHolidayValidator,
    holidayIdValidator,
    listHolidaysValidator,
    updateHolidayValidator,
} from '../validators/holidayValidator';
import { Permission } from '../enum/Permission';

const router = Router();

// Cadastro da gestao: ADMIN ou quem recebeu MANAGE_REGISTRATIONS. Toda alteracao
// grava em logs_auditoria na mesma transacao.
router.use(authMiddleware, requirePermission(Permission.MANAGE_REGISTRATIONS));

router.get('/', validate(listHolidaysValidator), holidayController.list);
router.get('/:id', validate(holidayIdValidator), holidayController.getById);
router.post('/', validate(createHolidayValidator), holidayController.create);
router.put('/:id', validate(updateHolidayValidator), holidayController.update);
router.delete('/:id', validate(holidayIdValidator), holidayController.remove);

export default router;
