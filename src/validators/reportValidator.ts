import { dateRangeRules } from "./dateRangeValidator";

// Um ano e um dia: cobre "o ano passado" inteiro, inclusive bissexto, e segura a
// consulta num tamanho que o plano gratis do banco aguenta.
export const MAX_DASHBOARD_DAYS = 366;

export const dashboardValidator = dateRangeRules({ maxDays: MAX_DASHBOARD_DAYS, bothOrNone: true });
