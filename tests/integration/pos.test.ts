import { randomUUID } from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import { AuditLog } from '../../src/models/AuditLog';
import { ApiToken } from '../../src/models/ApiToken';
import { CashClosing } from '../../src/models/CashClosing';
import { Category } from '../../src/models/Category';
import { CashSession } from '../../src/models/CashSession';
import { Customer } from '../../src/models/Customer';
import { OrderStatusChange } from '../../src/models/OrderStatusChange';
import { PaymentMethod } from '../../src/models/PaymentMethod';
import { Product } from '../../src/models/Product';
import { Sale } from '../../src/models/Sale';
import { SaleItem } from '../../src/models/SaleItem';
import { SalePayment } from '../../src/models/SalePayment';
import { Refund } from '../../src/models/Refund';
import { SaleReturn } from '../../src/models/SaleReturn';
import { SaleReturnItem } from '../../src/models/SaleReturnItem';
import { StockMovement } from '../../src/models/StockMovement';
import { UserPermission } from '../../src/models/UserPermission';
import { ApiTokenScope } from '../../src/enum/ApiTokenScope';
import { CustomerStatus } from '../../src/enum/CustomerStatus';
import { OrderStatus } from '../../src/enum/OrderStatus';
import { PaymentAvailability, PaymentBaseType } from '../../src/enum/PaymentMethod';
import apiTokenService from '../../src/services/apiTokenService';
import { createAdmin, createCashier, createCustomer, createOrder, createProduct, tokenFor } from './helpers/factories';

const AT = '2026-12-20T18:30:00.123456789Z';

