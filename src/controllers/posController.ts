import { Request, Response } from "express";
import { AccessError } from "../services/accessError";
import posCatalogService from "../services/pos/posCatalogService";
import posOrderService from "../services/pos/posOrderService";
import posSyncService from "../services/pos/posSyncService";
import { sendStatusError } from "./orderController";

class PosController {

    // Leva hash de PIN: nao pode parar em cache nenhum.
    async catalog(_req: Request, res: Response) {
        res.set("Cache-Control", "no-store");
        return res.json(await posCatalogService.load());
    }

    async sync(req: Request, res: Response) {
        return res.json({ results: await posSyncService.receive(req.body.records) });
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
