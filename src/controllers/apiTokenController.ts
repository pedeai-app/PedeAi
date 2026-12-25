import { Request, Response } from 'express';
import apiTokenService, {
    ApiTokenLimitError,
    ApiTokenNotFoundError,
    ApiTokenOwnerError,
} from '../services/apiTokenService';
import { buildPaginatedResult, getPaginationParams } from '../utils/pagination';

// Erro conhecido vira status; o resto sobe para o errorHandler (500), sem expor
// mensagem do banco.
function respondError(res: Response, error: unknown) {
    if (error instanceof ApiTokenNotFoundError) {
        return res.status(404).json({ message: error.message });
    }
    if (error instanceof ApiTokenLimitError) {
        return res.status(400).json({ message: error.message });
    }
    if (error instanceof ApiTokenOwnerError) {
        return res.status(403).json({ message: error.message });
    }
    throw error;
}

// O dono e sempre o admin da sessao; id de usuario vindo do corpo nao existe aqui.
class ApiTokenController {

    async list(req: Request, res: Response) {
        const { page, limit, offset } = getPaginationParams(req.query);
        const { rows, count } = await apiTokenService.list(req.user!.id, { page, limit, offset });

        return res.json(buildPaginatedResult(rows, count, page, limit));
    }

    // O token puro so aparece nesta resposta; nao ha como consulta-lo de novo.
    async create(req: Request, res: Response) {
        try {
            const created = await apiTokenService.create(req.user!.id, {
                name: req.body.name,
                expiresInDays: req.body.expiresInDays ?? null,
                scope: req.body.scope,
            });
            res.set('Cache-Control', 'no-store');
            return res.status(201).json(created);
        } catch (error) {
            return respondError(res, error);
        }
    }

    async revoke(req: Request, res: Response) {
        try {
            await apiTokenService.revoke(req.user!.id, Number(req.params.id));
            return res.status(204).send();
        } catch (error) {
            return respondError(res, error);
        }
    }
}

export default new ApiTokenController();
