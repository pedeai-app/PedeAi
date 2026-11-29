import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../config/auth";
import sessionService, { Session, TokenPayload } from "../services/sessionService";

declare global {
    namespace Express {
        interface Request {
            user?: Session;
        }
    }
}

function authenticate({ allowTemporaryPassword }: { allowTemporaryPassword: boolean }) {
    return async (req: Request, res: Response, next: NextFunction) => {

        const authHeader = req.headers.authorization;

        if (!authHeader) {
            return res.status(401).json({ message: "Token não fornecido" });
        }

        const [, token] = authHeader.split(" ");
        let payload: TokenPayload;

        try {
            payload = jwt.verify(token, JWT_SECRET) as TokenPayload;
        } catch {
            return res.status(401).json({ message: "Token inválido" });
        }

        // Falha de banco sobe para o errorHandler (500), sem virar "sessao expirada".
        const session = await sessionService.load(payload);

        if (!session) {
            return res.status(401).json({ message: "Sessão encerrada. Entre novamente." });
        }

        if (session.temporaryPassword && !allowTemporaryPassword) {
            return res.status(403).json({ message: "Troque a senha temporária para continuar." });
        }

        req.user = session;
        next();
    };
}

export const authMiddleware = authenticate({ allowTemporaryPassword: false });

// So para o que a pessoa precisa fazer antes de trocar a senha: ver o proprio
// perfil e trocar a senha.
export const authAllowingTemporaryPassword = authenticate({ allowTemporaryPassword: true });
