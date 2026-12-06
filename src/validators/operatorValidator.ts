import { body, param } from "express-validator";
import { Permission } from "../enum/Permission";
import { MAX_ID } from "./deliveryValidator";
import { single } from "./validationRules";

const PERMISSIONS = Object.values(Permission);

const operatorId = param("id")
    .isInt({ min: 1, max: MAX_ID }).withMessage("O id do operador deve ser um número inteiro válido.");

export const operatorIdValidator = [operatorId];

// So digitos: o PDV tem teclado numerico. Texto, para o zero a esquerda nao sumir.
export const setPinValidator = [
    operatorId,
    single(body("pin"), "O PIN deve ser um único texto.")
        .isString().withMessage("O PIN deve ser texto, para preservar zeros à esquerda.")
        .matches(/^\d{4,6}$/).withMessage("O PIN deve ter de 4 a 6 dígitos."),
];

export const grantPermissionValidator = [
    operatorId,
    single(body("permission"), "A permissão deve ser um único valor.")
        .isIn(PERMISSIONS).withMessage(`Permissão inválida. Use uma de: ${PERMISSIONS.join(", ")}.`),
];

export const revokePermissionValidator = [
    operatorId,
    param("permission")
        .isIn(PERMISSIONS).withMessage(`Permissão inválida. Use uma de: ${PERMISSIONS.join(", ")}.`),
];
