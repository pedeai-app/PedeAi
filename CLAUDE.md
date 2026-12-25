# PedeAi — API (backend-express)

API REST do PedeAi (loja Jacobs Beer), consumida pelo app Angular em
`frontend-cliente/`. Sobe em `http://localhost:3000`. Docs OpenAPI em `/docs`.

Fluxo de trabalho Claude + Codex (MCP): ver `CLAUDE.md` da raiz do workspace.

## Stack

- **Express 5** + **TypeScript strict** (CommonJS, `target ES2022`).
- **Sequelize 6** com **sequelize-typescript** (decorators). Banco **PostgreSQL**.
- **JWT** (`jsonwebtoken`) + **bcryptjs**. Validação com **express-validator**.
- `helmet`, `cors`, `express-rate-limit`. Testes com **Jest + supertest**.

## Arquitetura em camadas (OBRIGATÓRIO)

`routes` → `middlewares` → `controller` → `service` → `model`.

- **Controller** cuida **só** de HTTP: lê `req`, chama o service, devolve status +
  JSON. **Nunca** acessa `Model` direto nem monta query.
- **Service** concentra a regra de negócio e todo acesso ao Sequelize. **Nunca**
  recebe `req`/`res` nem devolve status HTTP — sinaliza erro com `throw new Error(...)`.
- **Route** só declara caminho e cadeia de middlewares; sem lógica.

## Idioma: código e API em inglês, banco em português

Regra detalhada na skill `convencoes-de-codigo` (repo `workspace`). Em resumo:

- **Inglês**: código (classes, métodos, variáveis, arquivos) **e a API inteira** —
  rota (`/products`), chave de request e response (`name`, `unitPrice`), parâmetro
  de query (`?available=true`), valor de enum (`PENDING`) e schema do Swagger.
- **Português**: o **banco** (tabela `produtos`, coluna `nome`), a mensagem que o
  cliente lê, o comentário e o título de teste.

A fronteira com o banco fica declarada no `field:` de cada `@Column` — é o único
lugar onde o nome da coluna aparece:

```ts
@Table({ tableName: 'produtos' })
export class Product extends Model {
    @Column({ type: DataType.STRING, allowNull: false, field: 'nome' })
    declare name: string;
```

Renomear coluna exige migration e invalida backup antigo; renomear a propriedade
não. Por isso o `field:` existe: o banco ficou como estava, e nada mais no código
precisa saber disso.

**Três lugares onde o Sequelize não aplica o `field:`** e o nome da coluna aparece
cru — se esquecer, o erro só aparece em runtime:

| Onde | Escreva |
|---|---|
| `$assoc.coluna$` em `where` | `"$category.ativo$"`, não `active` (ver `productAvailability.ts`) |
| `migrations/` e `seeders/` | falam SQL direto: `nome`, `clientes`, `itens_pedido` |
| `tableName` | `'produtos'` |

Já `attributes`, `fields`, `order` e `where: { name: ... }` usam o nome do
**atributo** (inglês) e são traduzidos pelo Sequelize.

## Convenções de arquivos

Um domínio novo = 5 arquivos, mesmo nome-base:

| Camada | Pasta | Arquivo | Exemplo |
|---|---|---|---|
| Rota | `src/routes/` | `<domain>Routes.ts` | `productRoutes.ts` |
| Controller | `src/controllers/` | `<domain>Controller.ts` | `productController.ts` |
| Service | `src/services/` | `<domain>Service.ts` | `productService.ts` |
| Validator | `src/validators/` | `<domain>Validator.ts` | `productValidator.ts` |
| Model | `src/models/` | `<Model>.ts` (PascalCase) | `Product.ts` |

- Controllers e services são **classes exportadas como singleton**:
  `export default new ProductService();`. (`CustomerController` é a exceção legada —
  named export instanciado na rota; **não** copiar esse padrão.)
- Model novo precisa ser registrado no array `models` de `src/config/database.ts`,
  senão o Sequelize não o conhece.
- Rota nova precisa de `app.use('/recurso', recursoRoutes)` em `src/app.ts`.

## Ordem dos middlewares na rota

Sempre nesta ordem: `authMiddleware` → `roleMiddleware('ADMIN')` → `validate(...)` →
controller.

```ts
router.post('/', authMiddleware, roleMiddleware('ADMIN'), validate(createProductValidator), ProductController.createProduct);
```

Quando **toda** a rota é ADMIN, use `router.use(authMiddleware, roleMiddleware('ADMIN'))`
no topo (padrão de `customerRoutes.ts`).

