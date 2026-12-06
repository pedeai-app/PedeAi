import { randomUUID } from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { AuditLog } from '../../src/models/AuditLog';
import { Holiday } from '../../src/models/Holiday';
import { UserPermission } from '../../src/models/UserPermission';
import { Permission } from '../../src/enum/Permission';
import { AuditAction } from '../../src/enum/AuditAction';
import { createAdmin, createCashier, tokenFor } from './helpers/factories';

function auth(customer: Customer) {
    return { Authorization: `Bearer ${tokenFor(customer)}` };
}

async function logsOf(action: AuditAction) {
    return AuditLog.findAll({ where: { action }, order: [['createdAt', 'ASC']] });
}

const tiradentes = { date: '2027-04-21', description: 'Tiradentes' };

describe('Feriados', () => {

    it('cadastra e grava o log na mesma transacao', async () => {
        const admin = await createAdmin();

        const res = await request(app).post('/holidays').set(auth(admin)).send(tiradentes);

        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ ...tiradentes, createdBy: admin.id, origin: 'API' });

        const [log] = await logsOf(AuditAction.HOLIDAY_CREATED);
        expect(log.createdBy).toBe(admin.id);
        expect(log.details).toEqual({ holidayId: res.body.id, before: null, after: tiradentes });
    });

    it('recusa data repetida com 409', async () => {
        const admin = await createAdmin();
        await request(app).post('/holidays').set(auth(admin)).send(tiradentes);

        const res = await request(app).post('/holidays').set(auth(admin)).send({ ...tiradentes, description: 'Outro' });

        expect(res.status).toBe(409);
        expect(res.body.message).toBe('Já existe um feriado nesta data.');
        expect(await Holiday.count()).toBe(1);
        expect(await logsOf(AuditAction.HOLIDAY_CREATED)).toHaveLength(1);
    });

    it('aceita o id da origem, e reenviar o mesmo id devolve o existente', async () => {
        const admin = await createAdmin();
        const id = randomUUID();

        const first = await request(app).post('/holidays').set(auth(admin)).send({ id, ...tiradentes });
        const again = await request(app).post('/holidays').set(auth(admin)).send({ id, ...tiradentes });

        expect(first.status).toBe(201);
        expect(again.status).toBe(200);
        expect(again.body).toMatchObject({ id, ...tiradentes });
        expect(await Holiday.count()).toBe(1);
        expect(await logsOf(AuditAction.HOLIDAY_CREATED)).toHaveLength(1);
    });

    it('altera e o log guarda o antes e o depois; mudar para data ocupada e 409', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/holidays').set(auth(admin)).send(tiradentes);
        await request(app).post('/holidays').set(auth(admin)).send({ date: '2027-05-01', description: 'Dia do Trabalho' });

        const res = await request(app).put(`/holidays/${created.body.id}`).set(auth(admin)).send({ description: 'Tiradentes (nacional)' });
        const taken = await request(app).put(`/holidays/${created.body.id}`).set(auth(admin)).send({ date: '2027-05-01' });

        expect(res.status).toBe(200);
        expect(res.body.description).toBe('Tiradentes (nacional)');
        expect(taken.status).toBe(409);

        const logs = await logsOf(AuditAction.HOLIDAY_UPDATED);
        expect(logs).toHaveLength(1);
        expect(logs[0].details).toEqual({
            holidayId: created.body.id,
            before: tiradentes,
            after: { date: '2027-04-21', description: 'Tiradentes (nacional)' },
        });
    });

    it('PUT sem corpo ou so com campos desconhecidos e 422, nao 500', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/holidays').set(auth(admin)).send(tiradentes);

        const empty = await request(app).put(`/holidays/${created.body.id}`).set(auth(admin));
        const unknown = await request(app).put(`/holidays/${created.body.id}`).set(auth(admin)).send({ origin: 'PDV' });

        expect([empty.status, unknown.status]).toEqual([422, 422]);
        expect(await logsOf(AuditAction.HOLIDAY_UPDATED)).toHaveLength(0);
    });

    it('o log guarda o id gravado, mesmo com a URL em maiusculas', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/holidays').set(auth(admin)).send(tiradentes);
        const upper = String(created.body.id).toUpperCase();

        await request(app).put(`/holidays/${upper}`).set(auth(admin)).send({ description: 'Mudou' });
        await request(app).delete(`/holidays/${upper}`).set(auth(admin));

        const [updated] = await logsOf(AuditAction.HOLIDAY_UPDATED);
        const [deleted] = await logsOf(AuditAction.HOLIDAY_DELETED);
        expect(updated.details).toMatchObject({ holidayId: created.body.id });
        expect(deleted.details).toMatchObject({ holidayId: created.body.id });
    });

    it.each([['1999-12-31'], ['2101-01-01'], ['0000-01-01']])('recusa ano fora de 2000 a 2100: %p', async (date) => {
        const admin = await createAdmin();
        const created = await request(app).post('/holidays').set(auth(admin)).send(tiradentes);

        const posted = await request(app).post('/holidays').set(auth(admin)).send({ date, description: 'Fora' });
        const put = await request(app).put(`/holidays/${created.body.id}`).set(auth(admin)).send({ date });

        expect([posted.status, put.status]).toEqual([422, 422]);
        expect(posted.body.errors[0].mensagem).toBe('O ano deve estar entre 2000 e 2100.');
        expect(await Holiday.count()).toBe(1);
    });

    it('apaga e o log guarda o que ele era', async () => {
        const admin = await createAdmin();
        const created = await request(app).post('/holidays').set(auth(admin)).send(tiradentes);

        const res = await request(app).delete(`/holidays/${created.body.id}`).set(auth(admin));
        const again = await request(app).delete(`/holidays/${created.body.id}`).set(auth(admin));

        expect(res.status).toBe(204);
        expect(again.status).toBe(404);
        expect(await Holiday.count()).toBe(0);
        const [log] = await logsOf(AuditAction.HOLIDAY_DELETED);
        expect(log.details).toEqual({ holidayId: created.body.id, before: tiradentes, after: null });
    });

    it('lista por data e filtra por ano', async () => {
        const admin = await createAdmin();
        await request(app).post('/holidays').set(auth(admin)).send({ date: '2028-01-01', description: 'Ano Novo' });
        await request(app).post('/holidays').set(auth(admin)).send({ date: '2027-12-25', description: 'Natal' });
        await request(app).post('/holidays').set(auth(admin)).send(tiradentes);

        const all = await request(app).get('/holidays').set(auth(admin));
        const of2027 = await request(app).get('/holidays?year=2027').set(auth(admin));
        const invalid = await request(app).get('/holidays?year=abc').set(auth(admin));

        expect(all.body.map((h: { date: string }) => h.date)).toEqual(['2027-04-21', '2027-12-25', '2028-01-01']);
        expect(of2027.body.map((h: { date: string }) => h.date)).toEqual(['2027-04-21', '2027-12-25']);
        expect(invalid.status).toBe(422);
    });

    it.each([
        [{ date: '21/04/2027' }],
        [{ date: '2027-02-30' }],
        [{ date: ['2027-04-21'] }],
        [{ description: '' }],
        [{ description: 'x'.repeat(101) }],
    ])('recusa campo invalido: %p', async (override) => {
        const admin = await createAdmin();

        const res = await request(app).post('/holidays').set(auth(admin)).send({ ...tiradentes, ...override });

        expect(res.status).toBe(422);
    });

    it('CASHIER sem MANAGE_REGISTRATIONS e 403; com ela, cadastra', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();

        const denied = await request(app).post('/holidays').set(auth(cashier)).send(tiradentes);
        await UserPermission.create({ userId: cashier.id, permission: Permission.MANAGE_REGISTRATIONS, grantedBy: admin.id });
        const allowed = await request(app).post('/holidays').set(auth(cashier)).send(tiradentes);

        expect([denied.status, allowed.status]).toEqual([403, 201]);
    });
});
