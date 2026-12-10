import { body } from "express-validator";
import { single } from "./validationRules";
import { findOverlap, Shift } from "../services/storeHours/schedule";

// Tres turnos por dia ja cobrem almoco e madrugada; o limite so segura corpo gigante.
const MAX_SHIFTS = 21;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const time = (field: "opensAt" | "closesAt", label: string) =>
    single(body(`shifts.*.${field}`), `${label} deve ser um único texto.`)
        .isString().withMessage(`${label} é obrigatório.`).bail()
        .matches(TIME).withMessage(`${label} deve estar no formato HH:MM.`);

const describe = (shift: Shift) => `${WEEKDAYS[shift.weekday]} ${shift.opensAt}–${shift.closesAt}`;

// Lista vazia vale: tira o horario e a loja volta a aceitar pedido a qualquer hora.
export const saveStoreHoursValidator = [
    body("shifts")
        .isArray({ max: MAX_SHIFTS }).withMessage(`Envie os turnos numa lista de até ${MAX_SHIFTS}.`).bail()
        .custom((shifts: unknown[]) => shifts.every((shift) => typeof shift === "object" && shift !== null && !Array.isArray(shift)))
        .withMessage("Cada turno deve ser um objeto."),
    single(body("shifts.*.weekday"), "O dia da semana deve ser um único número.")
        .isInt({ min: 0, max: 6 }).withMessage("O dia da semana deve ser um número de 0 (domingo) a 6 (sábado).")
        .toInt(),
    time("opensAt", "A abertura"),
    time("closesAt", "O fechamento"),
    body("shifts.*").custom((shift: Shift | null) => shift?.opensAt !== shift?.closesAt)
        .withMessage("A abertura e o fechamento não podem ser iguais."),
    // So depois das regras de cada turno: com formato invalido o validate ja recusou.
    body("shifts").custom((shifts: Shift[]) => {
        const valid = shifts.every((s) =>
            Number.isInteger(s.weekday) && TIME.test(String(s.opensAt)) && TIME.test(String(s.closesAt)));
        const overlap = valid ? findOverlap(shifts) : null;
        if (overlap) {
            throw new Error(`Os turnos ${describe(overlap[0])} e ${describe(overlap[1])} se sobrepõem.`);
        }
        return true;
    }),
];
