import { body } from "express-validator";
import { PosRecordType, isUuid } from "../services/pos/posRecords";
import { MAX_ID } from "./deliveryValidator";
import { updateStatusValidator } from "./orderValidator";
import { single } from "./validationRules";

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

export const posOrderStatusValidator = [
    ...updateStatusValidator,
    single(body("operatorId"), "O operador deve ser um único id.")
        .isInt({ min: 1, max: MAX_ID }).withMessage("O operador deve ser um id inteiro válido.")
        .toInt(),
];
