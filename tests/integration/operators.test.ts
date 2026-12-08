import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { AuditLog } from '../../src/models/AuditLog';
import { UserPermission } from '../../src/models/UserPermission';
import { Permission, ROLE_PERMISSIONS } from '../../src/enum/Permission';
import { AuditAction } from '../../src/enum/AuditAction';
import { CustomerStatus } from '../../src/enum/CustomerStatus';
import { createAdmin, createCashier, createCustomer, tokenFor } from './helpers/factories';

function auth(customer: Customer) {
    return { Authorization: `Bearer ${tokenFor(customer)}` };
}

async function logsOf(action: AuditAction) {
    return AuditLog.findAll({ where: { action }, order: [['createdAt', 'ASC']] });
}

describe('Lista de operadores', () => {

    it('traz ADMIN e CASHIER ativos com as extras e se tem PIN, sem o hash', async () => {
        const admin = await createAdmin({ name: 'Ana' });
        const cashier = await createCashier({ name: 'Bruno', pinHash: await bcrypt.hash('4821', 4) });
        await createCashier({ name: 'Carla', status: CustomerStatus.INACTIVE });
        await createCustomer({ name: 'Diego' });
        await UserPermission.create({ userId: cashier.id, permission: Permission.REGISTER_PURCHASE, grantedBy: admin.id });

        const res = await request(app).get('/operators').set(auth(admin));

        expect(res.status).toBe(200);
        expect(res.body).toEqual([
            {
                id: admin.id, name: 'Ana', email: admin.email, role: 'ADMIN', hasPin: false,
                rolePermissions: [...ROLE_PERMISSIONS.ADMIN].sort(), extraPermissions: [],
            },
            {
                id: cashier.id, name: 'Bruno', email: cashier.email, role: 'CASHIER', hasPin: true,
                rolePermissions: [...ROLE_PERMISSIONS.CASHIER].sort(), extraPermissions: ['REGISTER_PURCHASE'],
            },
        ]);
        expect(JSON.stringify(res.body)).not.toContain('pinHash');
    });

    it('CASHIER com MANAGE_REGISTRATIONS nao mexe em operadores', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        await UserPermission.create({ userId: cashier.id, permission: Permission.MANAGE_REGISTRATIONS, grantedBy: admin.id });

        const list = await request(app).get('/operators').set(auth(cashier));
        const grant = await request(app)
            .post(`/operators/${cashier.id}/permissions`)
            .set(auth(cashier))
            .send({ permission: 'VIEW_REPORTS' });
        const pin = await request(app).put(`/operators/${cashier.id}/pin`).set(auth(cashier)).send({ pin: '1234' });

        expect([list.status, grant.status, pin.status]).toEqual([403, 403, 403]);
        expect(await UserPermission.count({ where: { userId: cashier.id } })).toBe(1);
    });

    it('sem token e 401', async () => {
        const res = await request(app).get('/operators');
        expect(res.status).toBe(401);
    });
});

describe('PIN do balcao', () => {

    it('define o PIN em bcrypt, sem expor o hash e sem gravar o PIN no log', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();

        const res = await request(app)
            .put(`/operators/${cashier.id}/pin`)
            .set(auth(admin))
            .send({ pin: '0482' });

        expect(res.status).toBe(204);
        expect(res.text).toBe('');

        const reloaded = await Customer.scope('withPin').findByPk(cashier.id);
        expect(await bcrypt.compare('0482', reloaded!.pinHash!)).toBe(true);

        const shown = await request(app).get(`/customers/${cashier.id}`).set(auth(admin));
        expect(shown.body).not.toHaveProperty('pinHash');

        const [log] = await logsOf(AuditAction.PIN_CHANGED);
        expect(log.userId).toBe(cashier.id);
        expect(log.createdBy).toBe(admin.id);
        expect(log.details).toEqual({ hadPin: false });
        expect(JSON.stringify(log.details)).not.toContain('0482');
        expect(JSON.stringify(log.details)).not.toContain(reloaded!.pinHash!);
    });

    it('redefine o PIN e o log registra que ja havia um', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier({ pinHash: await bcrypt.hash('1111', 4) });

        const res = await request(app).put(`/operators/${cashier.id}/pin`).set(auth(admin)).send({ pin: '222333' });

        expect(res.status).toBe(204);
        const reloaded = await Customer.scope('withPin').findByPk(cashier.id);
        expect(await bcrypt.compare('222333', reloaded!.pinHash!)).toBe(true);
        const [log] = await logsOf(AuditAction.PIN_CHANGED);
        expect(log.details).toEqual({ hadPin: true });
    });

    it('cliente do site nao recebe PIN, com mensagem clara', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();

        const res = await request(app)
            .put(`/operators/${customer.id}/pin`)
            .set(auth(admin))
            .send({ pin: '1234' });

        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/ADMIN ou CASHIER/);
        const reloaded = await Customer.scope('withPin').findByPk(customer.id);
        expect(reloaded!.pinHash).toBeNull();
        expect(await logsOf(AuditAction.PIN_CHANGED)).toHaveLength(0);
    });

    it('usuario que nao existe e 404', async () => {
        const admin = await createAdmin();

        const res = await request(app).put('/operators/999999/pin').set(auth(admin)).send({ pin: '1234' });

        expect(res.status).toBe(404);
    });

    it('recusa PIN de outro operador ativo, mas aceita o de um inativo', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        await createCashier({ pinHash: await bcrypt.hash('5555', 4) });
        await createCashier({ pinHash: await bcrypt.hash('7777', 4), status: CustomerStatus.INACTIVE });

        const repeated = await request(app)
            .put(`/operators/${cashier.id}/pin`)
            .set(auth(admin))
            .send({ pin: '5555' });
        expect(repeated.status).toBe(409);

        const fromInactive = await request(app)
            .put(`/operators/${cashier.id}/pin`)
            .set(auth(admin))
            .send({ pin: '7777' });
        expect(fromInactive.status).toBe(204);
        expect(await logsOf(AuditAction.PIN_CHANGED)).toHaveLength(1);
    });

    it('o mesmo PIN para dois operadores ao mesmo tempo: so um leva', async () => {
        const admin = await createAdmin();
        const first = await createCashier();
        const second = await createCashier();

        const results = await Promise.all([first, second].map((cashier) =>
            request(app).put(`/operators/${cashier.id}/pin`).set(auth(admin)).send({ pin: '9090' }),
        ));

        expect(results.map((res) => res.status).sort()).toEqual([204, 409]);
        const withPin = await Customer.scope('withPin').findAll({ where: { id: [first.id, second.id] } });
        expect(withPin.filter((cashier) => cashier.pinHash !== null)).toHaveLength(1);
    });

    it.each([['123'], ['1234567'], ['12a4'], [1234], [['1234']]])('recusa PIN mal formado: %p', async (pin) => {
        const admin = await createAdmin();
        const cashier = await createCashier();

        const res = await request(app)
            .put(`/operators/${cashier.id}/pin`)
            .set(auth(admin))
            .send({ pin });

        expect(res.status).toBe(422);
    });
});

