import { Request, Response } from 'express';
import deliveryService, { RoutingUnavailableError } from '../services/deliveryService';
import { Role } from '../enum/Role';

class DeliveryController {

    // O publico ve so as regras comerciais; origem e valores da conta sao do admin.
    async getConfig(req: Request, res: Response) {
        const config = await deliveryService.getConfig();

        if (req.user?.role === Role.ADMIN) {
            return res.json({ config });
        }

        return res.json({
            config: {
                active: config?.active ?? false,
                minOrderAmount: config?.minOrderAmount ?? null,
                freeDeliveryAbove: config?.freeDeliveryAbove ?? null,
                maxRadiusKm: config?.maxRadiusKm ?? null,
            },
        });
    }

    async saveConfig(req: Request, res: Response) {
        const config = await deliveryService.saveConfig(req.body, req.user!.id);

        return res.json({ config });
    }

    async quote(req: Request, res: Response) {
        const { subtotal, address, coords } = req.body;

        return res.json(await deliveryService.quote({ subtotal, address, coords }));
    }

    async reverseGeocode(req: Request, res: Response) {
        const { latitude, longitude } = req.body;

        try {
            return res.json({ address: await deliveryService.reverseGeocode({ latitude, longitude }) });
        } catch (error) {
            if (!(error instanceof RoutingUnavailableError)) throw error;
            return res.status(503).json({ message: error.message });
        }
    }
}

export default new DeliveryController();
