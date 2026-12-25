import { Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { ApiTokenScope } from "../enum/ApiTokenScope";
import { hashApiToken, isApiTokenCredential, readCredential, scopeFromCredential } from "../utils/apiTokenFormat";
import { persistentStore } from "./postgresRateLimitStore";

// Escopo READ_ONLY (ADR-0003): so leitura. POST entra apenas se estiver aqui, e
// so consulta sem efeito colateral: a cotacao de frete nao grava nada.
export const READ_ONLY_POST_ALLOWLIST: readonly string[] = ["/delivery/quote"];

// Token nao gerencia token, em escopo nenhum: quem vaza um nao cria outro.
const TOKEN_MANAGEMENT_PATH = "/api-tokens";

// Rotas do PDV: levam hash de PIN e gravam venda. So o token do PDV entra, e ele nao
// alcanca mais nada.
const POS_PATH = "/pos";

const READ_METHODS = ["GET", "HEAD"];

export const API_TOKEN_SCOPE_DENIED = "Este token de API só pode consultar.";
export const POS_TOKEN_DENIED = "O token do PDV só vale para a sincronização do PDV.";
export const POS_PATH_DENIED = "Esta rota só aceita o token do PDV.";
export const API_TOKEN_MANAGEMENT_DENIED = "Token de API não pode gerenciar tokens.";

// O roteador do Express ignora maiusculas e a barra final: "/Delivery/Quote/" cai
// na mesma rota que "/delivery/quote". A comparacao normaliza do mesmo jeito.
function normalizePath(originalUrl: string): string {
    const [path] = originalUrl.split("?");
    return path.toLowerCase().replace(/\/+$/, "") || "/";
}

const isUnder = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

function isTokenManagement(path: string): boolean {
    return isUnder(path, TOKEN_MANAGEMENT_PATH);
}

export function isAllowedForScope(scope: ApiTokenScope, method: string, originalUrl: string): boolean {
    const path = normalizePath(originalUrl);

    if (isTokenManagement(path)) {
        return false;
    }
    if (scope === ApiTokenScope.POS_SYNC) {
        return isUnder(path, POS_PATH);
    }
    if (isUnder(path, POS_PATH)) {
        return false;
    }
    // Escrita ainda nao tem regra: nega tudo. A autenticacao ja recusa esse escopo;
    // isto e so para a regra nao abrir sozinha quando ele chegar.
    if (scope !== ApiTokenScope.READ_ONLY) {
        return false;
    }
    if (READ_METHODS.includes(method.toUpperCase())) {
        return true;
    }
    return method.toUpperCase() === "POST" && READ_ONLY_POST_ALLOWLIST.includes(path);
}

// Mensagem do 403 de escopo: em /api-tokens o motivo e a gestao de token, nao a escrita.
export function scopeDeniedMessage(scope: ApiTokenScope, originalUrl: string): string {
    if (isTokenManagement(normalizePath(originalUrl))) {
        return API_TOKEN_MANAGEMENT_DENIED;
    }
    if (scope === ApiTokenScope.POS_SYNC) {
        return POS_TOKEN_DENIED;
    }
    return isUnder(normalizePath(originalUrl), POS_PATH) ? POS_PATH_DENIED : API_TOKEN_SCOPE_DENIED;
}

function apiTokenCredential(req: Request): string | null {
    const parsed = readCredential(req.headers.authorization);
    return parsed && isApiTokenCredential(parsed.credential) ? parsed.credential : null;
}

// Ponto central do escopo, montado no app antes de todas as rotas. Olha so o
// header, sem banco: qualquer requisicao com credencial `pedeai_` (valida ou nao)
// fica restrita ao escopo do prefixo, inclusive em rota publica que nao autentica (login,
// cadastro) e em rota com optionalAuth. Nenhuma rota precisa lembrar de chamar
// isto. O authMiddleware confere de novo com o escopo gravado no token.
export function restrictApiTokenScope(req: Request, res: Response, next: NextFunction) {
    const credential = apiTokenCredential(req);
    if (credential) {
        const scope = scopeFromCredential(credential);
        if (!isAllowedForScope(scope, req.method, req.originalUrl)) {
            return res.status(403).json({ message: scopeDeniedMessage(scope, req.originalUrl) });
        }
    }
    next();
}

// Contra loop de IA (ADR-0003, secao 5): limite proprio por token, alem do geral
// por IP. A chave e o hash, para o token puro nao ficar no limitador; o contador
// fica no Postgres (issue #47), como o dos outros limitadores sensiveis.
export const API_TOKEN_REQUEST_LIMIT = 300;

export const apiTokenLimiter = rateLimit({
    store: persistentStore("api-token-requests:"),
    passOnStoreError: true,
    windowMs: 15 * 60 * 1000,
    limit: API_TOKEN_REQUEST_LIMIT,
    skip: (req) => apiTokenCredential(req) === null,
    keyGenerator: (req) => `api-token:${hashApiToken(apiTokenCredential(req) ?? "")}`,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Muitas requisicoes com este token. Tente novamente mais tarde." },
});
