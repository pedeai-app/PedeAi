import request from 'supertest';
import app from '../../src/app';
import { Customer } from '../../src/models/Customer';
import { UserPermission } from '../../src/models/UserPermission';
import { Permission } from '../../src/enum/Permission';
import { OrderStatus } from '../../src/enum/OrderStatus';
import { addDays, todayInStore } from '../../src/utils/storeTime';
import {
    createAdmin,
    createCashier,
    createCustomer,
    createOrder,
    createProduct,
    tokenFor,
} from './helpers/factories';

function dashboard(customer: Customer, query = '') {
    return request(app)
        .get(`/reports/dashboard${query}`)
        .set({ Authorization: `Bearer ${tokenFor(customer)}` });
}

// A loja fica em UTC-3 (sem horario de verao desde 2019): 02:30Z e 23:30 do dia anterior.
const NOVEMBER = '?from=2026-11-01&to=2026-11-30';

describe('Acesso ao dashboard', () => {

    it('exige token', async () => {
        const res = await request(app).get('/reports/dashboard');

        expect(res.status).toBe(401);
    });

    it('recusa CUSTOMER', async () => {
        const customer = await createCustomer();

        expect((await dashboard(customer)).status).toBe(403);
    });

    it('recusa CASHIER sem VIEW_REPORTS', async () => {
        const cashier = await createCashier();

        expect((await dashboard(cashier)).status).toBe(403);
    });

    it('libera CASHIER com VIEW_REPORTS concedida', async () => {
        const admin = await createAdmin();
        const cashier = await createCashier();
        await UserPermission.create({ userId: cashier.id, permission: Permission.VIEW_REPORTS, grantedBy: admin.id });

        const res = await dashboard(cashier);

        expect(res.status).toBe(200);
        expect(res.body.pdv).toMatchObject({ lastSyncAt: null, saleCount: 0, revenue: { gross: 0, returns: 0, net: 0 } });
    });
});

