import { body, param } from "express-validator";
import { MAX_ID } from "./deliveryValidator";
import { MAX_STOCK } from "../utils/stockLimits";

// Teto do INTEGER do Postgres (o mesmo do id). Array recusado antes da regra: o
// isInt confere item a item e deixaria [1, 2] chegar ao banco.
const minStock = () =>
    body("minStock")
        .optional()
        .not().isArray().withMessage("O estoque mínimo deve ser um único número.").bail()
        .isInt({ min: 0, max: MAX_ID }).withMessage("O estoque mínimo deve ser um número inteiro maior ou igual a zero.")
        .toInt();

// Nulo tira a promocao. Se e menor que o preco normal, quem confere e o service: na
// edicao o preco normal pode nao vir no corpo.
const promotionalPrice = () =>
    body("promotionalPrice")
        .optional({ values: "null" })
        .not().isArray().withMessage("O preço promocional deve ser um único número.").bail()
        .isFloat({ gt: 0 }).withMessage("O preço promocional deve ser um número maior que zero.");

export const productIdValidator = [
    param("id")
        .isInt({ gt: 0 }).withMessage("O id deve ser um número inteiro válido."),
];

export const createProductValidator = [
    body("name")
        .trim()
        .notEmpty().withMessage("O nome é obrigatório.")
        .isLength({ min: 2, max: 255 }).withMessage("O nome deve ter entre 2 e 255 caracteres."),

    body("description")
        .optional()
        .trim()
        .isString().withMessage("A descrição deve ser um texto."),

    body("price")
        .notEmpty().withMessage("O preço é obrigatório.")
        .isFloat({ gt: 0 }).withMessage("O preço deve ser um número maior que zero."),

    promotionalPrice(),

    body("stock")
        .optional()
        .not().isArray().withMessage("O estoque deve ser um único número.").bail()
        .isInt({ min: 0, max: MAX_STOCK }).withMessage(`O estoque deve ser um número inteiro de 0 a ${MAX_STOCK}.`)
        // Numero de verdade: o service soma e subtrai, e "5" - 3 nao e o que parece.
        .toInt(),

    minStock(),

    body("imageUrl")
        .optional()
        .trim()
        .isURL().withMessage("A imagem deve ser uma URL válida."),

    body("active")
        .optional()
        .isBoolean().withMessage("O campo ativo deve ser verdadeiro ou falso."),

    body("categoryId")
        .optional({ nullable: true })
        .isInt({ min: 1 }).withMessage("A categoria deve ser um id válido."),
];

export const updateProductValidator = [
    body("name")
        .optional()
        .trim()
        .isLength({ min: 2, max: 255 }).withMessage("O nome deve ter entre 2 e 255 caracteres."),

    body("description")
        .optional()
        .trim()
        .isString().withMessage("A descrição deve ser um texto."),

    body("price")
        .optional()
        .isFloat({ gt: 0 }).withMessage("O preço deve ser um número maior que zero."),

    promotionalPrice(),

    body("stock")
        .optional()
        .not().isArray().withMessage("O estoque deve ser um único número.").bail()
        .isInt({ min: 0, max: MAX_STOCK }).withMessage(`O estoque deve ser um número inteiro de 0 a ${MAX_STOCK}.`)
        // Numero de verdade: o service soma e subtrai, e "5" - 3 nao e o que parece.
        .toInt(),

    minStock(),

    body("imageUrl")
        .optional()
        .trim()
        .isURL().withMessage("A imagem deve ser uma URL válida."),

    body("active")
        .optional()
        .isBoolean().withMessage("O campo ativo deve ser verdadeiro ou falso."),

    body("categoryId")
        .optional({ nullable: true })
        .isInt({ min: 1 }).withMessage("A categoria deve ser um id válido."),
];
