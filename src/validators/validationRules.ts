import { body, param, ValidationChain } from "express-validator";

// Regras repetidas nos validators dos cadastros da gestao.

// O express-validator confere array item a item e deixaria [1, 2] chegar ao
// service: todo campo simples recusa array antes das regras.
export const single = (chain: ValidationChain, message: string) =>
    chain.not().isArray().withMessage(message).bail();

// No create o campo e obrigatorio; no update, opcional (atualizacao parcial).
export const bodyField = (name: string, required: boolean) =>
    required ? body(name) : body(name).optional();

export const text = (name: string, label: string, max: number, required: boolean) =>
    single(bodyField(name, required), `${label} deve ser um único texto.`)
        .isString().withMessage(`${label} é obrigatório.`)
        .trim()
        .isLength({ min: 1, max }).withMessage(`${label} deve ter entre 1 e ${max} caracteres.`);

export const oneOf = (name: string, label: string, values: string[], required: boolean) =>
    single(bodyField(name, required), `${label} deve ser um único valor.`)
        .isIn(values).withMessage(`${label} deve ser um de: ${values.join(", ")}.`);

export const uuidParam = (label: string) =>
    param("id").isUUID().withMessage(`O id ${label} deve ser um UUID válido.`);

// Tabelas que nascem na API e no PDV: o id so e aceito no create, porque quem
// cria (o PDV) gera o seu.
export const optionalUuidBody = (label: string) =>
    single(body("id").optional(), `O id ${label} deve ser um único UUID.`)
        .isUUID().withMessage(`O id ${label} deve ser um UUID válido.`);
