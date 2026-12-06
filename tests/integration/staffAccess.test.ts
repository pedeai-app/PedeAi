import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Request, Response } from 'express';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { AuditLog } from '../../src/models/AuditLog';
import { UserPermission } from '../../src/models/UserPermission';
import { Role } from '../../src/enum/Role';
import { Permission } from '../../src/enum/Permission';
import { AuditAction } from '../../src/enum/AuditAction';
import { CustomerStatus } from '../../src/enum/CustomerStatus';
import auditLogService from '../../src/services/auditLogService';
import permissionService from '../../src/services/permissionService';
import { requirePermission } from '../../src/middlewares/permissionMiddleware';
import { createAdmin, createCashier, createCustomer, tokenFor } from './helpers/factories';

// PIN e permissoes extras pelas rotas de /operators: ver operators.test.ts.

function auth(customer: Customer) {
    return { Authorization: `Bearer ${tokenFor(customer)}` };
}

async function logsOf(action: AuditAction) {
    return AuditLog.findAll({ where: { action }, order: [['createdAt', 'ASC']] });
}

describe('Papel do usuario', () => {

    it('admin promove cliente a CASHIER e o log guarda o antes e o depois', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();

        const res = await request(app)
            .put(`/customers/${customer.id}/role`)
            .set(auth(admin))
            .send({ role: 'CASHIER' });

        expect(res.status).toBe(200);
        expect(res.body.role).toBe('CASHIER');

        const [log] = await logsOf(AuditAction.ROLE_CHANGED);
        expect(log.userId).toBe(customer.id);
        expect(log.createdBy).toBe(admin.id);
        expect(log.origin).toBe('API');
        expect(log.details).toEqual({ from: 'CUSTOMER', to: 'CASHIER' });
    });

    it('so admin troca papel', async () => {
        const cashier = await createCashier();
        const customer = await createCustomer();

        const res = await request(app)
            .put(`/customers/${customer.id}/role`)
            .set(auth(cashier))
            .send({ role: 'ADMIN' });

        expect(res.status).toBe(403);
        await customer.reload();
        expect(customer.role).toBe(Role.CUSTOMER);
    });

    it('admin nao altera o proprio papel, para ninguem se trancar fora', async () => {
        const admin = await createAdmin();

        const res = await request(app)
            .put(`/customers/${admin.id}/role`)
            .set(auth(admin))
            .send({ role: 'CUSTOMER' });

        expect(res.status).toBe(403);
        await admin.reload();
        expect(admin.role).toBe(Role.ADMIN);
    });

    it('recusa papel fora do catalogo', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();

        const res = await request(app)
            .put(`/customers/${customer.id}/role`)
            .set(auth(admin))
            .send({ role: 'OPERADOR_CAIXA' });

        expect(res.status).toBe(422);
    });

    it('rebaixar a CUSTOMER tira o PIN e as permissoes extras, e registra o que saiu', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier({ pinHash: await bcrypt.hash('4821', 4) });
        await UserPermission.create({ userId: cashier.id, permission: Permission.REGISTER_PURCHASE, grantedBy: admin.id });

        const res = await request(app)
            .put(`/customers/${cashier.id}/role`)
            .set(auth(admin))
            .send({ role: 'CUSTOMER' });

        expect(res.status).toBe(200);
        const reloaded = await Customer.scope('withPin').findByPk(cashier.id);
        expect(reloaded!.pinHash).toBeNull();
        expect(await UserPermission.count({ where: { userId: cashier.id } })).toBe(0);

        const [log] = await logsOf(AuditAction.ROLE_CHANGED);
        expect(log.details).toEqual({
            from: 'CASHIER',
            to: 'CUSTOMER',
            revokedPermissions: ['REGISTER_PURCHASE'],
            pinRemoved: true,
        });
    });

    it('se o log falha, o papel nao muda: os dois entram na mesma transacao', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        const spy = jest.spyOn(auditLogService, 'record').mockRejectedValueOnce(new Error('falha simulada'));
        const silencio = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        try {
            const res = await request(app)
                .put(`/customers/${customer.id}/role`)
                .set(auth(admin))
                .send({ role: 'CASHIER' });

            expect(res.status).toBe(500);
        } finally {
            spy.mockRestore();
            silencio.mockRestore();
        }

        await customer.reload();
        expect(customer.role).toBe(Role.CUSTOMER);
    });
});

describe('Permissoes efetivas', () => {

    it('hasPermission soma o papel com as extras', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        const customer = await createCustomer();

        expect(await permissionService.hasPermission(cashier, Permission.SELL)).toBe(true);
        expect(await permissionService.hasPermission(cashier, Permission.REGISTER_PURCHASE)).toBe(false);
        expect(await permissionService.hasPermission(customer, Permission.SELL)).toBe(false);
        expect(await permissionService.hasPermission(admin, Permission.EXECUTE_PIX_REFUND)).toBe(true);

        await UserPermission.create({ userId: cashier.id, permission: Permission.REGISTER_PURCHASE, grantedBy: admin.id });
        expect(await permissionService.hasPermission(cashier, Permission.REGISTER_PURCHASE)).toBe(true);
    });
});

describe('requirePermission', () => {

    function fakeResponse() {
        const res = { statusCode: 200, status: jest.fn(), json: jest.fn() };
        res.status.mockImplementation((code: number) => {
            res.statusCode = code;
            return res;
        });
        return res;
    }

    async function run(user: { id: number; role: string }, permission: Permission) {
        const req = { user } as unknown as Request;
        const res = fakeResponse();
        const next = jest.fn();
        await requirePermission(permission)(req, res as unknown as Response, next);
        return { status: next.mock.calls.length ? 'next' : res.statusCode };
    }

    it('le o papel do banco, nao do token', async () => {
        const demoted = await createCustomer();

        // Token antigo ainda diz ADMIN; o banco diz CUSTOMER.
        expect(await run({ id: demoted.id, role: 'ADMIN' }, Permission.VIEW_REPORTS)).toEqual({ status: 403 });
    });

    it('deixa passar quem tem a permissao e barra quem foi desativado', async () => {
        const cashier = await createCashier();
        const inactive = await createAdmin({ status: CustomerStatus.INACTIVE });

        expect(await run({ id: cashier.id, role: 'CASHIER' }, Permission.SELL)).toEqual({ status: 'next' });
        expect(await run({ id: inactive.id, role: 'ADMIN' }, Permission.SELL)).toEqual({ status: 401 });
    });
});
