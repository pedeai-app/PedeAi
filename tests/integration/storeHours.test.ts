import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { AuditLog } from '../../src/models/AuditLog';
import { Order } from '../../src/models/Order';
import { Product } from '../../src/models/Product';
import { StoreShift } from '../../src/models/StoreShift';
import { UserPermission } from '../../src/models/UserPermission';
import { AuditAction } from '../../src/enum/AuditAction';
import { Permission } from '../../src/enum/Permission';
import { localMinuteOfWeek, Shift } from '../../src/services/storeHours/schedule';
import storeHoursService from '../../src/services/storeHoursService';
import { createAdmin, createCartWith, createCashier, createCustomer, createProduct, tokenFor } from './helpers/factories';

function auth(customer: Customer) {
    return { Authorization: `Bearer ${tokenFor(customer)}` };
}

// A semana inteira em turnos colados: aberta a qualquer hora que o teste rode.
const alwaysOpen: Shift[] = [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) => [
    { weekday, opensAt: '00:00', closesAt: '12:00' },
    { weekday, opensAt: '12:00', closesAt: '00:00' },
]);

// Um turno so, tres dias a frente: fechada agora.
function closedNow(): Shift[] {
    const today = Math.floor(localMinuteOfWeek(new Date()) / 1440);
    return [{ weekday: (today + 3) % 7, opensAt: '10:00', closesAt: '11:00' }];
}

async function saveShifts(shifts: Shift[]) {
    await StoreShift.bulkCreate(shifts.map((shift) => ({ ...shift })));
}

