import { Router } from "express";
import authController from "../controllers/authController";
import { authMiddleware, authAllowingTemporaryPassword } from "../middlewares/authMiddleware";
import { validate } from "../middlewares/validate";
import { loginLimiter, registerLimiter } from "../middlewares/rateLimiter";
import {
    registerValidator,
    loginValidator,
    changePasswordValidator,
    updateProfileValidator,
} from "../validators/authValidator";

const router = Router();

router.post('/register', registerLimiter, validate(registerValidator), authController.register);
router.post('/login', loginLimiter, validate(loginValidator), authController.login);
router.post('/change-password', authAllowingTemporaryPassword, validate(changePasswordValidator), authController.changePassword);
router.get('/profile', authAllowingTemporaryPassword, authController.profile);
router.put('/profile', authMiddleware, validate(updateProfileValidator), authController.updateProfile);

export default router;
