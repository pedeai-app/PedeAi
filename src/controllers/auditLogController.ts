import { Request, Response } from "express";
import auditLogService, { AuditLogFilters } from "../services/auditLogService";
import { buildPaginatedResult, getPaginationParams } from "../utils/pagination";

// O validator ja recusou array e formato invalido; aqui so vira objeto tipado.
function getAuditLogFilters(query: Request["query"]): AuditLogFilters {
    const filters: AuditLogFilters = {};

    if (typeof query.action === "string") {
        filters.action = query.action;
    }
    if (typeof query.userId === "string") {
        filters.userId = Number(query.userId);
    }
    if (typeof query.from === "string") {
        filters.from = query.from;
    }
    if (typeof query.to === "string") {
        filters.to = query.to;
    }

    return filters;
}

class AuditLogController {

    async list(req: Request, res: Response) {
        const { page, limit, offset } = getPaginationParams(req.query);
        const { rows, count } = await auditLogService.list({ page, limit, offset }, getAuditLogFilters(req.query));

        return res.json(buildPaginatedResult(rows, count, page, limit));
    }
}

export default new AuditLogController();
