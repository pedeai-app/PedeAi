import { Request, Response } from "express";
import orderService, { OrderFilters } from "../services/orderService";
import { AddressNotFoundError } from "../services/addressService";
import { StoreClosedError } from "../services/storeHoursService";
import { OrderStatus } from "../enum/OrderStatus";
import { getPaginationParams, buildPaginatedResult } from "../utils/pagination";
import { OrderStatusError, OrderStatusErrorReason } from "../services/orderTransitions";

const ORDER_STATUS_ERROR_HTTP: Record<OrderStatusErrorReason, number> = {
    NOT_FOUND: 404,
    CONFLICT: 409,
    INVALID: 400,
};

// Regra de status vira o status HTTP certo; o resto segue para o errorHandler (500).
export function sendStatusError(res: Response, error: unknown) {
    if (error instanceof OrderStatusError) {
        return res.status(ORDER_STATUS_ERROR_HTTP[error.reason]).json({ message: error.message });
    }
    throw error;
}

// Le os filtros de busca da query string ja validados pelo middleware.
function getOrderFilters(query: Request["query"]): OrderFilters {
    const filters: OrderFilters = {};

    if (typeof query.status === "string") {
        filters.status = query.status as OrderStatus;
    }

    const customerId = Number(query.customerId);
    if (Number.isInteger(customerId) && customerId > 0) {
        filters.customerId = customerId;
    }

    return filters;
}

class OrderController {
    
    async checkout(req: Request, res: Response) {
        try {
            const customerId = req.user!.id;
            // Campo opcional do checkout; vazio vira null para nao gravar "".
            const invoiceCpf = typeof req.body?.invoiceCpf === "string" && req.body.invoiceCpf.trim()
                ? req.body.invoiceCpf.trim()
                : null;

            // Valor de frete vindo do corpo e ignorado: o service recalcula.
            const { deliveryType, deliveryAddress, addressId, paymentMethodId } = req.body ?? {};
            const changeFor = req.body?.changeFor === undefined || req.body.changeFor === null
                ? null
                : Number(req.body.changeFor);
            const order = await orderService.checkout(customerId, {
                invoiceCpf, deliveryType, deliveryAddress, addressId, paymentMethodId, changeFor,
            });

            return res.status(201).json(order);

        } catch (error: any) {

            if (error instanceof StoreClosedError) {
                return res.status(409).json({ message: error.message, nextOpeningAt: error.nextOpeningAt });
            }
            const status = error instanceof AddressNotFoundError ? 404 : 400;
            return res.status(status).json({ message: error.message });
        }
    }

    async listOrders(req: Request, res: Response) {

        try {

            const { page, limit, offset } = getPaginationParams(req.query);
            const filters = getOrderFilters(req.query);
            const { rows, count } = await orderService.listOrders({ page, limit, offset }, filters);

            return res.json(buildPaginatedResult(rows, count, page, limit));

        } catch (error: any) {

            return res.status(500).json({ message: error.message });
        }
    }

    async getOrderById(req: Request, res: Response) {

        try {

            const { orderId } = req.params;

            const order = await orderService.getOrderById(Number(orderId));

            return res.json(order);

        } catch (error) {

            return sendStatusError(res, error);
        }
    }

    async countPending(_req: Request, res: Response) {
        return res.json({ count: await orderService.countPending() });
    }

    async accept(req: Request, res: Response) {
        try {
            const order = await orderService.accept(Number(req.params.orderId), req.user!.id);
            return res.json(order);
        } catch (error) {
            return sendStatusError(res, error);
        }
    }

    async reject(req: Request, res: Response) {
        try {
            const { reason, note } = req.body;
            const order = await orderService.reject(Number(req.params.orderId), { reason, note }, req.user!.id);
            return res.json(order);
        } catch (error) {
            return sendStatusError(res, error);
        }
    }

    async getCustomerOrder(req: Request, res: Response) {
        try {
            const order = await orderService.getCustomerOrder(req.user!.id, Number(req.params.orderId));
            return res.json(order);
        } catch (error) {
            return sendStatusError(res, error);
        }
    }

    async cancelByCustomer(req: Request, res: Response) {
        try {
            const order = await orderService.cancelByCustomer(req.user!.id, Number(req.params.orderId), req.body?.note);
            return res.json(order);
        } catch (error) {
            return sendStatusError(res, error);
        }
    }

    async listCustomerOrders(req: Request, res: Response) {

        try {

            const customerId  = req.user!.id;

            const { page, limit, offset } = getPaginationParams(req.query);
            const { rows, count } = await orderService.listCustomerOrders(customerId, { page, limit, offset });

            return res.json(buildPaginatedResult(rows, count, page, limit));

        } catch (error: any) {

            return res.status(500).json({ message: error.message });
        }
    }

    async updateOrderStatus(req: Request, res: Response) {
        try {

            const { orderId } = req.params;
            const { status, reason, note } = req.body;

            const order = await orderService.changeStatus(Number(orderId), { status, reason, note }, req.user!.id);

            return res.json(order);

        } catch (error) {

            return sendStatusError(res, error);
        }
    }           
}

export default new OrderController();
