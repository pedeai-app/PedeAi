import request from 'supertest';
import app from '../../src/app';
import deliveryService from '../../src/services/deliveryService';
import { ApiToken } from '../../src/models/ApiToken';
import { AuditLog } from '../../src/models/AuditLog';
import { Category } from '../../src/models/Category';
import { Customer } from '../../src/models/Customer';
import { AuditAction } from '../../src/enum/AuditAction';
import { ApiTokenScope } from '../../src/enum/ApiTokenScope';
import { CustomerStatus } from '../../src/enum/CustomerStatus';
import { Role } from '../../src/enum/Role';
import { API_TOKEN_CREATION_LIMIT, apiTokenCreationLimiter } from '../../src/middlewares/rateLimiter';
import { API_TOKEN_MANAGEMENT_DENIED, API_TOKEN_REQUEST_LIMIT } from '../../src/middlewares/apiTokenScope';
import { MAX_ACTIVE_API_TOKENS } from '../../src/services/apiTokenService';
import { hashApiToken } from '../../src/utils/apiTokenFormat';
import { createAdmin, createCustomer, tokenFor } from './helpers/factories';

const INVALID = { message: 'Token inválido' };

describe('Tokens de API (com banco)', () => {
    let admin: Customer;

    const session = (who: Customer = admin) => ({ Authorization: `Bearer ${tokenFor(who)}` });
    const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

    const createToken = (body: object = { name: 'MCP Notebook' }, who: Customer = admin) =>
        request(app).post('/api-tokens').set(session(who)).send(body);

    // Cria pela rota e devolve o token puro.
    const issueToken = async (who: Customer = admin) => {
        const res = await createToken({ name: 'MCP' }, who);
        expect(res.status).toBe(201);
        return res.body as { id: number; token: string };
    };

    beforeEach(async () => {
        admin = await createAdmin();
        // Os ids recomecam a cada teste (RESTART IDENTITY): o limitador de criacao,
        // que conta por admin, carregaria a conta do teste anterior.
        for (const id of [1, 2, 3]) {
            await apiTokenCreationLimiter.resetKey(`admin:${id}`);
        }
    });

    afterEach(() => jest.restoreAllMocks());

    describe('criacao e lista', () => {
        it('devolve o token puro uma vez e guarda so o hash', async () => {
            const res = await createToken({ name: '  MCP Notebook  ', expiresInDays: 30 });

            expect(res.status).toBe(201);
            expect(res.headers['cache-control']).toBe('no-store');
            expect(res.body.token).toMatch(/^pedeai_[A-Za-z0-9_-]{43}$/);
            expect(res.body).toMatchObject({
                name: 'MCP Notebook',
                prefix: res.body.token.slice(0, 13),
                scope: 'READ_ONLY',
                revokedAt: null,
                lastUsedAt: null,
                active: true,
            });
            expect(res.body.tokenHash).toBeUndefined();
            const days = (new Date(res.body.expiresAt).getTime() - Date.now()) / 86_400_000;
            expect(days).toBeGreaterThan(29.9);
            expect(days).toBeLessThanOrEqual(30);

            const row = await ApiToken.unscoped().findByPk(res.body.id);
            expect(row!.tokenHash).toBe(hashApiToken(res.body.token));
            expect(JSON.stringify(row!.get())).not.toContain(res.body.token);

            const list = await request(app).get('/api-tokens').set(session());
            expect(list.status).toBe(200);
            expect(list.body.pagination.total).toBe(1);
            expect(list.body.data[0]).toMatchObject({ id: res.body.id, prefix: res.body.prefix });
            expect(list.body.data[0].token).toBeUndefined();
            expect(list.body.data[0].tokenHash).toBeUndefined();
            expect(JSON.stringify(list.body)).not.toContain(res.body.token);
            expect(JSON.stringify(list.body)).not.toContain(row!.tokenHash);
        });

        it('lista so os tokens do proprio admin', async () => {
            const other = await createAdmin();
            await issueToken(other);
            const mine = await issueToken();

            const list = await request(app).get('/api-tokens').set(session());

            expect(list.body.data.map((t: { id: number }) => t.id)).toEqual([mine.id]);
        });

        it('nao deixa o corpo escolher dono, escopo nem hash', async () => {
            const other = await createAdmin();

            const res = await createToken({
                name: 'MCP', userId: other.id, scope: 'OPERATIONS_WRITE', tokenHash: 'x'.repeat(64), id: 999,
            });

            expect(res.status).toBe(201);
            expect(res.body.scope).toBe('READ_ONLY');
            expect(res.body.id).not.toBe(999);
            const row = await ApiToken.unscoped().findByPk(res.body.id);
            expect(row!.userId).toBe(admin.id);
            expect(row!.tokenHash).toBe(hashApiToken(res.body.token));
        });

        it('valida nome e validade', async () => {
            expect((await createToken({})).status).toBe(422);
            expect((await createToken({ name: ['a', 'b'] })).status).toBe(422);
            expect((await createToken({ name: '   ' })).status).toBe(422);
            expect((await createToken({ name: 'a'.repeat(61) })).status).toBe(422);
            expect((await createToken({ name: 'MCP', expiresInDays: 0 })).status).toBe(422);
            expect((await createToken({ name: 'MCP', expiresInDays: 366 })).status).toBe(422);
            expect((await createToken({ name: 'MCP', expiresInDays: [1] })).status).toBe(422);
        });

        it('so ADMIN gerencia tokens', async () => {
            const customer = await createCustomer();

            expect((await request(app).get('/api-tokens').set(session(customer))).status).toBe(403);
            expect((await createToken({ name: 'MCP' }, customer)).status).toBe(403);
            expect((await request(app).get('/api-tokens')).status).toBe(401);
        });
    });

    describe('limite de ativos', () => {
        it(`aceita ate ${MAX_ACTIVE_API_TOKENS} ativos; revogado ou expirado libera vaga`, async () => {
            const created = [];
            for (let i = 0; i < MAX_ACTIVE_API_TOKENS; i += 1) {
                created.push(await issueToken());
            }

            const over = await createToken();
            expect(over.status).toBe(400);
            expect(over.body.message).toMatch(/até 10 tokens ativos/);

            await request(app).delete(`/api-tokens/${created[0].id}`).set(session());
            expect((await createToken()).status).toBe(201);

            await ApiToken.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: created[1].id } });
            expect((await createToken()).status).toBe(201);
            expect((await createToken()).status).toBe(400);
        });

        it('criacoes simultaneas respeitam o limite', async () => {
            const results = await Promise.all(
                Array.from({ length: MAX_ACTIVE_API_TOKENS + 3 }, () => createToken()),
            );

            expect(results.filter((r) => r.status === 201)).toHaveLength(MAX_ACTIVE_API_TOKENS);
            expect(results.filter((r) => r.status === 400)).toHaveLength(3);
            expect(await ApiToken.count({ where: { userId: admin.id } })).toBe(MAX_ACTIVE_API_TOKENS);
        });
    });

    describe('revogacao', () => {
        it('grava revokedAt em vez de apagar e o token para de valer', async () => {
            const { id, token } = await issueToken();
            expect((await request(app).get('/customers').set(bearer(token))).status).toBe(200);

            const res = await request(app).delete(`/api-tokens/${id}`).set(session());

            expect(res.status).toBe(204);
            const row = await ApiToken.findByPk(id);
            expect(row!.revokedAt).not.toBeNull();
            const denied = await request(app).get('/customers').set(bearer(token));
            expect(denied.status).toBe(401);
            expect(denied.body).toEqual(INVALID);

            const list = await request(app).get('/api-tokens').set(session());
            expect(list.body.data[0]).toMatchObject({ id, active: false });
        });

        it('token de outro admin responde 404 e continua valendo', async () => {
            const other = await createAdmin();
            const { id, token } = await issueToken(other);

            const res = await request(app).delete(`/api-tokens/${id}`).set(session());

            expect(res.status).toBe(404);
            expect((await ApiToken.findByPk(id))!.revokedAt).toBeNull();
            expect((await request(app).get('/customers').set(bearer(token))).status).toBe(200);
        });

        it('responde 404 para id inexistente e 422 para id invalido', async () => {
            expect((await request(app).delete('/api-tokens/999').set(session())).status).toBe(404);
            expect((await request(app).delete('/api-tokens/abc').set(session())).status).toBe(422);
            expect((await request(app).delete('/api-tokens/99999999999').set(session())).status).toBe(422);
        });
    });

    describe('auditoria', () => {
        it('grava criacao e revogacao sem o token nem o hash', async () => {
            const { id, token } = await issueToken();
            await request(app).delete(`/api-tokens/${id}`).set(session());
            // Revogar de novo nao muda nada nem grava outro registro.
            expect((await request(app).delete(`/api-tokens/${id}`).set(session())).status).toBe(204);

            const logs = await AuditLog.findAll({ order: [['createdAt', 'ASC']] });
            expect(logs.map((log) => log.action)).toEqual([
                AuditAction.API_TOKEN_CREATED,
                AuditAction.API_TOKEN_REVOKED,
            ]);
            for (const log of logs) {
                expect(log.userId).toBe(admin.id);
                expect(log.createdBy).toBe(admin.id);
                expect(log.origin).toBe('API');
                expect(log.details).toMatchObject({ tokenId: id });
                const details = JSON.stringify(log.details);
                expect(details).not.toContain(token);
                expect(details).not.toContain(hashApiToken(token));
            }
        });

        it('criacao recusada nao deixa log', async () => {
            await createToken({ name: '' });

            expect(await AuditLog.count()).toBe(0);
            expect(await ApiToken.count()).toBe(0);
        });
    });

    describe('autenticacao com o token', () => {
        it('le rota GET de ADMIN e preenche ultimoUsoEm', async () => {
            const { id, token } = await issueToken();

            const res = await request(app).get('/customers').set(bearer(token));
            const orders = await request(app).get('/orders').set(bearer(token));

            expect(res.status).toBe(200);
            expect(orders.status).toBe(200);
            expect((await ApiToken.findByPk(id))!.lastUsedAt).not.toBeNull();
        });

        it('grava ultimoUsoEm no maximo uma vez por minuto', async () => {
            const { id, token } = await issueToken();
            const recent = new Date(Date.now() - 30_000);
            await ApiToken.update({ lastUsedAt: recent }, { where: { id } });

            await request(app).get('/customers').set(bearer(token));
            expect((await ApiToken.findByPk(id))!.lastUsedAt!.getTime()).toBe(recent.getTime());

            const old = new Date(Date.now() - 120_000);
            await ApiToken.update({ lastUsedAt: old }, { where: { id } });
            const before = (await ApiToken.findByPk(id))!.updatedAt;

            await request(app).get('/customers').set(bearer(token));
            const row = await ApiToken.findByPk(id);
            expect(row!.lastUsedAt!.getTime()).toBeGreaterThan(old.getTime());
            // Uso nao e alteracao da configuracao do token.
            expect(row!.updatedAt.getTime()).toBe(before.getTime());
        });

        it('nao faz escrita: 403 e nada gravado', async () => {
            const { token } = await issueToken();

            const create = await request(app).post('/categories').set(bearer(token)).send({ name: 'Cervejas' });
            const config = await request(app).put('/delivery/config').set(bearer(token)).send({});
            const profile = await request(app).put('/auth/profile').set(bearer(token)).send({ name: 'Outro nome' });
            const remove = await request(app).delete(`/customers/${admin.id}`).set(bearer(token));

            for (const res of [create, config, profile, remove]) {
                expect(res.status).toBe(403);
            }
            expect(await Category.count()).toBe(0);
            expect((await Customer.findByPk(admin.id))!.status).toBe(CustomerStatus.ACTIVE);
        });

        it('pode cotar o frete (POST da allowlist, com optionalAuth)', async () => {
            const { token } = await issueToken();
            const quote = jest.spyOn(deliveryService, 'quote').mockResolvedValue({ eligible: true } as never);

            const res = await request(app)
                .post('/delivery/quote')
                .set(bearer(token))
                .send({ subtotal: 50, coords: { latitude: -25.45, longitude: -49.3 } });

            expect(res.status).toBe(200);
            expect(quote).toHaveBeenCalled();
        });

        it('optionalAuth: token valido ve a visao do ADMIN; invalido responde 401', async () => {
            const { token } = await issueToken();
            const saved = await request(app).put('/delivery/config').set(session()).send({
                originAddress: 'Rua da Loja, 1', originLatitude: -25.4284, originLongitude: -49.2733,
                baseFee: 5, baseRadiusKm: 1, feePerKm: 2, roundingStep: 0.5, minOrderAmount: 30,
            });
            expect(saved.status).toBe(200);

            const open = await request(app).get('/delivery/config');
            const full = await request(app).get('/delivery/config').set(bearer(token));

            // A publica so traz as regras que o carrinho usa; a do ADMIN traz origem e valores.
            expect(open.body.config).toEqual({ active: true, minOrderAmount: 30, freeDeliveryAbove: null, maxRadiusKm: null });
            expect(full.status).toBe(200);
            expect(full.body.config).toMatchObject({
                originAddress: 'Rua da Loja, 1', originLatitude: -25.4284, baseFee: 5, feePerKm: 2,
            });

            const invalid = await request(app).get('/delivery/config').set(bearer(`pedeai_${'b'.repeat(43)}`));
            expect(invalid.status).toBe(401);
            expect(invalid.body).toEqual(INVALID);
        });

        it('nao gerencia tokens, nem para ler', async () => {
            const { id, token } = await issueToken();

            const list = await request(app).get('/api-tokens').set(bearer(token));
            expect(list.status).toBe(403);
            expect(list.body).toEqual({ message: API_TOKEN_MANAGEMENT_DENIED });
            expect((await request(app).post('/api-tokens').set(bearer(token)).send({ name: 'outro' })).status).toBe(403);
            expect((await request(app).delete(`/api-tokens/${id}`).set(bearer(token))).status).toBe(403);
            expect(await ApiToken.count()).toBe(1);
            expect((await ApiToken.findByPk(id))!.revokedAt).toBeNull();
        });

        it('nao vale nas rotas de senha temporaria', async () => {
            const { token } = await issueToken();

            const res = await request(app).get('/auth/profile').set(bearer(token));

            expect(res.status).toBe(401);
            expect(res.body).toEqual(INVALID);
        });

        it('token inexistente responde 401 com a mesma mensagem', async () => {
            const res = await request(app).get('/customers').set(bearer(`pedeai_${'c'.repeat(43)}`));

            expect(res.status).toBe(401);
            expect(res.body).toEqual(INVALID);
        });

        it('token expirado responde 401', async () => {
            const { id, token } = await issueToken();
            await ApiToken.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id } });

            const res = await request(app).get('/customers').set(bearer(token));

            expect(res.status).toBe(401);
            expect(res.body).toEqual(INVALID);
        });

        it.each([
            ['dono inativo', { status: CustomerStatus.INACTIVE }],
            ['dono rebaixado de ADMIN', { role: Role.CUSTOMER }],
            ['dono com senha temporaria', { temporaryPassword: true }],
        ])('%s: 401 com a mesma mensagem', async (_case, change) => {
            const { token } = await issueToken();
            await Customer.update(change, { where: { id: admin.id } });

            const res = await request(app).get('/customers').set(bearer(token));

            expect(res.status).toBe(401);
            expect(res.body).toEqual(INVALID);
        });

        it('token de escopo que o servidor ainda nao impoe nao autentica', async () => {
            const { id, token } = await issueToken();
            await ApiToken.update({ scope: ApiTokenScope.OPERATIONS_WRITE }, { where: { id } });

            const res = await request(app).get('/customers').set(bearer(token));

            expect(res.status).toBe(401);
            expect(res.body).toEqual(INVALID);
        });
    });

    describe('limitadores', () => {
        it(`a criacao para no ${API_TOKEN_CREATION_LIMIT + 1}o pedido do mesmo admin, sem afetar outro`, async () => {
            const other = await createAdmin();

            // Corpo invalido tambem conta: o limitador vem antes da validacao.
            for (let i = 0; i < API_TOKEN_CREATION_LIMIT; i += 1) {
                expect((await createToken({})).status).toBe(422);
            }

            const blocked = await createToken();
            expect(blocked.status).toBe(429);
            expect(blocked.body.message).toMatch(/Muitos tokens criados/);
            expect(await ApiToken.count()).toBe(0);

            expect((await createToken({ name: 'MCP' }, other)).status).toBe(201);
        });

        // Rota inexistente: o limitador e o escopo rodam antes do 404, sem banco. IP
        // proprio para o limite geral por IP nao entrar na conta.
        const hit = (authorization: string) =>
            request(app).get('/rota-inexistente')
                .set('CF-Connecting-IP', '203.0.113.64')
                .set('Authorization', authorization);

        it(`o mesmo token para no ${API_TOKEN_REQUEST_LIMIT + 1}o pedido; outro token e JWT seguem`, async () => {
            const first = `Bearer pedeai_${'d'.repeat(43)}`;
            const second = `Bearer pedeai_${'e'.repeat(43)}`;
            const jwtHeader = `Bearer ${tokenFor(admin)}`;

            for (let i = 0; i < API_TOKEN_REQUEST_LIMIT; i += 1) {
                expect((await hit(first)).status).toBe(404);
            }

            const blocked = await hit(first);
            expect(blocked.status).toBe(429);
            expect(blocked.body.message).toMatch(/com este token/);

            const other = await hit(second);
            expect(other.status).toBe(404);
            expect(other.headers['ratelimit-limit']).toBe(String(API_TOKEN_REQUEST_LIMIT));
            expect(other.headers['ratelimit-remaining']).toBe(String(API_TOKEN_REQUEST_LIMIT - 1));

            // JWT fica so no limite geral por IP: nao divide balde com token nenhum.
            const session = await hit(jwtHeader);
            expect(session.status).toBe(404);
            expect(session.headers['ratelimit-limit']).not.toBe(String(API_TOKEN_REQUEST_LIMIT));
            // Sao ~300 requisicoes em sequencia: os 5 s padrao do Jest nao bastam numa
            // maquina carregada.
        }, 60_000);
    });
});