describe('Numeros do dashboard', () => {

    it('soma as vendas do periodo no fuso da loja, sem cancelados, em centavos', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        const beer = await createProduct({ name: 'Cerveja', price: 10 });
        const candy = await createProduct({ name: 'Bala', price: 0.1 });
        const wine = await createProduct({ name: 'Vinho', price: 100 });

        await createOrder(customer, [{ product: beer, quantity: 2 }], {
            status: OrderStatus.CONFIRMED, createdAt: new Date('2026-11-10T15:00:00Z'), deliveryFee: 5.01,
        });
        // Frete a combinar: nao soma no frete.
        await createOrder(customer, [{ product: candy, quantity: 3 }], {
            status: OrderStatus.DELIVERED, createdAt: new Date('2026-11-20T15:00:00Z'), deliveryFee: null,
        });
        // Pedido antigo, sem subtotal: o total dele e de produtos.
        await createOrder(customer, [{ product: beer, quantity: 1 }], {
            status: OrderStatus.PENDING, createdAt: new Date('2026-11-15T15:00:00Z'), legacy: true,
        });
        await createOrder(customer, [{ product: wine, quantity: 50 }], {
            status: OrderStatus.CANCELLED, createdAt: new Date('2026-11-12T15:00:00Z'),
        });
        // 30/11 23:30 na loja: entra.
        await createOrder(customer, [{ product: candy, quantity: 1 }], {
            status: OrderStatus.DELIVERED, createdAt: new Date('2026-12-01T02:30:00Z'),
        });
        // 31/10 23:30 e 01/12 00:00 na loja: ficam fora.
        await createOrder(customer, [{ product: wine, quantity: 100 }], {
            status: OrderStatus.DELIVERED, createdAt: new Date('2026-11-01T02:30:00Z'),
        });
        await createOrder(customer, [{ product: wine, quantity: 100 }], {
            status: OrderStatus.DELIVERED, createdAt: new Date('2026-12-01T03:00:00Z'),
        });

        const res = await dashboard(admin, NOVEMBER);

        expect(res.status).toBe(200);
        expect(res.body.period).toEqual({ from: '2026-11-01', to: '2026-11-30', timeZone: 'America/Sao_Paulo' });
        expect(res.body.online.revenue).toEqual({ products: 30.4, deliveryFees: 5.01, total: 35.41 });
        expect(res.body.online.orderCount).toBe(4);
        // Sem venda no balcao, o geral e o proprio online.
        expect(res.body.combined).toEqual({ revenue: 35.41, salesCount: 4 });
        // 35,41 / 4 = 8,8525: arredonda em centavos.
        expect(res.body.online.averageTicket).toBe(8.85);
        expect(res.body.online.ordersByStatus).toEqual({
            PENDING: 1,
            CONFIRMED: 1,
            PREPARING: 0,
            OUT_FOR_DELIVERY: 0,
            DELIVERED: 2,
            CANCELLED: 1,
        });
        expect(res.body.online.topProducts).toEqual([
            { productId: candy.id, name: 'Bala', quantity: 4, revenue: 0.4 },
            { productId: beer.id, name: 'Cerveja', quantity: 3, revenue: 30 },
        ]);
    });

    it('margem so sobre os itens com custo, sem cancelados, com a cobertura', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        const beer = await createProduct({ name: 'Cerveja', price: 10 });
        const ice = await createProduct({ name: 'Gelo', price: 15 });
        const at = new Date('2026-11-10T15:00:00Z');

        // Venda com custo: 2 x 10,00 - 2 x 6,50 e 1 x 15,00 - 1 x 9,00.
        await createOrder(customer, [
            { product: beer, quantity: 2, unitCost: 6.5 },
            { product: ice, quantity: 1, unitCost: 9 },
        ], { status: OrderStatus.DELIVERED, createdAt: at });
        // Item sem custo: entra na cobertura, nao na margem.
        await createOrder(customer, [{ product: beer, quantity: 5 }], { status: OrderStatus.CONFIRMED, createdAt: at });
        // Cancelado: fora de tudo.
        await createOrder(customer, [{ product: ice, quantity: 9, unitCost: 1 }], { status: OrderStatus.CANCELLED, createdAt: at });

        const res = await dashboard(admin, NOVEMBER);

        // Lucro 13,00 sobre 35,00 = 37,14...%; cobertura 2 de 3 itens = 66,66...%.
        expect(res.body.online.margin).toEqual({
            revenueWithCost: 35,
            cost: 22,
            grossProfit: 13,
            marginPercent: 37.1,
            items: 3,
            itemsWithCost: 2,
            coveragePercent: 66.7,
        });
    });

    it('com venda mas nenhum item com custo, margem nula e cobertura zero', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        const beer = await createProduct({ name: 'Cerveja', price: 10 });
        const at = new Date('2026-11-10T15:00:00Z');

        await createOrder(customer, [{ product: beer, quantity: 2 }], { status: OrderStatus.DELIVERED, createdAt: at });

        const res = await dashboard(admin, NOVEMBER);

        expect(res.body.online.margin).toEqual({
            revenueWithCost: 0,
            cost: 0,
            grossProfit: 0,
            marginPercent: null,
            items: 1,
            itemsWithCost: 0,
            coveragePercent: 0,
        });
    });

    it('sem pedidos, zera tudo sem dividir por zero', async () => {
        const admin = await createAdmin();

        const res = await dashboard(admin, NOVEMBER);

        expect(res.status).toBe(200);
        expect(res.body.online.revenue).toEqual({ products: 0, deliveryFees: 0, total: 0 });
        expect(res.body.online.orderCount).toBe(0);
        expect(res.body.online.averageTicket).toBe(0);
        expect(res.body.online.topProducts).toEqual([]);
        expect(res.body.online.margin).toEqual({
            revenueWithCost: 0,
            cost: 0,
            grossProfit: 0,
            marginPercent: null,
            items: 0,
            itemsWithCost: 0,
            coveragePercent: null,
        });
    });

    it('limita o top a 10 produtos, do mais vendido para o menos', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        const products = [];
        for (let i = 1; i <= 11; i += 1) {
            products.push(await createProduct({ name: `Produto ${String(i).padStart(2, '0')}` }));
        }
        await createOrder(
            customer,
            products.map((product, i) => ({ product, quantity: i + 1 })),
            { createdAt: new Date('2026-11-10T15:00:00Z') },
        );

        const res = await dashboard(admin, NOVEMBER);

        expect(res.body.online.topProducts).toHaveLength(10);
        expect(res.body.online.topProducts[0].name).toBe('Produto 11');
        expect(res.body.online.topProducts.map((p: { name: string }) => p.name)).not.toContain('Produto 01');
    });

    it('sem periodo, usa os ultimos 30 dias contando hoje', async () => {
        const admin = await createAdmin();
        const customer = await createCustomer();
        const product = await createProduct({ price: 12.5 });
        await createOrder(customer, [{ product, quantity: 2 }]);

        const res = await dashboard(admin);

        const today = todayInStore();
        expect(res.status).toBe(200);
        expect(res.body.period).toEqual({ from: addDays(today, -29), to: today, timeZone: 'America/Sao_Paulo' });
        expect(res.body.online.revenue.total).toBe(25);
    });

    it('lista estoque zerado e baixo dos ativos e conta os sem foto', async () => {
        const admin = await createAdmin();
        const zero = await createProduct({ name: 'Zero', stock: 0, imageUrl: 'https://img/zero.jpg' });
        const negative = await createProduct({ name: 'Negativo', stock: -2 });
        await createProduct({ name: 'Inativo', stock: 0, active: false });
        const five = await createProduct({ name: 'Cinco', stock: 5 });
        const one = await createProduct({ name: 'Um', stock: 1 });
        // Com estoque minimo proprio, ele manda no lugar do limiar padrao.
        const belowMin = await createProduct({ name: 'Abaixo do minimo', stock: 8, minStock: 10 });
        await createProduct({ name: 'Acima do minimo', stock: 4, minStock: 2, imageUrl: 'https://img/acima.jpg' });
        await createProduct({ name: 'Seis', stock: 6, imageUrl: '' });
        await createProduct({ name: 'Cheio', stock: 10, imageUrl: 'https://img/cheio.jpg' });

        const res = await dashboard(admin, NOVEMBER);

        expect(res.status).toBe(200);
        expect(res.body.stockAlerts).toEqual({
            lowStockThreshold: 5,
            outOfStock: {
                total: 2,
                items: [
                    { id: negative.id, name: 'Negativo', stock: -2, minStock: 0 },
                    { id: zero.id, name: 'Zero', stock: 0, minStock: 0 },
                ],
            },
            lowStock: {
                total: 3,
                items: [
                    { id: one.id, name: 'Um', stock: 1, minStock: 0 },
                    { id: five.id, name: 'Cinco', stock: 5, minStock: 0 },
                    { id: belowMin.id, name: 'Abaixo do minimo', stock: 8, minStock: 10 },
                ],
            },
        });
        // Negativo, Cinco, Um, Seis e Abaixo do minimo (texto vazio conta como sem foto).
        expect(res.body.productsWithoutImage).toBe(5);
        expect(res.body.pdv).toMatchObject({ lastSyncAt: null, saleCount: 0, revenue: { gross: 0, returns: 0, net: 0 } });
    });
});

