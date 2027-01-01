import { Op } from "sequelize";
import { Category } from "../../models/Category";
import { Customer } from "../../models/Customer";
import { Holiday } from "../../models/Holiday";
import { PaymentMethod } from "../../models/PaymentMethod";
import { Product } from "../../models/Product";
import { UserPermission } from "../../models/UserPermission";
import { CustomerStatus } from "../../enum/CustomerStatus";
import { Role } from "../../enum/Role";
import { counterPrices } from "../productPrice";

// Exige o produto lido com o custo (scope withCost) ou recem-criado.
export function toCatalogProduct(product: Product, category: string | null) {
    const { price, regularPrice } = counterPrices(product);
    return {
        id: product.id,
        name: product.name,
        code: product.pdvCode ?? null,
        category,
        price: Number(price).toFixed(2),
        regularPrice: regularPrice === null ? null : Number(regularPrice).toFixed(2),
        averageCost: product.averageCost ?? null,
        stock: product.stock,
    };
}

class PosCatalogService {

    /**
     * Tudo o que o PDV precisa para vender sem internet. So o que esta ativo: o PDV
     * desativa la o que deixou de vir. O hash do PIN vai porque o login do balcao
     * confere sem a API; por isso a rota so aceita o token do PDV.
     */
    async load() {
        const [products, operators, paymentMethods, holidays] = await Promise.all([
            Product.scope("withCost").findAll({
                where: { active: true },
                attributes: ["id", "name", "price", "promotionalPrice", "promotionAtCounter", "stock", "averageCost", "pdvCode"],
                include: [{ model: Category, attributes: ["name"] }],
                order: [["id", "ASC"]],
            }),
            Customer.scope("withPin").findAll({
                where: { role: [Role.ADMIN, Role.CASHIER], status: CustomerStatus.ACTIVE, pinHash: { [Op.ne]: null } },
                attributes: ["id", "name", "role", "pinHash"],
                order: [["id", "ASC"]],
            }),
            PaymentMethod.findAll({ where: { active: true }, order: [["name", "ASC"], ["id", "ASC"]] }),
            Holiday.findAll({ attributes: ["id", "date", "description"], order: [["date", "ASC"]] }),
        ]);
        const extras = await UserPermission.findAll({
            where: { userId: operators.map((operator) => operator.id) },
            attributes: ["userId", "permission"],
        });

        return {
            products: products.map((product) =>
                toCatalogProduct(product, (product.get("category") as Category | null)?.name ?? null)),
            operators: operators.map((operator) => ({
                id: operator.id,
                name: operator.name,
                role: operator.role,
                pinHash: operator.pinHash,
                extraPermissions: extras.filter((extra) => extra.userId === operator.id).map((extra) => extra.permission),
            })),
            paymentMethods: paymentMethods.map((method) => ({
                id: method.id,
                name: method.name,
                baseType: method.baseType,
                feePercentage: method.feePercentage.toFixed(2),
                settlementTerm: method.settlementTerm,
                settlementTermUnit: method.settlementTermUnit,
                availableIn: method.availableIn,
            })),
            holidays: holidays.map(({ id, date, description }) => ({ id, date, description })),
        };
    }
}

export default new PosCatalogService();
