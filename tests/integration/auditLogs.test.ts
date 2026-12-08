import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { AuditLog } from '../../src/models/AuditLog';
import { UserPermission } from '../../src/models/UserPermission';
import { AuditAction, AuditOrigin } from '../../src/enum/AuditAction';
import { Permission } from '../../src/enum/Permission';
import { createAdmin, createCashier, createCustomer, tokenFor } from './helpers/factories';

function auditLogs(customer: Customer, query = '') {
    return request(app)
        .get(`/audit-logs${query}`)
        .set({ Authorization: `Bearer ${tokenFor(customer)}` });
}

function log(action: string, createdAt: string, userId: number | null = null, origin = AuditOrigin.API) {
    return AuditLog.create({ action, userId, createdBy: null, details: null, origin, createdAt: new Date(createdAt) });
}

describe('Acesso aos logs de auditoria', () => {

    it('exige token', async () => {
        expect((await request(app).get('/audit-logs')).status).toBe(401);
    });

    it('recusa CUSTOMER', async () => {
        const customer = await createCustomer();

        expect((await auditLogs(customer)).status).toBe(403);
    });

    it('recusa CASHIER, mesmo com VIEW_REPORTS', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        await UserPermission.create({ userId: cashier.id, permission: Permission.VIEW_REPORTS, grantedBy: admin.id });

        expect((await auditLogs(cashier)).status).toBe(403);
    });
});

describe('Listagem dos logs de auditoria', () => {

    it('ordena do mais novo para o mais antigo e pagina', async () => {
        const admin = await createAdmin();
        await log(AuditAction.LOGIN_FAILED, '2026-11-01T12:00:00Z');
        await log(AuditAction.LOGIN_FAILED, '2026-11-03T12:00:00Z');
        await log(AuditAction.LOGIN_FAILED, '2026-11-02T12:00:00Z');
        await log(AuditAction.LOGIN_FAILED, '2026-11-05T12:00:00Z');
        await log(AuditAction.LOGIN_FAILED, '2026-11-04T12:00:00Z');

        const res = await auditLogs(admin, '?page=2&limit=2');

        expect(res.status).toBe(200);
        expect(res.body.pagination).toEqual({ page: 2, limit: 2, total: 5, totalPages: 3 });
        expect(res.body.data.map((row: { createdAt: string }) => row.createdAt)).toEqual([
            '2026-11-03T12:00:00.000Z',
            '2026-11-02T12:00:00.000Z',
        ]);
    });

    it('filtra por acao e por usuario', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        const other = await createCustomer();
        await log(AuditAction.LOGIN_FAILED, '2026-11-01T12:00:00Z', customer.id);
        await log(AuditAction.LOGIN_SUCCEEDED, '2026-11-02T12:00:00Z', customer.id);
        await log(AuditAction.LOGIN_FAILED, '2026-11-03T12:00:00Z', other.id);
        // Acao que so o PDV grava tambem e filtravel.
        await log('CASH_SESSION_OPENED', '2026-11-04T12:00:00Z', other.id, AuditOrigin.PDV);

        const byAction = await auditLogs(admin, '?action=LOGIN_FAILED');
        expect(byAction.status).toBe(200);
        expect(byAction.body.data.map((row: { userId: number }) => row.userId)).toEqual([other.id, customer.id]);

        const byUser = await auditLogs(admin, `?userId=${customer.id}`);
        expect(byUser.body.data.map((row: { action: string }) => row.action)).toEqual(['LOGIN_SUCCEEDED', 'LOGIN_FAILED']);

        const both = await auditLogs(admin, `?action=LOGIN_FAILED&userId=${other.id}`);
        expect(both.body.pagination.total).toBe(1);

        const fromPdv = await auditLogs(admin, '?action=CASH_SESSION_OPENED');
        expect(fromPdv.body.data).toHaveLength(1);
        expect(fromPdv.body.data[0].origin).toBe('PDV');
    });

    it('traz id e nome de quem o registro se refere e de quem estava logado', async () => {
        const admin = await createAdmin({ name: 'Ana' });
        const cashier = await createCashier({ name: 'Bruno' });
        await AuditLog.create({
            action: AuditAction.PERMISSION_GRANTED, userId: cashier.id, createdBy: admin.id,
            details: null, origin: AuditOrigin.API, createdAt: new Date('2026-11-05T12:00:00Z'),
        });
        await log(AuditAction.LOGIN_FAILED, '2026-11-04T12:00:00Z');

        const res = await auditLogs(admin);

        expect(res.status).toBe(200);
        expect(res.body.data[0].user).toEqual({ id: cashier.id, name: 'Bruno' });
        expect(res.body.data[0].author).toEqual({ id: admin.id, name: 'Ana' });
        // Sem id no log, sem pessoa: nada de cadastro inventado.
        expect(res.body.data[1].user).toBeNull();
        expect(res.body.data[1].author).toBeNull();
        expect(JSON.stringify(res.body)).not.toMatch(/email|senha|password/);
    });

    it('filtra por periodo com os dias no fuso da loja', async () => {
        const admin = await createAdmin();
        // 09/11 23:30 na loja: fora.
        await log(AuditAction.LOGIN_FAILED, '2026-11-10T02:30:00Z');
        // 10/11 00:00 na loja: dentro.
        await log(AuditAction.LOGIN_FAILED, '2026-11-10T03:00:00Z');
        // 11/11 23:30 na loja: dentro.
        await log(AuditAction.LOGIN_FAILED, '2026-11-12T02:30:00Z');
        // 12/11 00:00 na loja: fora.
        await log(AuditAction.LOGIN_FAILED, '2026-11-12T03:00:00Z');

        const res = await auditLogs(admin, '?from=2026-11-10&to=2026-11-11');

        expect(res.status).toBe(200);
        expect(res.body.data.map((row: { createdAt: string }) => row.createdAt)).toEqual([
            '2026-11-12T02:30:00.000Z',
            '2026-11-10T03:00:00.000Z',
        ]);

        const onlyFrom = await auditLogs(admin, '?from=2026-11-12');
        expect(onlyFrom.body.pagination.total).toBe(1);

        const onlyTo = await auditLogs(admin, '?to=2026-11-09');
        expect(onlyTo.body.pagination.total).toBe(1);
    });

    it.each([
        ['userId que nao e numero', '?userId=abc'],
        ['userId acima do INTEGER', '?userId=3000000000'],
        ['userId em array', '?userId=1&userId=2'],
        ['acao em minusculas', '?action=login_failed'],
        ['acao em array', '?action=LOGIN_FAILED&action=LOGIN_SUCCEEDED'],
        ['data invalida', '?from=2026-13-01'],
        ['ano 0000', '?to=0000-01-01'],
        ['data em array', '?from=2026-11-01&from=2026-11-02'],
        ['data final antes da inicial', '?from=2026-11-10&to=2026-11-09'],
        ['pagina zero', '?page=0'],
        ['limite em array', '?limit=10&limit=20'],
    ])('recusa %s com 422', async (_case, query) => {
        const admin = await createAdmin();

        const res = await auditLogs(admin, query);

        expect(res.status).toBe(422);
    });
});
