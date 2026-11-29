import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../src/app';

// A sessao e conferida no banco; aqui ela espelha o que o token diz.
jest.mock('../src/services/sessionService', () => ({
    __esModule: true,
    default: { load: async (payload: object) => ({ ...payload, temporaryPassword: false }) },
}));

const sign = (payload: object) =>
    jwt.sign(payload, process.env.JWT_SECRET as string);

// Estes testes exercitam apenas a camada de middleware (validação, autenticação,
// autorização, 404 e parsing), que responde antes de qualquer acesso ao banco.
describe('Middlewares de segurança e validação (sem banco)', () => {

    describe('Ping', () => {
        it('responde sem banco e sem consumir o rate limit', async () => {
            const res = await request(app).get('/ping');
            expect(res.status).toBe(200);
            expect(res.text).toBe('ok');
            expect(res.headers['ratelimit-remaining']).toBeUndefined();
        });
    });

    describe('Foto do produto', () => {
        it('retorna 401 sem token, antes de ler o corpo', async () => {
            const res = await request(app).put('/products/1/image').attach('grande', Buffer.from('x'), 'x.jpg');
            expect(res.status).toBe(401);
        });

        it('retorna 422 para id que nao e numero', async () => {
            const res = await request(app)
                .delete('/products/abc/image')
                .set('Authorization', `Bearer ${sign({ id: 1, role: 'ADMIN' })}`);
            expect(res.status).toBe(422);
        });
    });

    describe('Rota inexistente', () => {
        it('retorna 404 JSON', async () => {
            const res = await request(app).get('/rota-que-nao-existe');
            expect(res.status).toBe(404);
            expect(res.body).toEqual({ message: 'Rota não encontrada.' });
        });
    });

    describe('JSON malformado', () => {
        it('retorna 400 para corpo JSON inválido', async () => {
            const res = await request(app)
                .post('/auth/login')
                .set('Content-Type', 'application/json')
                .send('{ invalido ');
            expect(res.status).toBe(400);
            expect(res.body.message).toMatch(/JSON inválido/);
        });
    });

    describe('Autenticação (authMiddleware)', () => {
        it('retorna 401 sem token em rota protegida', async () => {
            const res = await request(app).get('/cart');
            expect(res.status).toBe(401);
        });

        it('retorna 401 com token inválido', async () => {
            const res = await request(app)
                .get('/cart')
                .set('Authorization', 'Bearer token.invalido.aqui');
            expect(res.status).toBe(401);
        });
    });

    describe('Autorização (roleMiddleware)', () => {
        it('retorna 403 quando CLIENTE acessa rota ADMIN', async () => {
            const token = sign({ id: 1, role: 'CUSTOMER' });
            const res = await request(app)
                .get('/customers')
                .set('Authorization', `Bearer ${token}`);
            expect(res.status).toBe(403);
        });
    });

    describe('Validação (express-validator)', () => {
        it('retorna 422 no register com corpo vazio', async () => {
            const res = await request(app).post('/auth/register').send({});
            expect(res.status).toBe(422);
            expect(Array.isArray(res.body.errors)).toBe(true);
        });

        it('retorna 422 no login sem senha', async () => {
            const res = await request(app)
                .post('/auth/login')
                .send({ email: 'a@b.com' });
            expect(res.status).toBe(422);
        });

        it('retorna 422 ao adicionar no carrinho com quantidade inválida', async () => {
            const token = sign({ id: 1, role: 'CUSTOMER' });
            const res = await request(app)
                .post('/cart/add')
                .set('Authorization', `Bearer ${token}`)
                .send({ productId: 1, quantity: 0 });
            expect(res.status).toBe(422);
        });

        it('retorna 422 ao filtrar pedidos por status invalido', async () => {
            const token = sign({ id: 1, role: 'ADMIN' });
            const res = await request(app)
                .get('/orders?status=INVALIDO')
                .set('Authorization', `Bearer ${token}`);
            expect(res.status).toBe(422);
        });

        // O CPF saiu dos obrigatorios do cadastro, mas o formato continua valendo
        // quando ele vem preenchido.
        it('retorna 422 no register com cpf de formato invalido', async () => {
            const res = await request(app).post('/auth/register').send({
                name: 'Fulano de Teste',
                cpf: '123',
                phone: '11999998888',
                address: 'Rua A',
                email: 'fulano@teste.com',
                password: 'senha123',
            });
            expect(res.status).toBe(422);
        });

        it('retorna 422 ao finalizar pedido com cpfNota invalido', async () => {
            const token = sign({ id: 1, role: 'CUSTOMER' });
            const res = await request(app)
                .post('/orders/checkout')
                .set('Authorization', `Bearer ${token}`)
                .send({ invoiceCpf: '123' });
            expect(res.status).toBe(422);
        });

        it('retorna 422 no PUT de cliente com cpf invalido', async () => {
            const token = sign({ id: 1, role: 'ADMIN' });
            const res = await request(app)
                .put('/customers/1')
                .set('Authorization', `Bearer ${token}`)
                .send({ cpf: '123' });
            expect(res.status).toBe(422);
        });
    });

    describe('Troca de senha', () => {
        it('retorna 401 sem token', async () => {
            const res = await request(app)
                .post('/auth/change-password')
                .send({ currentPassword: 'antiga123', newPassword: 'nova123' });
            expect(res.status).toBe(401);
        });

        it('retorna 422 quando a nova senha e curta demais', async () => {
            const token = sign({ id: 1, role: 'CUSTOMER' });
            const res = await request(app)
                .post('/auth/change-password')
                .set('Authorization', `Bearer ${token}`)
                .send({ currentPassword: 'antiga123', newPassword: '123' });
            expect(res.status).toBe(422);
        });
    });

    describe('Reset de senha pelo lojista', () => {
        it('retorna 403 quando CLIENTE tenta resetar a senha de alguem', async () => {
            const token = sign({ id: 1, role: 'CUSTOMER' });
            const res = await request(app)
                .post('/customers/1/reset-password')
                .set('Authorization', `Bearer ${token}`);
            expect(res.status).toBe(403);
        });

        it('retorna 422 com id invalido', async () => {
            const token = sign({ id: 1, role: 'ADMIN' });
            const res = await request(app)
                .post('/customers/abc/reset-password')
                .set('Authorization', `Bearer ${token}`);
            expect(res.status).toBe(422);
        });
    });

    describe('Clientes', () => {
        // A criacao de cliente e feita por /auth/register, que trata email e hash
        // de senha. O POST /clientes existia quebrado e foi removido.
        it('nao expoe POST /clientes', async () => {
            const token = sign({ id: 1, role: 'ADMIN' });
            const res = await request(app)
                .post('/customers')
                .set('Authorization', `Bearer ${token}`)
                .send({ name: 'Fulano', cpf: '12345678901', phone: '11999998888', address: 'Rua A' });
            expect(res.status).toBe(404);
        });
    });

    // Fica por ultimo de proposito: o limitador conta por IP e a suite inteira
    // compartilha o mesmo, entao estourar o limite aqui nao afeta os testes acima.
    describe('Rate limit do cadastro', () => {
        it('responde 429 depois de repetidas chamadas ao register', async () => {
            // Corpo vazio: para no validator, sem tocar o banco, mas ja conta
            // para o limitador, que roda antes dele.
            let ultimoStatus = 0;
            for (let i = 0; i < 12 && ultimoStatus !== 429; i++) {
                const res = await request(app).post('/auth/register').send({});
                ultimoStatus = res.status;
            }
            expect(ultimoStatus).toBe(429);
        });
    });
});
