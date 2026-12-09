import { body, param, query } from "express-validator";
import { OrderStatus } from "../enum/OrderStatus";
import { DeliveryType } from "../enum/DeliveryType";
import { CancellationReason, CANCELLATION_NOTE_MAX } from "../enum/CancellationReason";

const REASONS = Object.values(CancellationReason);

const reasonRule = (required: boolean) => {
    const rule = body("reason");
    return (required ? rule.exists({ values: "falsy" }).withMessage("Informe o motivo.").bail() : rule.optional({ values: "null" }))
        // isIn confere array item a item e deixaria ["OTHER"] passar.
        .isString().withMessage("O motivo deve ser um texto.").bail()
        .isIn(REASONS).withMessage(`O motivo deve ser um dos valores: ${REASONS.join(", ")}.`);
};

const noteRule = () =>
    body("note")
        .optional({ values: "null" })
        .isString().withMessage("A observação deve ser um texto.").bail()
        .isLength({ max: CANCELLATION_NOTE_MAX }).withMessage(`A observação deve ter até ${CANCELLATION_NOTE_MAX} caracteres.`)
        .bail()
        // Motivo OTHER sem observacao nao diz nada ao cliente.
        .custom((note: string, { req }) => req.body?.reason !== CancellationReason.OTHER || note.trim() !== "")
        .withMessage("Descreva o motivo na observação.");

// Com reason=OTHER e note ausente, o noteRule (optional) nem roda: esta regra cobre.
const otherNeedsNote = () =>
    body("reason")
        .custom((reason: unknown, { req }) => reason !== CancellationReason.OTHER || typeof req.body?.note === "string")
        .withMessage("Descreva o motivo na observação.");
import { addressIdRule, addressRules } from "./deliveryValidator";
import { ADDRESS_TOO_LONG, fitsAddressColumn } from "../utils/formatAddress";

export const orderIdParamValidator = [
    param("orderId")
        .isInt({ gt: 0 }).withMessage("O id do pedido deve ser um número inteiro válido."),
];

export const updateStatusValidator = [
    param("orderId")
        .isInt({ gt: 0 }).withMessage("O id do pedido deve ser um número inteiro válido."),

    body("status")
        .notEmpty().withMessage("O status é obrigatório.")
        .isString().withMessage("O status deve ser um texto.").bail()
        .isIn(Object.values(OrderStatus))
        .withMessage(`O status deve ser um dos valores: ${Object.values(OrderStatus).join(", ")}.`),

    // Cancelar exige motivo; nos outros status ele e ignorado.
    body("reason")
        .if(body("status").equals(OrderStatus.CANCELLED))
        .exists({ values: "falsy" }).withMessage("Informe o motivo do cancelamento."),
    reasonRule(false),
    otherNeedsNote(),
    noteRule(),
];

export const rejectOrderValidator = [
    param("orderId")
        .isInt({ gt: 0 }).withMessage("O id do pedido deve ser um número inteiro válido."),
    reasonRule(true),
    otherNeedsNote(),
    noteRule(),
];

// O CPF na nota e opcional e vale so para aquele pedido; string vazia (o campo
// deixado em branco no checkout) conta como ausente.
export const checkoutValidator = [
    body("invoiceCpf")
        .optional({ values: "falsy" })
        .trim()
        .matches(/^\d{11}$/).withMessage("O CPF deve conter exatamente 11 dígitos numéricos."),

    // Sem tipo, segue como entrega no endereco do cadastro (o site antigo nao manda).
    body("deliveryType")
        .optional()
        // isIn confere array item a item e deixaria ["PICKUP"] passar.
        .isString().withMessage("O tipo de entrega deve ser um texto.").bail()
        .isIn(Object.values(DeliveryType))
        .withMessage(`O tipo de entrega deve ser um dos valores: ${Object.values(DeliveryType).join(", ")}.`),

    ...addressRules("deliveryAddress"),
    body("deliveryAddress").custom(fitsAddressColumn).withMessage(ADDRESS_TOO_LONG),
    // Endereco salvo: tem precedencia sobre deliveryAddress.
    addressIdRule(),
];

export const listOrdersValidator = [
    query("status")
        .optional()
        .isIn(Object.values(OrderStatus))
        .withMessage(`O status deve ser um dos valores: ${Object.values(OrderStatus).join(", ")}.`),

    query("customerId")
        .optional()
        .isInt({ min: 1 })
        .withMessage("O clienteId deve ser um id válido."),
];
