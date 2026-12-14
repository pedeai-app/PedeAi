import { body } from "express-validator";
import { isAllowedPushEndpoint, MAX_ENDPOINT_LENGTH } from "../services/pushService";

// Formato do PushSubscription.toJSON() do navegador: endpoint e as duas chaves em base64url.
const endpoint = () => body("endpoint")
    .isString().withMessage("Informe o endereço da assinatura.")
    .bail()
    .isLength({ max: MAX_ENDPOINT_LENGTH }).withMessage("Endereço da assinatura longo demais.")
    .bail()
    .custom((value: string) => isAllowedPushEndpoint(value))
    .withMessage("Serviço de notificação não reconhecido.");

export const subscribeValidator = [
    endpoint(),
    // Chave publica P-256 sem compressao: 65 bytes, 87 caracteres em base64url.
    body("keys.p256dh")
        .isString().withMessage("Informe a chave p256dh.")
        .bail()
        .matches(/^[A-Za-z0-9_-]{80,100}={0,2}$/).withMessage("Chave p256dh inválida."),
    // Segredo de 16 bytes: 22 caracteres em base64url.
    body("keys.auth")
        .isString().withMessage("Informe a chave auth.")
        .bail()
        .matches(/^[A-Za-z0-9_-]{16,44}={0,2}$/).withMessage("Chave auth inválida."),
];

export const unsubscribeValidator = [endpoint()];
