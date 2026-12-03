import { body } from 'express-validator';

const MAX_MONEY = 99_999_999;

const number = (field: string, label: string, min: number, max: number) =>
    body(field)
        .isFloat({ min, max }).withMessage(`${label} deve ser um número entre ${min} e ${max}.`)
        .toFloat();

const optionalNumber = (field: string, label: string, min: number, max: number) =>
    body(field)
        .optional({ values: 'null' })
        .isFloat({ min, max }).withMessage(`${label} deve ser um número entre ${min} e ${max}.`)
        .toFloat();

const text = (field: string, label: string, max: number) =>
    body(field)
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
    body('active').optional().isBoolean({ strict: true }).withMessage('O campo ativo deve ser verdadeiro ou falso.'),
];

// O .if() precisa vir antes das regras: ele so condiciona o que esta depois dele.
const addressText = (field: string, label: string, max: number) =>
    body(`address.${field}`)
        .if(body('address').exists({ values: 'null' }))
        .isString().withMessage(`${label} é obrigatório.`)
        .trim()
        .isLength({ min: 1, max }).withMessage(`${label} deve ter entre 1 e ${max} caracteres.`);

const coordinate = (field: string, label: string, limit: number) =>
    body(`coords.${field}`)
        .if(body('coords').exists({ values: 'null' }))
        .isFloat({ min: -limit, max: limit }).withMessage(`${label} inválida.`)
        .toFloat();

export const quoteValidator = [
    number('subtotal', 'O subtotal', 0, MAX_MONEY),
    body().custom((value) => Boolean(value?.address || value?.coords))
        .withMessage('Informe o endereço ou a localização.'),
    body('address').optional({ values: 'null' }).isObject().withMessage('Endereço inválido.'),
    body('coords').optional({ values: 'null' }).isObject().withMessage('Localização inválida.'),
    addressText('street', 'A rua', 150),
    addressText('number', 'O número', 20),
    addressText('city', 'A cidade', 100),
    addressText('state', 'O estado', 2),
    body('address.neighborhood')
        .optional({ values: 'falsy' })
        .isString().trim().isLength({ max: 100 }).withMessage('O bairro deve ter até 100 caracteres.'),
    body('address.zipCode').optional({ values: 'falsy' }).isString().matches(/^\d{8}$/).withMessage('O CEP deve ter 8 dígitos.'),
    coordinate('latitude', 'Latitude', 90),
    coordinate('longitude', 'Longitude', 180),
];

export const reverseGeocodeValidator = [
    number('latitude', 'A latitude', -90, 90),
    number('longitude', 'A longitude', -180, 180),
];
