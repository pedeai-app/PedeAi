import { query } from "express-validator";
import { bodyField, optionalUuidBody, single, someKnownField, text, uuidParam } from "./validationRules";

// A mesma faixa para gravar e para filtrar: feriado que o ?year= nao alcanca nao
// deveria entrar. Tambem tira do caminho os anos de tres digitos, que o validator.js
// interpreta conforme o fuso.
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;
const YEAR_RANGE = `O ano deve estar entre ${MIN_YEAR} e ${MAX_YEAR}.`;

// AAAA-MM-DD, ano na faixa e um dia que existe (o strict recusa 2027-02-30). O ano
// e conferido antes do ISO 8601, para 0000-01-01 nao depender do validator.js.
const holidayDate = (required: boolean) =>
    single(bodyField("date", required), "A data deve ser um único texto.")
        .isString().withMessage("A data é obrigatória.").bail()
        .matches(/^\d{4}-\d{2}-\d{2}$/).withMessage("A data deve estar no formato AAAA-MM-DD.").bail()
        .custom((value: string) => {
            const year = Number(value.slice(0, 4));
            return year >= MIN_YEAR && year <= MAX_YEAR;
        }).withMessage(YEAR_RANGE).bail()
        .isISO8601({ strict: true, strictSeparator: true }).withMessage("A data informada não existe.");

export const listHolidaysValidator = [
    single(query("year").optional(), "O ano deve ser um único número.")
        .isInt({ min: MIN_YEAR, max: MAX_YEAR }).withMessage(YEAR_RANGE),
];

export const holidayIdValidator = [uuidParam("do feriado")];

export const createHolidayValidator = [
    optionalUuidBody("do feriado"),
    holidayDate(true),
    text("description", "A descrição", 100, true),
];

export const updateHolidayValidator = [
    ...holidayIdValidator,
    someKnownField(["date", "description"]),
    holidayDate(false),
    text("description", "A descrição", 100, false),
];
