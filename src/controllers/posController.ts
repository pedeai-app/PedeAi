import { Request, Response } from "express";
import { AccessError } from "../services/accessError";
import apiTokenService from "../services/apiTokenService";
import posCatalogService from "../services/pos/posCatalogService";
import posOrderService from "../services/pos/posOrderService";
import posProductService from "../services/pos/posProductService";
import posSyncService from "../services/pos/posSyncService";
import { REGISTRATION_ERROR_STATUS, RegistrationError } from "../services/registrationError";
import { sendStatusError } from "./orderController";

// So depois de dar certo: erro de validacao ou do banco nao conta como sincronizacao.
// O requirePosToken ja garantiu que a requisicao veio com o token do PDV.
const recordSync = (req: Request) => apiTokenService.recordPosSync(req.user!.apiTokenId!);

class PosController {

    // Leva hash de PIN: nao pode parar em cache nenhum.
    async catalog(req: Request, res: Response) {
        const catalog = await posCatalogService.load();
        await recordSync(req);
        res.set("Cache-Control", "no-store");
        return res.json(catalog);
    }

    // Registro recusado (REJECTED) ainda conta: o PDV recebeu a resposta e a fila andou.
    async sync(req: Request, res: Response) {
        const results = await posSyncService.receive(req.body.records);
        await recordSync(req);
        return res.json({ results });
    }

    async listCategories(_req: Request, res: Response) {
        res.set("Cache-Control", "no-store");
        return res.json({ data: await posProductService.listCategories() });
    }

    // A resposta leva o custo, que so o token do PDV ve.
    async registerProduct(req: Request, res: Response) {
        try {
            const { code, name, price, cost, stock, categoryId, operatorId } = req.body;
            const product = await posProductService.register(
                {
                    code,
                    name,
                    price: Number(price),
                    cost: cost == null ? null : Number(cost),
                    stock,
                    categoryId: categoryId ?? null,
                },
                operatorId,
            );
            res.set("Cache-Control", "no-store");
            return res.status(201).json(product);
        } catch (error) {
            if (error instanceof AccessError) {
                return res.status(403).json({ message: error.message });
            }
            if (error instanceof RegistrationError) {
                return res.status(REGISTRATION_ERROR_STATUS[error.reason]).json({ message: error.message });
            }
            throw error;
        }
    }

    async listOrders(_req: Request, res: Response) {
        res.set("Cache-Control", "no-store");
        return res.json({ data: await posOrderService.listOpen() });
    }

    async changeOrderStatus(req: Request, res: Response) {
        try {
            const { status, reason, note, operatorId } = req.body;
            return res.json(
                await posOrderService.changeStatus(Number(req.params.orderId), { status, reason, note }, operatorId),
            );
        } catch (error) {
            if (error instanceof AccessError) {
                return res.status(403).json({ message: error.message });
            }
            return sendStatusError(res, error);
        }
    }
}

export default new PosController();
