import { body, param } from "express-validator";

export const addProductValidator = [
    body("productId")
        .notEmpty().withMessage("O produtoId é obrigatório.")
        .isInt({ gt: 0 }).withMessage("O produtoId deve ser um número inteiro válido.")
        .toInt(),

    // toInt: "2" como texto seria concatenado na soma com o que ja esta no carrinho.
    body("quantity")
        .notEmpty().withMessage("A quantidade é obrigatória.")
        .isInt({ gt: 0 }).withMessage("A quantidade deve ser um número inteiro maior que zero.")
        .toInt(),
];

export const cartItemParamValidator = [
    param("itemId")
        .isInt({ gt: 0 }).withMessage("O itemId deve ser um número inteiro válido."),
];

export const updateCartItemValidator = [
    ...cartItemParamValidator,
    body("quantity")
        .notEmpty().withMessage("A quantidade é obrigatória.")
        .isInt({ gt: 0 }).withMessage("A quantidade deve ser um número inteiro maior que zero."),
];
