import { Router } from "express";
import auditLogController from "../controllers/auditLogController";
import { authMiddleware } from "../middlewares/authMiddleware";
import { roleMiddleware } from "../middlewares/roleMiddleware";
import { validate } from "../middlewares/validate";
import { listAuditLogsValidator } from "../validators/auditLogValidator";
import { Role } from "../enum/Role";

const router = Router();

// So leitura: log de auditoria nao se altera nem se apaga.
router.use(authMiddleware, roleMiddleware(Role.ADMIN));

router.get('/', validate(listAuditLogsValidator), auditLogController.list);

export default router;
