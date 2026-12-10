import { body } from "express-validator";
import { findOverlap, Shift } from "../services/storeHours/schedule";

// Tres turnos por dia ja cobrem almoco e madrugada; o limite so segura corpo gigante
// (e a conta de sobreposicao, que compara todos os pares).
const MAX_SHIFTS = 21;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const describe = (shift: Shift) => `${WEEKDAYS[shift.weekday]} ${shift.opensAt}–${shift.closesAt}`;

// Problema de um turno, ou null. O dia tem que ser numero de verdade: "4" passaria
// no isInt, mas a conta de sobreposicao compara numeros.
function shiftProblem(shift: unknown): string | null {
    if (typeof shift !== "object" || shift === null || Array.isArray(shift)) {
        return "deve ser um objeto com weekday, opensAt e closesAt.";
    }
    const { weekday, opensAt, closesAt } = shift as Record<string, unknown>;
    if (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
        return "o dia da semana deve ser um número de 0 (domingo) a 6 (sábado).";
    }
    if (typeof opensAt !== "string" || !TIME.test(opensAt)) {
        return "a abertura deve estar no formato HH:MM.";
    }
    if (typeof closesAt !== "string" || !TIME.test(closesAt)) {
        return "o fechamento deve estar no formato HH:MM.";
    }
    if (opensAt === closesAt) {
        return "a abertura e o fechamento não podem ser iguais.";
    }
    return null;
}

// Uma cadeia so: o validate() roda as cadeias em paralelo, e uma regra entre turnos
// numa cadeia separada veria os dados antes da conversao e da recusa das outras.
// Lista vazia vale: tira o horario e a loja volta a aceitar pedido a qualquer hora.
export const saveStoreHoursValidator = [
    body("shifts")
        .isArray({ max: MAX_SHIFTS }).withMessage(`Envie os turnos numa lista de até ${MAX_SHIFTS}.`).bail()
        .custom((shifts: unknown[]) => {
            shifts.forEach((shift, index) => {
                const problem = shiftProblem(shift);
                if (problem) {
                    throw new Error(`Turno ${index + 1}: ${problem}`);
                }
            });
            const overlap = findOverlap(shifts as Shift[]);
            if (overlap) {
                throw new Error(`Os turnos ${describe(overlap[0])} e ${describe(overlap[1])} se sobrepõem.`);
            }
            return true;
        }),
];
