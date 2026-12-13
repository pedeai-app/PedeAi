import { Request, Response } from "express";
import pushService from "../services/pushService";

const NOT_CONFIGURED = "Os avisos não estão configurados neste servidor.";

class PushController {

    publicKey(_req: Request, res: Response) {
        const publicKey = pushService.publicKey();
        if (!publicKey) {
            return res.status(503).json({ message: NOT_CONFIGURED });
        }
        return res.json({ publicKey });
    }

    async subscribe(req: Request, res: Response) {
        if (!pushService.isConfigured()) {
            return res.status(503).json({ message: NOT_CONFIGURED });
        }
        const { endpoint, keys } = req.body;
        const subscription = await pushService.subscribe(
            req.user!.id,
            { endpoint, p256dh: keys.p256dh, auth: keys.auth },
            req.get("user-agent") ?? null,
        );
        return res.status(201).json({ endpoint: subscription.endpoint, createdAt: subscription.createdAt });
    }

    // Idempotente: desativar um dispositivo que ja nao estava ativo tambem e 204.
    async unsubscribe(req: Request, res: Response) {
        await pushService.unsubscribe(req.user!.id, req.body.endpoint);
        return res.status(204).send();
    }
}

export default new PushController();
