import { Router } from 'express';
import ProductController from '../controllers/productController';
import { authMiddleware } from '../middlewares/authMiddleware';
import { roleMiddleware } from '../middlewares/roleMiddleware';
import { validate } from '../middlewares/validate';
import { createProductValidator, updateProductValidator, productIdValidator } from '../validators/productValidator';
import { uploadProductImage } from '../middlewares/uploadProductImage';
import { requirePermission } from '../middlewares/permissionMiddleware';
import { Permission } from '../enum/Permission';
import { Role } from '../enum/Role';

const router = Router();

router.post('/', authMiddleware, roleMiddleware(Role.ADMIN), validate(createProductValidator), ProductController.createProduct);
router.get('/', ProductController.listProducts);
// Antes de '/:id', senao "margins" viraria um id.
router.get('/margins', authMiddleware, requirePermission(Permission.VIEW_REPORTS), ProductController.listProductMargins);
router.get('/:id', ProductController.getProductById);
router.put('/:id', authMiddleware, roleMiddleware(Role.ADMIN), validate(updateProductValidator), ProductController.updateProduct);
router.delete('/:id', authMiddleware, roleMiddleware(Role.ADMIN), ProductController.deleteProduct);

// Foto do produto. O upload vem depois da checagem de ADMIN de proposito: quem nao
// pode enviar e recusado antes de o servidor ler megabytes de corpo.
router.put('/:id/image', authMiddleware, roleMiddleware(Role.ADMIN), validate(productIdValidator), uploadProductImage, ProductController.setImage);
router.delete('/:id/image', authMiddleware, roleMiddleware(Role.ADMIN), validate(productIdValidator), ProductController.removeImage);

export default router;
