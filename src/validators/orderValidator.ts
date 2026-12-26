import { body, param, query } from "express-validator";
import { OrderStatus } from "../enum/OrderStatus";
import { DeliveryType } from "../enum/DeliveryType";
import { CancellationReason, CANCELLATION_NOTE_MAX } from "../enum/CancellationReason";
import { addressIdRule, addressRules, MAX_ID } from "./deliveryValidator";
import { ADDRESS_TOO_LONG, fitsAddressColumn } from "../utils/formatAddress";
import { single } from "./validationRules";

const REASONS = Object.values(CancellationReason);

// Teto do INTEGER do Postgres: acima dele o findByPk estouraria em 500.
const orderIdParam = () =>
    param("orderId")
        .isInt({ min: 1, max: MAX_ID }).withMessage("O id do pedido deve ser um número inteiro válido.");

// As regras de motivo valem so quando o pedido vai para CANCELLED; nos outros
// status o motivo e ignorado (o service tambem descarta). `cancelling` e nulo na
// recusa, que e sempre um cancelamento.
type Condition = ReturnType<typeof body> | null;

const onlyWhen = <T extends ReturnType<typeof body>>(rule: T, cancelling: Condition) =>
    cancelling ? rule.if(cancelling) : rule;

const reasonRules = (cancelling: Condition) => [
    onlyWhen(body("reason"), cancelling)
        .exists({ values: "falsy" }).withMessage("Informe o motivo do cancelamento.").bail()
        // isIn confere array item a item e deixaria ["OTHER"] passar.
        .isString().withMessage("O motivo deve ser um texto.").bail()
        .isIn(REASONS).withMessage(`O motivo deve ser um dos valores: ${REASONS.join(", ")}.`).bail()
        // Motivo OTHER sem observacao nao diz nada ao cliente.
        .custom((reason: string, { req }) =>
            reason !== CancellationReason.OTHER
            || (typeof req.body?.note === "string" && req.body.note.trim() !== ""))
        .withMessage("Descreva o motivo na observação."),
];

// A observacao vale em qualquer mudanca (ex.: "saiu com o motoboy"): so tipo e tamanho.
const noteRule = () =>
    body("note")
        .optional({ values: "null" })
        .isString().withMessage("A observação deve ser um texto.").bail()
        .isLength({ max: CANCELLATION_NOTE_MAX }).withMessage(`A observação deve ter até ${CANCELLATION_NOTE_MAX} caracteres.`);

export const orderIdParamValidator = [orderIdParam()];

export const updateStatusValidator = [
    orderIdParam(),

    body("status")
        .notEmpty().withMessage("O status é obrigatório.")
        .isString().withMessage("O status deve ser um texto.").bail()
        .isIn(Object.values(OrderStatus))
        .withMessage(`O status deve ser um dos valores: ${Object.values(OrderStatus).join(", ")}.`),

    ...reasonRules(body("status").equals(OrderStatus.CANCELLED)),
    noteRule(),
];

// O motivo e sempre CUSTOMER_REQUEST: o cliente so escreve a observacao.
export const customerCancelValidator = [
    orderIdParam(),
    noteRule(),
];

export const rejectOrderValidator = [
    orderIdParam(),
    ...reasonRules(null),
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

    // Se a forma vale para o site e se o troco cabe, quem confere e o service.
    // isUUID e isFloat conferem array item a item: [id] passaria e viraria WHERE IN.
    single(body("paymentMethodId").optional({ values: "null" }), "A forma de pagamento deve ser um único id.")
        .isUUID().withMessage("A forma de pagamento deve ser um id válido."),

    single(body("changeFor").optional({ values: "null" }), "O troco deve ser um único valor.")
        .isFloat({ gt: 0, max: 99999999.99 }).withMessage("O troco deve ser um valor positivo.").bail()
        .custom((value) => /^\d+(\.\d{1,2})?$/.test(String(value)))
        .withMessage("O troco deve ter no máximo duas casas decimais."),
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
