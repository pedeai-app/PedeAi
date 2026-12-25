import { body, param, ValidationChain } from "express-validator";
import { MAX_ID } from "./deliveryValidator";
import { MAX_PRICE, MAX_STOCK } from "../utils/stockLimits";
import { single, someKnownField } from "./validationRules";

// Teto do INTEGER do Postgres (o mesmo do id). Array recusado antes da regra: o
// isInt confere item a item e deixaria [1, 2] chegar ao banco.
const minStock = () =>
    body("minStock")
        .optional()
        .not().isArray().withMessage("O estoque mínimo deve ser um único número.").bail()
        .isInt({ min: 0, max: MAX_ID }).withMessage("O estoque mínimo deve ser um número inteiro maior ou igual a zero.")
        .toInt();

// Dinheiro no que a coluna DECIMAL(10,2) guarda. Mais casas o Postgres arredondaria por
// conta propria: 0.004 viraria R$ 0,00 na venda, e o log diria um preco que nao foi gravado.
const money = (chain: ValidationChain, label: string) =>
    single(chain, `${label} deve ser um único número.`)
        .isFloat({ min: 0.01, max: MAX_PRICE }).withMessage(`${label} deve ser um número maior que zero e até ${MAX_PRICE}.`).bail()
        .isDecimal({ decimal_digits: "0,2" }).withMessage(`${label} pode ter no máximo 2 casas decimais.`);

// Nulo tira a promocao. Se e menor que o preco normal, quem confere e o service: na
// edicao o preco normal pode nao vir no corpo.
const promotionalPrice = () =>
    money(body("promotionalPrice").optional({ values: "null" }), "O preço promocional");

// strict: so true ou false de verdade, porque o service compara o valor.
const promotionAtCounter = () =>
    single(body("promotionAtCounter").optional(), "O campo da promoção no balcão deve ser um único valor.")
        .isBoolean({ strict: true }).withMessage("O campo da promoção no balcão deve ser verdadeiro ou falso.");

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

    money(body("price").notEmpty().withMessage("O preço é obrigatório.").bail(), "O preço"),

    promotionalPrice(),

    promotionAtCounter(),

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

const UPDATE_FIELDS = [
    "name", "description", "price", "promotionalPrice", "promotionAtCounter", "stock", "minStock", "imageUrl", "active", "categoryId",
] as const;

export const updateProductValidator = [
    someKnownField(UPDATE_FIELDS),

    body("name")
        .optional()
        .trim()
        .isLength({ min: 2, max: 255 }).withMessage("O nome deve ter entre 2 e 255 caracteres."),

    body("description")
        .optional()
        .trim()
        .isString().withMessage("A descrição deve ser um texto."),

    money(body("price").optional(), "O preço"),

    promotionalPrice(),

    promotionAtCounter(),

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
