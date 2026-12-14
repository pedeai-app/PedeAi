import request from 'supertest';
import webpush from 'web-push';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { PushSubscription } from '../../src/models/PushSubscription';
import { UserPermission } from '../../src/models/UserPermission';
import { CustomerStatus } from '../../src/enum/CustomerStatus';
import { OrderStatus } from '../../src/enum/OrderStatus';
import { DeliveryType } from '../../src/enum/DeliveryType';
import { Permission } from '../../src/enum/Permission';
import pushService, { MAX_SUBSCRIPTIONS_PER_CUSTOMER, PushSender } from '../../src/services/pushService';
import {
    createAdmin,
    createCartWith,
    createCashier,
    createCustomer,
    createOrder,
    createProduct,
    tokenFor,
} from './helpers/factories';

const auth = (who: Customer) => ({ Authorization: `Bearer ${tokenFor(who)}` });

// Formato do PushSubscription.toJSON() do navegador.
const P256DH = 'B' + 'A'.repeat(86);
const AUTH = 'a'.repeat(22);
const endpointFor = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
const subscriptionBody = (name: string) => ({ endpoint: endpointFor(name), keys: { p256dh: P256DH, auth: AUTH } });

const subscribe = (who: Customer, name: string) =>
    request(app).post('/push/subscriptions').set(auth(who)).set('User-Agent', 'Teste/1.0').send(subscriptionBody(name));

const VAPID_VARS = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as const;
const vapid = webpush.generateVAPIDKeys();

let sent: jest.Mock;
const sender: PushSender = (subscription, payload, options) => sent(subscription, payload, options);

// O que chegou em cada endpoint, ja decodificado.
const delivered = () =>
    sent.mock.calls.map(([subscription, payload]) => ({
        endpoint: subscription.endpoint as string,
        ...(JSON.parse(payload as string) as { title: string; body: string; url: string; tag: string }),
    }));

beforeEach(() => {
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:teste@exemplo.com.br';
    sent = jest.fn().mockResolvedValue({ statusCode: 201 });
    pushService.setSender(sender);
});

afterEach(async () => {
    await pushService.idle();
    for (const name of VAPID_VARS) delete process.env[name];
});