describe('Permissoes extras', () => {

    it('concede, lista e revoga, registrando as duas pontas', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();

        const granted = await request(app)
            .post(`/operators/${cashier.id}/permissions`)
            .set(auth(admin))
            .send({ permission: 'REGISTER_PURCHASE' });
        expect(granted.status).toBe(201);

        const listed = await request(app).get(`/operators/${cashier.id}/permissions`).set(auth(admin));
        expect(listed.status).toBe(200);
        expect(listed.body.role).toBe('CASHIER');
        expect(listed.body.fromRole).toContain('SELL');
        expect(listed.body.extra.map((e: { permission: string }) => e.permission)).toEqual(['REGISTER_PURCHASE']);
        expect(listed.body.effective).toContain('REGISTER_PURCHASE');

        const revoked = await request(app)
            .delete(`/operators/${cashier.id}/permissions/REGISTER_PURCHASE`)
            .set(auth(admin));
        expect(revoked.status).toBe(204);
        expect(await UserPermission.count()).toBe(0);

        const [grantLog] = await logsOf(AuditAction.PERMISSION_GRANTED);
        expect(grantLog.userId).toBe(cashier.id);
        expect(grantLog.details).toEqual({ permission: 'REGISTER_PURCHASE' });
        const [revokeLog] = await logsOf(AuditAction.PERMISSION_REVOKED);
        expect(revokeLog.details).toEqual({ permission: 'REGISTER_PURCHASE' });
        expect(revokeLog.createdBy).toBe(admin.id);
    });

    it('recusa extra que ja vem do papel, extra repetida e extra para cliente', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        const customer = await createCustomer();
        const grant = (id: number, permission: unknown) =>
            request(app).post(`/operators/${id}/permissions`).set(auth(admin)).send({ permission });

        expect((await grant(cashier.id, 'SELL')).status).toBe(409);
        expect((await grant(cashier.id, 'VIEW_REPORTS')).status).toBe(201);
        expect((await grant(cashier.id, 'VIEW_REPORTS')).status).toBe(409);
        const forCustomer = await grant(customer.id, 'VIEW_REPORTS');
        expect(forCustomer.status).toBe(400);
        expect(forCustomer.body.message).toMatch(/ADMIN ou CASHIER/);
        expect((await grant(cashier.id, 'NAO_EXISTE')).status).toBe(422);
        expect((await grant(cashier.id, ['VIEW_REPORTS'])).status).toBe(422);

        expect(await logsOf(AuditAction.PERMISSION_GRANTED)).toHaveLength(1);
    });

    it('cliente nao tem lista de permissoes de operador', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();

        const listed = await request(app).get(`/operators/${customer.id}/permissions`).set(auth(admin));
        const revoked = await request(app).delete(`/operators/${customer.id}/permissions/VIEW_REPORTS`).set(auth(admin));

        expect([listed.status, revoked.status]).toEqual([400, 400]);
    });

    it('dois DELETE simultaneos da mesma permissao: um revoga e loga, o outro e 404', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        await UserPermission.create({ userId: cashier.id, permission: Permission.VIEW_REPORTS, grantedBy: admin.id });

        const results = await Promise.all([1, 2].map(() =>
            request(app).delete(`/operators/${cashier.id}/permissions/VIEW_REPORTS`).set(auth(admin)),
        ));

        expect(results.map((res) => res.status).sort()).toEqual([204, 404]);
        expect(await UserPermission.count()).toBe(0);
        expect(await logsOf(AuditAction.PERMISSION_REVOKED)).toHaveLength(1);
    });

    it('revogar o que o operador nao tem e 404', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();

        const res = await request(app)
            .delete(`/operators/${cashier.id}/permissions/VIEW_REPORTS`)
            .set(auth(admin));

        expect(res.status).toBe(404);
    });

    it('id fora do INTEGER do Postgres e 422, nao 500', async () => {
        const admin = await createAdmin();

        const res = await request(app).get('/operators/2147483648/permissions').set(auth(admin));

        expect(res.status).toBe(422);
    });
});
