import { body } from "express-validator";
import { PaymentAvailability, PaymentBaseType, SettlementTermUnit } from "../enum/PaymentMethod";
import { oneOf, optionalUuidBody, single, someKnownField, text, uuidParam } from "./validationRules";

const MAX_SETTLEMENT_TERM = 365;

const paymentMethodRules = (required: boolean) => [
    text("name", "O nome", 60, required),
    oneOf("baseType", "O tipo", Object.values(PaymentBaseType), required),
    // O service arredonda em centesimos; o teto confere o valor que chegou.
    single(body("feePercentage").optional(), "A taxa deve ser um único número.")
        .isFloat({ min: 0, max: 100 }).withMessage("A taxa deve ser um percentual entre 0 e 100.")
        .toFloat(),
    single(body("settlementTerm").optional(), "O prazo de recebimento deve ser um único número.")
        .isInt({ min: 0, max: MAX_SETTLEMENT_TERM })
        .withMessage(`O prazo de recebimento deve ser um número inteiro de 0 a ${MAX_SETTLEMENT_TERM} dias.`)
        .toInt(),
    oneOf("settlementTermUnit", "A unidade do prazo", Object.values(SettlementTermUnit), false),
    oneOf("availableIn", "O canal", Object.values(PaymentAvailability), false),
    single(body("active").optional(), "O campo ativo deve ser verdadeiro ou falso.")
        .isBoolean({ strict: true }).withMessage("O campo ativo deve ser verdadeiro ou falso.")
        .toBoolean(true),
];

export const paymentMethodIdValidator = [uuidParam("da forma de pagamento")];

export const createPaymentMethodValidator = [
    optionalUuidBody("da forma de pagamento"),
    ...paymentMethodRules(true),
];

const UPDATABLE_FIELDS = [
    "name", "baseType", "feePercentage", "settlementTerm", "settlementTermUnit", "availableIn", "active",
];

export const updatePaymentMethodValidator = [
    ...paymentMethodIdValidator,
    someKnownField(UPDATABLE_FIELDS),
    ...paymentMethodRules(false),
];
