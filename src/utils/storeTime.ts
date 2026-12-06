// A loja fica em Curitiba: o "dia" dos relatorios e o dia no relogio da loja, nao
// em UTC. Um pedido das 22h de segunda (01h de terca em UTC) conta na segunda.
export const STORE_TIME_ZONE = "America/Sao_Paulo";

// Data no formato YYYY-MM-DD, sem hora.
export const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const DAY_MS = 24 * 60 * 60 * 1000;

// Hoje no relogio da loja. O sv-SE ja formata como YYYY-MM-DD.
export function todayInStore(now: Date = new Date()): string {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: STORE_TIME_ZONE }).format(now);
}

// Conta em UTC de proposito: so a data importa, e UTC nao tem horario de verao.
export function addDays(date: string, days: number): string {
    return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

// Dias de `from` ate `to`, contando os dois (o mesmo dia da 1).
export function daysInRange(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

// Faixa de anos aceita. O Date do JavaScript aceita o ano 0000, que o tipo date do
// Postgres nao tem (vira 500 no CAST); e a loja nao tem nada antes de 2000.
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

// Rejeita 2026-02-30: o Date "corrige" para 02 de marco, entao a volta nao bate.
export function isCalendarDate(value: string): boolean {
    if (!DATE_ONLY.test(value)) {
        return false;
    }
    const year = Number(value.slice(0, 4));
    if (year < MIN_YEAR || year > MAX_YEAR) {
        return false;
    }
    const parsed = Date.parse(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}
