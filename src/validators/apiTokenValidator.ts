import { body, param } from 'express-validator';
import { CREATABLE_SCOPES } from '../services/apiTokenService';
import { MAX_ID } from './deliveryValidator';

// Validade maxima de um token: um ano. Sem o campo, o token nao expira (so revogando).
export const MAX_EXPIRES_IN_DAYS = 365;

export const createApiTokenValidator = [
    body('name')
        .not().isArray().withMessage('O nome deve ser um único texto.').bail()
        .isString().withMessage('O nome é obrigatório.').bail()
        .trim()
        .isLength({ min: 1, max: 60 }).withMessage('O nome deve ter entre 1 e 60 caracteres.'),
    body('expiresInDays')
        .optional({ values: 'null' })
        .not().isArray().withMessage('A validade deve ser um único número.').bail()
        .isInt({ min: 1, max: MAX_EXPIRES_IN_DAYS })
        .withMessage(`A validade deve ser um número inteiro de dias entre 1 e ${MAX_EXPIRES_IN_DAYS}.`)
        .toInt(),
    body('scope')
        .optional()
        .isString().withMessage('O escopo deve ser um único texto.').bail()
        .isIn([...CREATABLE_SCOPES]).withMessage(`O escopo deve ser um de: ${CREATABLE_SCOPES.join(', ')}.`),
];

export const apiTokenIdParamValidator = [
    param('id').isInt({ min: 1, max: MAX_ID }).withMessage('O id do token deve ser um número inteiro válido.'),
];