## Autenticação e autorização

- Payload do JWT é `{ id, role, passwordVersion }`; expira em `1d`. Quem assina é o
  `sessionService`.
- `authMiddleware` confere o banco a cada requisição: cadastro inativo ou senha trocada
  depois do token → **401**; senha temporária → **403**. `req.user` leva o `role` do banco.
  Só `/auth/change-password` e `GET /auth/profile` usam `authAllowingTemporaryPassword`.
- Quem muda senha grava `passwordChangedAt`.
- **Token de API** (`tokens_api`, ADR-0003): Bearer que começa com `pedeai_` vai pelo
  `apiTokenService.authenticate` — busca pelo hash SHA-256, exige não revogado, não
  expirado e dono ativo, ADMIN e sem senha temporária; toda falha é **401** "Token
  inválido". `req.user.tokenScope` marca a requisição. Escopo `READ_ONLY` imposto no
  `restrictApiTokenScope` do `app.ts`, antes de todas as rotas: só GET/HEAD mais
  `READ_ONLY_POST_ALLOWLIST` (`POST /delivery/quote`); o resto é **403**, inclusive
  `/api-tokens`. POST novo na allowlist só se não grava nada. `optionalAuth` aceita o
  token (é como o MCP cota frete); `authAllowingTemporaryPassword` recusa (**401**).
  Rota que só a sessão do JWT usa leva `rejectApiToken`.
- **Token do PDV** (escopo `POS_SYNC`, prefixo `pedeai_pos_`): só alcança `/pos`, e `/pos` só
  aceita ele (`requirePosToken`), porque o catálogo leva hash de PIN. O escopo sai do prefixo
  (`scopeFromCredential`) e é conferido com o gravado. Em `/pos` quem age é o `operatorId` do
  corpo, conferido no banco. Registro ruim em `/pos/sync` volta `REJECTED`, sem barrar o lote.
- O id do dono vem **sempre** de `req.user!.id` — **nunca** aceitar `customerId` vindo do
  body ou da query. Toda operação de carrinho/pedido do cliente é escopada por ele.
- Roles: `ADMIN`, `CUSTOMER` e `CASHIER` (enum na coluna `role` de `clientes`).
- Senha: `Customer` tem `defaultScope` que **exclui** `password`. Só login e troca de senha
  usam `Customer.scope('withPassword')`. Hash com `bcrypt.hash(password, 10)`.

## Validação e erros

- Toda entrada passa por um validator (`body`/`param`) via `validate()`. Falha → **422**
  com `{ message, errors: [{ campo, mensagem }] }`.
- Controller traduz o `throw` do service em status: **400** em criar/atualizar,
  **404** em "não encontrado", **401** em credenciais inválidas.
- `errorHandler` global cobre 500 e JSON malformado; `notFoundHandler` responde 404 em
  rota inexistente. Não duplicar esses casos nos controllers.

## Padrões de dados

- **Paginação**: listagem usa `getPaginationParams(req.query)` +
  `Product.findAndCountAll({ limit, offset, order: [["id","ASC"]], distinct: true })` +
  `buildPaginatedResult(rows, count, page, limit)` → envelope `{ data, pagination }`.
  `limit` é capado em 100 (`src/utils/pagination.ts`).
- **Mass assignment**: `create`/`update` sempre com allowlist explícita
  (`fields: [...CAMPOS_PERMITIDOS]`), como em `productService.ts`.
- **DECIMAL(10,2) volta como string** do pg: `Number(item.precoUnitario)` antes de
  qualquer cálculo (ver `orderService.checkout`).
- **Transação** para toda operação que escreve em mais de uma tabela
  (`sequelize.transaction(async (transaction) => ...)`), passando `transaction` em
  **todas** as chamadas. Baixa de estoque usa `lock: Transaction.LOCK.UPDATE` e
  **sempre** grava a movimentação de estoque na mesma transação (ver "Regras de dados da gestão").
- Filtros de query string são normalizados no controller antes de virar objeto de
  filtro tipado do service (padrão `getProductFilters`), com o mesmo nome do
  parâmetro de query (`?withoutImage=true`).

## Regras de dados da gestão (OBRIGATÓRIO)

Regras de negócio e vocabulário: ver "Regras de negócio da gestão" no `CLAUDE.md` da raiz.
Aqui, só como aplicá-las nesta API:

- Services de movimentação não têm métodos de update/delete; rotas não têm PUT,
  PATCH nem DELETE.
