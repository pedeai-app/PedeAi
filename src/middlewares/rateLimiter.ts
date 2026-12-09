import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request } from "express";
import { BEHIND_PROXY } from "../config/proxy";
import { persistentStore } from "./postgresRateLimitStore";

/**
 * Quem esta sendo limitado.
 *
 * Atras de um proxy, `req.ip` sozinho nao serve: sem `trust proxy` ele e o IP do
 * container que entregou a requisicao, identico para todos os visitantes — e ai
 * um cliente errando a senha cinco vezes tranca o login da loja inteira.
 *
 * O `CF-Connecting-IP` e posto pela borda da Cloudflare e sobrevive ao tunel. So
 * e levado a serio quando ha proxy declarado: sem isso, seria um header que
 * qualquer um manda para escapar do limite.
 *
 * O `ipKeyGenerator` normaliza IPv6 — dois enderecos da mesma /64 contam como um,
 * senao quem tem IPv6 ganha limite infinito trocando de sufixo.
 */
function visitorKey(req: Request): string {
    if (BEHIND_PROXY) {
        const daCloudflare = req.headers["cf-connecting-ip"];
        if (typeof daCloudflare === "string" && daCloudflare.length > 0) {
            return ipKeyGenerator(daCloudflare);
        }
    }
    return ipKeyGenerator(req.ip ?? "");
}

// Os limitadores sensiveis (login, cadastro, frete, checkout, criacao de token)
// guardam o contador no Postgres (issue #47): na memoria ele zerava quando o
// container dormia ou era trocado no deploy. As rotas deles ja consultam o banco,
// entao a escrita a mais nao acorda o Neon. Banco fora deixa passar, com log.
//
// O geral por IP fica na memoria de proposito: no banco seria uma escrita em
// TODA requisicao, inclusive no catalogo publico, e manteria o Neon acordado.

// Limitador geral da API: protege contra abuso/scraping sem atrapalhar
// o uso normal. Janela de 15 minutos. A folga e para o Wi-Fi da loja, onde
// clientes e lojista dividem o mesmo IP, e para o lojista fotografando o catalogo
// (cada foto sao umas tres requisicoes).
export const GENERAL_LIMIT = 600;

export const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: GENERAL_LIMIT,
    keyGenerator: visitorKey,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Muitas requisicoes. Tente novamente mais tarde." },
});

// Limitador estrito para o login: dificulta ataques de forca bruta de
// credenciais. Apenas tentativas mal-sucedidas contam para o limite.
export const loginLimiter = rateLimit({
    store: persistentStore("login:"),
    passOnStoreError: true,
    windowMs: 15 * 60 * 1000,
    limit: 5,
    keyGenerator: visitorKey,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { message: "Muitas tentativas de login. Tente novamente em alguns minutos." },
});

// Limitador do cadastro: criar conta e operacao rara para uma pessoa real, e a
// unica rota publica que escreve no banco. Aqui as requisicoes bem-sucedidas
// contam de proposito (ao contrario do login): o que se quer conter e a criacao
// de contas em massa, nao a tentativa que falha.
export const registerLimiter = rateLimit({
    store: persistentStore("register:"),
    passOnStoreError: true,
    windowMs: 60 * 60 * 1000,
    limit: 5,
    keyGenerator: visitorKey,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Muitas contas criadas a partir deste endereco. Tente novamente mais tarde." },
});

// Cotacao de frete e busca de endereco: publicas e pagas pela cota do mapa.
export const deliveryLimiter = rateLimit({
    store: persistentStore("delivery:"),
    passOnStoreError: true,
    windowMs: 15 * 60 * 1000,
    limit: 30,
    keyGenerator: visitorKey,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Muitas consultas de entrega. Tente novamente em alguns minutos." },
});

// Fechamento do pedido: com entrega, cada tentativa consulta o mapa. Conta por
// cliente (vem depois do authMiddleware), para nao barrar quem divide a rede.
export const checkoutLimiter = rateLimit({
    store: persistentStore("checkout:"),
    passOnStoreError: true,
    windowMs: 15 * 60 * 1000,
    limit: 20,
    keyGenerator: (req) => `customer:${req.user!.id}`,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Muitas tentativas de fechar o pedido. Tente novamente em alguns minutos." },
});

// Criacao de token de API: rara para uma pessoa real. Conta por admin (vem depois
// do authMiddleware) e conta tambem as bem-sucedidas: o que se quer conter e a
// fabrica de tokens, alem do limite de ativos no service.
export const API_TOKEN_CREATION_LIMIT = 20;

export const apiTokenCreationLimiter = rateLimit({
    store: persistentStore("api-token-creation:"),
    passOnStoreError: true,
    windowMs: 60 * 60 * 1000,
    limit: API_TOKEN_CREATION_LIMIT,
    keyGenerator: (req) => `admin:${req.user!.id}`,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Muitos tokens criados. Tente novamente mais tarde." },
});
