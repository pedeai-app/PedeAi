import request from 'supertest';
import app from '../../src/app';
import mapboxProvider from '../../src/services/delivery/mapboxProvider';
import { AuditLog } from '../../src/models/AuditLog';
import { createAdmin, createCustomer, tokenFor } from './helpers/factories';

const config = {
    originAddress: 'Rua da Loja, 1',
    originLatitude: -25.4284,
    originLongitude: -49.2733,
    baseFee: 5,
    baseRadiusKm: 1,
    feePerKm: 2,
    roundingStep: 0.5,
    minOrderAmount: 30,
};
const address = { street: 'Rua das Flores', number: '123', city: 'Curitiba', state: 'PR' };

describe('Entrega (com banco, mapa simulado)', () => {
    let distance: jest.SpyInstance;
    let geocode: jest.SpyInstance;

    beforeEach(() => {
        geocode = jest.spyOn(mapboxProvider, 'geocode').mockResolvedValue({ latitude: -25.45, longitude: -49.3 });
        distance = jest.spyOn(mapboxProvider, 'distanceKm').mockResolvedValue(2.3);
    });

    afterEach(() => jest.restoreAllMocks());

    async function save(extra: object = {}) {
        const admin = await createAdmin();
        return request(app).put('/delivery/config')
            .set('Authorization', `Bearer ${tokenFor(admin)}`)
            .send({ ...config, ...extra });
    }

    // Cada cotacao vem de um visitante diferente, para o limite nao interferir.
    let visitor = 0;
    const quote = (body: object) =>
        request(app).post('/delivery/quote').set('cf-connecting-ip', `10.0.0.${++visitor}`)
            .set('X-Forwarded-For', `10.1.0.${visitor}`).send(body);

    it('grava a configuracao e registra o antes e o depois', async () => {
        await save();
        const res = await save({ baseFee: 7 });

        expect(res.status).toBe(200);
        expect(res.body.config).toMatchObject({ baseFee: 7, maxRadiusKm: null, active: true });
        const logs = await AuditLog.findAll({ where: { action: 'DELIVERY_CONFIG_CHANGED' } });
        expect(logs).toHaveLength(2);
        expect(logs.map((log) => (log.details as any).before?.baseFee).sort()).toEqual([5, undefined]);
    });

    it('so o admin altera, e o publico nao ve a origem nem os valores', async () => {
        await save();
        const customer = await createCustomer();

        const denied = await request(app).put('/delivery/config')
            .set('Authorization', `Bearer ${tokenFor(customer)}`).send(config);
        const open = await request(app).get('/delivery/config');
        const admin = await createAdmin();
        const full = await request(app).get('/delivery/config').set('Authorization', `Bearer ${tokenFor(admin)}`);

        expect(denied.status).toBe(403);
        expect(open.body.config).toEqual({ active: true, minOrderAmount: 30, freeDeliveryAbove: null, maxRadiusKm: null });
        expect(full.body.config.originLatitude).toBe(config.originLatitude);
    });

    it('recusa configuracao invalida', async () => {
        expect((await save({ roundingStep: 0 })).status).toBe(422);
        expect((await save({ originLatitude: 200 })).status).toBe(422);
    });

    it('calcula o frete pelo endereco', async () => {
        await save();

        const res = await quote({ subtotal: 50, address, coords: { latitude: 0, longitude: 0 } });

        expect(res.body).toEqual({
            eligible: true, minOrderAmount: 30, missingAmount: 0, distanceKm: 2.3,
            deliveryFee: 8, fallbackToWhatsapp: false, reason: null,
        });
        // A coordenada enviada junto nao substitui o endereco.
        expect(distance.mock.calls[0][1]).toEqual({ latitude: -25.45, longitude: -49.3 });
    });

    it('avisa quanto falta para o pedido minimo sem gastar a cota do mapa', async () => {
        await save();

        const res = await quote({ subtotal: 22.5, address });

        expect(res.body).toMatchObject({ eligible: false, missingAmount: 7.5, reason: 'BELOW_MINIMUM' });
        expect(geocode).not.toHaveBeenCalled();
    });

    it('aplica raio maximo e frete gratis', async () => {
        await save({ maxRadiusKm: 2 });
        expect((await quote({ subtotal: 50, address })).body).toMatchObject({ eligible: false, reason: 'OUT_OF_RANGE' });

        await save({ freeDeliveryAbove: 100 });
        expect((await quote({ subtotal: 100, address })).body).toMatchObject({ eligible: true, deliveryFee: 0 });
    });

    it('deixa o frete a combinar quando o mapa falha ou nao acha o endereco', async () => {
        await save();
        jest.spyOn(console, 'error').mockImplementation(() => {});

        geocode.mockResolvedValueOnce(null);
        expect((await quote({ subtotal: 50, address })).body)
            .toMatchObject({ eligible: true, deliveryFee: null, fallbackToWhatsapp: true, reason: 'ADDRESS_NOT_FOUND' });

        distance.mockRejectedValueOnce(new Error('fora do ar'));
        expect((await quote({ subtotal: 50, address })).body)
            .toMatchObject({ deliveryFee: null, reason: 'PROVIDER_UNAVAILABLE' });
    });

    it('sem configuracao, o frete segue combinado na conversa', async () => {
        const res = await quote({ subtotal: 50, address });

        expect(res.body).toMatchObject({ eligible: false, fallbackToWhatsapp: true, reason: 'NOT_CONFIGURED' });
    });

    it('aceita CEP de 8 digitos e recusa outro formato', async () => {
        await save();

        expect((await quote({ subtotal: 50, address: { ...address, zipCode: '80010000' } })).status).toBe(200);
        expect((await quote({ subtotal: 50, address: { ...address, zipCode: '80010-000' } })).status).toBe(422);
    });

    it('nao deixa o corpo escolher o id da configuracao', async () => {
        await save({ id: 999 });

        expect((await request(app).get('/delivery/config')).body.config.active).toBe(true);
    });

    it('antes do primeiro cadastro, mostra nulo ao admin e desligada ao publico', async () => {
        const admin = await createAdmin();

        const full = await request(app).get('/delivery/config').set('Authorization', `Bearer ${tokenFor(admin)}`);
        const open = await request(app).get('/delivery/config');

        expect(full.body.config).toBeNull();
        expect(open.body.config).toMatchObject({ active: false, minOrderAmount: null });
    });

    it('bloqueia o admin com senha temporaria tambem na leitura', async () => {
        const admin = await createAdmin({ temporaryPassword: true });

        const res = await request(app).get('/delivery/config').set('Authorization', `Bearer ${tokenFor(admin)}`);

        expect(res.status).toBe(403);
    });

    it('cota so pela localizacao, sem geocodificar', async () => {
        await save();
        const coords = { latitude: -25.46, longitude: -49.31 };

        const res = await quote({ subtotal: 50, coords, address: null });

        expect(res.body).toMatchObject({ eligible: true, deliveryFee: 8 });
        expect(geocode).not.toHaveBeenCalled();
        expect(distance.mock.calls[0][1]).toEqual(coords);
    });

    it('informa quando a entrega esta desligada', async () => {
        await save({ active: false });

        expect((await quote({ subtotal: 50, address })).body)
            .toMatchObject({ eligible: false, reason: 'DELIVERY_DISABLED' });
    });

    it('aceita campos opcionais em branco', async () => {
        await save();

        const res = await quote({ subtotal: 50, coords: null, address: { ...address, neighborhood: null, zipCode: '' } });

        expect(res.status).toBe(200);
    });

    it('exige endereco completo ou localizacao', async () => {
        expect((await quote({ subtotal: 50 })).status).toBe(422);
        expect((await quote({ subtotal: 50, address: { street: 'Rua A' } })).status).toBe(422);
        expect((await quote({ subtotal: 50, coords: { latitude: -25 } })).status).toBe(422);
    });

    it('localiza o endereco pelo GPS e responde 503 quando o mapa falha', async () => {
        const reverse = jest.spyOn(mapboxProvider, 'reverseGeocode').mockResolvedValue({ street: 'Rua A' });
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const send = () => request(app).post('/delivery/reverse-geocode').send({ latitude: -25.4, longitude: -49.2 });

        expect((await send()).body).toEqual({ address: { street: 'Rua A' } });

        reverse.mockRejectedValue(new Error('fora do ar'));
        expect((await send()).status).toBe(503);
    });
});
