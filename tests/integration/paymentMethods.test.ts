import { randomUUID } from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { AuditLog } from '../../src/models/AuditLog';
import { PaymentMethod } from '../../src/models/PaymentMethod';
import { UserPermission } from '../../src/models/UserPermission';
import { Permission } from '../../src/enum/Permission';
import { AuditAction } from '../../src/enum/AuditAction';
import auditLogService from '../../src/services/auditLogService';
import { createAdmin, createCashier, createCustomer, tokenFor } from './helpers/factories';

function auth(customer: Customer) {
    return { Authorization: `Bearer ${tokenFor(customer)}` };
}

async function logsOf(action: AuditAction) {
    return AuditLog.findAll({ where: { action }, order: [['createdAt', 'ASC']] });
}

const credit = { name: 'Crédito Visa', baseType: 'CREDIT', feePercentage: 3.19, settlementTerm: 30, settlementTermUnit: 'CALENDAR_DAYS' };

describe('Formas de pagamento', () => {

    it('cria com os padroes do PDV e grava o log na mesma transacao', async () => {
        const admin = await createAdmin();

        const res = await request(app).post('/payment-methods').set(auth(admin)).send({ name: 'Dinheiro', baseType: 'CASH' });

        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
            name: 'Dinheiro',
            baseType: 'CASH',
            feePercentage: 0,
            settlementTerm: 0,
            settlementTermUnit: 'BUSINESS_DAYS',
            availableIn: 'BOTH',
            active: true,
            createdBy: admin.id,
            origin: 'API',
        });
        expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);

        const [log] = await logsOf(AuditAction.PAYMENT_METHOD_CREATED);
        expect(log.createdBy).toBe(admin.id);
        expect(log.details).toMatchObject({ paymentMethodId: res.body.id, before: null, after: { name: 'Dinheiro', baseType: 'CASH' } });
    });

    it('aceita o id da origem, e reenviar o mesmo id nao duplica nem altera', async () => {
        const admin = await createAdmin();
        const id = randomUUID();

        const first = await request(app).post('/payment-methods').set(auth(admin)).send({ id, ...credit });
        const again = await request(app).post('/payment-methods').set(auth(admin)).send({ id, ...credit, name: 'Outro nome' });

        expect(first.status).toBe(201);
        expect(first.body.id).toBe(id);
        expect(again.status).toBe(200);
        expect(again.body).toMatchObject({ id, name: 'Crédito Visa' });
        expect(await PaymentMethod.count()).toBe(1);
        expect(await logsOf(AuditAction.PAYMENT_METHOD_CREATED)).toHaveLength(1);
    });

    it('o mesmo id em duas requisicoes simultaneas grava uma vez so', async () => {
        const admin = await createAdmin();
        const id = randomUUID();

        const results = await Promise.all([1, 2].map(() =>
            request(app).post('/payment-methods').set(auth(admin)).send({ id, ...credit }),
        ));

        expect(results.map((res) => res.status).sort()).toEqual([200, 201]);
        expect(await PaymentMethod.count()).toBe(1);
    });

    it('arredonda a taxa em centesimos pela casa decimal, nao pelo binario', async () => {
        const admin = await createAdmin();

        const res = await request(app).post('/payment-methods').set(auth(admin)).send({ ...credit, feePercentage: 1.005 });

        expect(res.status).toBe(201);
        expect(res.body.feePercentage).toBe(1.01);
        const stored = await PaymentMethod.findByPk(res.body.id);
        expect(stored!.feePercentage).toBe(1.01);
    });

    it.each([
        [{ feePercentage: -0.01 }],
        [{ feePercentage: 100.01 }],
        [{ feePercentage: [1, 2] }],
        [{ baseType: 'BOLETO' }],
        [{ settlementTermUnit: 'WEEKS' }],
        [{ availableIn: 'APP' }],
        [{ settlementTerm: -1 }],
        [{ name: '' }],
        [{ name: ['a', 'b'] }],
        [{ id: 'nao-e-uuid' }],
    ])('recusa campo invalido: %p', async (override) => {
        const admin = await createAdmin();

        const res = await request(app).post('/payment-methods').set(auth(admin)).send({ ...credit, ...override });

        expect(res.status).toBe(422);
        expect(await PaymentMethod.count()).toBe(0);
    });

    it('aceita taxa de 0 a 100', async () => {
        const admin = await createAdmin();

        const zero = await request(app).post('/payment-methods').set(auth(admin)).send({ ...credit, feePercentage: 0 });
        const full = await request(app).post('/payment-methods').set(auth(admin)).send({ ...credit, feePercentage: 100 });

        expect([zero.status, full.status]).toEqual([201, 201]);
        expect([zero.body.feePercentage, full.body.feePercentage]).toEqual([0, 100]);
    });

    it('altera parcialmente e o log guarda o antes e o depois', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/payment-methods').set(auth(admin)).send(credit);

        const res = await request(app)
            .put(`/payment-methods/${created.body.id}`)
            .set(auth(admin))
            .send({ feePercentage: 2.5, availableIn: 'COUNTER', id: randomUUID(), origin: 'PDV', createdBy: 999 });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            id: created.body.id,
            name: 'Crédito Visa',
            feePercentage: 2.5,
            availableIn: 'COUNTER',
            origin: 'API',
            createdBy: admin.id,
        });

        const [log] = await logsOf(AuditAction.PAYMENT_METHOD_UPDATED);
        expect(log.createdBy).toBe(admin.id);
        expect(log.details).toMatchObject({
            paymentMethodId: created.body.id,
            before: { feePercentage: 3.19, availableIn: 'BOTH' },
            after: { feePercentage: 2.5, availableIn: 'COUNTER' },
        });
    });

    it('PUT sem corpo ou so com campos desconhecidos e 422, nao 500', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/payment-methods').set(auth(admin)).send(credit);

        const empty = await request(app).put(`/payment-methods/${created.body.id}`).set(auth(admin));
        const unknown = await request(app).put(`/payment-methods/${created.body.id}`).set(auth(admin)).send({ origin: 'PDV' });

        expect([empty.status, unknown.status]).toEqual([422, 422]);
        expect(empty.body.errors[0].mensagem).toMatch(/ao menos um campo/);
        expect(await logsOf(AuditAction.PAYMENT_METHOD_UPDATED)).toHaveLength(0);
    });

    it('o log guarda o id gravado, mesmo com a URL em maiusculas', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/payment-methods').set(auth(admin)).send(credit);
        const upper = String(created.body.id).toUpperCase();

        await request(app).put(`/payment-methods/${upper}`).set(auth(admin)).send({ name: 'Mudou' });
        await request(app).delete(`/payment-methods/${upper}`).set(auth(admin));

        const [updated] = await logsOf(AuditAction.PAYMENT_METHOD_UPDATED);
        const [deactivated] = await logsOf(AuditAction.PAYMENT_METHOD_DEACTIVATED);
        expect(updated.details).toMatchObject({ paymentMethodId: created.body.id });
        expect(deactivated.details).toMatchObject({ paymentMethodId: created.body.id });
    });

    it('alteracao sem mudanca nao vai para o log', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/payment-methods').set(auth(admin)).send(credit);

        const res = await request(app).put(`/payment-methods/${created.body.id}`).set(auth(admin)).send({ feePercentage: 3.19 });

        expect(res.status).toBe(200);
        expect(await logsOf(AuditAction.PAYMENT_METHOD_UPDATED)).toHaveLength(0);
    });

    it('se o log falha, a alteracao nao fica', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/payment-methods').set(auth(admin)).send(credit);
        const spy = jest.spyOn(auditLogService, 'record').mockRejectedValueOnce(new Error('falha simulada'));
        const silence = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        try {
            const res = await request(app).put(`/payment-methods/${created.body.id}`).set(auth(admin)).send({ name: 'Mudou' });
            expect(res.status).toBe(500);
        } finally {
            spy.mockRestore();
            silence.mockRestore();
        }

        const stored = await PaymentMethod.findByPk(created.body.id);
        expect(stored!.name).toBe('Crédito Visa');
    });

    it('DELETE desativa em vez de apagar, e reativa pelo PUT', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/payment-methods').set(auth(admin)).send(credit);

        const removed = await request(app).delete(`/payment-methods/${created.body.id}`).set(auth(admin));
        const again = await request(app).delete(`/payment-methods/${created.body.id}`).set(auth(admin));

        expect(removed.status).toBe(200);
        expect(removed.body.active).toBe(false);
        expect(again.status).toBe(200);
        expect(await PaymentMethod.count()).toBe(1);

        const [log] = await logsOf(AuditAction.PAYMENT_METHOD_DEACTIVATED);
        expect(log.details).toMatchObject({ before: { active: true }, after: { active: false } });
        expect(await logsOf(AuditAction.PAYMENT_METHOD_DEACTIVATED)).toHaveLength(1);

        const inactive = await request(app).get('/payment-methods?active=false').set(auth(admin));
        expect(inactive.body.map((pm: { id: string }) => pm.id)).toEqual([created.body.id]);

        const reactivated = await request(app).put(`/payment-methods/${created.body.id}`).set(auth(admin)).send({ active: true });
        expect(reactivated.body.active).toBe(true);
    });

    it('lista por nome e busca por id', async () => {
        const admin = await createAdmin();
        await request(app).post('/payment-methods').set(auth(admin)).send({ name: 'Pix', baseType: 'PIX' });
        const cash = await request(app).post('/payment-methods').set(auth(admin)).send({ name: 'Dinheiro', baseType: 'CASH' });

        const list = await request(app).get('/payment-methods').set(auth(admin));
        const one = await request(app).get(`/payment-methods/${cash.body.id}`).set(auth(admin));

        expect(list.status).toBe(200);
        expect(list.body.map((pm: { name: string }) => pm.name)).toEqual(['Dinheiro', 'Pix']);
        expect(one.body.name).toBe('Dinheiro');
    });

    it('id que nao existe e 404; id que nao e UUID e 422', async () => {
        const admin = await createAdmin();

        const missing = await request(app).put(`/payment-methods/${randomUUID()}`).set(auth(admin)).send({ name: 'X' });
        const malformed = await request(app).get('/payment-methods/123').set(auth(admin));

        expect(missing.status).toBe(404);
        expect(malformed.status).toBe(422);
    });

    it('sem MANAGE_REGISTRATIONS e 403; sem token e 401', async () => {
        const cashier = await createCashier();
        const customer = await createCustomer();

        const byCashier = await request(app).post('/payment-methods').set(auth(cashier)).send(credit);
        const byCustomer = await request(app).get('/payment-methods').set(auth(customer));
        const anonymous = await request(app).get('/payment-methods');

        expect([byCashier.status, byCustomer.status, anonymous.status]).toEqual([403, 403, 401]);
        expect(await PaymentMethod.count()).toBe(0);
    });

    it('CASHIER com MANAGE_REGISTRATIONS cria e altera', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        await UserPermission.create({ userId: cashier.id, permission: Permission.MANAGE_REGISTRATIONS, grantedBy: admin.id });

        const created = await request(app).post('/payment-methods').set(auth(cashier)).send(credit);
        const updated = await request(app).put(`/payment-methods/${created.body.id}`).set(auth(cashier)).send({ settlementTerm: 2 });

        expect([created.status, updated.status]).toEqual([201, 200]);
        expect(created.body.createdBy).toBe(cashier.id);
        const [log] = await logsOf(AuditAction.PAYMENT_METHOD_UPDATED);
        expect(log.createdBy).toBe(cashier.id);
    });
});
