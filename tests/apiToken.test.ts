import request from 'supertest';
import app from '../src/app';
import { ApiToken } from '../src/models/ApiToken';
import { ApiTokenScope } from '../src/enum/ApiTokenScope';
import { isAllowedForScope } from '../src/middlewares/apiTokenScope';
import {
    API_TOKEN_PREFIX,
    hashApiToken,
    isApiTokenCredential,
    isWellFormedApiToken,
    POS_TOKEN_PREFIX,
    scopeFromCredential,
} from '../src/utils/apiTokenFormat';

// Token com o formato certo (43 caracteres base64url depois do prefixo).
const WELL_FORMED = `${API_TOKEN_PREFIX}${'a'.repeat(43)}`;

// Estes testes respondem antes do banco: formato errado nao consulta tokens_api, e
// o escopo de leitura e decidido so pelo header.
describe('Token de API (sem banco)', () => {
    let findOne: jest.SpyInstance;

    beforeEach(() => {
        findOne = jest.spyOn(ApiToken, 'findOne');
    });

    afterEach(() => jest.restoreAllMocks());

    describe('formato', () => {
        it('reconhece o prefixo e exige 43 caracteres base64url depois dele', () => {
            expect(isApiTokenCredential('pedeai_x')).toBe(true);
            expect(isApiTokenCredential('eyJhbGciOi')).toBe(false);
            expect(isWellFormedApiToken(WELL_FORMED)).toBe(true);
            expect(isWellFormedApiToken(`${API_TOKEN_PREFIX}${'a'.repeat(42)}`)).toBe(false);
            expect(isWellFormedApiToken(`${API_TOKEN_PREFIX}${'a'.repeat(44)}`)).toBe(false);
            expect(isWellFormedApiToken(`${API_TOKEN_PREFIX}${'a'.repeat(42)}=`)).toBe(false);
            expect(isWellFormedApiToken(`${API_TOKEN_PREFIX}${'a'.repeat(42)}+`)).toBe(false);
            expect(isWellFormedApiToken(`PEDEAI_${'a'.repeat(43)}`)).toBe(false);
        });

        it('guarda o hash SHA-256 em hexadecimal', () => {
            expect(hashApiToken(WELL_FORMED)).toMatch(/^[0-9a-f]{64}$/);
            expect(hashApiToken(WELL_FORMED)).toBe(hashApiToken(WELL_FORMED));
        });
    });

    describe('prefixo pedeai_ malformado', () => {
        it.each([
            'pedeai_',
            'pedeai_curto',
            `pedeai_${'a'.repeat(42)}!`,
            `pedeai_${'a'.repeat(100)}`,
        ])('responde 401 sem consultar o banco: %s', async (token) => {
            const res = await request(app).get('/customers').set('Authorization', `Bearer ${token}`);

            expect(res.status).toBe(401);
            expect(res.body).toEqual({ message: 'Token inválido' });
            expect(findOne).not.toHaveBeenCalled();
        });

        it('nao cai na verificacao de JWT nem com outro esquema', async () => {
            const res = await request(app).get('/customers').set('Authorization', `Basic ${WELL_FORMED}`);

            expect(res.status).toBe(401);
            expect(res.body).toEqual({ message: 'Token inválido' });
            expect(findOne).not.toHaveBeenCalled();
        });

        it.each([42, 44, 10])('token do PDV com %i caracteres depois do prefixo responde 401 em /pos', async (length) => {
            const res = await request(app).get('/pos/catalog').set('Authorization', `Bearer ${POS_TOKEN_PREFIX}${'a'.repeat(length)}`);

            expect(res.status).toBe(401);
            expect(res.body).toEqual({ message: 'Token inválido' });
            expect(findOne).not.toHaveBeenCalled();
        });

        it('nao vale nas rotas de senha temporaria', async () => {
            const res = await request(app).get('/auth/profile').set('Authorization', `Bearer ${WELL_FORMED}`);

            expect(res.status).toBe(401);
            expect(findOne).not.toHaveBeenCalled();
        });
    });

    describe('escopo de leitura pelo header', () => {
        it.each([
            ['post', '/cart/add'],
            ['post', '/auth/login'],
            ['post', '/auth/register'],
            ['post', '/delivery/reverse-geocode'],
            ['put', '/delivery/config'],
            ['delete', '/customers/1'],
            ['patch', '/addresses/1/primary'],
            ['get', '/api-tokens'],
            ['get', '/API-TOKENS/'],
            ['post', '/api-tokens'],
            ['delete', '/api-tokens/1'],
        ] as const)('barra %s %s com 403 antes de autenticar', async (method, path) => {
            const res = await request(app)[method](path).set('Authorization', `Bearer ${WELL_FORMED}`).send({});

            expect(res.status).toBe(403);
            expect(findOne).not.toHaveBeenCalled();
        });

        it('em /pos o token de leitura ouve que a rota e do PDV', async () => {
            const res = await request(app).get('/pos/catalog').set('Authorization', `Bearer ${WELL_FORMED}`);

            expect(res.status).toBe(403);
            expect(res.body).toEqual({ message: 'Esta rota só aceita o token do PDV.' });
        });

        it('token de leitura sorteado com "pos_" no comeco continua de leitura', () => {
            expect(scopeFromCredential(`pedeai_pos_${'a'.repeat(39)}`)).toBe(ApiTokenScope.READ_ONLY);
            expect(scopeFromCredential(`pedeai_pos_${'a'.repeat(43)}`)).toBe(ApiTokenScope.POS_SYNC);
        });

        it('so libera leitura e a cotacao de frete', () => {
            const readOnly = ApiTokenScope.READ_ONLY;

            expect(isAllowedForScope(readOnly, 'GET', '/products?page=2')).toBe(true);
            expect(isAllowedForScope(readOnly, 'HEAD', '/orders')).toBe(true);
            expect(isAllowedForScope(readOnly, 'POST', '/delivery/quote')).toBe(true);
            expect(isAllowedForScope(readOnly, 'POST', '/Delivery/Quote/?x=1')).toBe(true);
            expect(isAllowedForScope(readOnly, 'POST', '/delivery/quote/extra')).toBe(false);
            expect(isAllowedForScope(readOnly, 'OPTIONS', '/products')).toBe(false);
            expect(isAllowedForScope(readOnly, 'GET', '/api-tokens/1')).toBe(false);
            expect(isAllowedForScope(ApiTokenScope.OPERATIONS_WRITE, 'GET', '/products')).toBe(false);
        });
    });
});
