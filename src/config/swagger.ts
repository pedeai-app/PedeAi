// Especificacao OpenAPI 3.0 da API do PedeAi, servida via swagger-ui-express
// em /docs (ver src/app.ts). Mantida de forma centralizada para refletir as
// rotas em src/routes e os validators em src/validators.

const bearerAuth = [{ bearerAuth: [] }];
// Itens de security sao alternativos: JWT ou token de API. Vale nas leituras que
// passam pelo authMiddleware (o token READ_ONLY so faz GET/HEAD e a cotacao).
const bearerOrApiToken = [{ bearerAuth: [] }, { apiTokenAuth: [] }];
// So o token do PDV (escopo POS_SYNC) entra em /pos.
const posToken = [{ posTokenAuth: [] }];
const errorBody = { "application/json": { schema: { $ref: "#/components/schemas/Error" } } };

// Catalogos usados nos schemas de papel e permissao (mesmos valores do codigo).
const ROLES = ["ADMIN", "CUSTOMER", "CASHIER"];
const PAYMENT_BASE_TYPES = ["CASH", "PIX", "DEBIT", "CREDIT"];
const SETTLEMENT_TERM_UNITS = ["BUSINESS_DAYS", "CALENDAR_DAYS"];
const PAYMENT_AVAILABILITY = ["COUNTER", "ONLINE", "BOTH"];
const PERMISSIONS = [
    "OPEN_CASH_SESSION",
    "SELL",
    "CASH_MOVEMENTS",
    "VIEW_EXPECTED_CASH",
    "RETURN_OPEN_SESSION_SALE",
    "RETURN_CLOSED_SESSION_SALE",
    "REGISTER_PURCHASE",
    "MANAGE_REGISTRATIONS",
    "EXECUTE_PIX_REFUND",
    "VIEW_REPORTS",
    "MANAGE_ORDERS",
];

const STOCK_MOVEMENT_TYPES = ["INITIAL_BALANCE", "ORDER_PLACED", "ORDER_CANCELLED", "PURCHASE", "MANUAL_ADJUSTMENT", "PDV_IMPORT", "SALE", "RETURN", "LOSS"];

const ORDER_STATUSES = ["PENDING", "CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"];

const CANCELLATION_REASONS = ["OUT_OF_STOCK", "OUTSIDE_DELIVERY_AREA", "STORE_CLOSED", "PAYMENT_ISSUE", "CUSTOMER_REQUEST", "OTHER"];

// Resposta paginada padrao (envelope { data, pagination }) usado nas listagens.
const paginatedResponse = (ref: string) => ({
    type: "object",
    properties: {
        data: { type: "array", items: { $ref: ref } },
        pagination: { $ref: "#/components/schemas/Pagination" },
    },
});

