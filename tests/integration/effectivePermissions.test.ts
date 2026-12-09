import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { UserPermission } from '../../src/models/UserPermission';
import { Permission } from '../../src/enum/Permission';
import { createAdmin, createCashier, createCustomer, DEFAULT_PASSWORD, tokenFor } from './helpers/factories';

// Escrita a mao, e nao lida de ROLE_PERMISSIONS: se a matriz mudar sem querer, o
// teste pega.
const CASHIER_PERMISSIONS = [
    'CASH_MOVEMENTS',
    // Atender pedido online e do balcao (ADR-0005).
    'MANAGE_ORDERS',
    'OPEN_CASH_SESSION',
    'RETURN_OPEN_SESSION_SALE',
    'SELL',
    'VIEW_EXPECTED_CASH',
];

function profile(customer: Customer) {
    return request(app).get('/auth/profile').set({ Authorization: `Bearer ${tokenFor(customer)}` });
}

describe('Permissoes efetivas no perfil', () => {

    it('ADMIN recebe todas as permissoes', async () => {
        const admin = await createAdmin();

        const res = await profile(admin);

        expect(res.status).toBe(200);
        expect(res.body.customer.effectivePermissions).toEqual([...Object.values(Permission)].sort());
    });

    it('CASHIER sem extras recebe so as do papel', async () => {
        const cashier = await createCashier();

        const res = await profile(cashier);

        expect(res.status).toBe(200);
        expect(res.body.customer.effectivePermissions).toEqual(CASHIER_PERMISSIONS);
    });

    it('CASHIER com uma extra recebe a do papel mais a extra, sem repetir', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        await UserPermission.create({ userId: cashier.id, permission: Permission.VIEW_REPORTS, grantedBy: admin.id });

        const res = await profile(cashier);

        expect(res.status).toBe(200);
        expect(res.body.customer.effectivePermissions).toEqual([...CASHIER_PERMISSIONS, 'VIEW_REPORTS'].sort());
    });

    it('CUSTOMER nao tem permissao de gestao', async () => {
        const customer = await createCustomer();

        const res = await profile(customer);

        expect(res.status).toBe(200);
        expect(res.body.customer.effectivePermissions).toEqual([]);
    });

    it('o login devolve o perfil com as permissoes efetivas', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        await UserPermission.create({ userId: cashier.id, permission: Permission.REGISTER_PURCHASE, grantedBy: admin.id });

        const res = await request(app).post('/auth/login').send({ email: cashier.email, password: DEFAULT_PASSWORD });

        expect(res.status).toBe(200);
        expect(res.body.customer.effectivePermissions).toEqual([...CASHIER_PERMISSIONS, 'REGISTER_PURCHASE'].sort());
    });

    it('a alteracao do perfil devolve as permissoes efetivas', async () => {
        const cashier = await createCashier();

        const res = await request(app)
            .put('/auth/profile')
            .set({ Authorization: `Bearer ${tokenFor(cashier)}` })
            .send({ name: 'Operador Novo' });

        expect(res.status).toBe(200);
        expect(res.body.customer.name).toBe('Operador Novo');
        expect(res.body.customer.effectivePermissions).toEqual(CASHIER_PERMISSIONS);
    });
});
