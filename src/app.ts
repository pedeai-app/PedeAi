import express from "express";
import cors from "cors";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { apiLimiter } from "./middlewares/rateLimiter";
import { apiTokenLimiter, restrictApiTokenScope } from "./middlewares/apiTokenScope";
import { PROXY_HOPS } from "./config/proxy";
import { swaggerSpec } from "./config/swagger";
import customerRoutes from './routes/customerRoutes';
import productRoutes from './routes/productRoutes';
import categoryRoutes from './routes/categoryRoutes';
import cartRoutes from "./routes/cartRoutes";
import orderRoutes from "./routes/orderRoutes";
import authRoutes from "./routes/authRoutes"
import deliveryRoutes from "./routes/deliveryRoutes";
import addressRoutes from './routes/addressRoutes';
import paymentMethodRoutes from './routes/paymentMethodRoutes';
import holidayRoutes from './routes/holidayRoutes';
import operatorRoutes from './routes/operatorRoutes';
import apiTokenRoutes from './routes/apiTokenRoutes';
import reportRoutes from './routes/reportRoutes';
import auditLogRoutes from './routes/auditLogRoutes';
import storeHoursRoutes from './routes/storeHoursRoutes';
import stockMovementRoutes from './routes/stockMovementRoutes';
import purchaseRoutes from './routes/purchaseRoutes';
import pushRoutes from './routes/pushRoutes';
import posRoutes from './routes/posRoutes';
import { notFoundHandler, errorHandler } from "./middlewares/errorHandler";

const app = express();

// Precisa vir antes de qualquer middleware que leia req.ip — o rate limit e o
// principal. Ver src/config/proxy.ts para o porque do valor.
app.set("trust proxy", PROXY_HOPS);

// Sinal de vida para quem sobe a API: a Cloudflare consulta esta rota ate o
// container responder, antes de mandar trafego. Nao toca no banco de proposito —
// o Neon dorme quando ninguem consulta, e uma checagem de saude que o acordasse
// gastaria as horas do plano gratis sem nenhum visitante. Vem antes do rate limit
// para as checagens nao disputarem a cota de ninguem.
app.get("/ping", (_req, res) => {
    res.type("text/plain").send("ok");
});

// Documentacao Swagger em /docs (spec em JSON em /docs.json). Montada antes do
// helmet global porque a Swagger UI usa scripts/estilos inline que a CSP
// estrita do helmet bloquearia.
// So fora de producao: publica, ela entrega o mapa das rotas, inclusive as de admin.
if (process.env.NODE_ENV !== "production") {
    app.get("/docs.json", (_req, res) => res.json(swaggerSpec));
    app.use("/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));
}

app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN || "*" }));
// O lote de vendas do PDV passa dos 100 KB padrao quando a loja fica horas sem internet.
app.use('/pos', express.json({ limit: '1mb' }));
app.use(express.json());
app.use(apiLimiter);
// Token de API (`pedeai_...`): limite proprio e escopo de leitura imposto aqui,
// antes de qualquer rota, inclusive as publicas. Ver src/middlewares/apiTokenScope.ts.
app.use(apiTokenLimiter, restrictApiTokenScope);

app.use('/customers', customerRoutes);
app.use('/products', productRoutes);
app.use('/categories', categoryRoutes);
app.use('/cart', cartRoutes);
app.use('/orders', orderRoutes);
app.use('/auth', authRoutes);
app.use('/delivery', deliveryRoutes);
app.use('/addresses', addressRoutes);
app.use('/payment-methods', paymentMethodRoutes);
app.use('/holidays', holidayRoutes);
app.use('/operators', operatorRoutes);
app.use('/api-tokens', apiTokenRoutes);
app.use('/reports', reportRoutes);
app.use('/audit-logs', auditLogRoutes);
app.use('/store-hours', storeHoursRoutes);
app.use('/stock-movements', stockMovementRoutes);
app.use('/purchases', purchaseRoutes);
app.use('/push', pushRoutes);
app.use('/pos', posRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