describe('Validacao do periodo do dashboard', () => {

    it.each([
        ['data que nao existe', '?from=2026-02-30&to=2026-03-01'],
        // O Date aceita o ano 0000; o date do Postgres nao (era 500).
        ['ano 0000', '?from=0000-01-01&to=0000-01-01'],
        ['ano fora da faixa', '?from=2101-01-01&to=2101-01-02'],
        ['formato errado', '?from=01/11/2026&to=2026-11-30'],
        ['data final antes da inicial', '?from=2026-11-30&to=2026-11-01'],
        ['periodo acima de 366 dias', '?from=2025-01-01&to=2026-01-02'],
        ['so a data inicial', '?from=2026-11-01'],
        ['so a data final', '?to=2026-11-30'],
        ['data repetida (array)', '?from=2026-11-01&from=2026-11-02&to=2026-11-30'],
        ['data final em array', '?from=2026-11-01&to=2026-11-29&to=2026-11-30'],
    ])('recusa %s com 422', async (_case, query) => {
        const admin = await createAdmin();

        const res = await dashboard(admin, query);

        expect(res.status).toBe(422);
        expect(res.body.errors.length).toBeGreaterThan(0);
    });

    it('aceita exatamente 366 dias', async () => {
        const admin = await createAdmin();

        const res = await dashboard(admin, '?from=2024-01-01&to=2024-12-31');

        expect(res.status).toBe(200);
    });

    it('aceita um dia so', async () => {
        const admin = await createAdmin();

        const res = await dashboard(admin, '?from=2026-11-30&to=2026-11-30');

        expect(res.status).toBe(200);
    });
});
