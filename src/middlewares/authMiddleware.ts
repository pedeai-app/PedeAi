import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../config/auth";
import sessionService, { Session, TokenPayload } from "../services/sessionService";
import apiTokenService from "../services/apiTokenService";
import { ApiTokenScope } from "../enum/ApiTokenScope";
import { isApiTokenCredential, readCredential } from "../utils/apiTokenFormat";
import { API_TOKEN_MANAGEMENT_DENIED, isAllowedForScope, scopeDeniedMessage } from "./apiTokenScope";

declare global {
    namespace Express {
        interface Request {
            user?: Session;
        }
    }
}

// Mesma resposta para toda falha de token de API: inexistente, revogado, expirado
// ou de dono que perdeu o acesso. Nao revela se o token existe.
const INVALID_TOKEN = "Token inválido";

interface AuthOptions {
    allowTemporaryPassword: boolean;
    allowApiToken: boolean;
}

function authenticate({ allowTemporaryPassword, allowApiToken }: AuthOptions) {
    return async (req: Request, res: Response, next: NextFunction) => {

        const parsed = readCredential(req.headers.authorization);

        if (!parsed) {
            return res.status(401).json({ message: "Token não fornecido" });
        }

        const { scheme, credential: token } = parsed;

        // Credencial com prefixo `pedeai_` nunca cai na verificacao de JWT. Onde o
        // token de API nao vale, recusa com a mesma mensagem de token invalido.
        if (isApiTokenCredential(token)) {
            if (!allowApiToken || scheme.toLowerCase() !== "bearer") {
                return res.status(401).json({ message: INVALID_TOKEN });
            }

            // Falha de banco sobe para o errorHandler (500), como no JWT.
            const session = await apiTokenService.authenticate(token);
            if (!session?.tokenScope) {
                return res.status(401).json({ message: INVALID_TOKEN });
            }

            // O restrictApiTokenScope do app ja barrou pelo header; aqui confere com o
            // escopo gravado no token, para a regra valer mesmo numa rota montada antes dele.
            if (!isAllowedForScope(session.tokenScope, req.method, req.originalUrl)) {
                return res.status(403).json({ message: scopeDeniedMessage(session.tokenScope, req.originalUrl) });
            }

            req.user = session;
            return next();
        }

        let payload: TokenPayload;

        try {
            payload = jwt.verify(token, JWT_SECRET) as TokenPayload;
        } catch {
            return res.status(401).json({ message: INVALID_TOKEN });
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

// Aceita JWT e token de API. O token de API fica restrito ao escopo dele (so
// leitura) e o dono precisa continuar ADMIN, ativo e sem senha temporaria. Vale
// tambem no optionalAuth de /delivery: e assim que o MCP cota o frete.
export const authMiddleware = authenticate({ allowTemporaryPassword: false, allowApiToken: true });

// So para o que a pessoa precisa fazer antes de trocar a senha: ver o proprio
// perfil e trocar a senha. Token de API nao entra: essas rotas sao da sessao de
// quem digitou a senha, e o dono de um token valido nunca tem senha temporaria.
export const authAllowingTemporaryPassword = authenticate({ allowTemporaryPassword: true, allowApiToken: false });

// Rotas que so a sessao do JWT usa, como a gestao de tokens: token de API recebe
// 403, mesmo que o escopo um dia permita escrita. Vai depois do authMiddleware.
export function rejectApiTokenWith(message: string) {
    return (req: Request, res: Response, next: NextFunction) => {
        if (req.user?.tokenScope) {
            return res.status(403).json({ message });
        }
        next();
    };
}

// Rotas do PDV: so o token dele. A sessao de JWT tambem fica de fora, porque o
// catalogo leva o hash dos PINs. Vai depois do authMiddleware.
export function requirePosToken(req: Request, res: Response, next: NextFunction) {
    if (req.user?.tokenScope !== ApiTokenScope.POS_SYNC) {
        return res.status(403).json({ message: "Acesso negado" });
    }
    next();
}

export const rejectApiToken = rejectApiTokenWith(API_TOKEN_MANAGEMENT_DENIED);
