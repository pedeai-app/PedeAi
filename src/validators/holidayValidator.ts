import { query } from "express-validator";
import { bodyField, optionalUuidBody, single, text, uuidParam } from "./validationRules";

// AAAA-MM-DD e um dia que existe (o strict recusa 2027-02-30).
const holidayDate = (required: boolean) =>
    single(bodyField("date", required), "A data deve ser um único texto.")
        .isString().withMessage("A data é obrigatória.")
        .matches(/^\d{4}-\d{2}-\d{2}$/).withMessage("A data deve estar no formato AAAA-MM-DD.")
        .isISO8601({ strict: true, strictSeparator: true }).withMessage("A data informada não existe.");

export const listHolidaysValidator = [
    single(query("year").optional(), "O ano deve ser um único número.")
        .isInt({ min: 2000, max: 2100 }).withMessage("O ano deve estar entre 2000 e 2100."),
];

export const holidayIdValidator = [uuidParam("do feriado")];

export const createHolidayValidator = [
    optionalUuidBody("do feriado"),
    holidayDate(true),
    text("description", "A descrição", 100, true),
];

export const updateHolidayValidator = [
    ...holidayIdValidator,
    holidayDate(false),
    text("description", "A descrição", 100, false),
];
