import { body, param, query } from "express-validator";
import { MAX_STOCK, MAX_UNIT_COST } from "../utils/stockLimits";
import { isCalendarDate, todayInStore } from "../utils/storeTime";
import { dateRangeRules } from "./dateRangeValidator";
import { MAX_ID } from "./deliveryValidator";
import { optionalUuidBody, single } from "./validationRules";

export const MAX_PURCHASE_ITEMS = 100;

const optionalText = (name: string, label: string, max: number) =>
    single(body(name).optional({ values: "null" }), `${label} deve ser um único texto.`)
        .isString().withMessage(`${label} deve ser um texto.`).bail()
        .trim()
        .isLength({ max }).withMessage(`${label} pode ter no máximo ${max} caracteres.`)
        // Em branco vira nulo, e nao uma string vazia gravada.
        .customSanitizer((value: string) => value || null);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const hasAtMostCents = (value: number) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6;

// Um problema por item, com o numero dele. Numa cadeia so: as regras de um item e a
// de produto repetido precisam ver a lista inteira ja validada (as cadeias do
// validate() rodam em paralelo).
function itemProblems(items: unknown[]): string[] {
    const problems: string[] = [];
    const seen = new Set<number>();

    items.forEach((item, index) => {
        const label = `Item ${index + 1}`;
        if (!isPlainObject(item)) {
            problems.push(`${label}: envie produto, quantidade e custo.`);
            return;
        }
        const { productId, quantity, unitCost } = item;

        if (typeof productId !== "number" || !Number.isInteger(productId) || productId < 1 || productId > MAX_ID) {
            problems.push(`${label}: o produto deve ser um id inteiro válido.`);
        } else if (seen.has(productId)) {
            problems.push(`${label}: produto repetido na compra; some as quantidades numa linha só.`);
        } else {
            seen.add(productId);
        }

        if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_STOCK) {
            problems.push(`${label}: a quantidade deve ser um inteiro de 1 a ${MAX_STOCK}.`);
        }

        if (typeof unitCost !== "number" || !Number.isFinite(unitCost) || unitCost < 0 || unitCost > MAX_UNIT_COST) {
            problems.push(`${label}: o custo unitário deve ser um número de 0 a ${MAX_UNIT_COST}.`);
        } else if (!hasAtMostCents(unitCost)) {
            problems.push(`${label}: o custo unitário pode ter no máximo 2 casas decimais.`);
        }
    });

    return problems;
}

export const createPurchaseValidator = [
    optionalUuidBody("da compra"),
    optionalText("supplier", "O fornecedor", 150),
    optionalText("invoiceNumber", "O número da nota", 60),
    optionalText("note", "A observação", 500),

    single(body("purchasedAt").optional(), "A data da compra deve ser um único texto.")
        .isString().withMessage("A data da compra deve estar no formato AAAA-MM-DD.").bail()
        .custom(isCalendarDate).withMessage("A data da compra deve ser uma data válida no formato AAAA-MM-DD.").bail()
        .custom((value: string) => value <= todayInStore()).withMessage("A data da compra não pode ser no futuro.").bail()
        .custom((value: string) => value >= "2000-01-01").withMessage("A data da compra deve ser a partir de 2000."),

    body("items")
        .isArray({ min: 1, max: MAX_PURCHASE_ITEMS })
        .withMessage(`Envie de 1 a ${MAX_PURCHASE_ITEMS} itens na compra.`).bail()
        .custom((items: unknown[]) => {
            const problems = itemProblems(items);
            if (problems.length > 0) {
                throw new Error(problems.join(" "));
            }
            return true;
        }),
];

export const purchaseIdValidator = [
    param("id").isUUID().withMessage("O id da compra deve ser um UUID válido."),
];

export const listPurchasesValidator = [
    single(query("productId").optional(), "O productId deve ser um único valor.")
        .isInt({ min: 1, max: MAX_ID }).withMessage("O productId deve ser um número inteiro válido."),

    single(query("page").optional(), "A página deve ser um único valor.")
        .isInt({ min: 1, max: MAX_ID }).withMessage("A página deve ser um número inteiro a partir de 1."),

    single(query("limit").optional(), "O limite deve ser um único valor.")
        .isInt({ min: 1 }).withMessage("O limite deve ser um número inteiro a partir de 1."),

    ...dateRangeRules(),
];
