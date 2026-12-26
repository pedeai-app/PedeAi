import { Cart } from "../models/Cart";
import { CartItem } from "../models/CartItem";
import { Product } from "../models/Product";
import { Category } from "../models/Category";
import { isProductAvailable } from "./productAvailability";
import { currentPrice } from "./productPrice";

export class CartItemNotFoundError extends Error {
    constructor() {
        super("Item não encontrado.");
    }
}

// O carrinho vale o preco de hoje. O gravado no item e o de quando ele entrou e
// serve so para avisar o cliente da mudanca; a leitura nao escreve nada.
function withCurrentPrice(item: any, current: number = item.unitPrice) {
    return Number(current) === Number(item.unitPrice)
        ? item
        : { ...item, unitPrice: current, previousUnitPrice: item.unitPrice };
}

function withCurrentPrices(cart: Cart) {
    const json = cart.toJSON();

    return {
        ...json,
        items: (json.items ?? []).map((item: any) => withCurrentPrice(item, item.product ? currentPrice(item.product) : undefined)),
    };
}

class CartService {

    async addProduct(
        customerId: number,
        productId: number,
        quantity: number
    ) { 


        if (quantity <= 0){
            throw new Error("Quantidade deve ser maior que zero");
        }

        const product = await Product.findByPk(productId, { include: [{ model: Category }] });

        if (!product) {
            throw new Error("Produto não encontrado.");
    }

        // A tela do catalogo ja nao mostra inativos, mas a regra precisa valer aqui:
        // quem chama a API direto, ou tem um link antigo aberto, passaria por cima.
        if (!isProductAvailable(product, product.category)) {
            throw new Error("Este produto não está disponível no momento.");
        }

        if (product.stock < quantity){
            throw new Error("Estoque insuficiente");
        }

        let cart = await Cart.findOne({ where: { customerId } });

        if (!cart) { 
            cart = await Cart.create({ customerId });
        }

        const existingItem = await CartItem.findOne({
            where: {
                cartId: cart.id,
                productId
            }
        });

        if (existingItem) {
            // O estoque vale para o total no carrinho, nao so para o que chega agora.
            if (product.stock < existingItem.quantity + quantity) {
                throw new Error(`Estoque insuficiente. Você já tem ${existingItem.quantity} no carrinho.`);
            }

            existingItem.quantity += quantity;
            // Quem adiciona de novo esta vendo o preco de hoje.
            existingItem.unitPrice = currentPrice(product);

            await existingItem.save();

            return existingItem;

        } 

        return await CartItem.create({
            cartId: cart.id,
            productId,
            quantity,
            unitPrice: currentPrice(product)
        });
}

async getCart(customerId: number) {

            const cart = await Cart.findOne({
                where: { customerId },
                include: [{
                    model: CartItem,
                    include: [Product]
                }],
                // Sem ordem explicita, o Postgres muda a linha de lugar apos um update.
                order: [[{ model: CartItem, as: "items" }, "id", "ASC"]],
            });

            if (!cart) {
                throw new Error("Carrinho não encontrado");
            }

            return withCurrentPrices(cart);
        }

async updateQuantity(customerId: number, itemId: number, quantity: number) {
    const cart = await Cart.findOne({ where: { customerId } });
    const item = cart
        ? await CartItem.findOne({ where: { id: itemId, cartId: cart.id } })
        : null;

    if (!item) {
        throw new CartItemNotFoundError();
    }

    const product = await Product.findByPk(item.productId, { include: [{ model: Category }] });

    if (!product || !isProductAvailable(product, product.category)) {
        throw new Error("Este produto não está disponível no momento.");
    }

    // Diminuir e sempre permitido: e como o cliente se ajusta a um estoque que caiu.
    if (quantity > item.quantity && product.stock < quantity) {
        throw new Error("Estoque insuficiente");
    }

    item.quantity = quantity;
    await item.save();
    // Precos como no GET /cart. O produto nao vem junto: a tela mantem o que tem.
    return withCurrentPrice(item.toJSON(), currentPrice(product));
}

async removeProduct(customerId: number, itemId: number) {
    const cart = await Cart.findOne({ where: { customerId } });

    if (!cart) {
        throw new Error("Item não encontrado.");
    }

    const item = await CartItem.findOne({
        where: { id: itemId, cartId: cart.id }
    });

    if (!item) {
        throw new Error("Item não encontrado.");
    }

    await item.destroy();

    return { message: "Produto removido do carrinho." };
    }

async clearCart(customerId: number) {
    
    const cart = await Cart.findOne({ where: { customerId } });

    if (!cart) {
        throw new Error("Carrinho não encontrado.");
    }

    await CartItem.destroy({ where: { cartId: cart.id } });
    return { message: "Carrinho limpo." };
    }

}
export default new CartService();