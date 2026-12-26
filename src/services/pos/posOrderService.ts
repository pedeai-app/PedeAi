import { Op } from "sequelize";
import { Customer } from "../../models/Customer";
import { Order } from "../../models/Order";
import { OrderItem } from "../../models/OrderItem";
import { Product } from "../../models/Product";
import { CustomerStatus } from "../../enum/CustomerStatus";
import { OrderStatus } from "../../enum/OrderStatus";
import { Origin } from "../../enum/Origin";
import { Permission } from "../../enum/Permission";
import { AccessError } from "../accessError";
import orderService, { StatusChangeInput } from "../orderService";
import { nextStatuses } from "../orderTransitions";
import permissionService from "../permissionService";

const FINAL_STATUSES = [OrderStatus.DELIVERED, OrderStatus.CANCELLED];
const MAX_OPEN_ORDERS = 100;

const optionalMoney = (value: number | null) => (value === null ? null : Number(value).toFixed(2));

class PosOrderService {

    // Pedidos do site ainda abertos, o mais antigo primeiro. nextStatuses vai junto para
    // a sequencia do pedido ter um dono so, a API.
    async listOpen() {
        const orders = await Order.findAll({
            where: { status: { [Op.notIn]: FINAL_STATUSES } },
            include: [
                { model: Customer, attributes: ["phone"] },
                {
                    model: OrderItem,
                    attributes: ["quantity", "unitPrice"],
                    include: [{ model: Product, attributes: ["name"] }],
                },
            ],
            order: [["id", "ASC"], [{ model: OrderItem, as: "items" }, "id", "ASC"]],
            limit: MAX_OPEN_ORDERS,
        });

        return orders.map((order) => ({
            id: order.id,
            status: order.status,
            nextStatuses: nextStatuses(order.status, order.deliveryType),
            deliveryType: order.deliveryType,
            customerName: order.customerName,
            customerPhone: order.customer?.phone ?? null,
            deliveryAddress: order.deliveryAddress,
            deliveryFee: optionalMoney(order.deliveryFee),
            totalAmount: Number(order.totalAmount).toFixed(2),
            createdAt: order.createdAt,
            items: order.items.map((item) => ({
                name: item.product?.name ?? "Produto",
                quantity: item.quantity,
                unitPrice: Number(item.unitPrice).toFixed(2),
            })),
        }));
    }

    // Quem age e o operador que digitou o PIN no balcao, nao o dono do token. O papel e a
    // permissao sao conferidos no banco, como no requirePermission.
    async changeStatus(orderId: number, input: StatusChangeInput, operatorId: number) {
        const operator = await Customer.findByPk(operatorId, { attributes: ["id", "role", "status"] });
        if (
            !operator
            || operator.status !== CustomerStatus.ACTIVE
            || !(await permissionService.hasPermission(operator, Permission.MANAGE_ORDERS))
        ) {
            throw new AccessError("INVALID", "Este operador não pode atender pedidos do site.");
        }
        const order = await orderService.changeStatus(orderId, input, operatorId, { origin: Origin.PDV });
        return { id: order.id, status: order.status };
    }
}

export default new PosOrderService();
