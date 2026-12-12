import { body, query } from "express-validator";
import { StockMovementType } from "../enum/StockMovementType";
import { dateRangeRules } from "./dateRangeValidator";
import { MAX_ID } from "./deliveryValidator";
import { MAX_STOCK } from "../utils/stockLimits";

const TYPES = Object.values(StockMovementType) as string[];

export const listStockMovementsValidator = [
    query("productId")
        .optional()
        .isString().withMessage("O productId deve ser um único valor.").bail()
        .isInt({ min: 1, max: MAX_ID }).withMessage("O productId deve ser um número inteiro válido."),

    query("type")
        .optional()
        .isString().withMessage("O tipo deve ser um único valor.").bail()
        .isIn(TYPES).withMessage(`O tipo deve ser um destes: ${TYPES.join(", ")}.`),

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

export const createAdjustmentValidator = [
    body("productId")
        .exists().withMessage("Informe o produto.").bail()
        .not().isArray().withMessage("Informe um único produto.").bail()
        .isInt({ min: 1, max: MAX_ID }).withMessage("O produto deve ser um id inteiro válido.")
        .toInt(),

    // Com sinal: positivo entra, negativo sai.
    body("quantity")
        .exists().withMessage("Informe a quantidade.").bail()
        .not().isArray().withMessage("A quantidade deve ser um único número.").bail()
        .isInt({ min: -MAX_STOCK, max: MAX_STOCK }).withMessage(`A quantidade deve ser um inteiro de -${MAX_STOCK} a ${MAX_STOCK}.`).bail()
        .custom((value) => Number(value) !== 0).withMessage("A quantidade não pode ser zero.")
        .toInt(),

    body("reason")
        .exists().withMessage("Informe o motivo do ajuste.").bail()
        .isString().withMessage("O motivo deve ser um texto.").bail()
        .trim()
        .isLength({ min: 3, max: 500 }).withMessage("O motivo deve ter de 3 a 500 caracteres."),
];
