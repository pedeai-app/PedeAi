/**
 * Falha de regra dos cadastros da gestao (forma de pagamento, feriado). O service
 * diz o motivo; o controller escolhe o status.
 */
export type RegistrationErrorReason = "NOT_FOUND" | "CONFLICT";

export class RegistrationError extends Error {
    constructor(readonly reason: RegistrationErrorReason, message: string) {
        super(message);
    }
}

export const REGISTRATION_ERROR_STATUS: Record<RegistrationErrorReason, number> = {
    NOT_FOUND: 404,
    CONFLICT: 409,
};
