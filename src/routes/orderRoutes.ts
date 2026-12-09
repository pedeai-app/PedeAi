import { Router } from 'express';
import OrderController from '../controllers/orderController';
import { authMiddleware } from '../middlewares/authMiddleware';
import { requirePermission } from '../middlewares/permissionMiddleware';
import { validate } from '../middlewares/validate';
import { checkoutLimiter } from '../middlewares/rateLimiter';
import { orderIdParamValidator, updateStatusValidator, listOrdersValidator, checkoutValidator, rejectOrderValidator, customerCancelValidator } from '../validators/orderValidator';
import { Permission } from '../enum/Permission';

const manageOrders = requirePermission(Permission.MANAGE_ORDERS);

const router = Router();

router.get('/', authMiddleware, manageOrders, validate(listOrdersValidator), OrderController.listOrders);
router.get('/my-orders', authMiddleware, OrderController.listCustomerOrders);
// Token de API nao cancela: o escopo READ_ONLY do app.ts recusa POST antes daqui.
router.get('/my-orders/:orderId', authMiddleware, validate(orderIdParamValidator), OrderController.getCustomerOrder);
router.post('/my-orders/:orderId/cancel', authMiddleware, validate(customerCancelValidator), OrderController.cancelByCustomer);
router.get('/pending-count', authMiddleware, manageOrders, OrderController.countPending);
router.get('/:orderId', authMiddleware, manageOrders, validate(orderIdParamValidator), OrderController.getOrderById);
router.post('/checkout', authMiddleware, checkoutLimiter, validate(checkoutValidator), OrderController.checkout);
router.post('/:orderId/accept', authMiddleware, manageOrders, validate(orderIdParamValidator), OrderController.accept);
router.post('/:orderId/reject', authMiddleware, manageOrders, validate(rejectOrderValidator), OrderController.reject);
router.patch('/:orderId/status', authMiddleware, manageOrders, validate(updateStatusValidator), OrderController.updateOrderStatus);


export default router;
