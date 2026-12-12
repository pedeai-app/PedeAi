import { Request, Response } from "express";
import stockMovementService, { StockMovementError, StockMovementFilters } from "../services/stockMovementService";
import { StockMovementType } from "../enum/StockMovementType";
import { buildPaginatedResult, getPaginationParams } from "../utils/pagination";

// O validator ja recusou array e formato invalido; aqui so vira objeto tipado.
function getStockMovementFilters(query: Request["query"]): StockMovementFilters {
    const filters: StockMovementFilters = {};

    if (typeof query.productId === "string") {
        filters.productId = Number(query.productId);
    }
    if (typeof query.type === "string") {
        filters.type = query.type as StockMovementType;
    }
    if (typeof query.from === "string") {
        filters.from = query.from;
    }
    if (typeof query.to === "string") {
        filters.to = query.to;
    }

    return filters;
}

class StockMovementController {

    async list(req: Request, res: Response) {
        const { page, limit, offset } = getPaginationParams(req.query);
        const { rows, count } = await stockMovementService.list({ page, limit, offset }, getStockMovementFilters(req.query));

        return res.json(buildPaginatedResult(rows, count, page, limit));
    }

    async adjust(req: Request, res: Response) {
        try {
            const { productId, quantity, reason } = req.body;
            const movement = await stockMovementService.adjust({ productId, quantity, reason }, req.user!.id);
            return res.status(201).json(movement);
        } catch (error) {
            if (error instanceof StockMovementError) {
                return res.status(error.code === "NOT_FOUND" ? 404 : 409).json({ message: error.message });
            }
            throw error;
        }
    }
}

export default new StockMovementController();
