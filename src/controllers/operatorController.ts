import { Request, Response } from "express";
import operatorService from "../services/operatorService";
import { Permission } from "../enum/Permission";
import { AccessError, AccessErrorReason } from "../services/accessError";

const ACCESS_ERROR_STATUS: Record<AccessErrorReason, number> = {
    NOT_FOUND: 404,
    INVALID: 400,
    CONFLICT: 409,
    FORBIDDEN: 403,
};

// Erro de regra vira o status do motivo; o resto segue para o errorHandler (500).
function respondError(res: Response, error: unknown) {
    if (error instanceof AccessError) {
        return res.status(ACCESS_ERROR_STATUS[error.reason]).json({ message: error.message });
    }
    throw error;
}

class OperatorController {

    async list(_req: Request, res: Response) {
        return res.json(await operatorService.listOperators());
    }

    async setPin(req: Request, res: Response) {
        try {
            await operatorService.setPin(Number(req.params.id), req.body.pin, req.user!.id);
            return res.status(204).send();
        } catch (error) {
            return respondError(res, error);
        }
    }

    async listPermissions(req: Request, res: Response) {
        try {
            return res.json(await operatorService.listPermissions(Number(req.params.id)));
        } catch (error) {
            return respondError(res, error);
        }
    }

    async grantPermission(req: Request, res: Response) {
        try {
            const granted = await operatorService.grantPermission(
                Number(req.params.id),
                req.body.permission as Permission,
                req.user!.id,
            );
            return res.status(201).json(granted);
        } catch (error) {
            return respondError(res, error);
        }
    }

    async revokePermission(req: Request, res: Response) {
        try {
            await operatorService.revokePermission(
                Number(req.params.id),
                req.params.permission as Permission,
                req.user!.id,
            );
            return res.status(204).send();
        } catch (error) {
            return respondError(res, error);
        }
    }
}

export default new OperatorController();
