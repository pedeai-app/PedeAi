'use strict';

/**
 * Caixa e venda de balcao vindos do PDV (PedeAi#91). Movimentacoes: so INSERT, com
 * UUID gerado no PDV; receber de novo o mesmo id nao duplica nada.
 *
 * - tokens_api.escopo ganha POS_SYNC, a credencial do PDV: so alcanca /pos.
 * - movimentacoes_estoque ganha o tipo SALE e o vendaId.
 * - O saldo pode ficar negativo quando a baixa vem do balcao: a mercadoria ja saiu.
 *   As outras saidas continuam barradas no stockMovementService.
 */
const STOCK_TYPES = ['INITIAL_BALANCE', 'ORDER_PLACED', 'ORDER_CANCELLED', 'PURCHASE', 'MANUAL_ADJUSTMENT', 'PDV_IMPORT'];
const TOKEN_SCOPES = ['READ_ONLY', 'OPERATIONS_WRITE'];

const TABLES = ['pagamentos_venda', 'itens_venda', 'vendas', 'fechamentos_caixa', 'movimentacoes_caixa', 'sessoes_caixa'];

module.exports = {
    async up(queryInterface, Sequelize) {
        const query = (sql) => queryInterface.sequelize.query(sql);

        await query(`ALTER TYPE "enum_tokens_api_escopo" ADD VALUE IF NOT EXISTS 'POS_SYNC';`);
        await query(`ALTER TYPE "enum_movimentacoes_estoque_tipo" ADD VALUE IF NOT EXISTS 'SALE';`);

        const id = { type: Sequelize.UUID, primaryKey: true, allowNull: false };
        const money = (allowNull = false) => ({ type: Sequelize.DECIMAL(12, 2), allowNull });
        const reference = (type, model, allowNull = false) => ({
            type,
            allowNull,
            references: { model, key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'NO ACTION',
        });
        // criadoEm e a hora do balcao; recebidoEm, a hora em que chegou aqui.
        const base = () => ({
            criadoPor: reference(Sequelize.INTEGER, 'clientes'),
            origem: { type: Sequelize.ENUM('API', 'PDV'), allowNull: false },
            criadoEm: { type: Sequelize.DATE, allowNull: false },
            recebidoEm: { type: Sequelize.DATE, allowNull: false },
        });

        await queryInterface.createTable('sessoes_caixa', { id, fundoTroco: money(), ...base() });
        await queryInterface.addIndex('sessoes_caixa', ['criadoEm'], { name: 'sessoes_caixa_data' });

        await queryInterface.createTable('movimentacoes_caixa', {
            id,
            sessaoId: reference(Sequelize.UUID, 'sessoes_caixa'),
            tipo: { type: Sequelize.ENUM('WITHDRAWAL', 'SUPPLY'), allowNull: false },
            valor: money(),
            motivo: { type: Sequelize.STRING(500), allowNull: false },
            ...base(),
        });
        await queryInterface.addIndex('movimentacoes_caixa', ['sessaoId'], { name: 'movimentacoes_caixa_sessao' });

        await queryInterface.createTable('fechamentos_caixa', {
            id,
            // Uma sessao fecha uma vez so.
            sessaoId: { ...reference(Sequelize.UUID, 'sessoes_caixa'), unique: true },
            valorContado: money(),
            valorEsperado: money(),
            diferenca: money(),
            motivoDiferenca: { type: Sequelize.STRING(500), allowNull: true },
            ...base(),
        });

        await queryInterface.createTable('vendas', {
            id,
            sessaoId: reference(Sequelize.UUID, 'sessoes_caixa'),
            valorTotal: money(),
            ...base(),
        });
        await queryInterface.addIndex('vendas', ['sessaoId'], { name: 'vendas_sessao' });
        await queryInterface.addIndex('vendas', ['criadoEm'], { name: 'vendas_data' });

        // Itens e pagamentos chegam junto com a venda: autor, origem e datas sao os dela.
        await queryInterface.createTable('itens_venda', {
            id,
            vendaId: reference(Sequelize.UUID, 'vendas'),
            produtoId: { ...reference(Sequelize.INTEGER, 'produtos'), onDelete: 'RESTRICT' },
            nomeProduto: { type: Sequelize.STRING, allowNull: false },
            quantidade: { type: Sequelize.INTEGER, allowNull: false },
            precoUnitario: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
            custoUnitario: { type: Sequelize.DECIMAL(10, 2), allowNull: true },
        });
        await queryInterface.addIndex('itens_venda', ['vendaId'], { name: 'itens_venda_venda' });
        await queryInterface.addIndex('itens_venda', ['produtoId'], { name: 'itens_venda_produto' });

        await queryInterface.createTable('pagamentos_venda', {
            id,
            vendaId: reference(Sequelize.UUID, 'vendas'),
            formaPagamentoId: reference(Sequelize.UUID, 'formas_pagamento'),
            // Copiados no momento da venda.
            nomeForma: { type: Sequelize.STRING(60), allowNull: false },
            tipoBase: { type: Sequelize.ENUM('CASH', 'PIX', 'DEBIT', 'CREDIT'), allowNull: false },
            taxaPercentual: { type: Sequelize.DECIMAL(5, 2), allowNull: false },
            valor: money(),
            valorRecebido: money(),
            troco: money(),
        });
        await queryInterface.addIndex('pagamentos_venda', ['vendaId'], { name: 'pagamentos_venda_venda' });

        await query(`
            ALTER TABLE sessoes_caixa ADD CONSTRAINT sessoes_caixa_fundo CHECK ("fundoTroco" >= 0);
            ALTER TABLE movimentacoes_caixa ADD CONSTRAINT movimentacoes_caixa_valor CHECK (valor > 0);
            ALTER TABLE fechamentos_caixa
              ADD CONSTRAINT fechamentos_caixa_contado CHECK ("valorContado" >= 0),
              ADD CONSTRAINT fechamentos_caixa_diferenca CHECK ("valorContado" - "valorEsperado" = diferenca),
              ADD CONSTRAINT fechamentos_caixa_motivo CHECK (diferenca = 0 OR btrim(coalesce("motivoDiferenca", '')) <> '');
            ALTER TABLE vendas ADD CONSTRAINT vendas_valor CHECK ("valorTotal" >= 0);
            ALTER TABLE itens_venda
              ADD CONSTRAINT itens_venda_quantidade CHECK (quantidade > 0),
              ADD CONSTRAINT itens_venda_produto_unico UNIQUE ("vendaId", "produtoId");
            ALTER TABLE pagamentos_venda
              ADD CONSTRAINT pagamentos_venda_valor CHECK (valor > 0 AND troco >= 0 AND "valorRecebido" - troco = valor),
              ADD CONSTRAINT pagamentos_venda_troco_so_dinheiro CHECK (troco = 0 OR "tipoBase" = 'CASH'),
              ADD CONSTRAINT pagamentos_venda_taxa CHECK ("taxaPercentual" BETWEEN 0 AND 100);
        `);

        await queryInterface.addColumn('movimentacoes_estoque', 'vendaId', reference(Sequelize.UUID, 'vendas', true));
        await query(`
            ALTER TABLE movimentacoes_estoque
              DROP CONSTRAINT movimentacoes_estoque_saldo_nao_negativo,
              ADD CONSTRAINT movimentacoes_estoque_venda_com_id CHECK (tipo::text <> 'SALE' OR "vendaId" IS NOT NULL);
        `);
    },

    async down(queryInterface) {
        const [[{ total }]] = await queryInterface.sequelize.query(`
            SELECT ((SELECT COUNT(*) FROM sessoes_caixa)
                  + (SELECT COUNT(*) FROM tokens_api WHERE escopo::text = 'POS_SYNC')
                  + (SELECT COUNT(*) FROM movimentacoes_estoque WHERE "saldoApos" < 0))::int AS total;
        `);
        // Movimentacao nao se apaga: com dado do PDV gravado, quem desfaz decide o que fazer.
        if (total > 0) {
            throw new Error(
                'Ha caixa, venda, saldo negativo ou token do PDV gravado. Resolva esses registros antes de desfazer esta migration.',
            );
        }

        await queryInterface.sequelize.transaction(async (transaction) => {
            const query = (sql) => queryInterface.sequelize.query(sql, { transaction });
            // O Postgres nao remove valor de ENUM: recria o tipo sem ele.
            const recreateEnum = async (table, column, type, values) => {
                await query(`ALTER TYPE "${type}" RENAME TO "${type}_antigo";`);
                await query(`CREATE TYPE "${type}" AS ENUM (${values.map((value) => `'${value}'`).join(', ')});`);
                await query(`ALTER TABLE ${table} ALTER COLUMN ${column} TYPE "${type}" USING ${column}::text::"${type}";`);
                await query(`DROP TYPE "${type}_antigo";`);
            };

            await query(`
                ALTER TABLE movimentacoes_estoque
                  DROP CONSTRAINT movimentacoes_estoque_venda_com_id,
                  DROP COLUMN "vendaId",
                  DROP CONSTRAINT movimentacoes_estoque_ajuste_com_motivo,
                  DROP CONSTRAINT movimentacoes_estoque_pedido_com_id,
                  DROP CONSTRAINT movimentacoes_estoque_compra_com_id;
            `);
            await recreateEnum('movimentacoes_estoque', 'tipo', 'enum_movimentacoes_estoque_tipo', STOCK_TYPES);
            // As CHECKs citam o tipo: saem antes da troca e voltam iguais.
            await query(`
                ALTER TABLE movimentacoes_estoque
                  ADD CONSTRAINT movimentacoes_estoque_saldo_nao_negativo CHECK ("saldoApos" >= 0),
                  ADD CONSTRAINT movimentacoes_estoque_ajuste_com_motivo
                      CHECK (tipo <> 'MANUAL_ADJUSTMENT' OR btrim(coalesce(motivo, '')) <> ''),
                  ADD CONSTRAINT movimentacoes_estoque_pedido_com_id
                      CHECK (tipo NOT IN ('ORDER_PLACED', 'ORDER_CANCELLED') OR "pedidoId" IS NOT NULL),
                  ADD CONSTRAINT movimentacoes_estoque_compra_com_id
                      CHECK (tipo <> 'PURCHASE' OR "compraId" IS NOT NULL);
            `);

            await query('ALTER TABLE tokens_api ALTER COLUMN escopo DROP DEFAULT;');
            await recreateEnum('tokens_api', 'escopo', 'enum_tokens_api_escopo', TOKEN_SCOPES);
            await query(`ALTER TABLE tokens_api ALTER COLUMN escopo SET DEFAULT 'READ_ONLY';`);

            for (const table of TABLES) {
                await query(`DROP TABLE ${table};`);
            }
            for (const type of [
                'sessoes_caixa_origem', 'movimentacoes_caixa_origem', 'movimentacoes_caixa_tipo',
                'fechamentos_caixa_origem', 'vendas_origem', 'pagamentos_venda_tipoBase',
            ]) {
                await query(`DROP TYPE IF EXISTS "enum_${type}";`);
            }
        });
    },
};
