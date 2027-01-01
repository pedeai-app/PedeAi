import { body } from "express-validator";
import { PosRecordType, isUuid } from "../services/pos/posRecords";
import { MAX_ID } from "./deliveryValidator";
import { MAX_PRICE, MAX_STOCK, MAX_UNIT_COST } from "../utils/stockLimits";
import { updateStatusValidator } from "./orderValidator";
import { single, text } from "./validationRules";

export const MAX_SYNC_RECORDS = 50;

const TYPES: readonly unknown[] = Object.values(PosRecordType);

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

// So o envelope: o conteudo de cada registro e lido no service, que responde por
// registro. Sem tipo ou id nao ha nem como dizer qual foi recusado.
export const syncValidator = [
    body("records")
        .isArray({ min: 1, max: MAX_SYNC_RECORDS })
        .withMessage(`Envie de 1 a ${MAX_SYNC_RECORDS} registros.`).bail()
        .custom((records: unknown[]) =>
            records.every((record) =>
                isObject(record) && TYPES.includes(record.type) && isObject(record.data) && isUuid(record.data.id)))
        .withMessage("Cada registro precisa de um tipo conhecido e de um id UUID."),
];

const operatorId = () =>
    single(body("operatorId"), "O operador deve ser um único id.")
        .isInt({ min: 1, max: MAX_ID }).withMessage("O operador deve ser um id inteiro válido.")
        .toInt();

export const posOrderStatusValidator = [...updateStatusValidator, operatorId()];

// Mais casas o Postgres arredondaria por conta propria.
const CENTS = { decimal_digits: "0,2" };

export const posProductValidator = [
    operatorId(),
    // VARCHAR(40), a mesma coluna do codigo de barras da importacao.
    text("code", "O código de barras", 40, true).bail()
        .matches(/^\S+$/).withMessage("O código de barras não pode ter espaço."),
    text("name", "O nome", 255, true).bail()
        .isLength({ min: 2 }).withMessage("O nome deve ter entre 2 e 255 caracteres."),
    single(body("price"), "O preço deve ser um único número.")
        .isFloat({ min: 0.01, max: MAX_PRICE }).withMessage(`O preço deve ser maior que zero e até ${MAX_PRICE}.`).bail()
        .isDecimal(CENTS).withMessage("O preço pode ter no máximo 2 casas decimais."),
    single(body("cost").optional({ values: "null" }), "O custo deve ser um único número.")
        .isFloat({ min: 0, max: MAX_UNIT_COST }).withMessage(`O custo deve ser de zero a ${MAX_UNIT_COST}.`).bail()
        .isDecimal(CENTS).withMessage("O custo pode ter no máximo 2 casas decimais."),
    single(body("stock"), "O estoque deve ser um único número.")
        .isInt({ min: 0, max: MAX_STOCK }).withMessage(`O estoque deve ser um número inteiro de 0 a ${MAX_STOCK}.`)
        .toInt(),
    single(body("categoryId").optional({ values: "null" }), "A categoria deve ser um único id.")
        .isInt({ min: 1, max: MAX_ID }).withMessage("A categoria deve ser um id inteiro válido.")
        .toInt(),
];