describe('Horario de funcionamento (com banco)', () => {

    it('sem turno cadastrado responde aberta e sem horario', async () => {
        const res = await request(app).get('/store-hours');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            timeZone: 'America/Sao_Paulo', configured: false, open: true, closesAt: null, nextOpeningAt: null, shifts: [],
        });
    });

    it('o admin substitui a semana e o log guarda antes e depois', async () => {
        const admin = await createAdmin();
        const before = [{ weekday: 1, opensAt: '09:00', closesAt: '18:00' }];
        await saveShifts(before);
        const shifts = [
            { weekday: 5, opensAt: '18:00', closesAt: '02:00' },
            { weekday: 5, opensAt: '10:00', closesAt: '14:00' },
        ];

        const res = await request(app).put('/store-hours').set(auth(admin)).send({ shifts });

        expect(res.status).toBe(200);
        expect(res.body.configured).toBe(true);
        // Em ordem de dia e de abertura.
        expect(res.body.shifts).toEqual([shifts[1], shifts[0]]);
        expect(await StoreShift.count()).toBe(2);

        const [log] = await AuditLog.findAll({ where: { action: AuditAction.STORE_HOURS_CHANGED } });
        expect(log.createdBy).toBe(admin.id);
        expect(log.details).toEqual({ before, after: [shifts[1], shifts[0]] });

        const publicView = await request(app).get('/store-hours');
        expect(publicView.body.shifts).toEqual([shifts[1], shifts[0]]);
    });

    it('lista vazia tira o horario', async () => {
        const admin = await createAdmin();
        await saveShifts(closedNow());

        const res = await request(app).put('/store-hours').set(auth(admin)).send({ shifts: [] });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ configured: false, open: true, shifts: [] });
        expect(await StoreShift.count()).toBe(0);
    });

    it('quem tem MANAGE_REGISTRATIONS tambem altera; caixa e cliente sem ela recebem 403', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        const customer = await createCustomer();
        const body = { shifts: [{ weekday: 2, opensAt: '10:00', closesAt: '20:00' }] };

        expect((await request(app).put('/store-hours').set(auth(cashier)).send(body)).status).toBe(403);
        expect((await request(app).put('/store-hours').set(auth(customer)).send(body)).status).toBe(403);
        expect((await request(app).put('/store-hours').send(body)).status).toBe(401);

        await UserPermission.create({ userId: cashier.id, permission: Permission.MANAGE_REGISTRATIONS, grantedBy: admin.id });
        expect((await request(app).put('/store-hours').set(auth(cashier)).send(body)).status).toBe(200);
    });

    const LIST = 'Envie os turnos numa lista de até 21.';
    const WEEKDAY = 'Turno 1: o dia da semana deve ser um número de 0 (domingo) a 6 (sábado).';
    const twoAt = (weekday: unknown) => ({
        shifts: [
            { weekday, opensAt: '10:00', closesAt: '14:00' },
            { weekday, opensAt: '13:00', closesAt: '15:00' },
        ],
    });

    // Uma mensagem so, em portugues, sem erro de JavaScript vazando na resposta.
    it.each([
        ['sem a lista', {}, LIST],
        ['lista que nao e lista', { shifts: 'seg 10h' }, LIST],
        ['mais de 21 turnos', { shifts: Array.from({ length: 22 }, (_, i) => ({ weekday: i % 7, opensAt: '10:00', closesAt: '11:00' })) }, LIST],
        ['turno que nao e objeto', { shifts: [null] }, 'Turno 1: deve ser um objeto com weekday, opensAt e closesAt.'],
        ['dia fora de 0 a 6', twoAt(7), WEEKDAY],
        ['dia em texto, que escaparia da conta de sobreposicao', twoAt('4'), WEEKDAY],
        ['hora sem dois digitos', { shifts: [{ weekday: 1, opensAt: '9:00', closesAt: '20:00' }] }, 'Turno 1: a abertura deve estar no formato HH:MM.'],
        ['hora em lista', { shifts: [{ weekday: 1, opensAt: ['10:00'], closesAt: '20:00' }] }, 'Turno 1: a abertura deve estar no formato HH:MM.'],
        ['hora 24', { shifts: [{ weekday: 1, opensAt: '10:00', closesAt: '24:00' }] }, 'Turno 1: o fechamento deve estar no formato HH:MM.'],
        ['abre e fecha na mesma hora', { shifts: [{ weekday: 1, opensAt: '10:00', closesAt: '10:00' }] }, 'Turno 1: a abertura e o fechamento não podem ser iguais.'],
    ])('recusa %s com 422', async (_label, body, mensagem) => {
        const admin = await createAdmin();

        const res = await request(app).put('/store-hours').set(auth(admin)).send(body);

        expect(res.status).toBe(422);
        expect(res.body.errors).toEqual([{ campo: 'shifts', mensagem }]);
        expect(await StoreShift.count()).toBe(0);
        expect(await AuditLog.count({ where: { action: AuditAction.STORE_HOURS_CHANGED } })).toBe(0);
    });

    it('o service tambem recusa turnos sobrepostos, sem gravar', async () => {
        const admin = await createAdmin();

        await expect(storeHoursService.saveShifts(twoAt(4).shifts as Shift[], admin.id))
            .rejects.toThrow('Há turnos que se sobrepõem.');
        expect(await StoreShift.count()).toBe(0);
    });

    it('recusa turnos sobrepostos, dizendo quais', async () => {
        const admin = await createAdmin();
        await saveShifts(closedNow());

        const res = await request(app).put('/store-hours').set(auth(admin)).send({
            shifts: [
                { weekday: 6, opensAt: '22:00', closesAt: '03:00' },
                { weekday: 0, opensAt: '01:00', closesAt: '05:00' },
            ],
        });

        expect(res.status).toBe(422);
        expect(res.body.errors[0].mensagem).toBe('Os turnos sábado 22:00–03:00 e domingo 01:00–05:00 se sobrepõem.');
        // A semana anterior fica como estava.
        expect(await StoreShift.count()).toBe(1);
    });
});

describe('Checkout e horario de funcionamento', () => {

    it('fora do horario recusa com 409, a proxima abertura e sem tocar no estoque', async () => {
        await saveShifts(closedNow());
        const customer = await createCustomer();
        const product = await createProduct({ stock: 5 });
        await createCartWith(customer, product, 2);

        const res = await request(app).post('/orders/checkout').set(auth(customer)).send({ deliveryType: 'PICKUP' });

        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/^A loja está fechada agora\. Abre \S+ às 10:00\.$/);
        expect(new Date(res.body.nextOpeningAt).getTime()).toBeGreaterThan(Date.now());
        expect(await Order.count()).toBe(0);
        expect((await Product.findByPk(product.id))!.stock).toBe(5);
    });

    it('dentro do horario fecha o pedido normalmente', async () => {
        await saveShifts(alwaysOpen);
        const customer = await createCustomer();
        const product = await createProduct({ stock: 5 });
        await createCartWith(customer, product, 2);

        const res = await request(app).post('/orders/checkout').set(auth(customer)).send({ deliveryType: 'PICKUP' });

        expect(res.status).toBe(201);
        expect((await Product.findByPk(product.id))!.stock).toBe(3);
    });
});
