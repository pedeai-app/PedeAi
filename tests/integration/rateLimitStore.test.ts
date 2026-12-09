import express from 'express';
import rateLimit from 'express-rate-limit';
import request from 'supertest';
import app from '../../src/app';
import { RateLimitCounter } from '../../src/models/RateLimitCounter';
import rateLimitService from '../../src/services/rateLimitService';
import { PostgresRateLimitStore } from '../../src/middlewares/postgresRateLimitStore';
import { createCustomer, DEFAULT_PASSWORD } from './helpers/factories';

// Issue #47: na memoria, o contador do login zerava quando o container dormia ou
// era trocado no deploy. Agora fica em limites_requisicao e sobrevive a isso.
describe('Limites de requisicao no Postgres (com banco)', () => {

    const loginFrom = (ip: string, email = 'naoexiste@teste.com', password = 'senhaerrada') =>
        request(app)
            .post('/auth/login')
            .set('CF-Connecting-IP', ip)
            .send({ email, password });

    const counter = (key: string) => RateLimitCounter.findByPk(key);

    // Um app minimo com um limitador so, como o processo novo depois do deploy:
    // cada chamada cria limitador e store do zero; so a tabela continua a mesma.
    const buildApp = (prefix: string, limit = 3) => {
        const limited = express();
        limited.use(rateLimit({
            windowMs: 60_000,
            limit,
            store: new PostgresRateLimitStore(prefix),
            passOnStoreError: true,
            keyGenerator: () => 'visitante',
            standardHeaders: true,
            legacyHeaders: false,
        }));
        limited.get('/', (_req, res) => { res.send('ok'); });
        return limited;
    };

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('o login responde 429 depois do limite e o contador fica no banco', async () => {
        for (let i = 0; i < 5; i += 1) {
            expect((await loginFrom('203.0.113.10')).status).toBe(401);
        }

        const blocked = await loginFrom('203.0.113.10');
        expect(blocked.status).toBe(429);
        expect(blocked.body.message).toMatch(/Muitas tentativas de login/);

        // O 429 tambem e falha: conta, e nao e descontado.
        expect((await counter('login:203.0.113.10'))?.count).toBe(6);
    });

    it('o contador sobrevive a um reinicio do limitador', async () => {
        const before = buildApp('reinicio:');
        for (let i = 0; i < 3; i += 1) {
            expect((await request(before).get('/')).status).toBe(200);
        }

        // Limitador e store novos, tabela intacta: o processo que subiu continua a conta.
        const after = buildApp('reinicio:');
        expect((await request(after).get('/')).status).toBe(429);
    });

    it('a janela vencida recomeca a contagem do 1', async () => {
        for (let i = 0; i < 5; i += 1) {
            await loginFrom('203.0.113.20');
        }
        expect((await loginFrom('203.0.113.20')).status).toBe(429);

        await RateLimitCounter.update(
            { expiresAt: new Date(Date.now() - 1000) },
            { where: { key: 'login:203.0.113.20' } },
        );

        const res = await loginFrom('203.0.113.20');
        expect(res.status).toBe(401);
        expect(res.headers['ratelimit-remaining']).toBe('4');

        const renewed = await counter('login:203.0.113.20');
        expect(renewed?.count).toBe(1);
        expect(renewed!.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('prefixos diferentes nao dividem o contador do mesmo IP', async () => {
        for (let i = 0; i < 5; i += 1) {
            await loginFrom('203.0.113.30');
        }
        expect((await loginFrom('203.0.113.30')).status).toBe(429);

        // Mesmo IP no cadastro: balde proprio. Corpo vazio para no validator.
        const register = await request(app).post('/auth/register')
            .set('CF-Connecting-IP', '203.0.113.30').send({});
        expect(register.status).toBe(422);
        expect(register.headers['ratelimit-remaining']).toBe('4');

        const first = buildApp('primeiro:', 1);
        const second = buildApp('segundo:', 1);
        expect((await request(first).get('/')).status).toBe(200);
        expect((await request(second).get('/')).status).toBe(200);
        expect((await request(first).get('/')).status).toBe(429);
    });

    it('duas requisicoes simultaneas contam 2', async () => {
        const responses = await Promise.all([loginFrom('203.0.113.40'), loginFrom('203.0.113.40')]);
        expect(responses.map((res) => res.status)).toEqual([401, 401]);
        expect((await counter('login:203.0.113.40'))?.count).toBe(2);

        // No store direto, dez de uma vez: cada uma recebe uma contagem diferente.
        const store = new PostgresRateLimitStore('simultaneo:');
        store.init({ windowMs: 60_000 } as Parameters<PostgresRateLimitStore['init']>[0]);
        const hits = await Promise.all(Array.from({ length: 10 }, () => store.increment('visitante')));
        expect(hits.map((hit) => hit.totalHits).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        expect((await counter('simultaneo:visitante'))?.count).toBe(10);
    });

    it('login certo nao conta para o limite', async () => {
        await createCustomer({ email: 'certo@teste.com' });
        await loginFrom('203.0.113.50');
        await loginFrom('203.0.113.50');

        expect((await loginFrom('203.0.113.50', 'certo@teste.com', DEFAULT_PASSWORD)).status).toBe(200);

        // O desconto roda depois da resposta, sem a biblioteca esperar.
        let count: number | undefined;
        for (let i = 0; i < 50 && count !== 2; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            count = (await counter('login:203.0.113.50'))?.count;
        }
        expect(count).toBe(2);
    });

    it('banco fora deixa o login passar e registra em log', async () => {
        jest.spyOn(rateLimitService, 'increment').mockRejectedValue(new Error('banco fora'));
        const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        const res = await loginFrom('203.0.113.60');

        expect(res.status).toBe(401);
        // O logger padrao da biblioteca escreve a mensagem antes do erro.
        expect(log).toHaveBeenCalledWith(
            expect.stringMatching(/allowing request without rate-limiting/),
            expect.objectContaining({ message: 'banco fora' }),
        );
    });

    it('falha no desconto nao rejeita: a biblioteca nao trata o erro', async () => {
        jest.spyOn(rateLimitService, 'decrement').mockRejectedValue(new Error('banco fora'));
        const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        await expect(new PostgresRateLimitStore('desconto:').decrement('visitante')).resolves.toBeUndefined();
        expect(log).toHaveBeenCalled();
    });

    it('a limpeza apaga as linhas vencidas de quem nao voltou', async () => {
        await RateLimitCounter.create({ key: 'login:198.51.100.1', count: 5, expiresAt: new Date(Date.now() - 1000) });
        await RateLimitCounter.create({ key: 'login:198.51.100.2', count: 2, expiresAt: new Date(Date.now() + 60_000) });

        // Probabilidade 1: limpa em toda contagem.
        const store = new PostgresRateLimitStore('limpeza:', 1);
        store.init({ windowMs: 60_000 } as Parameters<PostgresRateLimitStore['init']>[0]);
        await store.increment('visitante');

        expect(await counter('login:198.51.100.1')).toBeNull();
        expect((await counter('login:198.51.100.2'))?.count).toBe(2);
        expect((await counter('limpeza:visitante'))?.count).toBe(1);
    });

    it('falha na limpeza so vai para o log: a contagem ja feita vale', async () => {
        jest.spyOn(rateLimitService, 'deleteExpired').mockRejectedValue(new Error('banco fora'));
        const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        const store = new PostgresRateLimitStore('limpeza_falha:', 1);
        store.init({ windowMs: 60_000 } as Parameters<PostgresRateLimitStore['init']>[0]);
        const hits = await store.increment('visitante');

        expect(hits.totalHits).toBe(1);
        expect((await counter('limpeza_falha:visitante'))?.count).toBe(1);
        expect(log).toHaveBeenCalledWith(
            'Falha ao limpar limites de requisicao vencidos:',
            expect.objectContaining({ message: 'banco fora' }),
        );
    });

    it('resetKey e resetAll apagam so o proprio prefixo, sem curinga no "_"', async () => {
        const store = new PostgresRateLimitStore('reset_x:');
        store.init({ windowMs: 60_000 } as Parameters<PostgresRateLimitStore['init']>[0]);
        await store.increment('a');
        await store.increment('b');
        await RateLimitCounter.create({ key: 'resetYx:a', count: 1, expiresAt: new Date(Date.now() + 60_000) });

        await store.resetKey('a');
        expect(await store.get('a')).toBeUndefined();
        expect((await store.get('b'))?.totalHits).toBe(1);

        await store.resetAll();
        expect(await store.get('b')).toBeUndefined();
        expect(await counter('resetYx:a')).not.toBeNull();
    });
});
