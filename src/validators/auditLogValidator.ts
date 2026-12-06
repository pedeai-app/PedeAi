import { query } from "express-validator";
import { dateRangeRules } from "./dateRangeValidator";
import { MAX_ID } from "./deliveryValidator";

// Nao confere contra o enum AuditAction: o PDV grava acoes proprias na mesma
// tabela. So o formato de valor de enum, do tamanho da coluna `acao`.
const ACTION_FORMAT = /^[A-Z][A-Z0-9_]{0,59}$/;

export const listAuditLogsValidator = [
    query("action")
        .optional()
        .isString().withMessage("A ação deve ser um texto.").bail()
        .matches(ACTION_FORMAT).withMessage("A ação deve estar em maiúsculas, como LOGIN_FAILED."),

    query("userId")
        .optional()
        .isString().withMessage("O userId deve ser um único valor.").bail()
        .isInt({ min: 1, max: MAX_ID }).withMessage("O userId deve ser um número inteiro válido."),

    query("page")
        .optional()
        .isString().withMessage("A página deve ser um único valor.").bail()
        .isInt({ min: 1, max: MAX_ID }).withMessage("A página deve ser um número inteiro a partir de 1."),

    query("limit")
        .optional()
        .isString().withMessage("O limite deve ser um único valor.").bail()
        .isInt({ min: 1 }).withMessage("O limite deve ser um número inteiro a partir de 1."),

    ...dateRangeRules(),
];