- Alteração de configuração grava `AuditLog` **na mesma transação**, com valor
  anterior e novo.
- UUID: `type: DataType.UUID, defaultValue: DataType.UUIDV4`, aceitando o id enviado
  pelo PDV. Nessas tabelas, paginação ordena por `createdAt`, não por `id`.
- Só a venda do balcão (`SALE`) pode deixar o estoque negativo; as outras saídas são recusadas.
- `produtos.estoque` é saldo materializado: só muda na mesma transação que insere o
  `StockMovement` correspondente, com o `lock` já usado no checkout.
- `Order.status` é a exceção à regra de status calculado (fluxo do pedido online).
  Quando o pedido é concluído, gera `StockMovement` e `FinancialTitle`.
- `CASHIER` entra no enum `role` por migration própria. O Postgres não remove
  valor de enum direto: o `down` precisa recriar o tipo.
- Permissão: uma só pergunta, `permissionService.hasPermission(user, permission)`
  (papel + extras). Rota nova que depende de permissão usa `requirePermission(...)`,
  que lê o papel do banco, não do token.

## Migrations (OBRIGATÓRIO)

O schema é gerenciado **só por migrations** — `sequelize.sync()` não é usado.

- Alterou model? Escreva a migration correspondente. Sem exceção.
- `npm run migration:generate descricao-curta` — **sem** `-- --name`: o script já termina
  em `--name`, e passar de novo faz o yargs juntar os dois num array, gerando arquivo
  com vírgula no nome (`20260829225621-,descricao-curta.js`).
- `down` precisa funcionar de verdade (`npm run db:migrate:undo` faz parte do checklist
  de PR). Migrations são JS puro em `migrations/`, não TS.
- FK nova em tabela existente: `allowNull: true` + `onDelete` explícito, para não
  quebrar linhas já gravadas (ver `20260705000000-create-categoria.js`).

## Swagger

`src/config/swagger.ts` é escrito **à mão** (não gerado por anotações). Endpoint novo ou
alterado exige atualizar a spec no mesmo PR.

## Testes

São **duas suítes**, com configs separadas:

**`npm test`** — `tests/*.test.ts`, sem banco. Exercita só middlewares (404, JSON
inválido, 401, 403, 422) via supertest sobre `src/app.ts`. Roda em qualquer lugar e é
rápida; use como checagem de bolso.

**`npm run test:db`** — `tests/integration/**`, contra um Postgres real
(`jest.integration.config.js`). É a única que executa services, models e migrations.

- Banco `pedeai_test`, **separado** do de desenvolvimento — a suíte trunca todas as
  tabelas entre testes. Sobrescreva com `DATABASE_URL_TEST` se precisar.
- O `globalSetup` cria o banco, zera o schema e aplica as migrations chamando
  `up()` direto dos arquivos (sem `sequelize-cli` em subprocesso). Efeito colateral
  desejado: toda rodada testa que as migrations aplicam do zero.
- `maxWorkers: 1` — banco compartilhado não suporta arquivos em paralelo.
- Use as fábricas de `tests/integration/helpers/factories.ts` (`createCustomer`,
  `createProduct`, `createCartWith`, `tokenFor`) em vez de montar dados na mão.
- Teste novo de regra de negócio vai **aqui**, não na suíte de middleware.

## Comandos

```bash
npm run dev              # ts-node-dev com respawn
npm test                 # jest, suite sem banco (rapida)
npm run test:db          # jest, suite de integracao (exige Postgres de pe)
npm run test:all         # as duas
npx tsc --noEmit         # checagem de tipos (item do checklist de PR)
npm run db:migrate       # aplica migrations
npm run db:migrate:undo  # desfaz a última
npm run db:seed          # cria o ADMIN inicial (exige ADMIN_SENHA no .env)
```

## Docker: cuidado com a porta 3000

O serviço `app` do `docker-compose.yml` tem `restart: unless-stopped` — ele volta sozinho
quando o Docker Desktop inicia e ocupa a 3000 servindo o `dist/` **antigo**. Sintoma:
404 "Rota não encontrada." em endpoint novo enquanto os antigos respondem 200.

Ao ver isso, rode `docker ps` **antes** de depurar o código. Para desenvolver com hot
reload: `docker compose stop app` (mantém o `pedeai-postgres`, que o `.env` local usa via
`localhost:5432`).

## Git

`develop` é a branch de integração; todo trabalho entra por PR (template em
`.github/PULL_REQUEST_TEMPLATE.md`). Nunca commitar `.env` ou segredos — só `.env.example`.
