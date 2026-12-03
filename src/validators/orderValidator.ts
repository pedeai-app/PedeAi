import { body, param, query } from "express-validator";
import { OrderStatus } from "../enum/OrderStatus";
import { DeliveryType } from "../enum/DeliveryType";
import { addressRules } from "./deliveryValidator";
import { formatAddress, MAX_ADDRESS_LENGTH } from "../utils/formatAddress";

export const orderIdParamValidator = [
    param("orderId")
        .isInt({ gt: 0 }).withMessage("O id do pedido deve ser um número inteiro válido."),
];

export const updateStatusValidator = [
    param("orderId")
        .isInt({ gt: 0 }).withMessage("O id do pedido deve ser um número inteiro válido."),

    body("status")
        .notEmpty().withMessage("O status é obrigatório.")
        .isIn(Object.values(OrderStatus))
        .withMessage(`O status deve ser um dos valores: ${Object.values(OrderStatus).join(", ")}.`),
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
    // Cada parte cabe no seu limite, mas a linha inteira precisa caber na coluna do pedido.
    body("deliveryAddress")
        .optional({ values: "null" })
        .custom((address) => typeof address !== "object" || formatAddress(address).length <= MAX_ADDRESS_LENGTH)
        .withMessage(`O endereço completo deve ter até ${MAX_ADDRESS_LENGTH} caracteres. Abrevie a rua ou o complemento.`),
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
