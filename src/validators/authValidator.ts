import { body } from "express-validator";

// Vale para senha nova. O login nao confere tamanho: quem ja tem uma senha menor continua entrando.
const MIN_PASSWORD_LENGTH = 8;
const PASSWORD_TOO_SHORT = `A senha deve ter no mínimo ${MIN_PASSWORD_LENGTH} caracteres.`;

export const registerValidator = [
    body("name")
        .trim()
        .notEmpty().withMessage("O nome é obrigatório.")
        .isLength({ min: 3, max: 150 }).withMessage("O nome deve ter entre 3 e 150 caracteres."),

    // Opcional no cadastro: o CPF e pedido no checkout, para a nota. Quando vier
    // preenchido o formato continua valendo; string vazia conta como ausente.
    body("cpf")
        .optional({ values: "falsy" })
        .trim()
        .matches(/^\d{11}$/).withMessage("O CPF deve conter exatamente 11 dígitos numéricos."),

    body("phone")
        .trim()
        .notEmpty().withMessage("O telefone é obrigatório.")
        .matches(/^\d{10,11}$/).withMessage("O telefone deve conter 10 ou 11 dígitos numéricos."),

    body("address")
        .trim()
        .notEmpty().withMessage("O endereço é obrigatório."),

    body("email")
        .trim()
        .notEmpty().withMessage("O email é obrigatório.")
        .isEmail().withMessage("Email inválido.")
        .normalizeEmail(),

    body("password")
        .notEmpty().withMessage("A senha é obrigatória.")
        .isLength({ min: MIN_PASSWORD_LENGTH }).withMessage(PASSWORD_TOO_SHORT),

    // So o booleano true vale: "true", 1 ou "sim" nao provam que a caixa foi marcada.
    body("acceptPrivacy")
        .custom((value) => value === true)
        .withMessage("Aceite a política de privacidade para criar a conta."),
];

export const changePasswordValidator = [
    body("currentPassword")
        .notEmpty().withMessage("A senha atual é obrigatória."),

    body("newPassword")
        .notEmpty().withMessage("A nova senha é obrigatória.")
        .isLength({ min: MIN_PASSWORD_LENGTH }).withMessage(PASSWORD_TOO_SHORT),
];

// Mesmas regras do cadastro; todos opcionais, mas o que vier nao pode ser vazio.
export const updateProfileValidator = [
    body("name")
        .optional()
        .isString().withMessage("O nome deve ser um texto.")
        .trim()
        .isLength({ min: 3, max: 150 }).withMessage("O nome deve ter entre 3 e 150 caracteres."),

    body("phone")
        .optional()
        .isString().withMessage("O telefone deve ser um texto.")
        .trim()
        .matches(/^\d{10,11}$/).withMessage("O telefone deve conter 10 ou 11 dígitos numéricos."),

    body("address")
        .optional()
        .isString().withMessage("O endereço deve ser um texto.")
        .trim()
        .isLength({ min: 1, max: 255 }).withMessage("O endereço deve ter entre 1 e 255 caracteres."),
];

export const loginValidator = [
    body("email")
        .trim()
        .notEmpty().withMessage("O email é obrigatório.")
        .isEmail().withMessage("Email inválido.")
        .normalizeEmail(),

    body("password")
        .notEmpty().withMessage("A senha é obrigatória."),
];
