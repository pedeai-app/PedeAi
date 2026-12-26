import { Request, Response } from "express";
import paymentMethodService, { PaymentMethodFilters } from "../services/paymentMethodService";
import { RegistrationError, REGISTRATION_ERROR_STATUS } from "../services/registrationError";

// Erro de regra vira o status do motivo; o resto segue para o errorHandler (500).
function respondError(res: Response, error: unknown) {
    if (error instanceof RegistrationError) {
        return res.status(REGISTRATION_ERROR_STATUS[error.reason]).json({ message: error.message });
    }
    throw error;
}

// ?active=true|false filtra; ausente ou outro valor traz todas.
function getPaymentMethodFilters(query: Request["query"]): PaymentMethodFilters {
    if (query.active === "true") {
        return { active: true };
    }
    if (query.active === "false") {
        return { active: false };
    }
    return {};
}

class PaymentMethodController {

    async list(req: Request, res: Response) {
        return res.json(await paymentMethodService.list(getPaymentMethodFilters(req.query)));
    }

    // Publica: o carrinho mostra as opcoes antes do login.
    async listOnline(_req: Request, res: Response) {
        return res.json(await paymentMethodService.listOnline());
    }

    async getById(req: Request, res: Response) {
        try {
            return res.json(await paymentMethodService.getById(String(req.params.id)));
        } catch (error) {
            return respondError(res, error);
        }
    }

    // 201 quando cria; 200 quando o id ja estava gravado e nada mudou.
    async create(req: Request, res: Response) {
        const { paymentMethod, created } = await paymentMethodService.create(req.body, req.body.id, req.user!.id);
        return res.status(created ? 201 : 200).json(paymentMethod);
    }

    async update(req: Request, res: Response) {
        try {
            return res.json(await paymentMethodService.update(String(req.params.id), req.body, req.user!.id));
        } catch (error) {
            return respondError(res, error);
        }
    }

    // DELETE desativa: a linha fica, porque vendas vao apontar para ela.
    async deactivate(req: Request, res: Response) {
        try {
            return res.json(await paymentMethodService.deactivate(String(req.params.id), req.user!.id));
        } catch (error) {
            return respondError(res, error);
        }
    }
}

export default new PaymentMethodController();