export const swaggerSpec = {
    openapi: "3.0.3",
    info: {
        title: "PedeAi API",
        version: "1.0.0",
        description:
            "API de delivery/e-commerce do PedeAi. Autenticacao via JWT (Bearer). " +
            "Rotas marcadas com cadeado exigem token; algumas exigem role ADMIN. " +
            "Um ADMIN tambem pode usar token de API (`pedeai_...`, esquema apiTokenAuth), " +
            "restrito a leitura.",
    },
    servers: [{ url: "/", description: "Servidor atual" }],
    tags: [
        { name: "Auth", description: "Registro, login e perfil" },
        { name: "Clientes", description: "Gestao de clientes (ADMIN)" },
        { name: "Produtos", description: "Catalogo de produtos" },
        { name: "Carrinho", description: "Carrinho do cliente autenticado" },
        { name: "Pedidos", description: "Pedidos e seus status" },
        { name: "Entrega", description: "Configuracao e calculo do frete" },
        { name: "Enderecos", description: "Enderecos salvos do proprio cliente" },
        { name: "Operadores", description: "PIN e permissoes extras de quem trabalha na loja (ADMIN)" },
        { name: "Formas de pagamento", description: "Cadastro da gestao (MANAGE_REGISTRATIONS)" },
        { name: "Feriados", description: "Cadastro da gestao (MANAGE_REGISTRATIONS)" },
        { name: "Horario de funcionamento", description: "Turnos da loja; fora deles o checkout recusa o pedido" },
        { name: "Tokens de API", description: "Tokens de API do proprio ADMIN (servidor MCP)" },
        { name: "Compras", description: "Compras de mercadoria e custo medio ponderado (REGISTER_PURCHASE)" },
        { name: "Movimentacoes de estoque", description: "Extrato do estoque e ajuste compensatorio (MANAGE_REGISTRATIONS)" },
        { name: "Relatorios", description: "Indicadores do painel de gestao" },
        { name: "Auditoria", description: "Consulta de logs_auditoria (ADMIN)" },
        { name: "Infra", description: "Saude da API" },
        { name: "PDV", description: "Sincronizacao com o PDV do balcao, so com o token dele (POS_SYNC)" },
        { name: "Push", description: "Avisos do navegador (Web Push) de pedido novo e de mudanca de status" },
    ],
    components: {
        securitySchemes: {
            bearerAuth: {
                type: "http",
                scheme: "bearer",
                bearerFormat: "JWT",
            },
            apiTokenAuth: {
                type: "http",
                scheme: "bearer",
                bearerFormat: "pedeai_<43 caracteres base64url>",
                description:
                    "Token de API de um ADMIN, criado em POST /api-tokens. Mesmo header do JWT " +
                    "(Authorization: Bearer pedeai_...). Escopo READ_ONLY: so GET e HEAD, mais " +
                    "POST /delivery/quote; qualquer outra rota responde 403, inclusive /api-tokens. " +
                    "Revogado, expirado, inexistente ou de dono que deixou de ser ADMIN ativo " +
                    "responde 401 com a mesma mensagem. Nao vale em GET /auth/profile nem em " +
                    "/auth/change-password. Limite proprio de 300 requisicoes por 15 minutos.",
            },
            posTokenAuth: {
                type: "http",
                scheme: "bearer",
                bearerFormat: "pedeai_pos_<43 caracteres base64url>",
                description: "Token de API com escopo POS_SYNC, a credencial do PDV. So alcanca /pos; o resto responde 403.",
            },
        },
        parameters: {
            PageParam: {
                name: "page",
                in: "query",
                required: false,
                description: "Numero da pagina (default 1).",
                schema: { type: "integer", minimum: 1, default: 1 },
            },
            LimitParam: {
                name: "limit",
                in: "query",
                required: false,
                description: "Itens por pagina (default 10, maximo 100).",
                schema: { type: "integer", minimum: 1, maximum: 100, default: 10 },
            },
            IdPath: {
                name: "id",
                in: "path",
                required: true,
                description: "Identificador do recurso.",
                schema: { type: "integer", minimum: 1 },
            },
            UuidPath: {
                name: "id",
                in: "path",
                required: true,
                description: "Identificador do registro (UUID gerado na origem: API ou PDV).",
                schema: { type: "string", format: "uuid" },
            },
        },
        schemas: {
            Pagination: {
                type: "object",
                properties: {
                    page: { type: "integer", example: 1 },
                    limit: { type: "integer", example: 10 },
                    total: { type: "integer", example: 42 },
                    totalPages: { type: "integer", example: 5 },
                },
            },
            Error: {
                type: "object",
                properties: {
                    message: { type: "string", example: "Recurso nao encontrado." },
                },
            },
            AuditPerson: {
                type: "object",
                nullable: true,
                description: "Id e nome do cadastro; null quando o id do log e nulo.",
                properties: {
                    id: { type: "integer", example: 3 },
                    name: { type: "string", example: "Joao do Caixa" },
                },
            },
            ValidationError: {
                type: "object",
                description: "Resposta do middleware validate(). As chaves de cada erro ficaram em portugues (legado).",
                properties: {
                    message: { type: "string", example: "Dados inválidos." },
                    errors: {
                        type: "array",
                        items: {
                            type: "object",
                            required: ["mensagem"],
                            properties: {
                                campo: { type: "string", description: "Caminho do campo; ausente em erro que nao e de campo", example: "email" },
                                mensagem: { type: "string", example: "O email e obrigatorio." },
                            },
                        },
                    },
                },
            },
            Customer: {
                type: "object",
                properties: {
                    id: { type: "integer", example: 1 },
                    name: { type: "string", example: "Maria Silva" },
                    cpf: { type: "string", example: "12345678901" },
                    phone: { type: "string", example: "11999998888" },
                    address: { type: "string", example: "Rua A, 100" },
                    email: { type: "string", example: "maria@email.com" },
                    role: { type: "string", enum: ROLES, example: "CUSTOMER" },
                    status: { type: "string", enum: ["ACTIVE", "INACTIVE", "ANONYMIZED"], example: "ACTIVE" },
                    privacyAcceptedAt: {
                        type: "string",
                        format: "date-time",
                        nullable: true,
                        description: "Quando aceitou a politica de privacidade; nulo em conta anterior a ela e nas contas da equipe.",
                    },
                    privacyVersion: { type: "string", nullable: true, example: "2026-12-13" },
                    createdAt: { type: "string", format: "date-time" },
                    updatedAt: { type: "string", format: "date-time" },
                },
            },
            PosProduct: {
                type: "object",
                properties: {
                    id: { type: "integer" }, name: { type: "string" }, code: { type: "string", nullable: true },
                    category: { type: "string", nullable: true },
                    price: { type: "string", example: "7.90", description: "O que o balcao cobra hoje: o promocional, se a promocao vale la" },
                    regularPrice: { type: "string", nullable: true, example: "8.50", description: "Preco normal, so quando `price` e o promocional" },
                    averageCost: { type: "string", nullable: true }, stock: { type: "integer" },
                },
            },
            // Corpo do PUT /clientes/{id}. Todos os campos sao opcionais: a rota
            // aceita atualizacao parcial, e o que nao vier fica como esta.
            CustomerInput: {
                type: "object",
                properties: {
                    name: { type: "string", minLength: 3, maxLength: 150, example: "Maria Silva" },
                    cpf: { type: "string", pattern: "^\\d{11}$", example: "12345678901" },
                    phone: { type: "string", pattern: "^\\d{10,11}$", example: "11999998888" },
                    address: { type: "string", example: "Rua A, 100" },
                },
            },
            UserPermissions: {
                type: "object",
                properties: {
                    role: { type: "string", enum: ROLES, example: "CASHIER" },
                    fromRole: {
                        type: "array",
                        description: "Permissoes que o papel ja traz.",
                        items: { type: "string", enum: PERMISSIONS },
                    },
                    extra: {
                        type: "array",
                        description: "Permissoes concedidas a este usuario, alem das do papel.",
                        items: {
                            type: "object",
                            properties: {
                                permission: { type: "string", enum: PERMISSIONS, example: "REGISTER_PURCHASE" },
                                grantedBy: { type: "integer", nullable: true, example: 1 },
                                createdAt: { type: "string", format: "date-time" },
                            },
                        },
                    },
                    effective: {
                        type: "array",
                        description: "Uniao das duas listas: o que o usuario pode fazer.",
                        items: { type: "string", enum: PERMISSIONS },
                    },
                },
            },
            Operator: {
                type: "object",
                properties: {
                    id: { type: "integer", example: 3 },
                    name: { type: "string", example: "Joao do Caixa" },
                    email: { type: "string", example: "joao@jacobsbeer.com.br" },
                    role: { type: "string", enum: ["ADMIN", "CASHIER"], example: "CASHIER" },
                    hasPin: { type: "boolean", example: true, description: "Se ja tem PIN do balcao. O PIN e o hash nunca saem da API." },
                    rolePermissions: {
                        type: "array",
                        description: "Permissoes que vem do papel (ordem alfabetica).",
                        items: { type: "string", enum: PERMISSIONS },
                    },
                    extraPermissions: {
                        type: "array",
                        description: "Permissoes concedidas alem das do papel.",
                        items: { type: "string", enum: PERMISSIONS },
                    },
                },
            },
            PaymentMethod: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    name: { type: "string", example: "Credito Visa" },
                    baseType: { type: "string", enum: PAYMENT_BASE_TYPES, example: "CREDIT" },
                    feePercentage: { type: "number", example: 3.19, description: "Taxa da operadora, em percentual com duas casas." },
                    settlementTerm: { type: "integer", example: 30, description: "Prazo ate o dinheiro cair na conta." },
                    settlementTermUnit: { type: "string", enum: SETTLEMENT_TERM_UNITS, example: "CALENDAR_DAYS" },
                    availableIn: { type: "string", enum: PAYMENT_AVAILABILITY, example: "BOTH" },
                    active: { type: "boolean", example: true },
                    createdBy: { type: "integer", nullable: true, example: 1 },
                    origin: { type: "string", enum: ["API", "PDV"], example: "API" },
                    createdAt: { type: "string", format: "date-time" },
                    updatedAt: { type: "string", format: "date-time" },
                },
            },
            // No POST, name e baseType sao obrigatorios e os demais tem padrao; no PUT
            // tudo e opcional (atualizacao parcial) e o id nao e aceito.
            PaymentMethodInput: {
                type: "object",
                properties: {
                    id: {
                        type: "string",
                        format: "uuid",
                        description:
                            "So no POST, opcional: o id gerado na origem. Se ja estiver gravado, a API devolve o " +
                            "registro existente (200), sem duplicar nem alterar.",
                    },
                    name: { type: "string", minLength: 1, maxLength: 60, example: "Credito Visa" },
                    baseType: { type: "string", enum: PAYMENT_BASE_TYPES, example: "CREDIT" },
                    feePercentage: {
                        type: "number",
                        minimum: 0,
                        maximum: 100,
                        default: 0,
                        example: 3.19,
                        description: "Arredondada em duas casas (1.005 vira 1.01).",
                    },
                    settlementTerm: { type: "integer", minimum: 0, maximum: 365, default: 0, example: 30 },
                    settlementTermUnit: { type: "string", enum: SETTLEMENT_TERM_UNITS, default: "BUSINESS_DAYS" },
                    availableIn: { type: "string", enum: PAYMENT_AVAILABILITY, default: "BOTH" },
                    active: { type: "boolean", default: true },
                },
            },
            Holiday: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    date: { type: "string", format: "date", example: "2027-04-21" },
                    description: { type: "string", example: "Tiradentes" },
                    createdBy: { type: "integer", nullable: true, example: 1 },
                    origin: { type: "string", enum: ["API", "PDV"], example: "API" },
                    createdAt: { type: "string", format: "date-time" },
                    updatedAt: { type: "string", format: "date-time" },
                },
            },
            StoreShift: {
                type: "object",
                required: ["weekday", "opensAt", "closesAt"],
                description: "Um turno. O dia e o da abertura; closesAt antes de opensAt passa da meia-noite. Abertura e fechamento nao podem ser iguais.",
                properties: {
                    weekday: { type: "integer", minimum: 0, maximum: 6, description: "0 = domingo ... 6 = sabado", example: 5 },
                    opensAt: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$", example: "18:00" },
                    closesAt: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$", example: "02:00" },
                },
            },
            StoreHours: {
                type: "object",
                properties: {
                    timeZone: { type: "string", example: "America/Sao_Paulo", description: "Fuso dos horarios dos turnos (o mesmo do dashboard)" },
                    configured: { type: "boolean", description: "Falso sem nenhum turno: a loja aceita pedido a qualquer hora" },
                    open: { type: "boolean" },
                    closesAt: { type: "string", format: "date-time", nullable: true, description: "Quando aberta: fim do turno (turnos colados contam como um)" },
                    nextOpeningAt: { type: "string", format: "date-time", nullable: true, description: "Quando fechada: proxima abertura" },
                    shifts: { type: "array", items: { $ref: "#/components/schemas/StoreShift" } },
                },
            },
            StockMovement: {
                type: "object",
                description: "Uma mudanca de estoque. So INSERT: correcao e um ajuste novo.",
                properties: {
                    id: { type: "string", format: "uuid" },
                    productId: { type: "integer", example: 12 },
                    type: { type: "string", enum: STOCK_MOVEMENT_TYPES, example: "MANUAL_ADJUSTMENT" },
                    quantity: { type: "integer", description: "Com sinal: entrada positiva, saida negativa", example: -2 },
                    balanceAfter: { type: "integer", description: "Estoque do produto depois desta movimentacao. Negativo so depois de venda no balcao sem saldo", example: 10 },
                    orderId: { type: "integer", nullable: true },
                    purchaseId: { type: "string", format: "uuid", nullable: true, description: "Na entrada PURCHASE" },
                    saleId: { type: "string", format: "uuid", nullable: true, description: "Na saida SALE, a venda do balcao" },
                    saleReturnId: { type: "string", format: "uuid", nullable: true, description: "Na entrada RETURN e na saida LOSS, a devolucao do balcao" },
                    reason: { type: "string", nullable: true, example: "Duas garrafas quebradas." },
                    createdBy: { type: "integer", nullable: true, description: "Nulo na importacao do PDV e no saldo inicial do extrato" },
                    origin: { type: "string", enum: ["API", "PDV"] },
                    createdAt: { type: "string", format: "date-time" },
                    product: {
                        type: "object",
                        description: "So na listagem",
                        properties: { id: { type: "integer" }, name: { type: "string" } },
                    },
                    author: {
                        type: "object",
                        nullable: true,
                        description: "So na listagem",
                        properties: { id: { type: "integer" }, name: { type: "string" } },
                    },
                },
            },
            PurchaseItemInput: {
                type: "object",
                required: ["productId", "quantity", "unitCost"],
                properties: {
                    productId: { type: "integer", minimum: 1, example: 12 },
                    quantity: { type: "integer", minimum: 1, maximum: 1000000, example: 24 },
                    unitCost: { type: "number", minimum: 0, maximum: 99999999.99, description: "Ate 2 casas decimais", example: 4.73 },
                },
            },
            PurchaseInput: {
                type: "object",
                required: ["items"],
                properties: {
                    id: { type: "string", format: "uuid", description: "Opcional: o id gerado na origem. Se ja estiver gravado, devolve a compra existente (200) sem lancar de novo." },
                    supplier: { type: "string", maxLength: 150, nullable: true, example: "Distribuidora Sul" },
                    invoiceNumber: { type: "string", maxLength: 60, nullable: true, example: "000123" },
                    note: { type: "string", maxLength: 500, nullable: true },
                    purchasedAt: { type: "string", format: "date", description: "AAAA-MM-DD, nao futura; sem ela, hoje no fuso da loja", example: "2026-12-12" },
                    items: {
                        type: "array",
                        minItems: 1,
                        maxItems: 100,
                        description: "Um item por produto (repetido e recusado)",
                        items: { $ref: "#/components/schemas/PurchaseItemInput" },
                    },
                },
            },
            PurchaseItem: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    purchaseId: { type: "string", format: "uuid" },
                    productId: { type: "integer" },
                    quantity: { type: "integer" },
                    unitCost: { type: "string", description: "Decimal em string", example: "4.73" },
                    previousAverageCost: { type: "string", nullable: true, description: "Custo medio do produto antes da compra" },
                    newAverageCost: { type: "string", description: "Custo medio ponderado depois da compra" },
                    product: { type: "object", properties: { id: { type: "integer" }, name: { type: "string" } } },
                },
            },
            Purchase: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    supplier: { type: "string", nullable: true },
                    invoiceNumber: { type: "string", nullable: true },
                    note: { type: "string", nullable: true },
                    purchasedAt: { type: "string", format: "date" },
                    totalAmount: { type: "string", description: "Soma dos itens, decimal em string", example: "113.52" },
                    createdBy: { type: "integer", nullable: true },
                    origin: { type: "string", enum: ["API", "PDV"] },
                    createdAt: { type: "string", format: "date-time" },
                    author: { type: "object", nullable: true, properties: { id: { type: "integer" }, name: { type: "string" } } },
                    items: { type: "array", description: "No detalhe e no lancamento; a listagem nao traz", items: { $ref: "#/components/schemas/PurchaseItem" } },
                },
            },
            StockAdjustmentInput: {
                type: "object",
                required: ["productId", "quantity", "reason"],
                properties: {
                    productId: { type: "integer", minimum: 1, example: 12 },
                    quantity: { type: "integer", minimum: -1000000, maximum: 1000000, description: "Com sinal, diferente de zero", example: -2 },
                    reason: { type: "string", minLength: 3, maxLength: 500, example: "Duas garrafas quebradas." },
                },
            },
            StoreClosed: {
                type: "object",
                properties: {
                    message: { type: "string", example: "A loja está fechada agora. Abre amanhã às 10:00." },
                    nextOpeningAt: { type: "string", format: "date-time" },
                },
            },
            HolidayInput: {
                type: "object",
                properties: {
                    id: {
                        type: "string",
                        format: "uuid",
                        description: "So no POST, opcional: o id gerado na origem. Se ja estiver gravado, devolve o existente (200).",
                    },
                    date: { type: "string", format: "date", example: "2027-04-21", description: "AAAA-MM-DD, unica. Obrigatoria no POST." },
                    description: { type: "string", minLength: 1, maxLength: 100, example: "Tiradentes", description: "Obrigatoria no POST." },
                },
            },
            Product: {
                type: "object",
                properties: {
                    id: { type: "integer", example: 1 },
                    name: { type: "string", example: "X-Burger" },
                    description: { type: "string", nullable: true, example: "Hamburguer artesanal" },
                    price: { type: "string", example: "25.90", description: "Preco normal" },
                    promotionalPrice: {
                        type: "string",
                        nullable: true,
                        example: "19.90",
                        description: "Preco no site enquanto durar a promocao, menor que `price`. Nulo = sem promocao. Carrinho e pedido ja cobram por ele.",
                    },
                    promotionAtCounter: { type: "boolean", example: false, description: "Se a promocao vale tambem no balcao (PDV)" },
                    stock: { type: "integer", example: 50 },
                    minStock: {
                        type: "integer",
                        example: 6,
                        description: "Estoque minimo: com estoque de 1 ate este numero o painel avisa que e hora de repor. Zero usa o limiar padrao (5).",
                    },
                    imageUrl: { type: "string", nullable: true, example: "https://imagens.jacobsbeer.com.br/produtos/1/a1b2c3d4e5f6-800.jpg" },
                    thumbnailUrl: {
                        type: "string",
                        nullable: true,
                        readOnly: true,
                        example: "https://imagens.jacobsbeer.com.br/produtos/1/a1b2c3d4e5f6-160.jpg",
                        description:
                            "Versao 160x160 da foto, para listas. Preenchida por PUT /produtos/{id}/imagem; " +
                            "nula quando a foto e uma URL externa.",
                    },
                    active: { type: "boolean", example: true },
                    pdvCode: {
                        type: "string",
                        nullable: true,
                        readOnly: true,
                        example: "217",
                        description:
                            "Codigo do produto no sistema de PDV da loja. Preenchido pela importacao " +
                            "(npm run importar:produtos); nulo para produto cadastrado no admin. Nao e " +
                            "aceito no POST nem no PUT.",
                    },
                    createdAt: { type: "string", format: "date-time" },
                    updatedAt: { type: "string", format: "date-time" },
                },
            },
            ProductMargin: {
                allOf: [
                    { $ref: "#/components/schemas/Product" },
                    {
                        type: "object",
                        description: "Sem custo gravado, os quatro campos vem nulos. Nao desconta imposto, taxa do cartao nem despesa.",
                        properties: {
                            averageCost: { type: "string", nullable: true, example: "3.50", description: "Custo medio ponderado das compras" },
                            profit: { type: "string", nullable: true, example: "2.00", description: "Preco que o site cobra hoje menos o custo" },
                            margin: { type: "string", nullable: true, example: "36.4", description: "Ganho em % do preco de venda" },
                            marginLevel: {
                                type: "string",
                                nullable: true,
                                enum: ["OK", "LOW", "LOSS"],
                                description: "LOW: margem abaixo de LOW_MARGIN_PERCENT (services/productMargin). LOSS: vendido abaixo do custo.",
                            },
                        },
                    },
                ],
            },
            ProductInput: {
                type: "object",
                required: ["nome", "preco"],
                properties: {
                    name: { type: "string", minLength: 2, maxLength: 255, example: "X-Burger" },
                    description: { type: "string", example: "Hamburguer artesanal" },
                    price: { type: "number", format: "float", minimum: 0.01, maximum: 99999999.99, description: "Ate 2 casas decimais", example: 25.9 },
                    promotionalPrice: {
                        type: "number",
                        format: "float",
                        nullable: true,
                        minimum: 0.01,
                        example: 19.9,
                        description: "Ate 2 casas decimais. Menor que `price` (senao 400). Null tira a promocao; sem a chave, fica como esta. Mudanca de preco na edicao grava PRODUCT_PRICE_CHANGED no log.",
                    },
                    promotionAtCounter: {
                        type: "boolean",
                        default: false,
                        description: "Se a promocao vale tambem no balcao (PDV). Volta a false quando a promocao sai.",
                    },
                    stock: {
                        type: "integer",
                        minimum: 0,
                        maximum: 1000000,
                        example: 50,
                        description: "No cadastro vira o saldo inicial; na edicao, a diferenca vira um MANUAL_ADJUSTMENT no extrato",
                    },
                    minStock: { type: "integer", minimum: 0, maximum: 2147483647, default: 0, example: 6 },
                    imageUrl: { type: "string", format: "uri", example: "https://cdn/x.png" },
                    active: { type: "boolean", example: true },
                },
            },
            OrderItem: {
                type: "object",
                properties: {
                    id: { type: "integer", example: 1 },
                    orderId: { type: "integer", example: 1 },
                    productId: { type: "integer", example: 1 },
                    quantity: { type: "integer", example: 2 },
                    unitPrice: { type: "string", example: "25.90" },
                    product: { $ref: "#/components/schemas/Product" },
                },
            },
            // Dados do cliente embutidos no pedido. Sao dois recortes distintos:
            // a listagem ADMIN expoe o minimo para identificar quem comprou, e o
            // detalhe acrescenta o contato necessario para a entrega. O CPF nunca
            // e exposto em nenhum dos dois.
            CustomerSummary: {
                type: "object",
                description: "Identificacao do cliente dono do pedido (listagem ADMIN).",
                properties: {
                    id: { type: "integer", example: 1 },
                    name: { type: "string", example: "Maria Silva" },
                    email: { type: "string", example: "maria@email.com" },
                },
            },
            CustomerDelivery: {
                type: "object",
                description: "Cliente com os dados de contato atuais (detalhe do pedido, ADMIN). O endereco de entrega esta no snapshot do pedido.",
                properties: {
                    id: { type: "integer", example: 1 },
                    name: { type: "string", example: "Maria Silva" },
                    email: { type: "string", example: "maria@email.com" },
                    phone: { type: "string", example: "11999998888" },
                },
            },
            CustomerAddressInput: {
                type: "object",
                required: ["street", "number", "city", "state"],
                properties: {
                    label: { type: "string", maxLength: 60, nullable: true, example: "Casa" },
                    street: { type: "string", maxLength: 150, example: "Rua das Flores" },
                    number: { type: "string", maxLength: 20, example: "123" },
                    complement: { type: "string", maxLength: 100, nullable: true },
                    neighborhood: { type: "string", maxLength: 100, nullable: true },
                    city: { type: "string", maxLength: 100, example: "Curitiba" },
                    state: { type: "string", maxLength: 2, example: "PR" },
                    zipCode: { type: "string", pattern: "^\\d{8}$", nullable: true },
                    latitude: { type: "number", nullable: true, description: "So do GPS do aparelho; junto com longitude." },
                    longitude: { type: "number", nullable: true },
                },
            },
            ApiToken: {
                type: "object",
                properties: {
                    id: { type: "integer", example: 1 },
                    name: { type: "string", maxLength: 60, example: "MCP Notebook" },
                    prefix: { type: "string", description: "Inicio visivel do token, para reconhecer na lista.", example: "pedeai_ab12cd" },
                    scope: { type: "string", enum: ["READ_ONLY", "OPERATIONS_WRITE", "POS_SYNC"], example: "READ_ONLY" },
                    expiresAt: { type: "string", format: "date-time", nullable: true },
                    lastUsedAt: { type: "string", format: "date-time", nullable: true, description: "Atualizado no maximo uma vez por minuto." },
                    lastSyncAt: { type: "string", format: "date-time", nullable: true, description: "So no token do PDV: o ultimo /pos/sync ou /pos/catalog que deu certo." },
                    revokedAt: { type: "string", format: "date-time", nullable: true },
                    createdAt: { type: "string", format: "date-time" },
                    active: { type: "boolean", description: "Calculado: nao revogado e nao expirado." },
                },
            },
            ApiTokenInput: {
                type: "object",
                required: ["name"],
                properties: {
                    name: { type: "string", minLength: 1, maxLength: 60, example: "MCP Notebook" },
                    expiresInDays: { type: "integer", minimum: 1, maximum: 365, nullable: true, description: "Ausente: nao expira (so revogando)." },
                    scope: { type: "string", enum: ["READ_ONLY", "POS_SYNC"], default: "READ_ONLY", description: "POS_SYNC: credencial do PDV, so para /pos." },
                },
            },
            ApiTokenCreated: {
                allOf: [
                    { $ref: "#/components/schemas/ApiToken" },
                    {
                        type: "object",
                        properties: {
                            token: { type: "string", description: "Token puro. Aparece so nesta resposta; guarde-o agora.", example: "pedeai_ab12cd..." },
                        },
                    },
                ],
            },
            CustomerAddress: {
                allOf: [
                    { $ref: "#/components/schemas/CustomerAddressInput" },
                    { type: "object", properties: { id: { type: "integer" }, customerId: { type: "integer" }, isPrimary: { type: "boolean" } } },
                ],
            },
            Order: {
                type: "object",
                properties: {
                    id: { type: "integer", example: 1 },
                    customerId: { type: "integer", example: 1 },
                    status: {
                        type: "string",
                        enum: [
                            "PENDING",
                            "CONFIRMED",
                            "PREPARING",
                            "OUT_FOR_DELIVERY",
                            "DELIVERED",
                            "CANCELLED",
                        ],
                        example: "PENDING",
                    },
                    totalAmount: { type: "string", description: "Produtos + frete; frete a combinar nao entra.", example: "51.80" },
                    deliveryType: { type: "string", enum: ["DELIVERY", "PICKUP"], example: "DELIVERY" },
                    productsSubtotal: { type: "string", nullable: true, description: "Nulo em pedido antigo.", example: "43.80" },
                    paymentMethodId: { type: "string", format: "uuid", nullable: true, description: "Forma escolhida no site. Nulo em pedido antigo ou loja sem forma para o site." },
                    paymentMethodName: { type: "string", nullable: true, description: "Nome da forma copiado no fechamento.", example: "Dinheiro" },
                    paymentBaseType: { type: "string", enum: PAYMENT_BASE_TYPES, nullable: true, description: "Tipo da forma copiado no fechamento." },
                    changeFor: { type: "string", nullable: true, description: "Troco para quanto (so dinheiro). Nulo = sem troco.", example: "100.00" },
                    deliveryFee: {
                        type: "string",
                        nullable: true,
                        description: "Nulo = a combinar com a loja; zero = gratis ou retirada.",
                        example: "8.00",
                    },
                    customerName: {
                        type: "string",
                        description: "Nome do cliente no fechamento do pedido; nao acompanha alteracoes posteriores no cadastro.",
                        example: "Maria Silva",
                    },
                    deliveryAddress: {
                        type: "string",
                        description: "Endereco de entrega no fechamento do pedido; nao acompanha alteracoes posteriores no cadastro.",
                        example: "Rua A, 100",
                    },
                    invoiceCpf: {
                        type: "string",
                        nullable: true,
                        description: "CPF informado para a nota desta venda, quando o cliente pediu. Nao e o CPF do cadastro.",
                        example: "12345678901",
                    },
                    customer: { $ref: "#/components/schemas/CustomerSummary" },
                    items: { type: "array", items: { $ref: "#/components/schemas/OrderItem" } },
                    createdAt: { type: "string", format: "date-time" },
                    updatedAt: { type: "string", format: "date-time" },
                },
            },
            OrderDetail: {
                allOf: [
                    { $ref: "#/components/schemas/Order" },
                    {
                        type: "object",
                        properties: {
                            customer: { $ref: "#/components/schemas/CustomerDelivery" },
                            history: {
                                type: "array",
                                description: "Linha do tempo, do mais antigo para o mais novo (ADR-0005).",
                                items: { $ref: "#/components/schemas/OrderStatusChange" },
                            },
                        },
                    },
                ],
            },
            RegisterInput: {
                type: "object",
                required: ["name", "phone", "address", "email", "password", "acceptPrivacy"],
                properties: {
                    name: { type: "string", minLength: 3, maxLength: 150, example: "Maria Silva" },
                    cpf: {
                        type: "string",
                        nullable: true,
                        pattern: "^\\d{11}$",
                        description: "Opcional. O CPF e pedido no checkout, para a nota da venda.",
                        example: "12345678901",
                    },
                    phone: { type: "string", pattern: "^\\d{10,11}$", example: "11999998888" },
                    address: { type: "string", example: "Rua A, 100" },
                    email: { type: "string", format: "email", example: "maria@email.com" },
                    password: { type: "string", minLength: 8, example: "senha123" },
                    acceptPrivacy: {
                        type: "boolean",
                        enum: [true],
                        description: "Aceite da politica de privacidade (pagina /privacidade). So o booleano true e aceito; a API grava quando e a versao do texto.",
                        example: true,
                    },
                },
            },
            PushSubscriptionInput: {
                type: "object",
                required: ["endpoint", "keys"],
                properties: {
                    endpoint: { type: "string", example: "https://fcm.googleapis.com/fcm/send/abc123" },
                    keys: {
                        type: "object",
                        required: ["p256dh", "auth"],
                        properties: {
                            p256dh: { type: "string", description: "Chave publica P-256 do navegador (base64url)" },
                            auth: { type: "string", description: "Segredo de autenticacao (base64url)" },
                        },
                    },
                },
            },
            LoginInput: {
                type: "object",
                required: ["email", "password"],
                properties: {
                    email: { type: "string", format: "email", example: "admin@pedeai.com" },
                    password: { type: "string", example: "senha123" },
                },
            },
            // Perfil de quem entrou: o mesmo no login, no GET e no PUT /auth/profile.
            Profile: {
                type: "object",
                properties: {
                    id: { type: "integer", example: 1 },
                    name: { type: "string", example: "Admin" },
                    email: { type: "string", example: "admin@pedeai.com" },
                    phone: { type: "string", example: "41999999999" },
                    address: { type: "string", example: "Rua A, 100" },
                    role: { type: "string", enum: ROLES, example: "ADMIN" },
                    temporaryPassword: {
                        type: "boolean",
                        description: "true quando a senha foi redefinida pelo lojista. O app deve exigir a troca antes de seguir.",
                        example: false,
                    },
                    effectivePermissions: {
                        type: "array",
                        description:
                            "Tudo o que o usuario pode: as permissoes do papel mais as extras de permissoes_usuario, " +
                            "lidas do banco na hora, em ordem alfabetica. O site monta menu e guards com isto; " +
                            "a API confere de novo em cada rota.",
                        items: { type: "string", enum: PERMISSIONS },
                        example: ["CASH_MOVEMENTS", "OPEN_CASH_SESSION", "SELL"],
                    },
                },
            },
            AuthResponse: {
                type: "object",
                properties: {
                    token: { type: "string", example: "eyJhbGciOiJIUzI1NiIsIn..." },
                    customer: { $ref: "#/components/schemas/Profile" },
                },
            },
            CartItemInput: {
                type: "object",
                required: ["produtoId", "quantidade"],
                properties: {
                    productId: { type: "integer", minimum: 1, example: 1 },
                    quantity: { type: "integer", minimum: 1, example: 2 },
                },
            },
            StatusUpdateInput: {
                type: "object",
                required: ["status"],
                properties: {
                    status: {
                        type: "string",
                        enum: [
                            "PENDING",
                            "CONFIRMED",
                            "PREPARING",
                            "OUT_FOR_DELIVERY",
                            "DELIVERED",
                            "CANCELLED",
                        ],
                        example: "CONFIRMED",
                    },
                    reason: {
                        type: "string",
                        enum: CANCELLATION_REASONS,
                        description: "Obrigatorio quando status e CANCELLED; ignorado nos outros.",
                    },
                    note: { type: "string", maxLength: 500, description: "Mostrada ao cliente. Obrigatoria com reason OTHER." },
                },
            },
            RejectOrderInput: {
                type: "object",
                required: ["reason"],
                properties: {
                    reason: { type: "string", enum: CANCELLATION_REASONS, example: "OUT_OF_STOCK" },
                    note: { type: "string", maxLength: 500, description: "Mostrada ao cliente. Obrigatoria com reason OTHER.", example: "Acabou a IPA 500ml" },
                },
            },
            CustomerOrderHistoryEntry: {
                type: "object",
                description: "Registro da linha do tempo como o cliente ve: sem nome nem id de operador.",
                properties: {
                    id: { type: "string", format: "uuid" },
                    fromStatus: { type: "string", nullable: true, enum: ["PENDING", "CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"], description: "Nulo no registro de criacao" },
                    toStatus: { type: "string", enum: ["PENDING", "CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] },
                    reason: { type: "string", nullable: true, enum: CANCELLATION_REASONS },
                    note: { type: "string", nullable: true },
                    actor: { type: "string", enum: ["CUSTOMER", "STORE"], description: "CUSTOMER: o proprio cliente; STORE: a loja" },
                    createdAt: { type: "string", format: "date-time" },
                },
            },
            CustomerOrderDetail: {
                allOf: [
                    { $ref: "#/components/schemas/Order" },
                    {
                        type: "object",
                        properties: {
                            history: {
                                type: "array",
                                description: "Do mais antigo para o mais novo.",
                                items: { $ref: "#/components/schemas/CustomerOrderHistoryEntry" },
                            },
                        },
                    },
                ],
            },
            CustomerCancelInput: {
                type: "object",
                properties: {
                    note: { type: "string", maxLength: 500, description: "Opcional. O motivo e sempre CUSTOMER_REQUEST.", example: "Pedi o produto errado" },
                },
            },
            OrderStatusChange: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    orderId: { type: "integer", example: 123 },
                    fromStatus: { type: "string", nullable: true, enum: ["PENDING", "CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"], description: "Nulo no registro de criacao" },
                    toStatus: { type: "string", enum: ["PENDING", "CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] },
                    reason: { type: "string", nullable: true, enum: CANCELLATION_REASONS },
                    note: { type: "string", nullable: true },
                    createdBy: { type: "integer", nullable: true, description: "Quem mudou; nulo nos registros de pedidos antigos" },
                    author: { $ref: "#/components/schemas/AuditPerson" },
                    origin: { type: "string", enum: ["API", "PDV"] },
                    createdAt: { type: "string", format: "date-time" },
                },
            },
            StockAlert: {
                type: "object",
                properties: {
                    total: { type: "integer", description: "Quantos produtos estao na condicao", example: 3 },
                    items: {
                        type: "array",
                        description: "Ate 50, do menor estoque para o maior (empate por nome)",
                        items: {
                            type: "object",
                            properties: {
                                id: { type: "integer", example: 12 },
                                name: { type: "string", example: "IPA 500ml" },
                                stock: { type: "integer", example: 0 },
                                minStock: { type: "integer", description: "Estoque minimo do produto (0 = sem minimo proprio)", example: 0 },
                            },
                        },
                    },
                },
            },
            Dashboard: {
                type: "object",
                properties: {
                    period: {
                        type: "object",
                        properties: {
                            from: { type: "string", format: "date", example: "2026-11-07" },
                            to: { type: "string", format: "date", example: "2026-12-06" },
                            timeZone: { type: "string", example: "America/Sao_Paulo" },
                        },
                    },
                    online: {
                        type: "object",
                        properties: {
                            revenue: {
                                type: "object",
                                description:
                                    "Soma dos pedidos que contam como venda (todos menos CANCELLED), em reais com 2 casas. " +
                                    "products usa subtotalProdutos; em pedido antigo, sem essa coluna, usa o valorTotal. " +
                                    "deliveryFees soma taxaEntrega; frete nulo (a combinar) conta zero.",
                                properties: {
                                    products: { type: "number", example: 1520.4 },
                                    deliveryFees: { type: "number", example: 84 },
                                    total: { type: "number", example: 1604.4 },
                                },
                            },
                            orderCount: { type: "integer", description: "Pedidos que contam como venda", example: 32 },
                            averageTicket: { type: "number", description: "total / orderCount, em centavos; 0 sem pedidos", example: 50.14 },
                            ordersByStatus: {
                                type: "object",
                                description: "Todos os pedidos do periodo por status, cancelados inclusive. Status sem pedido vem com 0.",
                                properties: Object.fromEntries(
                                    ["PENDING", "CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]
                                        .map((status) => [status, { type: "integer", example: 0 }]),
                                ),
                            },
                            topProducts: {
                                type: "array",
                                description: "Os 10 mais vendidos por quantidade, nos pedidos que contam como venda",
                                items: {
                                    type: "object",
                                    properties: {
                                        productId: { type: "integer", example: 12 },
                                        name: { type: "string", example: "IPA 500ml" },
                                        quantity: { type: "integer", example: 40 },
                                        revenue: { type: "number", description: "quantidade x preco unitario gravado no item", example: 596 },
                                    },
                                },
                            },
                            margin: {
                                type: "object",
                                description:
                                    "Margem bruta dos pedidos que contam como venda, so sobre os itens com custo (custo medio do produto " +
                                    "copiado no checkout). Itens sem custo (pedido antigo ou produto sem compra) ficam de fora; a cobertura diz quantos.",
                                properties: {
                                    revenueWithCost: { type: "number", description: "Venda dos itens com custo (quantidade x preco)", example: 1200 },
                                    cost: { type: "number", description: "Custo desses itens (quantidade x custo)", example: 780 },
                                    grossProfit: { type: "number", description: "revenueWithCost - cost", example: 420 },
                                    marginPercent: { type: "number", nullable: true, description: "grossProfit / revenueWithCost, em %, uma casa; null sem venda com custo", example: 35 },
                                    items: { type: "integer", description: "Itens de pedido no periodo", example: 80 },
                                    itemsWithCost: { type: "integer", description: "Desses, quantos tem custo", example: 64 },
                                    coveragePercent: { type: "number", nullable: true, description: "itemsWithCost / items, em %, uma casa; null sem itens", example: 80 },
                                },
                            },
                        },
                    },
                    stockAlerts: {
                        type: "object",
                        description: "Produtos ativos. Estoque baixo: de 1 ate o estoque minimo do produto; produto com minimo 0 usa lowStockThreshold.",
                        properties: {
                            lowStockThreshold: { type: "integer", description: "Limiar dos produtos sem estoque minimo (minimo 0)", example: 5 },
                            outOfStock: { $ref: "#/components/schemas/StockAlert" },
                            lowStock: { $ref: "#/components/schemas/StockAlert" },
                        },
                    },
                    productsWithoutImage: { type: "integer", description: "Produtos ativos sem foto", example: 7 },
                    pdv: {
                        type: "object",
                        description: "Vendas do balcao (Onda 3). Por ora so a ultima sincronizacao.",
                        properties: {
                            lastSyncAt: {
                                type: "string",
                                format: "date-time",
                                nullable: true,
                                description: "Ultimo /pos/sync ou /pos/catalog que deu certo, entre todos os tokens do PDV. Fora do periodo pedido. Nulo: nenhum PDV sincronizou.",
                            },
                        },
                    },
                },
            },
            AuditLog: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    action: { type: "string", example: "LOGIN_FAILED" },
                    userId: { type: "integer", nullable: true, description: "A quem o registro se refere", example: 3 },
                    createdBy: { type: "integer", nullable: true, description: "Quem estava logado", example: 1 },
                    user: { $ref: "#/components/schemas/AuditPerson" },
                    author: { $ref: "#/components/schemas/AuditPerson" },
                    details: { type: "object", nullable: true, example: { permission: "VIEW_REPORTS" } },
                    origin: { type: "string", enum: ["API", "PDV"], example: "API" },
                    createdAt: { type: "string", format: "date-time" },
                },
            },
        },
        responses: {
            Unauthorized: {
                description: "Token ausente ou invalido",
                content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
            },
            Forbidden: {
                description: "Sem permissao (requer role ADMIN)",
                content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
            },
            ForbiddenOrders: {
                description: "Sem a permissao MANAGE_ORDERS (ADMIN e CASHIER pelo papel)",
                content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
            },
            ForbiddenRegistrations: {
                description: "Sem permissao (requer ADMIN ou a permissao MANAGE_REGISTRATIONS)",
                content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
            },
            NotFound: {
                description: "Recurso nao encontrado",
                content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
            },
            Conflict: {
                description: "Conflito com o estado atual",
                content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
            },
            ValidationFailed: {
                description: "Falha de validacao",
                content: {
                    "application/json": {
                        schema: { $ref: "#/components/schemas/ValidationError" },
                    },
                },
            },
            TooManyRequests: {
                description: "Limite geral da API excedido (600 requisicoes a cada 15 minutos por IP)",
                content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
            },
        },
    },
    paths: {
        "/ping": {
            get: {
                tags: ["Infra"],
                summary: "Sinal de vida da API (nao consulta o banco)",
                description:
                    "Usado pela Cloudflare para saber se o container ja subiu. Fica fora do rate limit e nao acorda o banco.",
                security: [],
                responses: {
                    "200": {
                        description: "API de pe",
                        content: { "text/plain": { schema: { type: "string", example: "ok" } } },
                    },
                },
            },
        },
        "/auth/register": {
            post: {
                tags: ["Auth"],
                summary: "Registra um novo cliente (role CLIENTE)",
                requestBody: {
                    required: true,
                    content: {
                        "application/json": { schema: { $ref: "#/components/schemas/RegisterInput" } },
                    },
                },
                responses: {
                    "201": {
                        description: "Cliente criado",
                        content: {
                            "application/json": { schema: { $ref: "#/components/schemas/Customer" } },
                        },
                    },
                    "400": { description: "Email ou CPF ja cadastrado", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Limite de cadastros por hora excedido", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                },
            },
        },
        "/auth/login": {
            post: {
                tags: ["Auth"],
                summary: "Autentica e retorna um token JWT",
                description: "Limitado a 5 tentativas mal-sucedidas por 15 minutos.",
                requestBody: {
                    required: true,
                    content: {
                        "application/json": { schema: { $ref: "#/components/schemas/LoginInput" } },
                    },
                },
                responses: {
                    "200": {
                        description: "Autenticado",
                        content: {
                            "application/json": { schema: { $ref: "#/components/schemas/AuthResponse" } },
                        },
                    },
                    "401": { description: "Credenciais invalidas", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Muitas tentativas de login", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                },
            },
        },
        "/auth/change-password": {
            post: {
                tags: ["Auth"],
                summary: "Troca a senha do cliente autenticado",
                description: "O dono vem do token, nunca do corpo. Desliga a marca de senha temporaria.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["currentPassword", "newPassword"],
                                properties: {
                                    currentPassword: { type: "string", example: "Tmp7kQx2pR" },
                                    newPassword: { type: "string", minLength: 8, example: "novasenha123" },
                                },
                            },
                        },
                    },
                },
                responses: {
                    "200": { description: "{ message, token }: o token anterior deixa de valer" },
                    "400": { description: "Senha atual incorreta ou nova senha igual a atual", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/delivery/config": {
            get: {
                tags: ["Entrega"],
                summary: "Regras de entrega (o ADMIN recebe tambem origem e valores)",
                security: [{}, ...bearerOrApiToken],
                responses: { "200": { description: "{ config }; para o ADMIN e null antes do primeiro cadastro" } },
            },
            put: {
                tags: ["Entrega"],
                summary: "Substitui a configuracao de entrega (ADMIN)",
                security: [{ bearerAuth: [] }],
                requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["originAddress","originLatitude","originLongitude","baseFee","baseRadiusKm","feePerKm","roundingStep","minOrderAmount"], properties: {
                    originAddress: { type: "string" }, originLatitude: { type: "number" }, originLongitude: { type: "number" },
                    baseFee: { type: "number" }, baseRadiusKm: { type: "number" }, feePerKm: { type: "number" }, roundingStep: { type: "number" },
                    minOrderAmount: { type: "number" }, maxRadiusKm: { type: "number", nullable: true }, freeDeliveryAbove: { type: "number", nullable: true }, active: { type: "boolean" },
                } } } } },
                responses: {
                    "200": { description: "{ config }" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/delivery/quote": {
            post: {
                tags: ["Entrega"],
                summary: "Calcula o frete por endereco, endereco salvo ou localizacao",
                security: [{}, ...bearerOrApiToken],
                requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["subtotal"], properties: {
                    subtotal: { type: "number" },
                    address: { type: "object", description: "street, number, city, state; neighborhood e zipCode opcionais" },
                    coords: { type: "object", properties: { latitude: { type: "number" }, longitude: { type: "number" } } },
                    addressId: { type: "integer", description: "Endereco salvo; exige login e so vale o do proprio cliente." },
                } } } } },
                responses: {
                    "200": { description: "{ eligible, minOrderAmount, missingAmount, distanceKm, deliveryFee (null = a combinar), fallbackToWhatsapp, reason }" },
                    "401": { description: "addressId sem login" },
                    "404": { description: "Endereco salvo inexistente ou de outra pessoa" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Muitas consultas de entrega" },
                },
            },
        },
        "/delivery/reverse-geocode": {
            post: {
                tags: ["Entrega"],
                summary: "Endereco aproximado a partir do GPS",
                security: [],
                requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["latitude","longitude"], properties: { latitude: { type: "number" }, longitude: { type: "number" } } } } } },
                responses: {
                    "200": { description: "{ address } ou { address: null }" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Muitas consultas de entrega" },
                    "503": { description: "Mapa indisponivel" },
                },
            },
        },
        "/addresses": {
            get: {
                tags: ["Enderecos"],
                summary: "Lista os enderecos do cliente logado (principal primeiro)",
                security: bearerOrApiToken,
                responses: {
                    "200": { description: "Lista", content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/CustomerAddress" } } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                },
            },
            post: {
                tags: ["Enderecos"],
                summary: "Salva um endereco (o primeiro nasce principal; ate 10 por cliente)",
                security: bearerAuth,
                requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerAddressInput" } } } },
                responses: {
                    "201": { description: "Criado", content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerAddress" } } } },
                    "400": { description: "Limite de enderecos atingido" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/addresses/{addressId}": {
            put: {
                tags: ["Enderecos"],
                summary: "Substitui os dados de um endereco do cliente",
                security: bearerAuth,
                parameters: [{ name: "addressId", in: "path", required: true, schema: { type: "integer", minimum: 1 } }],
                requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerAddressInput" } } } },
                responses: {
                    "200": { description: "Atualizado", content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerAddress" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "404": { description: "Inexistente ou de outra pessoa" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            delete: {
                tags: ["Enderecos"],
                summary: "Apaga um endereco; se era o principal, o mais antigo assume",
                security: bearerAuth,
                parameters: [{ name: "addressId", in: "path", required: true, schema: { type: "integer", minimum: 1 } }],
                responses: {
                    "204": { description: "Apagado" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "404": { description: "Inexistente ou de outra pessoa" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/addresses/{addressId}/primary": {
            patch: {
                tags: ["Enderecos"],
                summary: "Marca o endereco como principal",
                security: bearerAuth,
                parameters: [{ name: "addressId", in: "path", required: true, schema: { type: "integer", minimum: 1 } }],
                responses: {
                    "200": { description: "Principal", content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerAddress" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "404": { description: "Inexistente ou de outra pessoa" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/api-tokens": {
            get: {
                tags: ["Tokens de API"],
                summary: "Lista os tokens do proprio ADMIN, mais novos primeiro (sem o token nem o hash)",
                description: "So sessao de JWT; token de API recebe 403.",
                security: bearerAuth,
                parameters: [{ $ref: "#/components/parameters/PageParam" }, { $ref: "#/components/parameters/LimitParam" }],
                responses: {
                    "200": { description: "Lista paginada", content: { "application/json": { schema: paginatedResponse("#/components/schemas/ApiToken") } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Nao e ADMIN ou a requisicao veio com token de API", content: errorBody },
                    "429": { description: "Limite geral de requisicoes", content: errorBody },
                },
            },
            post: {
                tags: ["Tokens de API"],
                summary: "Cria um token READ_ONLY ou POS_SYNC e devolve o token puro uma unica vez",
                description:
                    "Ate 10 tokens ativos por ADMIN. Grava API_TOKEN_CREATED em logs_auditoria na mesma " +
                    "transacao, sem o token nem o hash. So sessao de JWT; token de API recebe 403.",
                security: bearerAuth,
                requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ApiTokenInput" } } } },
                responses: {
                    "201": { description: "Criado", content: { "application/json": { schema: { $ref: "#/components/schemas/ApiTokenCreated" } } } },
                    "400": { description: "Limite de tokens ativos atingido", content: errorBody },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Nao e ADMIN ou a requisicao veio com token de API", content: errorBody },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Muitos tokens criados na ultima hora (20 por ADMIN)", content: errorBody },
                },
            },
        },
        "/api-tokens/{id}": {
            delete: {
                tags: ["Tokens de API"],
                summary: "Revoga um token do proprio ADMIN (grava revokedAt; nao apaga)",
                description:
                    "Grava API_TOKEN_REVOKED em logs_auditoria na mesma transacao. Revogar de novo responde 204 " +
                    "sem novo registro. So sessao de JWT; token de API recebe 403.",
                security: bearerAuth,
                parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer", minimum: 1 } }],
                responses: {
                    "204": { description: "Revogado" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Nao e ADMIN ou a requisicao veio com token de API", content: errorBody },
                    "404": { description: "Inexistente ou de outro ADMIN", content: errorBody },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Limite geral de requisicoes", content: errorBody },
                },
            },
        },
        "/auth/profile": {
            get: {
                tags: ["Auth"],
                summary: "Retorna o cadastro de quem esta autenticado",
                security: bearerAuth,
                responses: {
                    "200": {
                        description: "Cadastro e permissoes efetivas",
                        content: {
                            "application/json": {
                                schema: { type: "object", properties: { customer: { $ref: "#/components/schemas/Profile" } } },
                            },
                        },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                },
            },
            put: {
                tags: ["Auth"],
                summary: "Altera nome, telefone e endereco do proprio cadastro",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                properties: {
                                    name: { type: "string", minLength: 3, maxLength: 150 },
                                    phone: { type: "string", example: "41999999999" },
                                    address: { type: "string", maxLength: 255 },
                                },
                            },
                        },
                    },
                },
                responses: {
                    "200": {
                        description: "Cadastro atualizado, com as permissoes efetivas",
                        content: {
                            "application/json": {
                                schema: { type: "object", properties: { customer: { $ref: "#/components/schemas/Profile" } } },
                            },
                        },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": {
                        description: "Senha temporaria pendente de troca",
                        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
                    },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/customers": {
            get: {
                tags: ["Clientes"],
                summary: "Lista clientes (paginado)",
                security: bearerOrApiToken,
                description: "Sem o parametro status, lista apenas os clientes ATIVOS.",
                parameters: [
                    { $ref: "#/components/parameters/PageParam" },
                    { $ref: "#/components/parameters/LimitParam" },
                    {
                        name: "status",
                        in: "query",
                        description: "Filtra por status. ALL traz o cadastro inteiro. Ausente ou invalido = ACTIVE.",
                        schema: { type: "string", enum: ["ACTIVE", "INACTIVE", "ANONYMIZED", "ALL"] },
                    },
                ],
                responses: {
                    "200": {
                        description: "Lista paginada de clientes",
                        content: { "application/json": { schema: paginatedResponse("#/components/schemas/Customer") } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                },
            },
        },
        "/customers/{id}": {
            parameters: [{ $ref: "#/components/parameters/IdPath" }],
            get: {
                tags: ["Clientes"],
                summary: "Obtem um cliente por id",
                security: bearerOrApiToken,
                responses: {
                    "200": { description: "Cliente", content: { "application/json": { schema: { $ref: "#/components/schemas/Customer" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            put: {
                tags: ["Clientes"],
                summary: "Atualiza um cliente (parcial)",
                description: "Aceita apenas os campos que mudaram. Nao altera email, senha nem role.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerInput" } } },
                },
                responses: {
                    "200": { description: "Cliente atualizado", content: { "application/json": { schema: { $ref: "#/components/schemas/Customer" } } } },
                    "400": { description: "Erro de negocio", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            delete: {
                tags: ["Clientes"],
                summary: "Desativa um cliente",
                description:
                    "Nao apaga o cadastro: marca status INATIVO. O cliente para de conseguir logar e sai da listagem " +
                    "padrao, mas os pedidos dele continuam de pe — a FK de pedidos e carrinhos e ON DELETE CASCADE, e " +
                    "o historico e dado fiscal. Reversivel por POST /clientes/{id}/reativar.",
                security: bearerAuth,
                responses: {
                    "204": { description: "Desativado" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                },
            },
        },
        "/customers/{id}/reset-password": {
            parameters: [{ $ref: "#/components/parameters/IdPath" }],
            post: {
                tags: ["Clientes"],
                summary: "Gera uma senha temporaria para o cliente (ADMIN)",
                description:
                    "Para o lojista atender quem esqueceu a senha. A senha em texto puro so existe nesta resposta — " +
                    "nao e gravada em lugar nenhum e nao ha como consulta-la depois. A conta fica marcada com " +
                    "senhaTemporaria ate o cliente trocar por uma sua.",
                security: bearerAuth,
                responses: {
                    "200": {
                        description: "Senha temporaria gerada",
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        temporaryPassword: { type: "string", example: "Tmp7kQx2pR" },
                                    },
                                },
                            },
                        },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/customers/{id}/reactivate": {
            parameters: [{ $ref: "#/components/parameters/IdPath" }],
            post: {
                tags: ["Clientes"],
                summary: "Reativa um cliente desativado (ADMIN)",
                description: "Volta o status para ATIVO. Cliente ANONIMIZADO nao pode ser reativado.",
                security: bearerAuth,
                responses: {
                    "200": { description: "Cliente reativado", content: { "application/json": { schema: { $ref: "#/components/schemas/Customer" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/customers/{id}/role": {
            parameters: [{ $ref: "#/components/parameters/IdPath" }],
            put: {
                tags: ["Clientes"],
                summary: "Troca o papel de um usuario (ADMIN)",
                description:
                    "Grava ROLE_CHANGED em logs_auditoria com o papel anterior e o novo. Quem passa a CUSTOMER " +
                    "perde o PIN e as permissoes extras. O admin nao altera o proprio papel. O token de quem foi " +
                    "alterado continua valido, mas o papel vale na hora: o authMiddleware le o papel do banco a cada requisicao.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["role"],
                                properties: { role: { type: "string", enum: ROLES, example: "CASHIER" } },
                            },
                        },
                    },
                },
                responses: {
                    "200": { description: "Papel atualizado", content: { "application/json": { schema: { $ref: "#/components/schemas/Customer" } } } },
                    "400": { description: "Cliente anonimizado", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Sem permissao, ou tentativa de alterar o proprio papel", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/operators": {
            get: {
                tags: ["Operadores"],
                summary: "Lista os ADMIN e CASHIER ativos, com PIN e permissoes extras (ADMIN)",
                security: bearerOrApiToken,
                responses: {
                    "200": { description: "Operadores", content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/Operator" } } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                },
            },
        },
        "/operators/{id}/pin": {
            parameters: [{ $ref: "#/components/parameters/IdPath" }],
            put: {
                tags: ["Operadores"],
                summary: "Define ou redefine o PIN do balcao de um ADMIN ou CASHIER (ADMIN)",
                description:
                    "O PIN e gravado em bcrypt e desce para o PDV na sincronizacao; nunca e devolvido. Precisa ser " +
                    "unico entre os operadores ativos, porque o PDV entra so com o PIN. Grava PIN_CHANGED no log, " +
                    "sem o PIN nem o hash.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["pin"],
                                properties: { pin: { type: "string", pattern: "^\\d{4,6}$", example: "4821" } },
                            },
                        },
                    },
                },
                responses: {
                    "204": { description: "PIN definido" },
                    "400": { description: "Usuario CUSTOMER nao tem PIN", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": { description: "PIN ja usado por outro operador ativo", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/operators/{id}/permissions": {
            parameters: [{ $ref: "#/components/parameters/IdPath" }],
            get: {
                tags: ["Operadores"],
                summary: "Lista as permissoes de um operador (ADMIN)",
                security: bearerOrApiToken,
                responses: {
                    "200": {
                        description: "Permissoes do papel, extras e efetivas",
                        content: { "application/json": { schema: { $ref: "#/components/schemas/UserPermissions" } } },
                    },
                    "400": { description: "Usuario CUSTOMER nao e operador", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            post: {
                tags: ["Operadores"],
                summary: "Concede uma permissao extra a um ADMIN ou CASHIER (ADMIN)",
                description: "Grava PERMISSION_GRANTED no log, na mesma transacao.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["permission"],
                                properties: { permission: { type: "string", enum: PERMISSIONS, example: "REGISTER_PURCHASE" } },
                            },
                        },
                    },
                },
                responses: {
                    "201": { description: "Permissao concedida" },
                    "400": { description: "Usuario CUSTOMER nao recebe permissao extra", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": { description: "Permissao ja concedida ou ja vem do papel", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/operators/{id}/permissions/{permission}": {
            parameters: [
                { $ref: "#/components/parameters/IdPath" },
                { name: "permission", in: "path", required: true, schema: { type: "string", enum: PERMISSIONS } },
            ],
            delete: {
                tags: ["Operadores"],
                summary: "Revoga uma permissao extra (ADMIN)",
                description: "Grava PERMISSION_REVOKED no log, na mesma transacao.",
                security: bearerAuth,
                responses: {
                    "204": { description: "Permissao revogada" },
                    "400": { description: "Usuario CUSTOMER nao e operador", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/payment-methods/online": {
            get: {
                tags: ["Formas de pagamento"],
                summary: "Formas aceitas no pedido pelo site (publica)",
                description: "Ativas e disponiveis em ONLINE ou BOTH. So id, nome e tipo: taxa e prazo ficam na gestao.",
                responses: {
                    "200": {
                        description: "Lista",
                        content: {
                            "application/json": {
                                schema: {
                                    type: "array",
                                    items: {
                                        type: "object",
                                        properties: {
                                            id: { type: "string", format: "uuid" },
                                            name: { type: "string", example: "Dinheiro" },
                                            baseType: { type: "string", enum: PAYMENT_BASE_TYPES },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
        "/payment-methods": {
            get: {
                tags: ["Formas de pagamento"],
                summary: "Lista as formas de pagamento",
                security: bearerOrApiToken,
                parameters: [
                    { name: "active", in: "query", description: "Filtra por ativas ou inativas. Ausente traz todas.", schema: { type: "string", enum: ["true", "false"] } },
                ],
                responses: {
                    "200": { description: "Formas de pagamento, por nome", content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/PaymentMethod" } } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                },
            },
            post: {
                tags: ["Formas de pagamento"],
                summary: "Cria uma forma de pagamento",
                description:
                    "Grava PAYMENT_METHOD_CREATED no log, na mesma transacao. O id e opcional; reenviar um id ja " +
                    "gravado devolve o existente com 200, sem duplicar nem alterar.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { allOf: [{ $ref: "#/components/schemas/PaymentMethodInput" }], required: ["name", "baseType"] } } },
                },
                responses: {
                    "200": { description: "Id ja gravado: devolve o existente", content: { "application/json": { schema: { $ref: "#/components/schemas/PaymentMethod" } } } },
                    "201": { description: "Criada", content: { "application/json": { schema: { $ref: "#/components/schemas/PaymentMethod" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/payment-methods/{id}": {
            parameters: [{ $ref: "#/components/parameters/UuidPath" }],
            get: {
                tags: ["Formas de pagamento"],
                summary: "Obtem uma forma de pagamento",
                security: bearerOrApiToken,
                responses: {
                    "200": { description: "Forma de pagamento", content: { "application/json": { schema: { $ref: "#/components/schemas/PaymentMethod" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            put: {
                tags: ["Formas de pagamento"],
                summary: "Altera uma forma de pagamento (parcial)",
                description:
                    "Grava PAYMENT_METHOD_UPDATED no log com o antes e o depois, na mesma transacao. Sem mudanca, " +
                    "nada e gravado. active=true reativa uma forma desativada.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/PaymentMethodInput" } } },
                },
                responses: {
                    "200": { description: "Alterada", content: { "application/json": { schema: { $ref: "#/components/schemas/PaymentMethod" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            delete: {
                tags: ["Formas de pagamento"],
                summary: "Desativa uma forma de pagamento",
                description:
                    "Nao apaga: vendas vao apontar para a forma usada. Marca active=false e grava " +
                    "PAYMENT_METHOD_DEACTIVATED no log. Desativar o que ja esta inativo nao muda nada.",
                security: bearerAuth,
                responses: {
                    "200": { description: "Desativada", content: { "application/json": { schema: { $ref: "#/components/schemas/PaymentMethod" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/holidays": {
            get: {
                tags: ["Feriados"],
                summary: "Lista os feriados, por data",
                security: bearerOrApiToken,
                parameters: [
                    { name: "year", in: "query", description: "So os feriados deste ano.", schema: { type: "integer", minimum: 2000, maximum: 2100 } },
                ],
                responses: {
                    "200": { description: "Feriados", content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/Holiday" } } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            post: {
                tags: ["Feriados"],
                summary: "Cadastra um feriado",
                description:
                    "Grava HOLIDAY_CREATED no log, na mesma transacao. O id e opcional; reenviar um id ja gravado " +
                    "devolve o existente com 200. A data e unica.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { allOf: [{ $ref: "#/components/schemas/HolidayInput" }], required: ["date", "description"] } } },
                },
                responses: {
                    "200": { description: "Id ja gravado: devolve o existente", content: { "application/json": { schema: { $ref: "#/components/schemas/Holiday" } } } },
                    "201": { description: "Cadastrado", content: { "application/json": { schema: { $ref: "#/components/schemas/Holiday" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "409": { description: "Ja existe um feriado nesta data", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/holidays/{id}": {
            parameters: [{ $ref: "#/components/parameters/UuidPath" }],
            get: {
                tags: ["Feriados"],
                summary: "Obtem um feriado",
                security: bearerOrApiToken,
                responses: {
                    "200": { description: "Feriado", content: { "application/json": { schema: { $ref: "#/components/schemas/Holiday" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            put: {
                tags: ["Feriados"],
                summary: "Altera um feriado (parcial)",
                description: "Grava HOLIDAY_UPDATED no log com o antes e o depois, na mesma transacao.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/HolidayInput" } } },
                },
                responses: {
                    "200": { description: "Alterado", content: { "application/json": { schema: { $ref: "#/components/schemas/Holiday" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": { description: "Ja existe um feriado nesta data", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            delete: {
                tags: ["Feriados"],
                summary: "Apaga um feriado",
                description: "Feriado e configuracao e nada aponta para ele. Grava HOLIDAY_DELETED no log com o que ele era.",
                security: bearerAuth,
                responses: {
                    "204": { description: "Apagado" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/products": {
            get: {
                tags: ["Produtos"],
                summary: "Lista produtos (paginado, publico)",
                description:
                    "Sem filtros, traz tudo — inclusive inativos, porque o admin lista por aqui e precisa " +
                    "ver o que desativou para poder reativar. O catalogo do cliente usa `available=true`.",
                parameters: [
                    { $ref: "#/components/parameters/PageParam" },
                    { $ref: "#/components/parameters/LimitParam" },
                    {
                        name: "q",
                        in: "query",
                        description: "Busca por trecho do nome ou da descricao, sem diferenciar maiusculas.",
                        schema: { type: "string" },
                    },
                    {
                        name: "categoriaId",
                        in: "query",
                        schema: { type: "integer", minimum: 1 },
                    },
                    {
                        name: "ativo",
                        in: "query",
                        description: "Filtra so pelo interruptor do produto. Ignora a categoria.",
                        schema: { type: "string", enum: ["true", "false"] },
                    },
                    {
                        name: "available",
                        in: "query",
                        description:
                            "So o que pode ser vendido: produto ativo e categoria ativa (ou sem categoria). " +
                            "E a mesma regra que o carrinho e o fechamento do pedido aplicam.",
                        schema: { type: "string", enum: ["true"] },
                    },
                    {
                        name: "onSale",
                        in: "query",
                        description: "So produtos em promocao (preco promocional menor que o normal).",
                        schema: { type: "string", enum: ["true"] },
                    },
                    {
                        name: "withoutImage",
                        in: "query",
                        description: "So produtos sem foto. Usado pelo admin para saber o que falta fotografar.",
                        schema: { type: "string", enum: ["true"] },
                    },
                ],
                responses: {
                    "200": {
                        description: "Lista paginada de produtos",
                        content: { "application/json": { schema: paginatedResponse("#/components/schemas/Product") } },
                    },
                },
            },
            post: {
                tags: ["Produtos"],
                summary: "Cria um produto",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/ProductInput" } } },
                },
                responses: {
                    "201": { description: "Produto criado", content: { "application/json": { schema: { $ref: "#/components/schemas/Product" } } } },
                    "400": { description: "Erro de validacao de negocio", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/products/margins": {
            get: {
                tags: ["Produtos"],
                summary: "Lista produtos com custo, ganho e margem (VIEW_REPORTS)",
                description: "Aceita os mesmos filtros de GET /products, mais `lowMargin`. O custo nunca sai na lista publica.",
                security: bearerOrApiToken,
                parameters: [
                    { $ref: "#/components/parameters/PageParam" },
                    { $ref: "#/components/parameters/LimitParam" },
                    { name: "q", in: "query", schema: { type: "string" } },
                    { name: "categoryId", in: "query", schema: { type: "integer", minimum: 1 } },
                    { name: "active", in: "query", schema: { type: "string", enum: ["true", "false"] } },
                    { name: "available", in: "query", schema: { type: "string", enum: ["true"] } },
                    { name: "onSale", in: "query", schema: { type: "string", enum: ["true"] } },
                    { name: "withoutImage", in: "query", schema: { type: "string", enum: ["true"] } },
                    { name: "lowMargin", in: "query", description: "So pouco ganho ou prejuizo.", schema: { type: "string", enum: ["true"] } },
                ],
                responses: {
                    "200": {
                        description: "Lista paginada de produtos com o ganho",
                        content: { "application/json": { schema: paginatedResponse("#/components/schemas/ProductMargin") } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": {
                        description: "Sem a permissao VIEW_REPORTS, ou senha temporaria ainda nao trocada",
                        content: errorBody,
                    },
                },
            },
        },
        "/products/{id}": {
            parameters: [{ $ref: "#/components/parameters/IdPath" }],
            get: {
                tags: ["Produtos"],
                summary: "Obtem um produto por id (publico)",
                responses: {
                    "200": { description: "Produto", content: { "application/json": { schema: { $ref: "#/components/schemas/Product" } } } },
                    "404": { $ref: "#/components/responses/NotFound" },
                },
            },
            put: {
                tags: ["Produtos"],
                summary: "Atualiza um produto",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/ProductInput" } } },
                },
                responses: {
                    "200": { description: "Produto atualizado", content: { "application/json": { schema: { $ref: "#/components/schemas/Product" } } } },
                    "400": { description: "Erro de negocio (ex: preco promocional que nao e menor que o normal, produto inexistente)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            delete: {
                tags: ["Produtos"],
                summary: "Remove um produto",
                security: bearerAuth,
                responses: {
                    "204": { description: "Excluido" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": { description: "Produto ja tem pedidos ou movimentacoes de estoque: desative em vez de excluir", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                },
            },
        },
        "/products/{id}/image": {
            parameters: [{ $ref: "#/components/parameters/IdPath" }],
            put: {
                tags: ["Produtos"],
                summary: "Define a foto do produto (ADMIN)",
                description:
                    "Recebe a foto ja preparada no navegador, em dois tamanhos JPEG quadrados: `grande` " +
                    "(400 a 1200 px, ate 600 KB) e `miniatura` (100 a 320 px, ate 100 KB). Grava no R2 com " +
                    "chave nova a cada envio e apaga os arquivos da foto anterior.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: {
                        "multipart/form-data": {
                            schema: {
                                type: "object",
                                required: ["grande", "miniatura"],
                                properties: {
                                    grande: { type: "string", format: "binary" },
                                    miniatura: { type: "string", format: "binary" },
                                },
                            },
                        },
                    },
                },
                responses: {
                    "200": { description: "Produto com a foto nova", content: { "application/json": { schema: { $ref: "#/components/schemas/Product" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { description: "Arquivo ausente, nao JPEG, nao quadrado ou fora dos limites" },
                    "502": { description: "O armazenamento recusou a gravacao" },
                    "503": { description: "Armazenamento de fotos nao configurado neste ambiente" },
                },
            },
            delete: {
                tags: ["Produtos"],
                summary: "Remove a foto do produto (ADMIN)",
                security: bearerAuth,
                responses: {
                    "200": { description: "Produto sem foto", content: { "application/json": { schema: { $ref: "#/components/schemas/Product" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "404": { $ref: "#/components/responses/NotFound" },
                },
            },
        },
        "/cart": {
            get: {
                tags: ["Carrinho"],
                summary: "Busca o carrinho do cliente autenticado",
                security: bearerOrApiToken,
                responses: {
                    "200": { description: "Carrinho do cliente" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "404": { $ref: "#/components/responses/NotFound" },
                },
            },
        },
        "/cart/add": {
            post: {
                tags: ["Carrinho"],
                summary: "Adiciona um produto ao carrinho",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/CartItemInput" } } },
                },
                responses: {
                    "201": { description: "Item adicionado", content: { "application/json": { schema: { $ref: "#/components/schemas/OrderItem" } } } },
                    "400": { description: "Erro de negocio (ex: estoque)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/cart/item/{itemId}": {
            put: {
                tags: ["Carrinho"],
                summary: "Altera a quantidade de um item do carrinho",
                security: bearerAuth,
                parameters: [
                    { name: "itemId", in: "path", required: true, schema: { type: "integer", minimum: 1 } },
                ],
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { type: "object", required: ["quantity"], properties: { quantity: { type: "integer", minimum: 1 } } } } },
                },
                responses: {
                    "200": { description: "Item atualizado", content: { "application/json": { schema: { $ref: "#/components/schemas/OrderItem" } } } },
                    "400": { description: "Erro de negocio (ex: estoque)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "404": { description: "Item nao encontrado", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
            delete: {
                tags: ["Carrinho"],
                summary: "Remove um item do carrinho",
                security: bearerAuth,
                parameters: [
                    { name: "itemId", in: "path", required: true, schema: { type: "integer", minimum: 1 } },
                ],
                responses: {
                    "200": { description: "Item removido" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/cart/clear": {
            delete: {
                tags: ["Carrinho"],
                summary: "Esvazia o carrinho do cliente",
                security: bearerAuth,
                responses: {
                    "200": { description: "Carrinho esvaziado" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "404": { $ref: "#/components/responses/NotFound" },
                },
            },
        },
        "/orders": {
            get: {
                tags: ["Pedidos"],
                summary: "Lista todos os pedidos (paginado, MANAGE_ORDERS)",
                security: bearerOrApiToken,
                description: "Exige a permissao MANAGE_ORDERS (ADMIN e CASHIER pelo papel), conferida no banco.",
                parameters: [
                    { $ref: "#/components/parameters/PageParam" },
                    { $ref: "#/components/parameters/LimitParam" },
                    {
                        name: "status",
                        in: "query",
                        required: false,
                        description: "Filtra por status do pedido (opcional). Valor fora do enum responde 422.",
                        schema: {
                            type: "string",
                            enum: ["PENDING", "CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
                        },
                    },
                    {
                        name: "customerId",
                        in: "query",
                        required: false,
                        description: "Filtra os pedidos de um cliente especifico (opcional).",
                        schema: { type: "integer", minimum: 1 },
                    },
                ],
                responses: {
                    "200": {
                        description: "Lista paginada de pedidos",
                        content: { "application/json": { schema: paginatedResponse("#/components/schemas/Order") } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenOrders" },
                },
            },
        },
        "/orders/my-orders": {
            get: {
                tags: ["Pedidos"],
                summary: "Lista os pedidos do cliente autenticado (paginado)",
                security: bearerOrApiToken,
                parameters: [
                    { $ref: "#/components/parameters/PageParam" },
                    { $ref: "#/components/parameters/LimitParam" },
                ],
                responses: {
                    "200": {
                        description: "Lista paginada de pedidos do cliente",
                        content: { "application/json": { schema: paginatedResponse("#/components/schemas/Order") } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                },
            },
        },
        "/orders/my-orders/{orderId}": {
            get: {
                tags: ["Pedidos"],
                summary: "Pedido do cliente autenticado, com a linha do tempo",
                security: bearerOrApiToken,
                description: "Pedido de outro cliente responde 404, como o inexistente, para nao revelar que existe.",
                parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "integer", minimum: 1 } }],
                responses: {
                    "200": { description: "Pedido", content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerOrderDetail" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/orders/my-orders/{orderId}/cancel": {
            post: {
                tags: ["Pedidos"],
                summary: "Cliente cancela o proprio pedido pendente",
                security: bearerAuth,
                description:
                    "So enquanto PENDING (ADR-0005 §2.4). Grava o historico com o motivo CUSTOMER_REQUEST, devolve o estoque " +
                    "e registra ORDER_CANCELLED_BY_CUSTOMER. Se a loja aceitar ao mesmo tempo, um dos dois recebe 409. " +
                    "Token de API recebe 403 (escopo de leitura).",
                parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "integer", minimum: 1 } }],
                requestBody: {
                    required: false,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerCancelInput" } } },
                },
                responses: {
                    "200": { description: "Pedido cancelado", content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Token de API so pode consultar", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": { description: "O pedido nao esta mais pendente", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/store-hours": {
            get: {
                tags: ["Horario de funcionamento"],
                summary: "Turnos da loja e se ela esta aberta agora",
                description: "Publica: o carrinho consulta antes de deixar finalizar.",
                security: [],
                responses: {
                    "200": { description: "Horario e situacao atual", content: { "application/json": { schema: { $ref: "#/components/schemas/StoreHours" } } } },
                },
            },
            put: {
                tags: ["Horario de funcionamento"],
                summary: "Substitui a semana inteira de turnos",
                description:
                    "Grava STORE_HOURS_CHANGED no log (antes e depois), na mesma transacao. Lista vazia tira o horario " +
                    "e a loja volta a aceitar pedido a qualquer hora. Turnos que se sobrepoem (inclusive de sabado para domingo) sao recusados.",
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["shifts"],
                                properties: { shifts: { type: "array", maxItems: 21, items: { $ref: "#/components/schemas/StoreShift" } } },
                            },
                        },
                    },
                },
                responses: {
                    "200": { description: "Horario salvo", content: { "application/json": { schema: { $ref: "#/components/schemas/StoreHours" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "409": { $ref: "#/components/responses/Conflict" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/orders/checkout": {
            post: {
                tags: ["Pedidos"],
                summary: "Finaliza o carrinho em um pedido (transacional, baixa estoque)",
                security: bearerAuth,
                requestBody: {
                    required: false,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                properties: {
                                    invoiceCpf: {
                                        type: "string",
                                        nullable: true,
                                        pattern: "^\\d{11}$",
                                        description: "Opcional. CPF na nota desta venda; nao altera o cadastro do cliente.",
                                        example: "12345678901",
                                    },
                                    deliveryType: {
                                        type: "string",
                                        enum: ["DELIVERY", "PICKUP"],
                                        default: "DELIVERY",
                                        description: "PICKUP nao cobra frete nem exige endereco.",
                                    },
                                    addressId: {
                                        type: "integer",
                                        description: "Endereco salvo do proprio cliente; tem precedencia sobre deliveryAddress. 404 se for de outra pessoa.",
                                    },
                                    paymentMethodId: {
                                        type: "string",
                                        format: "uuid",
                                        nullable: true,
                                        description: "Forma ativa e disponivel no site (GET /payment-methods/online). Obrigatoria quando a loja tem alguma.",
                                    },
                                    changeFor: {
                                        type: "number",
                                        nullable: true,
                                        description: "Troco para quanto. So em dinheiro e igual ou maior que o total.",
                                        example: 100,
                                    },
                                    deliveryAddress: {
                                        type: "object",
                                        description: "Opcional. Sem ele, a entrega vai para o endereco do cadastro com o frete a combinar.",
                                        required: ["street", "number", "city", "state"],
                                        properties: {
                                            street: { type: "string", maxLength: 150, example: "Rua das Flores" },
                                            number: { type: "string", maxLength: 20, example: "123" },
                                            complement: { type: "string", maxLength: 100, nullable: true, example: "ap 4" },
                                            neighborhood: { type: "string", maxLength: 100, nullable: true, example: "Centro" },
                                            city: { type: "string", maxLength: 100, example: "Curitiba" },
                                            state: { type: "string", maxLength: 2, example: "PR" },
                                            zipCode: { type: "string", pattern: "^\\d{8}$", nullable: true, example: "80010000" },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
                description: "O frete e sempre recalculado no servidor; valor enviado pelo cliente e ignorado.",
                responses: {
                    "201": { description: "Pedido criado", content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } },
                    "400": { description: "Carrinho vazio, estoque insuficiente, abaixo do pedido minimo, fora da area, entrega desligada, forma de pagamento ausente ou indisponivel, troco invalido", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "404": { description: "addressId inexistente ou de outra pessoa" },
                    "409": { description: "Loja fechada (fora do horario de funcionamento)", content: { "application/json": { schema: { $ref: "#/components/schemas/StoreClosed" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Muitas tentativas de fechar o pedido (20 a cada 15 min por cliente)" },
                },
            },
        },
        "/orders/pending-count": {
            get: {
                tags: ["Pedidos"],
                summary: "Quantos pedidos estao pendentes (MANAGE_ORDERS)",
                security: bearerOrApiToken,
                description: "Contador do menu do painel. Consulta indexada; o painel busca ao abrir, sem polling.",
                responses: {
                    "200": {
                        description: "Contagem",
                        content: { "application/json": { schema: { type: "object", properties: { count: { type: "integer", example: 2 } } } } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenOrders" },
                },
            },
        },
        "/orders/{orderId}/accept": {
            post: {
                tags: ["Pedidos"],
                summary: "Aceita um pedido pendente (MANAGE_ORDERS)",
                security: bearerAuth,
                description: "PENDING -> CONFIRMED. Grava o historico e o log ORDER_ACCEPTED. Dois aceites ao mesmo tempo: um 200 e um 409.",
                parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "integer", minimum: 1 } }],
                responses: {
                    "200": { description: "Pedido confirmado", content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenOrders" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": { description: "O pedido nao esta mais pendente", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/orders/{orderId}/reject": {
            post: {
                tags: ["Pedidos"],
                summary: "Recusa um pedido pendente com motivo (MANAGE_ORDERS)",
                security: bearerAuth,
                description: "PENDING -> CANCELLED. Devolve o estoque e grava o historico com o motivo e o log ORDER_REJECTED.",
                parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "integer", minimum: 1 } }],
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/RejectOrderInput" } } },
                },
                responses: {
                    "200": { description: "Pedido recusado", content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenOrders" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": { description: "O pedido nao esta mais pendente", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/orders/{orderId}": {
            get: {
                tags: ["Pedidos"],
                summary: "Obtem um pedido por id, com a linha do tempo (MANAGE_ORDERS)",
                security: bearerOrApiToken,
                parameters: [
                    { name: "orderId", in: "path", required: true, schema: { type: "integer", minimum: 1 } },
                ],
                responses: {
                    "200": { description: "Pedido", content: { "application/json": { schema: { $ref: "#/components/schemas/OrderDetail" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenOrders" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/orders/{orderId}/status": {
            patch: {
                tags: ["Pedidos"],
                summary: "Avanca ou cancela um pedido (MANAGE_ORDERS)",
                security: bearerAuth,
                description:
                    "Um passo por vez: PENDING -> CONFIRMED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED. " +
                    "Retirada (PICKUP) pode ir de CONFIRMED ou PREPARING direto para DELIVERED e nao usa OUT_FOR_DELIVERY. " +
                    "CANCELLED vale de qualquer status aberto, exige reason e devolve o estoque. DELIVERED e CANCELLED sao finais. " +
                    "Grava o historico e o log ORDER_STATUS_CHANGED (ou ORDER_ACCEPTED/ORDER_REJECTED saindo de PENDING).",
                parameters: [
                    { name: "orderId", in: "path", required: true, schema: { type: "integer", minimum: 1 } },
                ],
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/StatusUpdateInput" } } },
                },
                responses: {
                    "200": { description: "Status atualizado", content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": { description: "Passo fora da sequencia, ou pedido ja entregue ou cancelado", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenOrders" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/reports/dashboard": {
            get: {
                tags: ["Relatorios"],
                summary: "Indicadores do painel: vendas online, estoque e catalogo",
                security: bearerOrApiToken,
                description:
                    "Exige a permissao VIEW_REPORTS (do papel ou extra), conferida no banco. " +
                    "Os dias sao contados no fuso da loja, America/Sao_Paulo: o periodo vai de 00:00 de `from` " +
                    "ate 23:59:59 de `to`, no relogio da loja. Sem `from` e `to`, usa os ultimos 30 dias contando hoje. " +
                    "Contam como venda os pedidos em PENDING, CONFIRMED, PREPARING, OUT_FOR_DELIVERY e DELIVERED; " +
                    "CANCELLED fica fora do faturamento, do ticket medio e do top de produtos, mas aparece em ordersByStatus. " +
                    "Estoque baixo e estoque de 1 ate o estoque minimo do produto; produto com minimo 0 usa o limiar padrao (5). " +
                    "Valores em reais, arredondados em centavos.",
                parameters: [
                    {
                        name: "from",
                        in: "query",
                        required: false,
                        description: "Primeiro dia (AAAA-MM-DD). Vai junto com `to`.",
                        schema: { type: "string", format: "date", example: "2026-11-01" },
                    },
                    {
                        name: "to",
                        in: "query",
                        required: false,
                        description: "Ultimo dia, inclusive (AAAA-MM-DD). Igual ou depois de `from`, no maximo 366 dias de periodo.",
                        schema: { type: "string", format: "date", example: "2026-11-30" },
                    },
                ],
                responses: {
                    "200": { description: "Indicadores do periodo", content: { "application/json": { schema: { $ref: "#/components/schemas/Dashboard" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": {
                        description: "Sem a permissao VIEW_REPORTS, ou senha temporaria pendente de troca",
                        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
                    },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { $ref: "#/components/responses/TooManyRequests" },
                },
            },
        },
        "/purchases": {
            get: {
                tags: ["Compras"],
                summary: "Lista compras (paginado)",
                security: bearerOrApiToken,
                description: "Do dia de compra mais novo para o mais antigo. `from` e `to` filtram o dia da compra, os dois inclusive. Exige REGISTER_PURCHASE.",
                parameters: [
                    { $ref: "#/components/parameters/PageParam" },
                    { $ref: "#/components/parameters/LimitParam" },
                    { name: "productId", in: "query", required: false, description: "So compras com este produto", schema: { type: "integer", minimum: 1 } },
                    { name: "from", in: "query", required: false, schema: { type: "string", format: "date" } },
                    { name: "to", in: "query", required: false, schema: { type: "string", format: "date" } },
                ],
                responses: {
                    "200": { description: "Lista paginada", content: { "application/json": { schema: paginatedResponse("#/components/schemas/Purchase") } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Sem REGISTER_PURCHASE" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { $ref: "#/components/responses/TooManyRequests" },
                },
            },
            post: {
                tags: ["Compras"],
                summary: "Lanca uma compra",
                security: [{ bearerAuth: [] }],
                description:
                    "Numa transacao, para cada item: soma o estoque (movimentacao PURCHASE) e recalcula o custo medio ponderado " +
                    "((estoque x custo medio + quantidade x custo) / (estoque + quantidade); com estoque <= 0 ou sem custo, vale o custo da compra). " +
                    "Exige REGISTER_PURCHASE.",
                requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/PurchaseInput" } } } },
                responses: {
                    "201": { description: "Compra lancada, com os itens", content: { "application/json": { schema: { $ref: "#/components/schemas/Purchase" } } } },
                    "200": { description: "O id ja estava gravado: a compra existente", content: { "application/json": { schema: { $ref: "#/components/schemas/Purchase" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Sem REGISTER_PURCHASE" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": { description: "A entrada levaria o estoque de um produto acima de 1.000.000" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { $ref: "#/components/responses/TooManyRequests" },
                },
            },
        },
        "/purchases/{id}": {
            get: {
                tags: ["Compras"],
                summary: "Detalhe da compra, com os itens",
                security: bearerOrApiToken,
                parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
                responses: {
                    "200": { description: "Compra", content: { "application/json": { schema: { $ref: "#/components/schemas/Purchase" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Sem REGISTER_PURCHASE" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { $ref: "#/components/responses/TooManyRequests" },
                },
            },
        },
        "/pos/catalog": {
            get: {
                tags: ["PDV"],
                summary: "Cadastros ativos para o PDV vender sem internet",
                description:
                    "Produtos (com custo e saldo), operadores com PIN (com o hash), formas de pagamento e feriados. " +
                    "O que nao vem esta inativo. Dinheiro e percentual em texto com duas casas.",
                security: posToken,
                responses: {
                    "200": {
                        description: "Cadastros",
                        content: { "application/json": { schema: {
                            type: "object",
                            properties: {
                                products: { type: "array", items: { $ref: "#/components/schemas/PosProduct" } },
                                operators: { type: "array", items: { type: "object", properties: {
                                    id: { type: "integer" }, name: { type: "string" }, role: { type: "string", enum: ["ADMIN", "CASHIER"] },
                                    pinHash: { type: "string" }, extraPermissions: { type: "array", items: { type: "string", enum: PERMISSIONS } },
                                } } },
                                paymentMethods: { type: "array", items: { type: "object", properties: {
                                    id: { type: "string", format: "uuid" }, name: { type: "string" },
                                    baseType: { type: "string", enum: PAYMENT_BASE_TYPES }, feePercentage: { type: "string", example: "1.99" },
                                    settlementTerm: { type: "integer" }, settlementTermUnit: { type: "string", enum: SETTLEMENT_TERM_UNITS },
                                    availableIn: { type: "string", enum: PAYMENT_AVAILABILITY },
                                } } },
                                holidays: { type: "array", items: { type: "object", properties: {
                                    id: { type: "string", format: "uuid" }, date: { type: "string", format: "date" }, description: { type: "string" },
                                } } },
                            },
                        } } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Nao e o token do PDV", content: errorBody },
                    "429": { description: "Limite do token (300 por 15 minutos)", content: errorBody },
                },
            },
        },
        "/pos/sync": {
            post: {
                tags: ["PDV"],
                summary: "Recebe caixa, vendas e devolucoes do balcao, na ordem do lote",
                description:
                    "Cada registro entra na sua transacao. Reenviar um id ja gravado responde EXISTING e nao duplica nada. " +
                    "SALE baixa o estoque, que pode ficar negativo. Campos de data por tipo, alem de id, operatorId e occurredAt " +
                    "(ISO em UTC): CASH_SESSION openingFloat; CASH_MOVEMENT sessionId, type (WITHDRAWAL, SUPPLY), amount, reason; " +
                    "SALE sessionId, totalAmount, items (id, stockMovementId, productId, productName, quantity, unitPrice, unitCost) e " +
                    "payments (id, paymentMethodId, methodName, baseType, feePercentage, amount, receivedAmount, changeAmount); " +
                    "SALE_RETURN sessionId (o caixa da devolucao), saleId, reason, totalAmount, authorizedBy, items (id, saleItemId, quantity, " +
                    "destination STOCK ou LOSS, returnStockMovementId e, so na perda, lossStockMovementId) e refunds (id, type CASH, " +
                    "CARD_REVERSAL ou PIX, amount e, so no Pix, customerName, customerContact, pixKey); devolve ao estoque (RETURN) e, " +
                    "na perda, tira de novo (LOSS). Recusada se o devolvido somado passar do vendido, se o valor nao bater com os " +
                    "precos da venda ou se o estorno passar do pago no cartao. " +
                    "CASH_CLOSING sessionId, countedAmount, expectedAmount, difference, differenceReason.",
                security: posToken,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: {
                        type: "object",
                        required: ["records"],
                        properties: {
                            records: { type: "array", minItems: 1, maxItems: 50, items: {
                                type: "object",
                                required: ["type", "data"],
                                properties: {
                                    type: { type: "string", enum: ["CASH_SESSION", "CASH_MOVEMENT", "SALE", "SALE_RETURN", "CASH_CLOSING"] },
                                    data: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
                                },
                            } },
                        },
                    } } },
                },
                responses: {
                    "200": {
                        description: "Um resultado por registro, na mesma ordem",
                        content: { "application/json": { schema: {
                            type: "object",
                            properties: { results: { type: "array", items: { type: "object", properties: {
                                id: { type: "string", format: "uuid" },
                                status: { type: "string", enum: ["CREATED", "EXISTING", "REJECTED"] },
                                message: { type: "string", description: "So no REJECTED" },
                            } } } },
                        } } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Nao e o token do PDV", content: errorBody },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Limite do token (300 por 15 minutos)", content: errorBody },
                },
            },
        },
        "/pos/categories": {
            get: {
                tags: ["PDV"],
                summary: "Categorias ativas, para o cadastro de produto no balcao",
                security: posToken,
                responses: {
                    "200": {
                        description: "Em ordem de nome",
                        content: { "application/json": { schema: {
                            type: "object",
                            properties: { data: { type: "array", items: { type: "object", properties: {
                                id: { type: "integer" }, name: { type: "string" },
                            } } } },
                        } } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Nao e o token do PDV", content: errorBody },
                    "429": { description: "Limite do token (300 por 15 minutos)", content: errorBody },
                },
            },
        },
        "/pos/products": {
            post: {
                tags: ["PDV"],
                summary: "Cadastra um produto lido no balcao, em nome do operador",
                description:
                    "O operador precisa de MANAGE_REGISTRATIONS. O estoque entra como saldo inicial e o custo como custo medio " +
                    "inicial. A resposta vem no formato do catalogo, para o PDV vender na hora.",
                security: posToken,
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: {
                        type: "object",
                        required: ["operatorId", "code", "name", "price", "stock"],
                        properties: {
                            operatorId: { type: "integer", minimum: 1 },
                            code: { type: "string", maxLength: 40, description: "Codigo de barras, sem espaco", example: "7891234567895" },
                            name: { type: "string", minLength: 2, maxLength: 255 },
                            price: { type: "number", minimum: 0.01, maximum: 99999999.99, example: 5.5 },
                            cost: { type: "number", nullable: true, minimum: 0, maximum: 99999999.99, example: 3.5 },
                            stock: { type: "integer", minimum: 0, maximum: 1000000 },
                            categoryId: { type: "integer", nullable: true, minimum: 1 },
                        },
                    } } },
                },
                responses: {
                    "201": { description: "Cadastrado", content: { "application/json": { schema: { $ref: "#/components/schemas/PosProduct" } } } },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Nao e o token do PDV, ou o operador nao pode cadastrar", content: errorBody },
                    "404": { description: "Categoria nao encontrada ou desativada", content: errorBody },
                    "409": { description: "O codigo ja e de outro produto, ativo ou nao", content: errorBody },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Limite do token (300 por 15 minutos)", content: errorBody },
                },
            },
        },
        "/pos/orders": {
            get: {
                tags: ["PDV"],
                summary: "Pedidos do site ainda abertos, o mais antigo primeiro (ate 100)",
                security: posToken,
                responses: {
                    "200": {
                        description: "Pedidos, com os proximos status possiveis",
                        content: { "application/json": { schema: {
                            type: "object",
                            properties: { data: { type: "array", items: { type: "object", properties: {
                                id: { type: "integer" }, status: { type: "string", enum: ORDER_STATUSES },
                                nextStatuses: { type: "array", items: { type: "string", enum: ORDER_STATUSES } },
                                deliveryType: { type: "string", enum: ["DELIVERY", "PICKUP"] },
                                customerName: { type: "string" }, customerPhone: { type: "string", nullable: true },
                                deliveryAddress: { type: "string" },
                                deliveryFee: { type: "string", nullable: true, description: "Nulo: a combinar" },
                                totalAmount: { type: "string", example: "85.40" }, createdAt: { type: "string", format: "date-time" },
                                items: { type: "array", items: { type: "object", properties: {
                                    name: { type: "string" }, quantity: { type: "integer" }, unitPrice: { type: "string" },
                                } } },
                            } } } },
                        } } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Nao e o token do PDV", content: errorBody },
                    "429": { description: "Limite do token (300 por 15 minutos)", content: errorBody },
                },
            },
        },
        "/pos/orders/{orderId}/status": {
            patch: {
                tags: ["PDV"],
                summary: "Aceita, recusa ou avanca um pedido do site, em nome do operador do balcao",
                description: "Mesmas regras de PATCH /orders/{orderId}/status. O operador precisa de MANAGE_ORDERS.",
                security: posToken,
                parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "integer", minimum: 1 } }],
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: {
                        type: "object",
                        required: ["status", "operatorId"],
                        properties: {
                            status: { type: "string", enum: ORDER_STATUSES },
                            operatorId: { type: "integer", minimum: 1 },
                            reason: { type: "string", enum: CANCELLATION_REASONS, description: "Obrigatorio em CANCELLED" },
                            note: { type: "string", maxLength: 500, nullable: true },
                        },
                    } } },
                },
                responses: {
                    "200": {
                        description: "Status novo",
                        content: { "application/json": { schema: { type: "object", properties: { id: { type: "integer" }, status: { type: "string", enum: ORDER_STATUSES } } } } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Nao e o token do PDV, ou o operador nao pode atender pedidos", content: errorBody },
                    "404": { description: "Pedido inexistente", content: errorBody },
                    "409": { description: "O pedido nao pode passar para esse status", content: errorBody },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { description: "Limite do token (300 por 15 minutos)", content: errorBody },
                },
            },
        },
        "/push/public-key": {
            get: {
                tags: ["Push"],
                summary: "Chave publica VAPID para o navegador assinar os avisos",
                security: [{ bearerAuth: [] }],
                responses: {
                    "200": {
                        description: "Chave publica (base64url)",
                        content: { "application/json": { schema: { type: "object", properties: { publicKey: { type: "string" } } } } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Senha temporaria pendente ou chamada com token de API (token nao recebe avisos)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "503": { description: "Push nao configurado neste servidor (sem as chaves VAPID)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                },
            },
        },
        "/push/subscriptions": {
            post: {
                tags: ["Push"],
                summary: "Registra este dispositivo para receber avisos",
                description:
                    "Corpo = `PushSubscription.toJSON()` do navegador. O mesmo endpoint assinando de novo atualiza a linha " +
                    "(inclusive se outra pessoa entrou no mesmo navegador). Cada usuario guarda ate 10 dispositivos; " +
                    "passou disso, o mais antigo sai. So servicos de push conhecidos sao aceitos (FCM, Mozilla, Apple, Windows). " +
                    "Quem tem MANAGE_ORDERS recebe pedido novo e cancelamento pelo cliente; o cliente recebe as mudancas de status do proprio pedido.",
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/PushSubscriptionInput" } } },
                },
                responses: {
                    "201": {
                        description: "Dispositivo registrado",
                        content: { "application/json": { schema: { type: "object", properties: { endpoint: { type: "string" }, createdAt: { type: "string", format: "date-time" } } } } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Senha temporaria pendente ou chamada com token de API (token nao recebe avisos)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "503": { description: "Push nao configurado neste servidor", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                },
            },
            delete: {
                tags: ["Push"],
                summary: "Desativa os avisos neste dispositivo",
                description: "So apaga assinatura do proprio usuario. Idempotente: 204 mesmo se ja nao existia.",
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { type: "object", required: ["endpoint"], properties: { endpoint: { type: "string" } } } } },
                },
                responses: {
                    "204": { description: "Desativado" },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { description: "Senha temporaria pendente ou chamada com token de API (token nao recebe avisos)", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                },
            },
        },
        "/stock-movements": {
            get: {
                tags: ["Movimentacoes de estoque"],
                summary: "Extrato de movimentacoes de estoque (paginado)",
                security: bearerOrApiToken,
                description:
                    "Do mais novo para o mais antigo. `from` e `to` sao dias no fuso da loja (America/Sao_Paulo), " +
                    "os dois inclusive. Exige MANAGE_REGISTRATIONS.",
                parameters: [
                    { $ref: "#/components/parameters/PageParam" },
                    { $ref: "#/components/parameters/LimitParam" },
                    { name: "productId", in: "query", required: false, schema: { type: "integer", minimum: 1 } },
                    { name: "type", in: "query", required: false, schema: { type: "string", enum: STOCK_MOVEMENT_TYPES } },
                    { name: "from", in: "query", required: false, description: "Primeiro dia (AAAA-MM-DD)", schema: { type: "string", format: "date" } },
                    { name: "to", in: "query", required: false, description: "Ultimo dia, inclusive (AAAA-MM-DD), igual ou depois de `from`", schema: { type: "string", format: "date" } },
                ],
                responses: {
                    "200": {
                        description: "Lista paginada",
                        content: { "application/json": { schema: paginatedResponse("#/components/schemas/StockMovement") } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { $ref: "#/components/responses/TooManyRequests" },
                },
            },
        },
        "/stock-movements/adjustments": {
            post: {
                tags: ["Movimentacoes de estoque"],
                summary: "Ajuste manual do estoque (contagem, perda, quebra)",
                security: [{ bearerAuth: [] }],
                description: "Grava um MANUAL_ADJUSTMENT e muda o estoque do produto na mesma transacao. Exige MANAGE_REGISTRATIONS.",
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { $ref: "#/components/schemas/StockAdjustmentInput" } } },
                },
                responses: {
                    "201": {
                        description: "Movimentacao gravada",
                        content: { "application/json": { schema: { $ref: "#/components/schemas/StockMovement" } } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/ForbiddenRegistrations" },
                    "404": { $ref: "#/components/responses/NotFound" },
                    "409": {
                        description: "O estoque ficaria negativo, ou uma entrada o levaria acima de 1.000.000",
                        content: { "application/json": { schema: { type: "object", properties: { message: { type: "string" } } } } },
                    },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { $ref: "#/components/responses/TooManyRequests" },
                },
            },
        },
        "/audit-logs": {
            get: {
                tags: ["Auditoria"],
                summary: "Lista logs de auditoria (ADMIN, paginado)",
                security: bearerOrApiToken,
                description:
                    "Do mais novo para o mais antigo. `from` e `to` sao dias no fuso da loja (America/Sao_Paulo), " +
                    "os dois inclusive, e podem vir sozinhos.",
                parameters: [
                    { $ref: "#/components/parameters/PageParam" },
                    { $ref: "#/components/parameters/LimitParam" },
                    {
                        name: "action",
                        in: "query",
                        required: false,
                        description: "Acao exata, em maiusculas. Aceita tambem acoes gravadas pelo PDV.",
                        schema: { type: "string", pattern: "^[A-Z][A-Z0-9_]{0,59}$", example: "LOGIN_FAILED" },
                    },
                    {
                        name: "userId",
                        in: "query",
                        required: false,
                        description: "Usuario a quem o registro se refere",
                        schema: { type: "integer", minimum: 1 },
                    },
                    { name: "from", in: "query", required: false, description: "Primeiro dia (AAAA-MM-DD)", schema: { type: "string", format: "date" } },
                    { name: "to", in: "query", required: false, description: "Ultimo dia, inclusive (AAAA-MM-DD), igual ou depois de `from`", schema: { type: "string", format: "date" } },
                ],
                responses: {
                    "200": {
                        description: "Lista paginada",
                        content: { "application/json": { schema: paginatedResponse("#/components/schemas/AuditLog") } },
                    },
                    "401": { $ref: "#/components/responses/Unauthorized" },
                    "403": { $ref: "#/components/responses/Forbidden" },
                    "422": { $ref: "#/components/responses/ValidationFailed" },
                    "429": { $ref: "#/components/responses/TooManyRequests" },
                },
            },
        },
    },
};
