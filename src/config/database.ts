import { Sequelize } from 'sequelize-typescript';
import { Customer } from '../models/Customer';
import { Product } from '../models/Product';
import { Cart } from '../models/Cart';
import { CartItem } from '../models/CartItem';
import { OrderItem } from '../models/OrderItem';
import { Order } from '../models/Order';
import { Category } from '../models/Category';
import { UserPermission } from '../models/UserPermission';
import { AuditLog } from '../models/AuditLog';
import { DeliveryConfig } from '../models/DeliveryConfig';
import { CustomerAddress } from '../models/CustomerAddress';
import { PaymentMethod } from '../models/PaymentMethod';
import { Holiday } from '../models/Holiday';
import { ApiToken } from '../models/ApiToken';
import { OrderStatusChange } from '../models/OrderStatusChange';
import { StockMovement } from '../models/StockMovement';
import { Purchase } from '../models/Purchase';
import { PurchaseItem } from '../models/PurchaseItem';
import { RateLimitCounter } from '../models/RateLimitCounter';
import { StoreShift } from '../models/StoreShift';
import { PushSubscription } from '../models/PushSubscription';
import { CashSession } from '../models/CashSession';
import { CashMovement } from '../models/CashMovement';
import { CashClosing } from '../models/CashClosing';
import { Sale } from '../models/Sale';
import { SaleItem } from '../models/SaleItem';
import { SaleReturn } from '../models/SaleReturn';
import { SaleReturnItem } from '../models/SaleReturnItem';
import { Refund } from '../models/Refund';
import { SalePayment } from '../models/SalePayment';

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
    throw new Error('DATABASE_URL não definida nas variáveis de ambiente.');
}

export const sequelize = new Sequelize(databaseUrl, {
    dialect: 'postgres',
    logging: false,
    models: [Customer, Product, Cart, CartItem, Order, OrderItem, Category, UserPermission, AuditLog, DeliveryConfig, CustomerAddress, PaymentMethod, Holiday, ApiToken, OrderStatusChange, RateLimitCounter, StoreShift, StockMovement, Purchase, PurchaseItem, PushSubscription, CashSession, CashMovement, CashClosing, Sale, SaleItem, SalePayment, SaleReturn, SaleReturnItem, Refund],
});