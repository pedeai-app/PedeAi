import { Request, Response } from 'express';
import addressService, { AddressNotFoundError } from '../services/addressService';

const statusFor = (error: unknown) => (error instanceof AddressNotFoundError ? 404 : 400);

// O dono e sempre o usuario do token; id de cliente vindo do corpo nao existe aqui.
class AddressController {

    async list(req: Request, res: Response) {
        return res.json(await addressService.list(req.user!.id));
    }

    async create(req: Request, res: Response) {
        try {
            return res.status(201).json(await addressService.create(req.user!.id, req.body));
        } catch (error: any) {
            return res.status(statusFor(error)).json({ message: error.message });
        }
    }

    async update(req: Request, res: Response) {
        try {
            return res.json(await addressService.update(req.user!.id, Number(req.params.addressId), req.body));
        } catch (error: any) {
            return res.status(statusFor(error)).json({ message: error.message });
        }
    }

    async setPrimary(req: Request, res: Response) {
        try {
            return res.json(await addressService.setPrimary(req.user!.id, Number(req.params.addressId)));
        } catch (error: any) {
            return res.status(statusFor(error)).json({ message: error.message });
        }
    }

    async remove(req: Request, res: Response) {
        try {
            await addressService.remove(req.user!.id, Number(req.params.addressId));
            return res.status(204).send();
        } catch (error: any) {
            return res.status(statusFor(error)).json({ message: error.message });
        }
    }
}

export default new AddressController();
