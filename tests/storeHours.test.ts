import { describeOpening, findOverlap, Shift, statusAt } from '../src/services/storeHours/schedule';

// 10/12/2026 e quinta-feira. Brasilia e UTC-3: 12:00 local = 15:00Z.
const local = (isoWithoutZone: string) => new Date(`${isoWithoutZone}-03:00`);

const week: Shift[] = [
    { weekday: 4, opensAt: '10:00', closesAt: '14:00' },
    { weekday: 4, opensAt: '18:00', closesAt: '02:00' },
    { weekday: 6, opensAt: '22:00', closesAt: '03:00' },
];

describe('Horario de funcionamento', () => {

    it('sem turno cadastrado fica sempre aberta', () => {
        expect(statusAt([], local('2026-12-10T03:00:00'))).toEqual({
            configured: false, open: true, closesAt: null, nextOpeningAt: null,
        });
    });

    it('aberta no meio do turno, com a hora de fechar', () => {
        expect(statusAt(week, local('2026-12-10T12:00:30'))).toEqual({
            configured: true, open: true, closesAt: local('2026-12-10T14:00:00'), nextOpeningAt: null,
        });
    });

    it('fechada no intervalo, abre de novo hoje', () => {
        const now = local('2026-12-10T15:00:00');
        const status = statusAt(week, now);

        expect(status).toMatchObject({ open: false, nextOpeningAt: local('2026-12-10T18:00:00') });
        expect(describeOpening(now, status.nextOpeningAt!)).toBe('hoje às 18:00');
    });

    it('o turno que passa da meia-noite continua aberto na madrugada seguinte', () => {
        expect(statusAt(week, local('2026-12-11T01:00:00'))).toMatchObject({
            open: true, closesAt: local('2026-12-11T02:00:00'),
        });
    });

    it('fecha na hora exata do fechamento', () => {
        expect(statusAt(week, local('2026-12-11T02:00:00')).open).toBe(false);
    });

    it('na sexta de madrugada, a proxima abertura e amanha (sabado)', () => {
        const now = local('2026-12-11T03:00:00');
        const status = statusAt(week, now);

        expect(status.nextOpeningAt).toEqual(local('2026-12-12T22:00:00'));
        expect(describeOpening(now, status.nextOpeningAt!)).toBe('amanhã às 22:00');
    });

    it('o turno de sabado entra no domingo, na virada da semana', () => {
        expect(statusAt(week, local('2026-12-13T02:00:00'))).toMatchObject({
            open: true, closesAt: local('2026-12-13T03:00:00'),
        });
    });

    it('do domingo, a proxima abertura da a volta na semana ate quinta', () => {
        const now = local('2026-12-13T04:00:00');
        const status = statusAt(week, now);

        expect(status.nextOpeningAt).toEqual(local('2026-12-17T10:00:00'));
        expect(describeOpening(now, status.nextOpeningAt!)).toBe('quinta às 10:00');
    });

    // A espera conta do minuto cheio: com os segundos, a abertura das 00:00 caia
    // um minuto antes, ainda no dia anterior.
    it('abertura a meia-noite diz amanha mesmo no fim do minuto', () => {
        const shifts: Shift[] = [{ weekday: 5, opensAt: '00:00', closesAt: '06:00' }];
        const now = local('2026-12-10T15:00:31');
        const status = statusAt(shifts, now);

        expect(status.nextOpeningAt).toEqual(local('2026-12-11T00:00:00'));
        expect(describeOpening(now, status.nextOpeningAt!)).toBe('amanhã às 00:00');
    });

    it('abertura a meia-noite de sabado, vista da quinta, diz sabado', () => {
        const shifts: Shift[] = [{ weekday: 6, opensAt: '00:00', closesAt: '06:00' }];
        const now = local('2026-12-10T15:00:59');

        expect(describeOpening(now, statusAt(shifts, now).nextOpeningAt!)).toBe('sábado às 00:00');
    });

    it('na vespera diz amanha', () => {
        const now = local('2026-12-09T20:00:00');
        expect(describeOpening(now, statusAt(week, now).nextOpeningAt!)).toBe('amanhã às 10:00');
    });

    it('turnos colados contam como um so para a hora de fechar', () => {
        const shifts: Shift[] = [
            { weekday: 4, opensAt: '00:00', closesAt: '12:00' },
            { weekday: 4, opensAt: '12:00', closesAt: '00:00' },
        ];
        expect(statusAt(shifts, local('2026-12-10T06:00:00')).closesAt).toEqual(local('2026-12-11T00:00:00'));
    });

    it('semana inteira coberta nunca fecha', () => {
        const shifts: Shift[] = [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) => [
            { weekday, opensAt: '00:00', closesAt: '12:00' },
            { weekday, opensAt: '12:00', closesAt: '00:00' },
        ]);
        expect(statusAt(shifts, local('2026-12-10T06:00:00'))).toMatchObject({ open: true, closesAt: null });
    });

    it('o resultado nao depende do fuso do servidor', () => {
        // Mesmo instante, escrito em UTC.
        expect(statusAt(week, new Date('2026-12-10T15:00:00Z')).open).toBe(true);
        expect(statusAt(week, new Date('2026-12-10T18:00:00Z')).open).toBe(false);
    });
});

describe('Sobreposicao de turnos', () => {

    it('turnos encostados nao se sobrepoem', () => {
        expect(findOverlap([
            { weekday: 4, opensAt: '10:00', closesAt: '14:00' },
            { weekday: 4, opensAt: '14:00', closesAt: '18:00' },
        ])).toBeNull();
    });

    it('acha a sobreposicao no mesmo dia', () => {
        const a = { weekday: 4, opensAt: '10:00', closesAt: '14:00' };
        const b = { weekday: 4, opensAt: '13:00', closesAt: '15:00' };
        expect(findOverlap([a, b])).toEqual([a, b]);
    });

    it('acha a sobreposicao do turno de sabado com o domingo', () => {
        expect(findOverlap([
            { weekday: 6, opensAt: '22:00', closesAt: '03:00' },
            { weekday: 0, opensAt: '01:00', closesAt: '05:00' },
        ])).not.toBeNull();
    });
});
