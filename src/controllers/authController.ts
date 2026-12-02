import { Request, Response } from "express";
import authService, { CustomerNotFoundError } from "../services/authService";

class AuthController { 

    async register (req: Request, res: Response){

        try { 
            const{
                name, 
                cpf,
                phone,
                address,
                email, 
                password
            } = req.body;

            const customer = await authService.register(
                name,
                cpf,
                phone,
                address,
                email,
                password
            );

            return res.status(201).json(customer);
        } catch (error: any){ 

            return res.status(400).json({
                message: error.message
            }); 
        }
    }

    async login(req: Request, res: Response){
        try { 

            const {
                email,
                password
            } = req.body; 

            const result = await authService.login(
                email,
                password
            );
            return res.json(result);
        } catch (error: any) {

            return res.status(401).json({
                message: error.message
            }); 
        }
    
    }

    async changePassword (req: Request, res: Response) {

        try {
            const { currentPassword, newPassword } = req.body;

            // O dono vem do token, nunca do corpo: ninguem troca a senha alheia.
            const result = await authService.changePassword(
                req.user!.id,
                currentPassword,
                newPassword
            );

            return res.json(result);
        } catch (error: any) {

            return res.status(400).json({
                message: error.message
            });
        }
    }

    // Sem catch generico: falha inesperada vai para o errorHandler (500), sem vazar detalhe.
    async profile (req: Request, res: Response) {
        try {
            const customer = await authService.getProfile(req.user!.id);
            return res.json({ customer });
        } catch (error) {
            if (!(error instanceof CustomerNotFoundError)) throw error;
            return res.status(404).json({ message: error.message });
        }
    }

    async updateProfile (req: Request, res: Response) {
        const { name, phone, address } = req.body ?? {};

        try {
            // O dono vem do token, nunca do corpo.
            const customer = await authService.updateProfile(req.user!.id, { name, phone, address });
            return res.json({ customer });
        } catch (error) {
            if (!(error instanceof CustomerNotFoundError)) throw error;
            return res.status(404).json({ message: error.message });
        }
    }
}

export default new AuthController();
