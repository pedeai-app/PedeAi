import request from 'supertest';
import app from '../../src/app';
import deliveryService from '../../src/services/deliveryService';
import mapboxProvider from '../../src/services/delivery/mapboxProvider';
import { CustomerAddress } from '../../src/models/CustomerAddress';
import { MAX_ADDRESSES } from '../../src/services/addressService';
import { createAdmin, createCartWith, createCustomer, createProduct, tokenFor } from './helpers/factories';
import { Customer } from '../../src/models/Customer';

const home = {
    label: 'Casa', street: 'Rua das Flores', number: '123', complement: 'ap 4',
    neighborhood: 'Centro', city: 'Curitiba', state: 'PR', zipCode: '80010000',
};

describe('Enderecos do cliente (com banco)', () => {
    let customer: Customer;
    const auth = (who: Customer = customer) => ({ Authorization: `Bearer ${tokenFor(who)}` });
    const save = (body: object, who?: Customer) => request(app).post('/addresses').set(auth(who)).send(body);

    beforeEach(async () => {
        customer = await createCustomer();
    });

    afterEach(() => jest.restoreAllMocks());

    it('cadastra, lista e o primeiro nasce principal', async () => {
        const first = await save(home);
        const second = await save({ ...home, label: 'Trabalho', number: '9' });

        expect(first.status).toBe(201);
        expect(first.body).toMatchObject({ label: 'Casa', isPrimary: true, latitude: null });
        expect(second.body.isPrimary).toBe(false);

        const list = await request(app).get('/addresses').set(auth());
        expect(list.body.map((a: CustomerAddress) => a.label)).toEqual(['Casa', 'Trabalho']);
    });

    it('nao deixa o corpo escolher dono, id ou principal', async () => {
        const other = await createCustomer();

        const res = await save({ ...home, customerId: other.id, id: 999, isPrimary: false });

        expect(res.body).toMatchObject({ customerId: customer.id, isPrimary: true });
        expect(res.body.id).not.toBe(999);
    });

    it('guarda a coordenada do GPS so com latitude e longitude juntas', async () => {
        expect((await save({ ...home, latitude: -25.45, longitude: -49.3 })).body)
            .toMatchObject({ latitude: -25.45, longitude: -49.3 });
        expect((await save({ ...home, latitude: -25.45 })).status).toBe(422);
    });

    it('troca o principal e, ao apagar o principal, o mais antigo assume', async () => {
        const first = (await save(home)).body;
        const second = (await save({ ...home, label: 'Trabalho' })).body;
        const third = (await save({ ...home, label: 'Praia' })).body;

        await request(app).patch(`/addresses/${third.id}/primary`).set(auth());
        expect((await CustomerAddress.findByPk(first.id))!.isPrimary).toBe(false);

        expect((await request(app).delete(`/addresses/${third.id}`).set(auth())).status).toBe(204);
        expect((await CustomerAddress.findByPk(first.id))!.isPrimary).toBe(true);
        expect((await CustomerAddress.findByPk(second.id))!.isPrimary).toBe(false);
    });

    it('marcar de novo o que ja e principal nao apaga o principal', async () => {
        const first = (await save(home)).body;
        await save({ ...home, label: 'Trabalho' });

        expect((await request(app).patch(`/addresses/${first.id}/primary`).set(auth())).status).toBe(200);

        const primaries = await CustomerAddress.count({ where: { customerId: customer.id, isPrimary: true } });
        expect(primaries).toBe(1);
        expect((await CustomerAddress.findByPk(first.id))!.isPrimary).toBe(true);
    });

    it('cadastros simultaneos respeitam o limite e o principal unico', async () => {
        const results = await Promise.all(
            Array.from({ length: MAX_ADDRESSES + 2 }, (_, i) => save({ ...home, number: String(i) })),
        );

        expect(results.filter((r) => r.status === 201)).toHaveLength(MAX_ADDRESSES);
        expect(results.filter((r) => r.status === 400)).toHaveLength(2);
        expect(await CustomerAddress.count({ where: { customerId: customer.id, isPrimary: true } })).toBe(1);
    });

    it('recusa numero em campo de texto e id grande demais', async () => {
        expect((await save({ ...home, zipCode: 0 })).status).toBe(422);
        expect((await save({ ...home, complement: 0 })).status).toBe(422);
        expect((await save({ ...home, label: false })).status).toBe(422);
        expect((await request(app).put('/addresses/99999999999').set(auth()).send(home)).status).toBe(422);
        // Em branco continua valendo como ausente.
        expect((await save({ ...home, zipCode: '', complement: '' })).body).toMatchObject({ zipCode: null, complement: null });
    });

    it('senha temporaria bloqueia os enderecos', async () => {
        const locked = await createCustomer({ temporaryPassword: true });

        expect((await request(app).get('/addresses').set(auth(locked))).status).toBe(403);
    });

    it('endereco de outra pessoa responde 404 em tudo', async () => {
        const other = await createCustomer();
        const theirs = (await save(home, other)).body;

        expect((await request(app).put(`/addresses/${theirs.id}`).set(auth()).send(home)).status).toBe(404);
        expect((await request(app).patch(`/addresses/${theirs.id}/primary`).set(auth())).status).toBe(404);
        expect((await request(app).delete(`/addresses/${theirs.id}`).set(auth())).status).toBe(404);
        expect((await request(app).get('/addresses').set(auth())).body).toEqual([]);
    });

    it('atualiza o endereco inteiro', async () => {
        const saved = (await save(home)).body;

        const res = await request(app).put(`/addresses/${saved.id}`).set(auth())
            .send({ ...home, number: '500', complement: '' });

        expect(res.body).toMatchObject({ number: '500', complement: null, isPrimary: true });
    });

    it(`limita a ${MAX_ADDRESSES} enderecos por cliente`, async () => {
        for (let i = 0; i < MAX_ADDRESSES; i++) {
            await save({ ...home, number: String(i) });
        }

        expect((await save(home)).status).toBe(400);
    });

    it('recusa entrada invalida e exige login', async () => {
        expect((await save({ ...home, street: ['a'] })).status).toBe(422);
        expect((await save({ ...home, zipCode: '80010-000' })).status).toBe(422);
        expect((await save({ ...home, street: 'R'.repeat(150), complement: 'C'.repeat(100) })).status).toBe(422);
        expect((await request(app).get('/addresses')).status).toBe(401);
    });

    describe('na cotacao e no pedido', () => {
        let geocode: jest.SpyInstance;

        beforeEach(async () => {
            geocode = jest.spyOn(mapboxProvider, 'geocode').mockResolvedValue({ latitude: -25.45, longitude: -49.3 });
            jest.spyOn(mapboxProvider, 'distanceKm').mockResolvedValue(2.3);
            const admin = await createAdmin();
            await deliveryService.saveConfig({
                originAddress: 'Rua da Loja, 1', originLatitude: -25.4284, originLongitude: -49.2733,
                baseFee: 5, baseRadiusKm: 1, feePerKm: 2, roundingStep: 0.5, minOrderAmount: 30,
                maxRadiusKm: null, freeDeliveryAbove: null, active: true,
            }, admin.id);
        });

        const quote = (body: object, headers: Record<string, string> = {}) =>
            request(app).post('/delivery/quote').set('cf-connecting-ip', `10.9.0.${Math.floor(Math.random() * 250)}`)
                .set(headers).send(body);

        it('cota pelo endereco salvo do proprio cliente', async () => {
            const saved = (await save(home)).body;

            const res = await quote({ subtotal: 50, addressId: saved.id }, auth());

            expect(res.body).toMatchObject({ eligible: true, deliveryFee: 8 });
            expect(geocode.mock.calls[0][0]).toMatchObject({ street: 'Rua das Flores', number: '123' });
        });

        it('endereco salvo exige login e so vale o proprio', async () => {
            const other = await createCustomer();
            const theirs = (await save(home, other)).body;

            expect((await quote({ subtotal: 50, addressId: theirs.id })).status).toBe(401);
            expect((await quote({ subtotal: 50, addressId: theirs.id }, auth())).status).toBe(404);
            expect(geocode).not.toHaveBeenCalled();
        });

        it('na cotacao com token, senha temporaria bloqueia', async () => {
            const locked = await createCustomer({ temporaryPassword: true });

            expect((await quote({ subtotal: 50, addressId: 1 }, auth(locked))).status).toBe(403);
        });

        it('no pedido, o endereco salvo manda e a coordenada salva nao substitui a rua', async () => {
            const saved = (await save({ ...home, latitude: -25.0, longitude: -49.0 })).body;
            await createCartWith(customer, await createProduct({ price: 20, stock: 10 }), 2);
            const typed = { street: 'Outra Rua', number: '1', city: 'Curitiba', state: 'PR' };

            const res = await request(app).post('/orders/checkout').set(auth())
                .send({ addressId: saved.id, deliveryAddress: typed });

            expect(res.status).toBe(201);
            expect(res.body.deliveryAddress).toContain('Rua das Flores, 123');
            expect(geocode.mock.calls[0][0]).toMatchObject({ street: 'Rua das Flores', number: '123' });
        });

        it('fecha o pedido no endereco salvo e recusa o de outra pessoa', async () => {
            const saved = (await save(home)).body;
            const product = await createProduct({ price: 20, stock: 10 });
            await createCartWith(customer, product, 2);

            const other = await createCustomer();
            const theirs = (await save(home, other)).body;
            const denied = await request(app).post('/orders/checkout').set(auth()).send({ addressId: theirs.id });
            expect(denied.status).toBe(404);

            const res = await request(app).post('/orders/checkout').set(auth()).send({ addressId: saved.id });
            expect(res.status).toBe(201);
            expect(res.body.deliveryAddress).toBe('Rua das Flores, 123 - ap 4, Centro, Curitiba/PR, CEP 80010000');
            expect(Number(res.body.deliveryFee)).toBe(8);
        });
    });
});
