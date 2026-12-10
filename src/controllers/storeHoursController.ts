import { Request, Response } from "express";
import storeHoursService from "../services/storeHoursService";
import { RegistrationError, REGISTRATION_ERROR_STATUS } from "../services/registrationError";

class StoreHoursController {

    // Publico: o carrinho confere antes de deixar finalizar.
    async get(_req: Request, res: Response) {
        return res.json(await storeHoursService.getHours());
    }

    async save(req: Request, res: Response) {
        try {
            return res.json(await storeHoursService.saveShifts(req.body.shifts, req.user!.id));
        } catch (error) {
            if (error instanceof RegistrationError) {
                return res.status(REGISTRATION_ERROR_STATUS[error.reason]).json({ message: error.message });
            }
            throw error;
        }
    }
}

export default new StoreHoursController();
