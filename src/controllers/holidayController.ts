import { Request, Response } from "express";
import holidayService from "../services/holidayService";
import { RegistrationError, REGISTRATION_ERROR_STATUS } from "../services/registrationError";

// Erro de regra vira o status do motivo; o resto segue para o errorHandler (500).
function respondError(res: Response, error: unknown) {
    if (error instanceof RegistrationError) {
        return res.status(REGISTRATION_ERROR_STATUS[error.reason]).json({ message: error.message });
    }
    throw error;
}

class HolidayController {

    // O validator ja conferiu ?year. Converte aqui: no Express 5 o req.query e
    // relido a cada acesso, e o toInt do validator nao fica gravado nele.
    async list(req: Request, res: Response) {
        const year = typeof req.query.year === "string" ? Number(req.query.year) : undefined;
        return res.json(await holidayService.list({ year }));
    }

    async getById(req: Request, res: Response) {
        try {
            return res.json(await holidayService.getById(String(req.params.id)));
        } catch (error) {
            return respondError(res, error);
        }
    }

    // 201 quando cria; 200 quando o id ja estava gravado e nada mudou.
    async create(req: Request, res: Response) {
        try {
            const { holiday, created } = await holidayService.create(req.body, req.body.id, req.user!.id);
            return res.status(created ? 201 : 200).json(holiday);
        } catch (error) {
            return respondError(res, error);
        }
    }

    async update(req: Request, res: Response) {
        try {
            return res.json(await holidayService.update(String(req.params.id), req.body, req.user!.id));
        } catch (error) {
            return respondError(res, error);
        }
    }

    async remove(req: Request, res: Response) {
        try {
            await holidayService.remove(String(req.params.id), req.user!.id);
            return res.status(204).send();
        } catch (error) {
            return respondError(res, error);
        }
    }
}

export default new HolidayController();
