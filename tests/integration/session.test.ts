import request from 'supertest';
import app from '../../src/app';
import authService from '../../src/services/authService';
import { AuditLog } from '../../src/models/AuditLog';
import { CustomerStatus } from '../../src/enum/CustomerStatus';
import { Role } from '../../src/enum/Role';
import { DEFAULT_PASSWORD, createAdmin, createCustomer, tokenFor } from './helpers/factories';

describe('Sessao e perfil (com banco)', () => {

    const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
    const profile = (token: string) => request(app).get('/auth/profile').set(auth(token));

    it('encerra a sessao de quem foi desativado', async () => {
        const customer = await createCustomer();
        const token = tokenFor(customer);
        await customer.update({ status: CustomerStatus.INACTIVE });

        expect((await profile(token)).status).toBe(401);
    });

    it('tira o acesso de admin assim que o papel muda', async () => {
        const admin = await createAdmin();
        const token = tokenFor(admin);
        await admin.update({ role: Role.CUSTOMER });

        const res = await request(app).get('/customers').set(auth(token));

        expect(res.status).toBe(403);
    });

    it('derruba o token antigo quando o lojista redefine a senha', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        const token = tokenFor(customer);

        await request(app).post(`/customers/${customer.id}/reset-password`).set(auth(tokenFor(admin)));

        expect((await profile(token)).status).toBe(401);
    });

    it('ao trocar a senha, invalida o token antigo e devolve um novo que vale', async () => {
        const customer = await createCustomer();
        const token = tokenFor(customer);

        const res = await request(app).post('/auth/change-password').set(auth(token))
            .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'outrasenha1' });

        expect(res.status).toBe(200);
        expect((await profile(token)).status).toBe(401);
        expect((await profile(res.body.token)).status).toBe(200);
    });

    it('aceita o token emitido no login depois de uma troca de senha', async () => {
        const customer = await createCustomer({ passwordChangedAt: new Date() });

        const login = await request(app).post('/auth/login')
            .send({ email: customer.email, password: DEFAULT_PASSWORD });

        expect(login.body.customer.address).toBe(customer.address);
        expect((await profile(login.body.token)).status).toBe(200);
    });

    it('com senha temporaria, so deixa ver o perfil e trocar a senha', async () => {
        const customer = await createCustomer({ temporaryPassword: true });
        const token = tokenFor(customer);

        expect((await profile(token)).status).toBe(200);
        expect((await request(app).get('/cart').set(auth(token))).status).toBe(403);
        expect((await request(app).post('/orders/checkout').set(auth(token)).send({})).status).toBe(403);
        expect((await request(app).put('/auth/profile').set(auth(token)).send({ name: 'Outro Nome' })).status).toBe(403);
    });

    it('libera as rotas depois de trocar a senha temporaria', async () => {
        const customer = await createCustomer({ temporaryPassword: true });

        const res = await request(app).post('/auth/change-password').set(auth(tokenFor(customer)))
            .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'outrasenha1' });
        const cart = await request(app).post('/orders/checkout').set(auth(res.body.token)).send({});

        expect(res.status).toBe(200);
        // 400 e o carrinho vazio: a barreira da senha ficou para tras.
        expect(cart.status).toBe(400);
    });

    it('aceita um PUT de perfil sem corpo sem alterar nada', async () => {
        const customer = await createCustomer();

        const res = await request(app).put('/auth/profile').set(auth(tokenFor(customer)));

        expect(res.status).toBe(200);
        expect(res.body.customer.name).toBe(customer.name);
    });

    it('edita so o proprio cadastro, sem aceitar papel, email ou id', async () => {
        const customer = await createCustomer();
        const outro = await createCustomer();
        const { email } = customer;

        const res = await request(app).put('/auth/profile').set(auth(tokenFor(customer)))
            .send({ id: outro.id, address: 'Rua Nova, 10', role: Role.ADMIN, email: 'x@teste.com' });

        expect(res.status).toBe(200);
        await customer.reload();
        await outro.reload();
        expect(customer.address).toBe('Rua Nova, 10');
        expect(customer.role).toBe(Role.CUSTOMER);
        expect(customer.email).toBe(email);
        expect(outro.address).not.toBe('Rua Nova, 10');
        expect(await AuditLog.count({ where: { userId: customer.id, action: 'PROFILE_UPDATED' } })).toBe(1);
    });

    it.each([{ name: '' }, { phone: '123' }, { address: '   ' }])('recusa %p no perfil', async (body) => {
        const customer = await createCustomer();

        const res = await request(app).put('/auth/profile').set(auth(tokenFor(customer))).send(body);

        expect(res.status).toBe(422);
    });

    it('devolve o cadastro no envelope customer, sem senha nem cpf', async () => {
        const customer = await createCustomer();

        const res = await profile(tokenFor(customer));

        expect(res.body).toEqual({
            customer: {
                id: customer.id,
                name: customer.name,
                email: customer.email,
                phone: customer.phone,
                address: customer.address,
                role: Role.CUSTOMER,
                temporaryPassword: false,
                effectivePermissions: [],
            },
        });
    });

    it('responde 500 sem detalhe interno quando o perfil falha por dentro', async () => {
        const customer = await createCustomer();
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        const failure = jest.spyOn(authService, 'updateProfile').mockRejectedValue(new Error('detalhe do banco'));

        const res = await request(app).put('/auth/profile').set(auth(tokenFor(customer))).send({ name: 'Outro Nome' });
        failure.mockRestore();
        log.mockRestore();

        expect(res.status).toBe(500);
        expect(JSON.stringify(res.body)).not.toContain('detalhe do banco');
    });

    it('nao deixa o admin desativar a propria conta', async () => {
        const admin = await createAdmin();

        const res = await request(app).delete(`/customers/${admin.id}`).set(auth(tokenFor(admin)));

        expect(res.status).toBe(403);
        await admin.reload();
        expect(admin.status).toBe(CustomerStatus.ACTIVE);
    });
});
