import { Request, Response } from 'express';
import addressService, { AddressLimitError, AddressNotFoundError } from '../services/addressService';

// Erro conhecido vira status; o resto sobe para o errorHandler (500, com log), sem
// expor mensagem do banco ao cliente.
function respondError(res: Response, error: unknown) {
    if (error instanceof AddressNotFoundError) {
        return res.status(404).json({ message: error.message });
    }
    if (error instanceof AddressLimitError) {
        return res.status(400).json({ message: error.message });
    }
    throw error;
}

// O dono e sempre o usuario do token; id de cliente vindo do corpo nao existe aqui.
class AddressController {

    async list(req: Request, res: Response) {
        return res.json(await addressService.list(req.user!.id));
    }

    async create(req: Request, res: Response) {
        try {
            return res.status(201).json(await addressService.create(req.user!.id, req.body));
        } catch (error) {
            return respondError(res, error);
        }
    }

    async update(req: Request, res: Response) {
        try {
            return res.json(await addressService.update(req.user!.id, Number(req.params.addressId), req.body));
        } catch (error) {
            return respondError(res, error);
        }
    }

    async setPrimary(req: Request, res: Response) {
        try {
            return res.json(await addressService.setPrimary(req.user!.id, Number(req.params.addressId)));
        } catch (error) {
            return respondError(res, error);
        }
    }

    async remove(req: Request, res: Response) {
        try {
            await addressService.remove(req.user!.id, Number(req.params.addressId));
            return res.status(204).send();
        } catch (error) {
            return respondError(res, error);
        }
    }
}

export default new AddressController();