describe('Assinatura de push', () => {

    it('entrega a chave publica so para quem esta logado', async () => {
        const customer = await createCustomer();

        expect((await request(app).get('/push/public-key')).status).toBe(401);
        const res = await request(app).get('/push/public-key').set(auth(customer));

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ publicKey: vapid.publicKey });
    });

    it('sem as chaves VAPID responde 503 e nao grava nada', async () => {
        for (const name of VAPID_VARS) delete process.env[name];
        const customer = await createCustomer();

        expect((await request(app).get('/push/public-key').set(auth(customer))).status).toBe(503);
        const res = await subscribe(customer, 'sem-chave');

        expect(res.status).toBe(503);
        expect(res.body.message).toBe('Os avisos não estão configurados neste servidor.');
        expect(await PushSubscription.count()).toBe(0);
    });

    it('registra o dispositivo do usuario logado, com o navegador', async () => {
        const customer = await createCustomer();

        const res = await subscribe(customer, 'celular');

        expect(res.status).toBe(201);
        expect(res.body.endpoint).toBe(endpointFor('celular'));
        const saved = await PushSubscription.findOne({ where: { endpoint: endpointFor('celular') } });
        expect(saved).toMatchObject({ customerId: customer.id, p256dh: P256DH, auth: AUTH, userAgent: 'Teste/1.0' });
    });

    it('o mesmo navegador assinando de novo troca o dono, sem duplicar', async () => {
        const first = await createCustomer({ email: 'primeiro@teste.com' });
        const second = await createCustomer({ email: 'segundo@teste.com' });

        await subscribe(first, 'compartilhado');
        const res = await subscribe(second, 'compartilhado');

        expect(res.status).toBe(201);
        const all = await PushSubscription.findAll();
        expect(all).toHaveLength(1);
        expect(all[0].customerId).toBe(second.id);
    });

    it(`guarda ate ${MAX_SUBSCRIPTIONS_PER_CUSTOMER} dispositivos por usuario; o mais antigo sai`, async () => {
        const customer = await createCustomer();

        for (let n = 0; n <= MAX_SUBSCRIPTIONS_PER_CUSTOMER; n++) {
            expect((await subscribe(customer, `aparelho-${n}`)).status).toBe(201);
        }

        const endpoints = (await PushSubscription.findAll()).map((s) => s.endpoint);
        expect(endpoints).toHaveLength(MAX_SUBSCRIPTIONS_PER_CUSTOMER);
        expect(endpoints).not.toContain(endpointFor('aparelho-0'));
        expect(endpoints).toContain(endpointFor(`aparelho-${MAX_SUBSCRIPTIONS_PER_CUSTOMER}`));
    });

    it.each([
        ['http, nao https', 'http://fcm.googleapis.com/fcm/send/x'],
        ['servico desconhecido', 'https://exemplo.com/push/x'],
        ['rede interna', 'https://169.254.169.254/latest/meta-data'],
        ['dominio parecido', 'https://fcm.googleapis.com.exemplo.com/x'],
        ['porta trocada', 'https://fcm.googleapis.com:8443/x'],
        ['nao e endereco', 'nao-e-url'],
        // new URL() descarta \t e \n e veria host da Apple/Windows; o url.parse()
        // do web-push corta o host no caractere e mandaria o POST para o outro lado.
        ['tab no host (127.0.0.1 para o web-push)', 'https://127.0.0.1\t.push.apple.com/x'],
        ['quebra de linha no host', 'https://atacante.com\n.notify.windows.com/x'],
        ['espaco nas pontas', ' https://fcm.googleapis.com/fcm/send/x'],
        ['usuario e senha na URL', 'https://user:senha@fcm.googleapis.com/fcm/send/x'],
        // Aceitos no host pelo new URL(), mas o url.parse() corta o host neles.
        ['ponto e virgula no host', 'https://127.0.0.1;.push.apple.com/x'],
        ['aspas no host', "https://169.254.169.254'.notify.windows.com/x"],
        ['chave no host', 'https://atacante.com{.push.apple.com/x'],
    ])('recusa endpoint de %s (a API faria POST nele)', async (_case, endpoint) => {
        const customer = await createCustomer();

        const res = await request(app).post('/push/subscriptions').set(auth(customer))
            .send({ endpoint, keys: { p256dh: P256DH, auth: AUTH } });

        expect(res.status).toBe(422);
        expect(res.body.errors).toContainEqual({ campo: 'endpoint', mensagem: 'Serviço de notificação não reconhecido.' });
        expect(await PushSubscription.count()).toBe(0);
    });

    it('grava o endpoint normalizado: o mesmo aparelho com host em maiusculas nao duplica', async () => {
        const customer = await createCustomer();

        const res = await request(app).post('/push/subscriptions').set(auth(customer))
            .send({ endpoint: 'https://FCM.GoogleApis.com/fcm/send/Abc', keys: { p256dh: P256DH, auth: AUTH } });
        await subscribe(customer, 'Abc');

        expect(res.status).toBe(201);
        expect(res.body.endpoint).toBe(endpointFor('Abc'));
        expect((await PushSubscription.findAll()).map((s) => s.endpoint)).toEqual([endpointFor('Abc')]);

        const off = await request(app).delete('/push/subscriptions').set(auth(customer))
            .send({ endpoint: 'https://FCM.googleapis.com/fcm/send/Abc' });
        expect(off.status).toBe(204);
        expect(await PushSubscription.count()).toBe(0);
    });

    it('reassinar o aparelho mais antigo o mantem; sai o seguinte', async () => {
        const customer = await createCustomer();
        for (let n = 0; n < MAX_SUBSCRIPTIONS_PER_CUSTOMER; n++) {
            await subscribe(customer, `aparelho-${n}`);
        }

        await subscribe(customer, 'aparelho-0');
        await subscribe(customer, 'aparelho-novo');

        const endpoints = (await PushSubscription.findAll()).map((s) => s.endpoint);
        expect(endpoints).toHaveLength(MAX_SUBSCRIPTIONS_PER_CUSTOMER);
        expect(endpoints).toContain(endpointFor('aparelho-0'));
        expect(endpoints).not.toContain(endpointFor('aparelho-1'));
    });

    it('assinaturas simultaneas nao furam o limite de dispositivos', async () => {
        const customer = await createCustomer();
        for (let n = 0; n < MAX_SUBSCRIPTIONS_PER_CUSTOMER - 1; n++) {
            await subscribe(customer, `aparelho-${n}`);
        }

        const results = await Promise.all([subscribe(customer, 'aba-1'), subscribe(customer, 'aba-2'), subscribe(customer, 'aba-3')]);

        expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
        expect(await PushSubscription.count({ where: { customerId: customer.id } })).toBe(MAX_SUBSCRIPTIONS_PER_CUSTOMER);
    });

    it('o mesmo navegador assinando em duas abas ao mesmo tempo grava uma linha', async () => {
        const customer = await createCustomer();

        const results = await Promise.all([subscribe(customer, 'duas-abas'), subscribe(customer, 'duas-abas')]);

        expect(results.map((r) => r.status)).toEqual([201, 201]);
        expect(await PushSubscription.count()).toBe(1);
    });

    it('token de API nao assina, nao desativa e nao pega a chave', async () => {
        const admin = await createAdmin();
        const issued = await request(app).post('/api-tokens').set(auth(admin)).send({ name: 'MCP' });
        expect(issued.status).toBe(201);
        const bearer = { Authorization: `Bearer ${issued.body.token}` };

        const key = await request(app).get('/push/public-key').set(bearer);
        const created = await request(app).post('/push/subscriptions').set(bearer).send(subscriptionBody('mcp'));
        const removed = await request(app).delete('/push/subscriptions').set(bearer).send({ endpoint: endpointFor('mcp') });

        expect(key.status).toBe(403);
        expect(key.body.message).toBe('Token de API não recebe avisos.');
        expect(created.status).toBe(403);
        expect(removed.status).toBe(403);
        expect(await PushSubscription.count()).toBe(0);
    });

    it('aceita os servicos de push da Apple e da Mozilla', async () => {
        const customer = await createCustomer();

        for (const endpoint of ['https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc']) {
            const res = await request(app).post('/push/subscriptions').set(auth(customer))
                .send({ endpoint, keys: { p256dh: P256DH, auth: AUTH } });
            expect(res.status).toBe(201);
        }
    });

    it('recusa chaves fora do formato', async () => {
        const customer = await createCustomer();

        const res = await request(app).post('/push/subscriptions').set(auth(customer))
            .send({ endpoint: endpointFor('x'), keys: { p256dh: 'curta', auth: 'com espaco e acento é' } });

        expect(res.status).toBe(422);
        expect(res.body.errors.map((e: { campo: string }) => e.campo).sort()).toEqual(['keys.auth', 'keys.p256dh']);
    });

    it('desativa so o proprio dispositivo; repetir tambem e 204', async () => {
        const owner = await createCustomer({ email: 'dono@teste.com' });
        const other = await createCustomer({ email: 'outro@teste.com' });
        await subscribe(owner, 'do-dono');

        const byOther = await request(app).delete('/push/subscriptions').set(auth(other)).send({ endpoint: endpointFor('do-dono') });
        expect(byOther.status).toBe(204);
        expect(await PushSubscription.count()).toBe(1);

        const byOwner = await request(app).delete('/push/subscriptions').set(auth(owner)).send({ endpoint: endpointFor('do-dono') });
        expect(byOwner.status).toBe(204);
        expect(await PushSubscription.count()).toBe(0);

        const again = await request(app).delete('/push/subscriptions').set(auth(owner)).send({ endpoint: endpointFor('do-dono') });
        expect(again.status).toBe(204);
    });
});