describe('Sincronizacao do PDV (com banco)', () => {
    let admin: Customer;
    let cashier: Customer;
    let beer: Product;
    let cash: PaymentMethod;
    let token: string;

    const auth = (credential = token) => ({ Authorization: `Bearer ${credential}` });
    const sync = (...records: object[]) => request(app).post('/pos/sync').set(auth()).send({ records });
    const session = (data: object = {}) => ({
        type: 'CASH_SESSION',
        data: { id: randomUUID(), operatorId: cashier.id, occurredAt: AT, openingFloat: '100.00', ...data },
    });
    const sale = (sessionId: string, quantity = 2, data: object = {}) => {
        const total = (7.9 * quantity).toFixed(2);
        return {
            type: 'SALE',
            data: {
                id: randomUUID(),
                sessionId,
                operatorId: cashier.id,
                occurredAt: AT,
                totalAmount: total,
                items: [{
                    id: randomUUID(), stockMovementId: randomUUID(), productId: beer.id, productName: 'Heineken no dia',
                    quantity, unitPrice: '7.90', unitCost: '5.10',
                }],
                payments: [{
                    id: randomUUID(), paymentMethodId: cash.id, methodName: 'Dinheiro', baseType: 'CASH', feePercentage: '0.00',
                    amount: total, receivedAmount: (7.9 * quantity + 4).toFixed(2), changeAmount: '4.00',
                }],
                ...data,
            },
        };
    };

    beforeEach(async () => {
        admin = await createAdmin();
        cashier = await createCashier({ pinHash: 'hash-do-pin' });
        beer = await createProduct({ name: 'Heineken', price: 8.5, stock: 10, pdvCode: '789', averageCost: '5.20' });
        cash = await PaymentMethod.create({
            name: 'Dinheiro', baseType: PaymentBaseType.CASH, feePercentage: 0, availableIn: PaymentAvailability.BOTH, origin: 'API',
        });
        token = (await apiTokenService.create(admin.id, { name: 'PDV', scope: ApiTokenScope.POS_SYNC })).token;
    });

    describe('credencial', () => {
        it('o ADMIN cria pela rota um token do PDV, com prefixo proprio', async () => {
            const res = await request(app).post('/api-tokens').set(auth(tokenFor(admin))).send({ name: 'PDV', scope: 'POS_SYNC' });

            expect(res.status).toBe(201);
            expect(res.body.token).toMatch(/^pedeai_pos_[A-Za-z0-9_-]{43}$/);
            expect(res.body).toMatchObject({ scope: 'POS_SYNC', prefix: res.body.token.slice(0, 17) });
            for (const scope of ['OPERATIONS_WRITE', ['POS_SYNC'], '']) {
                const refused = await request(app).post('/api-tokens').set(auth(tokenFor(admin))).send({ name: 'X', scope });
                expect(refused.status).toBe(422);
            }
        });

        it('so o token do PDV entra em /pos, e ele nao alcanca mais nada', async () => {
            const readOnly = (await apiTokenService.create(admin.id, { name: 'MCP' })).token;

            expect((await request(app).get('/pos/catalog')).status).toBe(401);
            for (const credential of [readOnly, tokenFor(admin), tokenFor(cashier)]) {
                expect((await request(app).get('/pos/catalog').set(auth(credential))).status).toBe(403);
            }
            for (const path of ['/orders', '/customers', '/products', '/api-tokens', '/postiz']) {
                expect((await request(app).get(path).set(auth())).status).toBe(403);
            }
        });

        it('token revogado ou de dono rebaixado perde o acesso', async () => {
            await admin.update({ status: CustomerStatus.INACTIVE });
            expect((await request(app).get('/pos/catalog').set(auth())).status).toBe(401);
        });
    });

    describe('ultima sincronizacao', () => {
        const lastSyncOf = async (name: string) =>
            (await ApiToken.findOne({ where: { name } }))!.lastSyncAt;
        const dashboard = () => request(app).get('/reports/dashboard').set(auth(tokenFor(admin)));

        it('grava no catalogo que deu certo; lote invalido nao conta', async () => {
            expect(await lastSyncOf('PDV')).toBeNull();
            expect((await dashboard()).body.pdv).toEqual({ lastSyncAt: null });

            expect((await sync({ type: 'CASH_SESSION', data: {} })).status).toBe(422);
            expect(await lastSyncOf('PDV')).toBeNull();

            const before = Date.now();
            expect((await request(app).get('/pos/catalog').set(auth())).status).toBe(200);
            expect((await lastSyncOf('PDV'))!.getTime()).toBeGreaterThanOrEqual(before);
        });

        it('grava no envio, mesmo com registro recusado: a fila do PDV andou', async () => {
            // Comeca numa hora velha: so o proprio envio pode trazer o valor para agora.
            const old = new Date('2026-12-01T12:00:00Z');
            await ApiToken.update({ lastSyncAt: old }, { where: { name: 'PDV' }, silent: true });

            const before = Date.now();
            const rejected = await sync({ type: 'CASH_MOVEMENT', data: { id: randomUUID() } });
            expect(rejected.body.results[0].status).toBe('REJECTED');
            expect((await lastSyncOf('PDV'))!.getTime()).toBeGreaterThanOrEqual(before);
        });

        it('o dashboard mostra a mais recente entre os PDVs, revogados inclusive, e a lista de tokens mostra a de cada um', async () => {
            const second = await apiTokenService.create(admin.id, { name: 'PDV 2', scope: ApiTokenScope.POS_SYNC });
            await apiTokenService.create(admin.id, { name: 'MCP' });
            await ApiToken.update({ lastSyncAt: new Date('2026-12-30T10:00:00Z') }, { where: { name: 'PDV' }, silent: true });
            await ApiToken.update({ lastSyncAt: new Date('2026-12-30T12:00:00Z') }, { where: { name: 'PDV 2' }, silent: true });
            // So o PDV grava sincronizacao: valor num token de leitura nao entra na conta.
            await ApiToken.update({ lastSyncAt: new Date('2026-12-31T00:00:00Z') }, { where: { name: 'MCP' }, silent: true });
            await apiTokenService.revoke(admin.id, second.id);

            expect((await dashboard()).body.pdv).toEqual({ lastSyncAt: '2026-12-30T12:00:00.000Z' });

            const list = await request(app).get('/api-tokens').set(auth(tokenFor(admin)));
            const byName = Object.fromEntries(list.body.data.map((t: { name: string; lastSyncAt: string | null }) => [t.name, t.lastSyncAt]));
            expect(byName).toMatchObject({ PDV: '2026-12-30T10:00:00.000Z', 'PDV 2': '2026-12-30T12:00:00.000Z' });
        });

        it('a hora so avanca: uma resposta atrasada nao volta o relogio', async () => {
            const pos = await ApiToken.findOne({ where: { name: 'PDV' } });
            await apiTokenService.recordPosSync(pos!.id, new Date('2026-12-30T12:00:00Z'));
            await apiTokenService.recordPosSync(pos!.id, new Date('2026-12-30T11:00:00Z'));
            expect(await lastSyncOf('PDV')).toEqual(new Date('2026-12-30T12:00:00Z'));
        });
    });

    it('catalogo leva so o que esta ativo, com custo, saldo e hash do PIN', async () => {
        await createProduct({ active: false });
        await createCashier();
        await createCashier({ pinHash: 'x', status: CustomerStatus.INACTIVE });
        await UserPermission.create({ userId: cashier.id, permission: 'VIEW_REPORTS' });

        const res = await request(app).get('/pos/catalog').set(auth());

        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.body.products).toEqual([
            { id: beer.id, name: 'Heineken', code: '789', category: null, price: '8.50', regularPrice: null, averageCost: '5.20', stock: 10 },
        ]);
        expect(res.body.operators).toEqual([
            { id: cashier.id, name: cashier.name, role: 'CASHIER', pinHash: 'hash-do-pin', extraPermissions: ['VIEW_REPORTS'] },
        ]);
        expect(res.body.paymentMethods).toEqual([expect.objectContaining({ id: cash.id, baseType: 'CASH', feePercentage: '0.00' })]);
        expect(res.body.holidays).toEqual([]);
    });

    it('catalogo leva o preco promocional so quando a promocao vale no balcao', async () => {
        await beer.update({ promotionalPrice: 6.9 });
        const both = await createProduct({ price: 10, promotionalPrice: 8, promotionAtCounter: true });
        // Promocao que deixou de ser desconto nao encarece o balcao.
        const stale = await createProduct({ price: 7, promotionalPrice: 8, promotionAtCounter: true });

        const { body } = await request(app).get('/pos/catalog').set(auth());

        expect(body.products).toMatchObject([
            { id: beer.id, price: '8.50', regularPrice: null },
            { id: both.id, price: '8.00', regularPrice: '10.00' },
            { id: stale.id, price: '7.00', regularPrice: null },
        ]);
    });

    describe('recebimento', () => {
        it('grava caixa, sangria, venda e fechamento, e baixa o estoque', async () => {
            const opened = session();
            const sold = sale(opened.data.id);
            const res = await sync(
                opened,
                { type: 'CASH_MOVEMENT', data: { id: randomUUID(), sessionId: opened.data.id, operatorId: cashier.id, occurredAt: AT, type: 'WITHDRAWAL', amount: '50.00', reason: 'Banco' } },
                sold,
                { type: 'CASH_CLOSING', data: { id: randomUUID(), sessionId: opened.data.id, operatorId: cashier.id, occurredAt: AT, countedAmount: '60.00', expectedAmount: '65.80', difference: '-5.80', differenceReason: 'Troco errado' } },
            );

            expect(res.status).toBe(200);
            expect(res.body.results.map((result: { status: string }) => result.status)).toEqual(['CREATED', 'CREATED', 'CREATED', 'CREATED']);
            expect((await beer.reload()).stock).toBe(8);

            const [item] = await SaleItem.findAll();
            expect(item).toMatchObject({ productName: 'Heineken no dia', unitPrice: '7.90', unitCost: '5.10', quantity: 2 });
            expect((await SalePayment.findOne())!).toMatchObject({ amount: '15.80', receivedAmount: '19.80', changeAmount: '4.00' });
            expect((await Sale.findOne())!.occurredAt.toISOString()).toBe('2026-12-20T18:30:00.123Z');
            expect((await StockMovement.findOne({ where: { type: 'SALE' } }))!).toMatchObject({
                id: sold.data.items[0].stockMovementId, saleId: sold.data.id, quantity: -2, balanceAfter: 8, origin: 'PDV', createdBy: cashier.id,
            });
            expect((await CashClosing.findOne())!.difference).toBe('-5.80');
        });

        it('reenviar nao duplica, nem com duas requisicoes juntas', async () => {
            const opened = session();
            const sold = sale(opened.data.id);
            const [first, second] = await Promise.all([sync(opened, sold), sync(opened, sold)]);
            const third = await sync(opened, sold);

            expect([first.status, second.status]).toEqual([200, 200]);
            expect(third.body.results.map((result: { status: string }) => result.status)).toEqual(['EXISTING', 'EXISTING']);
            expect(await Sale.count()).toBe(1);
            expect((await beer.reload()).stock).toBe(8);
        });

        it('venda maior que o saldo entra e deixa o estoque negativo', async () => {
            const opened = session();
            const res = await sync(opened, sale(opened.data.id, 12));

            expect(res.body.results[1].status).toBe('CREATED');
            expect((await beer.reload()).stock).toBe(-2);
        });

        it('registro ruim volta recusado, nao grava nada e nao barra os outros', async () => {
            const opened = session();
            const id = opened.data.id;
            const item = sale(id).data.items[0];
            const res = await sync(
                opened,
                sale(id, 2, { totalAmount: '1.00' }),
                sale(id, 2, { items: [{ ...item, productId: 999 }] }),
                sale(randomUUID()),
                sale(id, 2, { operatorId: 999 }),
                sale(id, 2, { occurredAt: 'ontem' }),
                sale(id, 2, { items: [item, item] }),
                session({ openingFloat: '-1.00' }),
                sale(id, 1),
            );

            expect(res.body.results.map((result: { status: string }) => result.status)).toEqual([
                'CREATED', ...Array(7).fill('REJECTED'), 'CREATED',
            ]);
            expect(res.body.results[1].message).toBe('O total da venda não bate com os itens e os pagamentos.');
            expect(res.body.results[2].message).toBe('Produto 999 não existe na API.');
            expect(res.body.results[5].message).toBe('Campo inválido: occurredAt.');
            expect(await Sale.count()).toBe(1);
            expect(await SalePayment.count()).toBe(1);
            expect(await CashSession.count()).toBe(1);
            expect((await beer.reload()).stock).toBe(9);
        });

        it('recusa troco fora do dinheiro e taxa acima de 100%', async () => {
            const opened = session();
            const id = opened.data.id;
            const payment = sale(id).data.payments[0];
            const paid = (changes: object) => sale(id, 2, { payments: [{ ...payment, ...changes }] });
            const res = await sync(opened, paid({ baseType: 'PIX', receivedAmount: '20.00', changeAmount: '4.20' }), paid({ feePercentage: '100.01' }));

            expect(res.body.results.map((result: { status: string }) => result.status)).toEqual(['CREATED', 'REJECTED', 'REJECTED']);
            expect(res.body.results[1].message).toBe('Só pagamento em dinheiro tem troco.');
            expect(res.body.results[2].message).toBe('Campo inválido: feePercentage.');
        });

        it('o segundo fechamento da mesma sessao e recusado', async () => {
            const opened = session();
            const closing = () => ({ type: 'CASH_CLOSING', data: { id: randomUUID(), sessionId: opened.data.id, operatorId: cashier.id, occurredAt: AT, countedAmount: '100.00', expectedAmount: '100.00', difference: '0.00', differenceReason: null } });
            const res = await sync(opened, closing(), closing());

            expect(res.body.results.map((result: { status: string }) => result.status)).toEqual(['CREATED', 'CREATED', 'REJECTED']);
        });

        it('fechamento com diferenca exige motivo', async () => {
            const opened = session();
            const closing = (differenceReason: string | null) => ({ type: 'CASH_CLOSING', data: { id: randomUUID(), sessionId: opened.data.id, operatorId: cashier.id, occurredAt: AT, countedAmount: '50.00', expectedAmount: '100.00', difference: '-50.00', differenceReason } });
            const res = await sync(opened, closing(null), closing('Faltou troco'));

            expect(res.body.results.map((result: { status: string }) => result.status)).toEqual(['CREATED', 'REJECTED', 'CREATED']);
            expect(res.body.results[1].message).toBe('Informe o motivo da diferença do caixa.');
        });

        it('recusa o lote sem registros, grande demais ou sem id', async () => {
            const bodies = [{}, { records: [] }, { records: Array(51).fill(session()) }, { records: [session({ id: '1' })] }, { records: [{ type: 'X', data: { id: randomUUID() } }] }];
            for (const body of bodies) {
                expect((await request(app).post('/pos/sync').set(auth()).send(body)).status).toBe(422);
            }
        });

        it('aceita lote acima de 100 KB', async () => {
            const opened = session();
            const big = { type: 'CASH_MOVEMENT', data: { id: randomUUID(), padding: 'x'.repeat(200_000) } };
            const res = await sync(opened, big);
            expect(res.status).toBe(200);
            expect(res.body.results[1].status).toBe('REJECTED');
        });
    });

    describe('devolucao', () => {
        type SaleRecord = ReturnType<typeof sale>;
        const pix = (amount: string) => ({
            id: randomUUID(), type: 'PIX', amount, customerName: 'Ana', customerContact: '(11) 99999-0000', pixKey: 'ana@exemplo.com',
        });
        const giveBack = (sold: SaleRecord, quantity: number, destination = 'STOCK', data: object = {}) => {
            const amount = (7.9 * quantity).toFixed(2);
            return {
                type: 'SALE_RETURN',
                data: {
                    id: randomUUID(),
                    sessionId: sold.data.sessionId,
                    saleId: sold.data.id,
                    operatorId: cashier.id,
                    authorizedBy: cashier.id,
                    occurredAt: AT,
                    reason: 'Cliente desistiu',
                    totalAmount: amount,
                    items: [{
                        id: randomUUID(), saleItemId: sold.data.items[0].id, quantity, destination,
                        returnStockMovementId: randomUUID(),
                        lossStockMovementId: destination === 'LOSS' ? randomUUID() : null,
                    }],
                    refunds: [pix(amount)],
                    ...data,
                },
            };
        };

        it('devolve ao estoque, tira de novo o que virou perda, e reenviar nao duplica', async () => {
            const opened = session();
            const sold = sale(opened.data.id, 3);
            const back = giveBack(sold, 1);
            const broken = giveBack(sold, 1, 'LOSS', { reason: 'Garrafa quebrada', authorizedBy: admin.id });

            const res = await sync(opened, sold, back, broken);
            const again = await sync(back, broken);

            expect(res.body.results.map((result: { status: string }) => result.status)).toEqual(['CREATED', 'CREATED', 'CREATED', 'CREATED']);
            expect(again.body.results.map((result: { status: string }) => result.status)).toEqual(['EXISTING', 'EXISTING']);
            expect((await beer.reload()).stock).toBe(8);
            expect(await SaleReturn.count()).toBe(2);
            expect((await SaleReturn.findByPk(broken.data.id))!).toMatchObject({
                saleId: sold.data.id, sessionId: opened.data.id, totalAmount: '7.90', createdBy: cashier.id,
                authorizedBy: admin.id, origin: 'PDV', reason: 'Garrafa quebrada',
            });
            expect((await SaleReturnItem.findOne({ where: { saleReturnId: broken.data.id } }))!).toMatchObject({
                productId: beer.id, quantity: 1, destination: 'LOSS',
            });
            expect((await Refund.findOne({ where: { saleReturnId: back.data.id } }))!).toMatchObject({
                type: 'PIX', amount: '7.90', customerName: 'Ana', pixKey: 'ana@exemplo.com',
            });
            const movements = await StockMovement.findAll({ where: { saleReturnId: broken.data.id }, order: [['createdAt', 'ASC']] });
            expect(movements.map((movement) => [movement.id, movement.type, movement.quantity, movement.balanceAfter])).toEqual([
                [broken.data.items[0].returnStockMovementId, 'RETURN', 1, 9],
                [broken.data.items[0].lossStockMovementId, 'LOSS', -1, 8],
            ]);
        });

        it('recusa sem gravar nada o que nao fecha com a venda', async () => {
            const opened = session();
            const sold = sale(opened.data.id, 2);
            const other = sale(opened.data.id, 1);
            const otherItem = { ...giveBack(sold, 1).data.items[0], saleItemId: other.data.items[0].id };

            const res = await sync(
                opened, sold, other,
                giveBack(sold, 3, 'STOCK', { totalAmount: '23.70', refunds: [pix('23.70')] }),
                giveBack(sold, 1, 'STOCK', { items: [otherItem] }),
                giveBack(sold, 1, 'STOCK', { totalAmount: '9.00', refunds: [pix('9.00')] }),
                giveBack(sold, 1, 'STOCK', { refunds: [pix('5.00')] }),
                giveBack(sold, 1, 'STOCK', { refunds: [{ id: randomUUID(), type: 'CARD_REVERSAL', amount: '7.90' }] }),
                giveBack(sold, 1, 'STOCK', { refunds: [{ ...pix('7.90'), pixKey: ' ' }] }),
                giveBack(sold, 1, 'STOCK', { saleId: randomUUID() }),
                giveBack(sold, 2),
                giveBack(sold, 1),
            );

            expect(res.body.results.map((result: { status: string }) => result.status)).toEqual([
                'CREATED', 'CREATED', 'CREATED', ...Array(7).fill('REJECTED'), 'CREATED', 'REJECTED',
            ]);
            const messages = res.body.results.map((result: { message?: string }) => result.message);
            expect(messages[3]).toBe('De "Heineken no dia" dá para devolver no máximo 2.');
            expect(messages[4]).toBe('A devolução traz um item que não é desta venda.');
            expect(messages[5]).toBe('O valor da devolução não bate com os preços da venda.');
            expect(messages[6]).toBe('Os reembolsos não somam o valor da devolução.');
            expect(messages[7]).toBe('O estorno no cartão passa do que foi pago no cartão.');
            expect(messages[8]).toBe('Campo inválido: pixKey.');
            expect(messages[9]).toBe('A venda desta devolução ainda não chegou na API.');
            expect(messages[11]).toBe('De "Heineken no dia" dá para devolver no máximo 0.');
            expect(await SaleReturn.count()).toBe(1);
            expect(await Refund.count()).toBe(1);
            expect((await beer.reload()).stock).toBe(9);
        });

        it('estorno no cartao vai ate o que foi pago no cartao, somando as devolucoes', async () => {
            const debit = await PaymentMethod.create({
                name: 'Débito', baseType: PaymentBaseType.DEBIT, feePercentage: 1.5, availableIn: PaymentAvailability.BOTH, origin: 'API',
            });
            const opened = session();
            const sold = sale(opened.data.id, 2, {
                payments: [
                    { id: randomUUID(), paymentMethodId: debit.id, methodName: 'Débito', baseType: 'DEBIT', feePercentage: '1.50', amount: '10.00', receivedAmount: '10.00', changeAmount: '0.00' },
                    { id: randomUUID(), paymentMethodId: cash.id, methodName: 'Dinheiro', baseType: 'CASH', feePercentage: '0.00', amount: '5.80', receivedAmount: '5.80', changeAmount: '0.00' },
                ],
            });
            const card = (amount: string) => ({ id: randomUUID(), type: 'CARD_REVERSAL', amount });

            const res = await sync(
                opened, sold,
                giveBack(sold, 1, 'STOCK', { refunds: [card('7.90')] }),
                giveBack(sold, 1, 'STOCK', { refunds: [card('7.90')] }),
                giveBack(sold, 1, 'STOCK', { refunds: [card('2.10'), { id: randomUUID(), type: 'CASH', amount: '5.80' }] }),
            );

            expect(res.body.results.map((result: { status: string }) => result.status)).toEqual(['CREATED', 'CREATED', 'CREATED', 'REJECTED', 'CREATED']);
            expect(res.body.results[3].message).toBe('O estorno no cartão passa do que foi pago no cartão.');
        });

        it('reenvio simultaneo da mesma devolucao responde EXISTING, nao REJECTED', async () => {
            const opened = session();
            const sold = sale(opened.data.id, 2);
            await sync(opened, sold);
            const all = giveBack(sold, 2);

            const responses = await Promise.all([sync(all), sync(all), sync(all)]);

            const statuses = responses.map((res) => res.body.results[0].status).sort();
            expect(statuses).toEqual(['CREATED', 'EXISTING', 'EXISTING']);
            expect(await SaleReturn.count()).toBe(1);
            expect((await beer.reload()).stock).toBe(10);
        });

        it('duas devolucoes juntas da mesma venda nao passam do vendido', async () => {
            const opened = session();
            const sold = sale(opened.data.id, 2);
            await sync(opened, sold);

            const responses = await Promise.all([sync(giveBack(sold, 2)), sync(giveBack(sold, 2))]);

            const statuses = responses.map((res) => res.body.results[0].status).sort();
            expect(statuses).toEqual(['CREATED', 'REJECTED']);
            expect(await SaleReturn.count()).toBe(1);
            expect((await beer.reload()).stock).toBe(10);
        });

        it('no extrato a perda aparece depois da entrada, e os filtros por RETURN e LOSS funcionam', async () => {
            const opened = session();
            const sold = sale(opened.data.id, 3);
            await sync(opened, sold, giveBack(sold, 2, 'LOSS'));
            const adminAuth = { Authorization: `Bearer ${tokenFor(admin)}` };

            const all = await request(app).get('/stock-movements').set(adminAuth);
            const returned = await request(app).get('/stock-movements?type=RETURN').set(adminAuth);
            const lost = await request(app).get('/stock-movements?type=LOSS').set(adminAuth);

            expect(all.status).toBe(200);
            expect(all.body.data.slice(0, 3).map((movement: { type: string; balanceAfter: number }) => [movement.type, movement.balanceAfter]))
                .toEqual([['LOSS', 7], ['RETURN', 9], ['SALE', 7]]);
            expect(returned.body.data.map((movement: { type: string }) => movement.type)).toEqual(['RETURN']);
            expect(lost.body.data.map((movement: { type: string; quantity: number }) => [movement.type, movement.quantity])).toEqual([['LOSS', -2]]);
        });

        it('perda de produto com saldo negativo volta ao mesmo negativo', async () => {
            const opened = session();
            const sold = sale(opened.data.id, 12);
            const res = await sync(opened, sold, giveBack(sold, 1, 'LOSS'));

            expect(res.body.results[2].status).toBe('CREATED');
            expect((await beer.reload()).stock).toBe(-2);
        });
    });

    describe('cadastro de produto', () => {
        let category: Category;
        const register = (data: object = {}) => request(app).post('/pos/products').set(auth()).send({
            operatorId: admin.id, code: '7891234567895', name: 'Cerveja Nova', price: 5.5, cost: 3.5, stock: 24,
            categoryId: category.id, ...data,
        });

        beforeEach(async () => {
            category = await Category.create({ name: 'Cervejas' });
        });

        it('grava produto, custo, saldo inicial e auditoria, e responde igual ao catalogo', async () => {
            const res = await register();

            expect(res.status).toBe(201);
            expect(res.body).toEqual({
                id: expect.any(Number), name: 'Cerveja Nova', code: '7891234567895', category: 'Cervejas',
                price: '5.50', regularPrice: null, averageCost: '3.50', stock: 24,
            });
            const catalog = await request(app).get('/pos/catalog').set(auth());
            expect(catalog.body.products).toContainEqual(res.body);
            expect(await StockMovement.findAll({ where: { productId: res.body.id } })).toMatchObject([
                { type: 'INITIAL_BALANCE', quantity: 24, balanceAfter: 24, createdBy: admin.id, origin: 'PDV' },
            ]);
            expect(await AuditLog.findOne({ where: { action: 'PRODUCT_CREATED' } })).toMatchObject({
                createdBy: admin.id, origin: 'PDV',
                details: { productId: res.body.id, after: { name: 'Cerveja Nova', price: '5.50', averageCost: '3.50' } },
            });
        });

        it('aceita sem custo, sem estoque e sem categoria', async () => {
            const res = await register({ cost: null, stock: 0, categoryId: null });

            expect(res.status).toBe(201);
            expect(res.body).toMatchObject({ averageCost: null, stock: 0, category: null });
            expect(await StockMovement.count({ where: { productId: res.body.id } })).toBe(0);
        });

        it('codigo repetido responde 409 e diz de quem ele e, mesmo com dois envios juntos', async () => {
            expect((await register({ code: '789' })).body.message).toBe('Este código já é do produto "Heineken".');
            await beer.update({ active: false });
            const inactive = await register({ code: '789' });
            expect(inactive.status).toBe(409);
            expect(inactive.body.message).toContain('desativado');

            const both = await Promise.all([register(), register()]);
            expect(both.map((res) => res.status).sort()).toEqual([201, 409]);
            expect(await Product.count({ where: { pdvCode: '7891234567895' } })).toBe(1);
        });

        it('operador comum so cadastra com a permissao extra', async () => {
            expect((await register({ operatorId: cashier.id })).status).toBe(403);
            expect(await Product.count()).toBe(1);

            await UserPermission.create({ userId: cashier.id, permission: 'MANAGE_REGISTRATIONS', grantedBy: admin.id });
            expect((await register({ operatorId: cashier.id })).status).toBe(201);

            await cashier.update({ status: CustomerStatus.INACTIVE });
            expect((await register({ operatorId: cashier.id, code: '1' })).status).toBe(403);
        });

        it('lista so as categorias ativas, e recusa a desativada', async () => {
            await Category.create({ name: 'Antiga', active: false });
            const res = await request(app).get('/pos/categories').set(auth());
            expect(res.body).toEqual({ data: [{ id: category.id, name: 'Cervejas' }] });

            await category.update({ active: false });
            expect((await register()).status).toBe(404);
        });

        it.each([
            { code: '' }, { code: '78 91' }, { code: '1'.repeat(41) }, { code: ['1'] }, { name: 'X' }, { name: undefined },
            { price: 0 }, { price: 1.999 }, { price: [1, 2] }, { cost: -1 }, { cost: 1.999 }, { stock: -1 }, { stock: 1.5 },
            { stock: undefined }, { categoryId: 0 }, { operatorId: undefined },
        ])('recusa %j com 422', async (data) => {
            expect((await register(data)).status).toBe(422);
        });

        it.each(['', 'X', 'a'.repeat(256)])('nome fora do tamanho diz o limite certo', async (name) => {
            expect((await register({ name })).body.errors).toEqual([
                expect.objectContaining({ mensagem: 'O nome deve ter entre 2 e 255 caracteres.' }),
            ]);
        });
    });

    describe('pedidos do site', () => {
        it('lista os abertos com itens e proximos passos', async () => {
            const customer = await createCustomer();
            const other = await createProduct({ name: 'Gelo' });
            const open = await createOrder(customer, [{ product: beer, quantity: 2 }, { product: other, quantity: 1 }], { deliveryFee: null });
            await createOrder(customer, [{ product: beer, quantity: 1 }], { status: OrderStatus.DELIVERED });

            const res = await request(app).get('/pos/orders').set(auth());

            expect(res.status).toBe(200);
            expect(res.body.data).toHaveLength(1);
            expect(res.body.data[0]).toMatchObject({
                id: open.id, status: 'PENDING', nextStatuses: ['CONFIRMED', 'CANCELLED'], customerName: customer.name,
                customerPhone: customer.phone, deliveryFee: null, totalAmount: '42.90',
                items: [{ name: 'Heineken', quantity: 2, unitPrice: '8.50' }, { name: 'Gelo', quantity: 1, unitPrice: '25.90' }],
            });
        });

        it('aceita em nome do operador e registra que veio do PDV', async () => {
            const order = await createOrder(await createCustomer(), [{ product: beer, quantity: 1 }]);
            const change = (body: object) => request(app).patch(`/pos/orders/${order.id}/status`).set(auth()).send(body);

            const res = await change({ status: 'CONFIRMED', operatorId: cashier.id });
            expect(res.status).toBe(200);
            expect(res.body).toEqual({ id: order.id, status: 'CONFIRMED' });
            expect((await OrderStatusChange.findOne({ where: { orderId: order.id } }))!).toMatchObject({ createdBy: cashier.id, origin: 'PDV' });

            expect((await change({ status: 'DELIVERED', operatorId: cashier.id })).status).toBe(409);
            expect((await change({ status: 'CANCELLED', operatorId: cashier.id })).status).toBe(422);
            expect((await change({ status: 'PREPARING' })).status).toBe(422);
            expect((await change({ status: 'PREPARING', operatorId: [cashier.id] })).status).toBe(422);
        });

        it('recusar devolve o estoque mesmo com o saldo negativo', async () => {
            const order = await createOrder(await createCustomer(), [{ product: beer, quantity: 1 }]);
            const opened = session();
            await sync(opened, sale(opened.data.id, 15));

            const res = await request(app).patch(`/pos/orders/${order.id}/status`).set(auth())
                .send({ status: 'CANCELLED', reason: 'OUT_OF_STOCK', operatorId: cashier.id });

            expect(res.status).toBe(200);
            expect((await beer.reload()).stock).toBe(-4);
            const returned = await StockMovement.findOne({ where: { orderId: order.id, type: 'ORDER_CANCELLED' } });
            expect(returned!).toMatchObject({ createdBy: cashier.id, origin: 'PDV' });
            expect((await AuditLog.findOne({ where: { action: 'ORDER_REJECTED' } }))!).toMatchObject({ createdBy: cashier.id, origin: 'PDV' });
        });

        it('quem nao pode atender pedidos recebe 403', async () => {
            const customer = await createCustomer();
            const order = await createOrder(customer, [{ product: beer, quantity: 1 }]);
            const inactive = await createCashier({ status: CustomerStatus.INACTIVE });

            for (const operatorId of [customer.id, inactive.id, 999]) {
                const res = await request(app).patch(`/pos/orders/${order.id}/status`).set(auth()).send({ status: 'CONFIRMED', operatorId });
                expect(res.status).toBe(403);
            }
        });
    });
});
