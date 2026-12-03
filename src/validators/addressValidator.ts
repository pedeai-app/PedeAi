import { body, param } from 'express-validator';
import { addressRules, MAX_ID, optionalText } from './deliveryValidator';
import { ADDRESS_TOO_LONG, fitsAddressColumn } from '../utils/formatAddress';

const coordinate = (field: string, label: string, limit: number) =>
    body(field)
        .optional({ values: 'null' })
        .not().isArray().withMessage(`${label} inválida.`).bail()
        .isFloat({ min: -limit, max: limit }).withMessage(`${label} inválida.`)
        .toFloat();

// latitude e longitude vem do GPS do aparelho, as duas juntas ou nenhuma.
const coordinatesTogether = body().custom((value) => {
    const has = (v: unknown) => v !== undefined && v !== null;
    return has(value?.latitude) === has(value?.longitude);
}).withMessage('Envie latitude e longitude juntas.');

export const addressIdParamValidator = [
    param('addressId').isInt({ min: 1, max: MAX_ID }).withMessage('O id do endereço deve ser um número inteiro válido.'),
];

export const saveAddressValidator = [
    optionalText('label', 'O apelido', 60),
    ...addressRules(null),
    coordinate('latitude', 'Latitude', 90),
    coordinate('longitude', 'Longitude', 180),
    coordinatesTogether,
    // Vai virar o endereco de um pedido: precisa caber na coluna dele.
    body().custom(fitsAddressColumn).withMessage(ADDRESS_TOO_LONG),
];

export const updateAddressValidator = [...addressIdParamValidator, ...saveAddressValidator];