describe('Avisos de pedido', () => {

    it('pedido novo avisa quem atende pedidos (ADMIN, CASHIER e extra), nao o cliente nem o inativo', async () => {
        const admin = await createAdmin({ email: 'admin@teste.com' });
        const cashier = await createCashier({ email: 'caixa@teste.com' });
        const inactive = await createCashier({ email: 'inativo@teste.com', status: CustomerStatus.INACTIVE });
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        // Extra gravada a mao num cliente: nao abre o painel, nao recebe aviso.
        const forged = await createCustomer({ email: 'forjado@teste.com' });
        await UserPermission.create({ userId: forged.id, permission: Permission.MANAGE_ORDERS });
        for (const [who, name] of [[admin, 'admin'], [cashier, 'caixa'], [inactive, 'inativo'], [buyer, 'comprador'], [forged, 'forjado']] as const) {
            await subscribe(who, name);
        }
        const product = await createProduct({ price: 42.7 });
        await createCartWith(buyer, product, 2);

        const res = await request(app).post('/orders/checkout').set(auth(buyer)).send({});
        expect(res.status).toBe(201);
        await pushService.idle();

        const got = delivered();
        expect(got.map((d) => d.endpoint).sort()).toEqual([endpointFor('admin'), endpointFor('caixa')]);
        expect(got[0]).toMatchObject({
            title: 'Pedido novo',
            body: `Pedido #${res.body.id} de R$ 85,40 — toque para abrir.`,
            url: `/admin/pedidos?pedido=${res.body.id}`,
            tag: `pedido-${res.body.id}`,
        });
        const [, , options] = sent.mock.calls[0];
        expect(options).toMatchObject({ TTL: 3600, urgency: 'high', timeout: 10000, vapidDetails: { publicKey: vapid.publicKey } });
    });

    it('operador com senha temporaria pendente nao recebe aviso da loja', async () => {
        // Senha redefinida (celular perdido): o aparelho antigo para de receber.
        const cashier = await createCashier({ temporaryPassword: true });
        await PushSubscription.create({ customerId: cashier.id, endpoint: endpointFor('caixa'), p256dh: P256DH, auth: AUTH });
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await createCartWith(buyer, await createProduct());

        const res = await request(app).post('/orders/checkout').set(auth(buyer)).send({});
        await pushService.idle();

        expect(res.status).toBe(201);
        expect(sent).not.toHaveBeenCalled();
    });

    it('extra MANAGE_ORDERS de quem trabalha na loja conta', async () => {
        // CASHIER ja traz MANAGE_ORDERS; o caso do extra e de um papel sem ela, que
        // hoje nao existe alem do CUSTOMER. Garante que o extra de CASHIER nao duplica.
        const cashier = await createCashier();
        await UserPermission.create({ userId: cashier.id, permission: Permission.MANAGE_ORDERS });
        await subscribe(cashier, 'caixa');
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await createCartWith(buyer, await createProduct());

        await request(app).post('/orders/checkout').set(auth(buyer)).send({});
        await pushService.idle();

        expect(delivered().map((d) => d.endpoint)).toEqual([endpointFor('caixa')]);
    });

    it('mudanca de status pela loja avisa o cliente dono, com o texto de cada passo', async () => {
        const admin = await createAdmin();
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await subscribe(admin, 'admin');
        await subscribe(buyer, 'comprador');
        const order = await createOrder(buyer, [{ product: await createProduct(), quantity: 1 }]);

        await request(app).post(`/orders/${order.id}/accept`).set(auth(admin));
        await request(app).patch(`/orders/${order.id}/status`).set(auth(admin)).send({ status: 'PREPARING' });
        await request(app).patch(`/orders/${order.id}/status`).set(auth(admin)).send({ status: 'OUT_FOR_DELIVERY' });
        await request(app).patch(`/orders/${order.id}/status`).set(auth(admin)).send({ status: 'DELIVERED' });
        await pushService.idle();

        const got = delivered();
        expect(got.every((d) => d.endpoint === endpointFor('comprador'))).toBe(true);
        expect(got.map((d) => d.body)).toEqual([
            'Seu pedido foi confirmado.',
            'Seu pedido está sendo preparado.',
            'Seu pedido saiu para entrega.',
            'Pedido entregue. Obrigado pela compra!',
        ]);
        expect(got[0]).toMatchObject({ title: `Pedido #${order.id}`, url: `/pedidos/${order.id}`, tag: `pedido-${order.id}` });
    });

    it('retirada entregue diz retirado', async () => {
        const admin = await createAdmin();
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await subscribe(buyer, 'comprador');
        const order = await createOrder(buyer, [{ product: await createProduct(), quantity: 1 }], { status: OrderStatus.PREPARING });
        await order.update({ deliveryType: DeliveryType.PICKUP });

        const res = await request(app).patch(`/orders/${order.id}/status`).set(auth(admin)).send({ status: 'DELIVERED' });
        expect(res.status).toBe(200);
        await pushService.idle();

        expect(delivered().map((d) => d.body)).toEqual(['Pedido retirado. Obrigado pela compra!']);
    });

    it('observacao so de pontuacao cai no texto padrao do motivo', async () => {
        const admin = await createAdmin();
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await subscribe(buyer, 'comprador');
        const order = await createOrder(buyer, [{ product: await createProduct(), quantity: 1 }]);

        await request(app).post(`/orders/${order.id}/reject`).set(auth(admin)).send({ reason: 'OTHER', note: '...' });
        await pushService.idle();

        expect(delivered().map((d) => d.body)).toEqual(['Seu pedido foi recusado: outro motivo.']);
    });

    it('atendente que recusa ou cancela o proprio pedido nao vira "o cliente cancelou"', async () => {
        const admin = await createAdmin({ email: 'admin@teste.com' });
        const cashier = await createCashier({ email: 'caixa@teste.com' });
        await subscribe(admin, 'admin');
        await subscribe(cashier, 'caixa');
        const pending = await createOrder(cashier, [{ product: await createProduct(), quantity: 1 }]);
        const confirmed = await createOrder(cashier, [{ product: await createProduct({ name: 'Outro' }), quantity: 1 }], { status: OrderStatus.CONFIRMED });

        const rejected = await request(app).post(`/orders/${pending.id}/reject`).set(auth(cashier)).send({ reason: 'OUT_OF_STOCK' });
        const cancelled = await request(app).patch(`/orders/${confirmed.id}/status`).set(auth(cashier))
            .send({ status: 'CANCELLED', reason: 'PAYMENT_ISSUE' });
        expect([rejected.status, cancelled.status]).toEqual([200, 200]);
        await pushService.idle();

        // Foi a loja: o dono do pedido e quem mudou, entao ninguem precisa saber.
        expect(sent).not.toHaveBeenCalled();
    });

    it('recusa diz o motivo; OTHER usa a observacao', async () => {
        const admin = await createAdmin();
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await subscribe(buyer, 'comprador');
        const first = await createOrder(buyer, [{ product: await createProduct(), quantity: 1 }]);
        const second = await createOrder(buyer, [{ product: await createProduct({ name: 'Outro' }), quantity: 1 }]);

        await request(app).post(`/orders/${first.id}/reject`).set(auth(admin)).send({ reason: 'OUT_OF_STOCK' });
        await request(app).post(`/orders/${second.id}/reject`).set(auth(admin))
            .send({ reason: 'OTHER', note: 'Entregador de folga hoje.' });
        await pushService.idle();

        expect(delivered().map((d) => d.body)).toEqual([
            'Seu pedido foi recusado: produto sem estoque.',
            'Seu pedido foi recusado: Entregador de folga hoje.',
        ]);
    });

    it('cancelamento depois de aceito diz cancelado, nao recusado', async () => {
        const admin = await createAdmin();
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await subscribe(buyer, 'comprador');
        const order = await createOrder(buyer, [{ product: await createProduct(), quantity: 1 }], { status: OrderStatus.CONFIRMED });

        await request(app).patch(`/orders/${order.id}/status`).set(auth(admin))
            .send({ status: 'CANCELLED', reason: 'PAYMENT_ISSUE' });
        await pushService.idle();

        expect(delivered().map((d) => d.body)).toEqual(['Seu pedido foi cancelado: problema no pagamento.']);
    });

    it('cliente que cancela avisa a loja, e nao a si mesmo', async () => {
        const admin = await createAdmin();
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await subscribe(admin, 'admin');
        await subscribe(buyer, 'comprador');
        const order = await createOrder(buyer, [{ product: await createProduct(), quantity: 1 }]);

        const res = await request(app).post(`/orders/my-orders/${order.id}/cancel`).set(auth(buyer)).send({});
        expect(res.status).toBe(200);
        await pushService.idle();

        expect(delivered()).toEqual([{
            endpoint: endpointFor('admin'),
            title: 'Pedido cancelado',
            body: `O cliente cancelou o pedido #${order.id}.`,
            url: `/admin/pedidos?pedido=${order.id}`,
            tag: `pedido-${order.id}`,
        }]);
    });

    it('mudanca recusada (409) nao avisa ninguem', async () => {
        const admin = await createAdmin();
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await subscribe(buyer, 'comprador');
        const order = await createOrder(buyer, [{ product: await createProduct(), quantity: 1 }], { status: OrderStatus.DELIVERED });

        const res = await request(app).post(`/orders/${order.id}/accept`).set(auth(admin));
        expect(res.status).toBe(409);
        await pushService.idle();

        expect(sent).not.toHaveBeenCalled();
    });

    it('assinatura recusada pelo servico (404/410) e apagada; outra falha fica e so vai para o log', async () => {
        const admin = await createAdmin();
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await subscribe(buyer, 'expirada');
        await subscribe(buyer, 'sumida');
        await subscribe(buyer, 'instavel');
        sent.mockImplementation(async (subscription: { endpoint: string }) => {
            if (subscription.endpoint.endsWith('expirada')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
            if (subscription.endpoint.endsWith('sumida')) throw Object.assign(new Error('Not Found'), { statusCode: 404 });
            throw Object.assign(new Error('Erro no servico'), { statusCode: 500 });
        });
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        const order = await createOrder(buyer, [{ product: await createProduct(), quantity: 1 }]);

        const res = await request(app).post(`/orders/${order.id}/accept`).set(auth(admin));
        await pushService.idle();
        const logged = [...log.mock.calls];
        log.mockRestore();

        // O aceite valeu mesmo com o push falhando.
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('CONFIRMED');
        expect((await PushSubscription.findAll()).map((s) => s.endpoint)).toEqual([endpointFor('instavel')]);
        expect(logged).toEqual([['[push] envio falhou (500):', 'Erro no servico']]);
    });

    it('sem as chaves VAPID o pedido fecha normalmente e nada e enviado', async () => {
        const admin = await createAdmin();
        await subscribe(admin, 'admin');
        for (const name of VAPID_VARS) delete process.env[name];
        const buyer = await createCustomer({ email: 'comprador@teste.com' });
        await createCartWith(buyer, await createProduct());

        const res = await request(app).post('/orders/checkout').set(auth(buyer)).send({});
        await pushService.idle();

        expect(res.status).toBe(201);
        expect(sent).not.toHaveBeenCalled();
    });
});
