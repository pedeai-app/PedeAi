import { query } from "express-validator";
import { daysInRange, isCalendarDate } from "../utils/storeTime";

interface DateRangeOptions {
    // Relatorio pesado limita a janela; listagem paginada nao precisa.
    maxDays?: number;
    // O dashboard aceita as duas datas ou nenhuma (ai usa o padrao).
    bothOrNone?: boolean;
}

// ?from=YYYY-MM-DD&to=YYYY-MM-DD, dias no fuso da loja e os dois inclusive.
// Recusa array antes de tudo: ?from=a&from=b chegaria ao service como lista.
export function dateRangeRules({ maxDays, bothOrNone = false }: DateRangeOptions = {}) {
    const dateRule = (field: "from" | "to", label: string) =>
        query(field)
            .optional()
            .isString().withMessage(`A data ${label} deve ser um texto no formato AAAA-MM-DD.`).bail()
            .custom(isCalendarDate).withMessage(`A data ${label} deve ser uma data válida no formato AAAA-MM-DD.`);

    const rules = [
        dateRule("from", "inicial"),
        dateRule("to", "final"),
        // Le as duas datas cruas de req.query: as cadeias rodam em paralelo, e a de
        // `from` pode ainda nao ter rodado. Formato invalido ja e erro da outra regra.
        query("to")
            .optional()
            .custom((to, { req }) => {
                const from = req.query?.from;
                if (typeof from !== "string" || typeof to !== "string" || !isCalendarDate(from) || !isCalendarDate(to)) {
                    return true;
                }
                if (to < from) {
                    throw new Error("A data final deve ser igual ou posterior à inicial.");
                }
                if (maxDays !== undefined && daysInRange(from, to) > maxDays) {
                    throw new Error(`O período pode ter no máximo ${maxDays} dias.`);
                }
                return true;
            }),
    ];

    if (bothOrNone) {
        rules.push(
            query("to")
                .custom((_value, { req }) => (req.query?.from === undefined) === (req.query?.to === undefined))
                .withMessage("Informe as duas datas (from e to) ou nenhuma."),
        );
    }

    return rules;
}
