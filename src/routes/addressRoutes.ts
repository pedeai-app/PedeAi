import { Router } from 'express';
import addressController from '../controllers/addressController';
import { authMiddleware } from '../middlewares/authMiddleware';
import { validate } from '../middlewares/validate';
import { addressIdParamValidator, saveAddressValidator, updateAddressValidator } from '../validators/addressValidator';

const router = Router();

// Enderecos do proprio cliente: qualquer papel logado, sempre escopado pelo token.
router.use(authMiddleware);

router.get('/', addressController.list);
router.post('/', validate(saveAddressValidator), addressController.create);
router.put('/:addressId', validate(updateAddressValidator), addressController.update);
router.patch('/:addressId/primary', validate(addressIdParamValidator), addressController.setPrimary);
router.delete('/:addressId', validate(addressIdParamValidator), addressController.remove);

export default router;
