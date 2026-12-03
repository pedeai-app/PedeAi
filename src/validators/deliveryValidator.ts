import { body, ValidationChain } from 'express-validator';

const MAX_MONEY = 99_999_999;
// Maior valor de uma coluna INTEGER do Postgres: acima disso o banco estoura.
export const MAX_ID = 2_147_483_647;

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

// Sem prefixo, os campos ficam na raiz do corpo e sao sempre obrigatorios.
const at = (prefix: string | null, field: string) => (prefix ? `${prefix}.${field}` : field);

// O .if() precisa vir antes das regras: ele so condiciona o que esta depois dele.
const addressText = (prefix: string | null, field: string, label: string, max: number) =>
    single(
        prefix
            ? body(at(prefix, field)).if(body(prefix).exists({ values: 'null' }))
            : body(field),
        `${label} deve ser um único texto.`,
    )
        .isString().withMessage(`${label} é obrigatório.`)
        .trim()
        .isLength({ min: 1, max }).withMessage(`${label} deve ter entre 1 e ${max} caracteres.`);

// Opcional aceita ausente, null e texto vazio; 'falsy' pularia tambem 0 e false,
// que chegariam ao banco como texto.
export const optionalText = (path: string, label: string, max: number) =>
    single(body(path).optional({ values: 'null' }), `${label} deve ser um texto.`)
        .isString().withMessage(`${label} deve ser um texto.`).bail()
        .trim().isLength({ max }).withMessage(`${label} deve ter até ${max} caracteres.`);

// Rua, numero, cidade e estado obrigatorios. Com prefixo, o endereco inteiro e
// opcional: cotacao (address) e fechamento do pedido (deliveryAddress). Sem prefixo,
// os campos ficam na raiz: cadastro de endereco salvo.
export const addressRules = (prefix: string | null) => [
    ...(prefix ? [body(prefix).optional({ values: 'null' }).isObject().withMessage('Endereço inválido.')] : []),
    addressText(prefix, 'street', 'A rua', 150),
    addressText(prefix, 'number', 'O número', 20),
    addressText(prefix, 'city', 'A cidade', 100),
    addressText(prefix, 'state', 'O estado', 2),
    optionalText(at(prefix, 'complement'), 'O complemento', 100),
    optionalText(at(prefix, 'neighborhood'), 'O bairro', 100),
    single(body(at(prefix, 'zipCode')).optional({ values: 'null' }), 'O CEP deve ter 8 dígitos.')
        .isString().withMessage('O CEP deve ter 8 dígitos.').bail()
        // Vazio vale como "sem CEP" (campo deixado em branco no formulario).
        .matches(/^(\d{8})?$/).withMessage('O CEP deve ter 8 dígitos.'),
];

// Endereco salvo escolhido na cotacao ou no pedido; exige login (conferido no controller).
export const addressIdRule = () =>
    single(body('addressId').optional({ values: 'null' }), 'O endereço salvo é inválido.')
        .isInt({ min: 1, max: MAX_ID }).withMessage('O endereço salvo é inválido.')
        .toInt();

const coordinate = (field: string, label: string, limit: number) =>
    single(
        body(`coords.${field}`).if(body('coords').exists({ values: 'null' })),
        `${label} inválida.`,
    )
        .isFloat({ min: -limit, max: limit }).withMessage(`${label} inválida.`)
        .toFloat();

export const quoteValidator = [
    number('subtotal', 'O subtotal', 0, MAX_MONEY),
    body().custom((value) => Boolean(value?.address || value?.coords || value?.addressId))
        .withMessage('Informe o endereço ou a localização.'),
    body('coords').optional({ values: 'null' }).isObject().withMessage('Localização inválida.'),
    ...addressRules('address'),
    addressIdRule(),
    coordinate('latitude', 'Latitude', 90),
    coordinate('longitude', 'Longitude', 180),
];

export const reverseGeocodeValidator = [
    number('latitude', 'A latitude', -90, 90),
    number('longitude', 'A longitude', -180, 180),
];
