import { Request, Response } from "express";
import purchaseService, { PurchaseFilters } from "../services/purchaseService";
import { REGISTRATION_ERROR_STATUS, RegistrationError } from "../services/registrationError";
import { StockMovementError } from "../services/stockMovementService";
import { buildPaginatedResult, getPaginationParams } from "../utils/pagination";

function respondError(res: Response, error: unknown) {
    if (error instanceof RegistrationError) {
        return res.status(REGISTRATION_ERROR_STATUS[error.reason]).json({ message: error.message });
    }
    // Produto com estoque negativo (legado) que a entrada nao cobre.
    if (error instanceof StockMovementError) {
        return res.status(error.code === "NOT_FOUND" ? 404 : 409).json({ message: error.message });
    }
    throw error;
}

// O validator ja recusou array e formato invalido; aqui so vira objeto tipado.
function getPurchaseFilters(query: Request["query"]): PurchaseFilters {
    const filters: PurchaseFilters = {};
    if (typeof query.productId === "string") {
        filters.productId = Number(query.productId);
    }
    if (typeof query.from === "string") {
        filters.from = query.from;
    }
    if (typeof query.to === "string") {
        filters.to = query.to;
    }
    return filters;
}

class PurchaseController {

    async list(req: Request, res: Response) {
        const { page, limit, offset } = getPaginationParams(req.query);
        const { rows, count } = await purchaseService.list({ page, limit, offset }, getPurchaseFilters(req.query));
        return res.json(buildPaginatedResult(rows, count, page, limit));
    }

    async getById(req: Request, res: Response) {
        try {
            return res.json(await purchaseService.getById(String(req.params.id)));
        } catch (error) {
            return respondError(res, error);
        }
    }

    async create(req: Request, res: Response) {
        try {
            const { supplier, invoiceNumber, note, purchasedAt, items } = req.body;
            const { purchase, created } = await purchaseService.create(
                { supplier, invoiceNumber, note, purchasedAt, items },
                req.body.id,
                req.user!.id,
            );
            return res.status(created ? 201 : 200).json(purchase);
        } catch (error) {
            return respondError(res, error);
        }
    }
}

export default new PurchaseController();
