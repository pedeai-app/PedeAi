import { body, ValidationChain } from 'express-validator';

const MAX_MONEY = 99_999_999;

// O express-validator valida array item a item e deixa o array passar: [1, 2] viraria
// subtotal e [] nem seria conferido. Todo campo simples recusa array antes das regras.
const single = (chain: ValidationChain, message: string) =>
    chain.not().isArray().withMessage(message).bail();

const number = (field: string, label: string, min: number, max: number) =>
    single(body(field), `${label} deve ser um único número.`)
        .isFloat({ min, max }).withMessage(`${label} deve ser um número entre ${min} e ${max}.`)
        .toFloat();

const optionalNumber = (field: string, label: string, min: number, max: number) =>
    single(body(field).optional({ values: 'null' }), `${label} deve ser um único número.`)
        .isFloat({ min, max }).withMessage(`${label} deve ser um número entre ${min} e ${max}.`)
        .toFloat();

const text = (field: string, label: string, max: number) =>
    single(body(field), `${label} deve ser um único texto.`)
        .isString().withMessage(`${label} é obrigatório.`)
        .trim()
        .isLength({ min: 1, max }).withMessage(`${label} deve ter entre 1 e ${max} caracteres.`);

export const deliveryConfigValidator = [
    text('originAddress', 'O endereço da loja', 255),
    number('originLatitude', 'A latitude', -90, 90),
    number('originLongitude', 'A longitude', -180, 180),
    number('baseFee', 'A taxa base', 0, MAX_MONEY),
    number('baseRadiusKm', 'O raio inicial', 0, 999),
    number('feePerKm', 'O valor por km', 0, MAX_MONEY),
    number('roundingStep', 'O degrau de arredondamento', 0.01, 100),
    number('minOrderAmount', 'O pedido mínimo', 0, MAX_MONEY),
    optionalNumber('maxRadiusKm', 'O raio máximo', 0.01, 999),
    optionalNumber('freeDeliveryAbove', 'O valor para frete grátis', 0, MAX_MONEY),
    single(body('active').optional(), 'O campo ativo deve ser verdadeiro ou falso.')
        .isBoolean({ strict: true }).withMessage('O campo ativo deve ser verdadeiro ou falso.'),
];

// O .if() precisa vir antes das regras: ele so condiciona o que esta depois dele.
const addressText = (prefix: string, field: string, label: string, max: number) =>
    single(
        body(`${prefix}.${field}`).if(body(prefix).exists({ values: 'null' })),
        `${label} deve ser um único texto.`,
    )
        .isString().withMessage(`${label} é obrigatório.`)
        .trim()
        .isLength({ min: 1, max }).withMessage(`${label} deve ter entre 1 e ${max} caracteres.`);

const optionalAddressText = (prefix: string, field: string, label: string, max: number) =>
    single(body(`${prefix}.${field}`).optional({ values: 'falsy' }), `${label} deve ser um texto.`)
        .isString().withMessage(`${label} deve ser um texto.`).bail()
        .trim().isLength({ max }).withMessage(`${label} deve ter até ${max} caracteres.`);

// Endereco opcional: quando vem, rua, numero, cidade e estado sao obrigatorios.
// Serve para a cotacao (address) e para o fechamento do pedido (deliveryAddress).
export const addressRules = (prefix: string) => [
    body(prefix).optional({ values: 'null' }).isObject().withMessage('Endereço inválido.'),
    addressText(prefix, 'street', 'A rua', 150),
    addressText(prefix, 'number', 'O número', 20),
    addressText(prefix, 'city', 'A cidade', 100),
    addressText(prefix, 'state', 'O estado', 2),
    optionalAddressText(prefix, 'complement', 'O complemento', 100),
    optionalAddressText(prefix, 'neighborhood', 'O bairro', 100),
    single(body(`${prefix}.zipCode`).optional({ values: 'falsy' }), 'O CEP deve ter 8 dígitos.')
        .isString().withMessage('O CEP deve ter 8 dígitos.').bail()
        .matches(/^\d{8}$/).withMessage('O CEP deve ter 8 dígitos.'),
];

const coordinate = (field: string, label: string, limit: number) =>
    single(
        body(`coords.${field}`).if(body('coords').exists({ values: 'null' })),
        `${label} inválida.`,
    )
        .isFloat({ min: -limit, max: limit }).withMessage(`${label} inválida.`)
        .toFloat();

export const quoteValidator = [
    number('subtotal', 'O subtotal', 0, MAX_MONEY),
    body().custom((value) => Boolean(value?.address || value?.coords))
        .withMessage('Informe o endereço ou a localização.'),
    body('coords').optional({ values: 'null' }).isObject().withMessage('Localização inválida.'),
    ...addressRules('address'),
    coordinate('latitude', 'Latitude', 90),
    coordinate('longitude', 'Longitude', 180),
];

export const reverseGeocodeValidator = [
    number('latitude', 'A latitude', -90, 90),
    number('longitude', 'A longitude', -180, 180),
];
