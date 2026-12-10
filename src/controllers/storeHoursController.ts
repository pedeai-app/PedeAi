import { Request, Response } from "express";
import storeHoursService from "../services/storeHoursService";

class StoreHoursController {

    // Publico: o carrinho confere antes de deixar finalizar.
    async get(_req: Request, res: Response) {
        return res.json(await storeHoursService.getHours());
    }

    async save(req: Request, res: Response) {
        return res.json(await storeHoursService.saveShifts(req.body.shifts, req.user!.id));
    }
}

export default new StoreHoursController();
