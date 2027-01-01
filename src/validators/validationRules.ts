import { body, param, ValidationChain } from "express-validator";

// Regras repetidas nos validators dos cadastros da gestao.

// O express-validator confere array item a item e deixaria [1, 2] chegar ao
// service: todo campo simples recusa array antes das regras.
export const single = (chain: ValidationChain, message: string) =>
    chain.not().isArray().withMessage(message).bail();

// No create o campo e obrigatorio; no update, opcional (atualizacao parcial).
export const bodyField = (name: string, required: boolean) =>
    required ? body(name) : body(name).optional();

export const text = (name: string, label: string, max: number, required: boolean, min = 1) =>
    single(bodyField(name, required), `${label} deve ser um único texto.`)
        .isString().withMessage(`${label} é obrigatório.`)
        .trim()
        .isLength({ min, max }).withMessage(`${label} deve ter entre ${min} e ${max} caracteres.`);

export const oneOf = (name: string, label: string, values: string[], required: boolean) =>
    single(bodyField(name, required), `${label} deve ser um único valor.`)
        .isIn(values).withMessage(`${label} deve ser um de: ${values.join(", ")}.`);

export const uuidParam = (label: string) =>
    param("id").isUUID().withMessage(`O id ${label} deve ser um UUID válido.`);

// PUT de atualizacao parcial: todo campo e opcional, entao sem esta regra um PUT
// sem corpo (no Express 5 o req.body fica undefined) ou so com campos desconhecidos
// passaria pelo validator. Exige um objeto com ao menos um campo conhecido; o que
// nao estiver na lista e ignorado pelo service.
export const someKnownField = (fields: readonly string[]) =>
    body()
        .custom((value) =>
            typeof value === "object" && value !== null && !Array.isArray(value)
            && fields.some((field) => value[field] !== undefined))
        .withMessage(`Envie ao menos um campo para alterar: ${fields.join(", ")}.`);

// Tabelas que nascem na API e no PDV: o id so e aceito no create, porque quem
// cria (o PDV) gera o seu.
export const optionalUuidBody = (label: string) =>
    single(body("id").optional(), `O id ${label} deve ser um único UUID.`)
        .isUUID().withMessage(`O id ${label} deve ser um UUID válido.`);
