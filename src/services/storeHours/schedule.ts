// Conta do horario de funcionamento, sem banco: recebe os turnos e o instante.
//
// Um turno pertence ao dia em que abre. Fechar antes de abrir quer dizer que passa
// da meia-noite (abrir e fechar na mesma hora o validator recusa): sexta 18:00 -> 02:00 fecha no sabado de madrugada.
// A semana vira uma volta de 7 * 1440 minutos, e cada turno, um trecho dela.

import { STORE_TIME_ZONE } from "../../utils/storeTime";

export interface Shift {
    // 0 = domingo ... 6 = sabado, como o Date.getDay().
    weekday: number;
    // HH:MM, horario de Brasilia.
    opensAt: string;
    closesAt: string;
}

export interface StoreHoursStatus {
    // Sem nenhum turno cadastrado a loja nao tem horario: aceita pedido a qualquer hora.
    configured: boolean;
    open: boolean;
    // Quando fecha, se aberta (turnos colados contam como um so). Nulo se nunca fecha.
    closesAt: Date | null;
    // Quando abre, se fechada.
    nextOpeningAt: Date | null;
}

const DAY = 24 * 60;
const WEEK = 7 * DAY;
const MINUTE_MS = 60_000;

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const WEEKDAY_NAMES = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const LOCAL_PARTS = new Intl.DateTimeFormat("en-US", {
    timeZone: STORE_TIME_ZONE,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
});

export function toMinutes(hhmm: string): number {
    const [hours, minutes] = hhmm.split(":").map(Number);
    return hours * 60 + minutes;
}

// Trecho da semana em minutos: [start, end), com end podendo passar de WEEK
// (turno de sabado que entra no domingo).
function span(shift: Shift): { start: number; end: number } {
    const opens = toMinutes(shift.opensAt);
    const length = (toMinutes(shift.closesAt) - opens + DAY) % DAY || DAY;
    const start = shift.weekday * DAY + opens;
    return { start, end: start + length };
}

// Minuto da semana no horario da loja, independente do fuso do servidor.
export function localMinuteOfWeek(now: Date): number {
    const parts = Object.fromEntries(LOCAL_PARTS.formatToParts(now).map((part) => [part.type, part.value]));
    return WEEKDAY_INDEX[parts.weekday] * DAY + Number(parts.hour) * 60 + Number(parts.minute);
}

// Dois turnos que disputam o mesmo minuto, inclusive na virada de sabado para domingo.
export function findOverlap(shifts: Shift[]): [Shift, Shift] | null {
    const spans = shifts.map(span);
    for (let i = 0; i < spans.length; i++) {
        for (let j = i + 1; j < spans.length; j++) {
            const a = spans[i];
            const b = spans[j];
            const overlaps = [-WEEK, 0, WEEK].some((offset) =>
                a.start < b.end + offset && b.start + offset < a.end);
            if (overlaps) {
                return [shifts[i], shifts[j]];
            }
        }
    }
    return null;
}

// Fim do trecho aberto que contem o minuto, seguindo turnos colados. Nulo se a
// semana inteira esta coberta.
function openUntil(spans: { start: number; end: number }[], minute: number): number | null {
    const current = spans.find((s) => s.start <= minute && minute < s.end)
        ?? spans.find((s) => s.start <= minute + WEEK && minute + WEEK < s.end);
    if (!current) {
        return null;
    }
    let end = current.end - (current.start > minute ? WEEK : 0);
    for (let guard = 0; guard <= spans.length; guard++) {
        const next = spans.find((s) => (s.start - end) % WEEK === 0);
        if (!next) {
            return end;
        }
        end += next.end - next.start;
    }
    return null;
}

export function statusAt(shifts: Shift[], now: Date): StoreHoursStatus {
    if (shifts.length === 0) {
        return { configured: false, open: true, closesAt: null, nextOpeningAt: null };
    }

    const minute = localMinuteOfWeek(now);
    // O minuto local comeca no minuto cheio do instante (o fuso e de hora inteira).
    const base = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS;
    const at = (minutesAhead: number) => new Date(base + minutesAhead * MINUTE_MS);
    const spans = shifts.map(span);

    const isOpen = spans.some((s) =>
        (s.start <= minute && minute < s.end) || (s.start <= minute + WEEK && minute + WEEK < s.end));
    if (isOpen) {
        const end = openUntil(spans, minute);
        return { configured: true, open: true, closesAt: end === null ? null : at(end - minute), nextOpeningAt: null };
    }

    const wait = Math.min(...spans.map((s) => (((s.start - minute) % WEEK) + WEEK) % WEEK));
    return { configured: true, open: false, closesAt: null, nextOpeningAt: at(wait) };
}

// "hoje às 18:00", "amanhã às 10:00", "sábado às 10:00". A espera conta do minuto
// cheio de now, como no statusAt: com os segundos, uma abertura as 00:00 cairia
// um minuto antes, ainda no dia anterior.
export function describeOpening(now: Date, openingAt: Date): string {
    const nowMinute = localMinuteOfWeek(now);
    const base = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS;
    const waitMinutes = Math.floor((openingAt.getTime() - base) / MINUTE_MS);
    const target = localMinuteOfWeek(openingAt);
    const daysAhead = Math.floor((nowMinute + waitMinutes) / DAY) - Math.floor(nowMinute / DAY);
    const time = `${String(Math.floor((target % DAY) / 60)).padStart(2, "0")}:${String(target % 60).padStart(2, "0")}`;
    const day = daysAhead === 0 ? "hoje" : daysAhead === 1 ? "amanhã" : WEEKDAY_NAMES[Math.floor(target / DAY)];
    return `${day} às ${time}`;
}
