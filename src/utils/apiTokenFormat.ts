import { createHash } from "crypto";
import { ApiTokenScope } from "../enum/ApiTokenScope";

// Formato do token de API: `pedeai_` + 32 bytes aleatorios em base64url (43
// caracteres, sem padding). O prefixo separa o token de um JWT logo no header.
export const API_TOKEN_PREFIX = "pedeai_";

// O token do PDV tem prefixo proprio: o escopo se decide so pelo header, sem banco. O
// tamanho tambem difere, entao nenhum token de leitura se passa por um do PDV.
export const POS_TOKEN_PREFIX = "pedeai_pos_";

const API_TOKEN_PATTERN = /^pedeai_(pos_)?[A-Za-z0-9_-]{43}$/;
const READ_ONLY_TOKEN_PATTERN = /^pedeai_[A-Za-z0-9_-]{43}$/;

// O sorteio de um token de leitura pode comecar com "pos_": quem desempata e o tamanho.
// Token do PDV cortado na copia continua sendo do PDV, para receber 401 e nao 403 de escopo.
export function scopeFromCredential(credential: string): ApiTokenScope {
    const isPos = credential.startsWith(POS_TOKEN_PREFIX) && !READ_ONLY_TOKEN_PATTERN.test(credential);
    return isPos ? ApiTokenScope.POS_SYNC : ApiTokenScope.READ_ONLY;
}

export function tokenPrefixFor(scope: ApiTokenScope): string {
    return scope === ApiTokenScope.POS_SYNC ? POS_TOKEN_PREFIX : API_TOKEN_PREFIX;
}

// Quantos caracteres do token ficam visiveis na lista, para o admin reconhecer
// qual e qual: o prefixo fixo + 6 dos 43 aleatorios (sobram 222 bits secretos).
export const VISIBLE_RANDOM_LENGTH = 6;

// A credencial do header Authorization, do mesmo jeito que o authMiddleware le:
// o que vem depois do primeiro espaco. Quem decide se e token de API e quem
// barra o escopo usam esta mesma leitura, para nao haver header que um veja como
// token e o outro nao.
export function readCredential(header: string | undefined): { scheme: string; credential: string } | null {
    if (!header) {
        return null;
    }
    const [scheme = "", credential = ""] = header.split(" ");
    return { scheme, credential };
}

// Qualquer credencial com o prefixo vai pelo caminho do token de API, valida ou nao:
// assim um token malformado nunca cai na verificacao de JWT nem escapa da regra de escopo.
export function isApiTokenCredential(credential: string): boolean {
    return credential.startsWith(API_TOKEN_PREFIX);
}

export function isWellFormedApiToken(credential: string): boolean {
    return API_TOKEN_PATTERN.test(credential);
}

// SHA-256 basta: o token tem 256 bits aleatorios, nao ha dicionario a proteger
// como numa senha. E o hash e deterministico, o que permite buscar pelo indice.
export function hashApiToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}
