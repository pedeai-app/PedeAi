'use strict';

/**
 * Devolucao de venda do balcao, vinda do PDV (PedeAi#91). So INSERT, com UUID gerado
 * no PDV. Cancelar a venda e devolver todos os itens: o status e calculado daqui.
 *
 * - movimentacoes_estoque ganha os tipos RETURN e LOSS e o devolucaoId.
 * - Itens e reembolsos chegam junto com a devolucao: autor, origem e datas sao os dela.
 */
const STOCK_TYPES = ['INITIAL_BALANCE', 'ORDER_PLACED', 'ORDER_CANCELLED', 'PURCHASE', 'MANUAL_ADJUSTMENT', 'PDV_IMPORT', 'SALE'];

module.exports = {
    async up(queryInterface, Sequelize) {
        const query = (sql) => queryInterface.sequelize.query(sql);

        await query(`ALTER TYPE "enum_movimentacoes_estoque_tipo" ADD VALUE IF NOT EXISTS 'RETURN';`);
        await query(`ALTER TYPE "enum_movimentacoes_estoque_tipo" ADD VALUE IF NOT EXISTS 'LOSS';`);

        const id = { type: Sequelize.UUID, primaryKey: true, allowNull: false };
        const money = () => ({ type: Sequelize.DECIMAL(12, 2), allowNull: false });
        const reference = (type, model, allowNull = false) => ({
            type,
            allowNull,
            references: { model, key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'NO ACTION',
        });

        // sessaoId: o caixa em que a devolucao aconteceu (de onde sai o dinheiro), que pode
        // nao ser o da venda. criadoPor pediu; autorizadoPor tinha a permissao (o proprio
        // operador, ou o administrador que digitou o PIN).
        await queryInterface.createTable('devolucoes', {
            id,
            vendaId: reference(Sequelize.UUID, 'vendas'),
            sessaoId: reference(Sequelize.UUID, 'sessoes_caixa'),
            motivo: { type: Sequelize.STRING(500), allowNull: false },
            valorTotal: money(),
            autorizadoPor: reference(Sequelize.INTEGER, 'clientes'),
            criadoPor: reference(Sequelize.INTEGER, 'clientes'),
            origem: { type: Sequelize.ENUM('API', 'PDV'), allowNull: false },
            criadoEm: { type: Sequelize.DATE, allowNull: false },
            recebidoEm: { type: Sequelize.DATE, allowNull: false },
        });
        await queryInterface.addIndex('devolucoes', ['vendaId'], { name: 'devolucoes_venda' });
        await queryInterface.addIndex('devolucoes', ['sessaoId'], { name: 'devolucoes_sessao' });
        await queryInterface.addIndex('devolucoes', ['criadoEm'], { name: 'devolucoes_data' });

        await queryInterface.createTable('itens_devolucao', {
            id,
            devolucaoId: reference(Sequelize.UUID, 'devolucoes'),
            itemVendaId: reference(Sequelize.UUID, 'itens_venda'),
            produtoId: { ...reference(Sequelize.INTEGER, 'produtos'), onDelete: 'RESTRICT' },
            quantidade: { type: Sequelize.INTEGER, allowNull: false },
            destino: { type: Sequelize.ENUM('STOCK', 'LOSS'), allowNull: false },
        });
        await queryInterface.addIndex('itens_devolucao', ['devolucaoId'], { name: 'itens_devolucao_devolucao' });
        await queryInterface.addIndex('itens_devolucao', ['itemVendaId'], { name: 'itens_devolucao_item_venda' });

        await queryInterface.createTable('reembolsos_devolucao', {
            id,
            devolucaoId: reference(Sequelize.UUID, 'devolucoes'),
            tipo: { type: Sequelize.ENUM('CASH', 'CARD_REVERSAL', 'PIX'), allowNull: false },
            valor: money(),
            // So no Pix: o administrador transfere depois.
            nomeCliente: { type: Sequelize.STRING(120), allowNull: true },
            contatoCliente: { type: Sequelize.STRING(60), allowNull: true },
            chavePix: { type: Sequelize.STRING(140), allowNull: true },
        });
        await queryInterface.addIndex('reembolsos_devolucao', ['devolucaoId'], { name: 'reembolsos_devolucao_devolucao' });

        await query(`
            ALTER TABLE devolucoes
              ADD CONSTRAINT devolucoes_valor CHECK ("valorTotal" > 0),
              ADD CONSTRAINT devolucoes_motivo CHECK (btrim(motivo) <> '');
            ALTER TABLE itens_devolucao
              ADD CONSTRAINT itens_devolucao_quantidade CHECK (quantidade > 0),
              ADD CONSTRAINT itens_devolucao_item_unico UNIQUE ("devolucaoId", "itemVendaId");
            ALTER TABLE reembolsos_devolucao
              ADD CONSTRAINT reembolsos_devolucao_valor CHECK (valor > 0),
              ADD CONSTRAINT reembolsos_devolucao_tipo_unico UNIQUE ("devolucaoId", tipo),
              ADD CONSTRAINT reembolsos_devolucao_pix CHECK (
                  tipo <> 'PIX' OR (btrim(coalesce("nomeCliente", '')) <> ''
                      AND btrim(coalesce("contatoCliente", '')) <> '' AND btrim(coalesce("chavePix", '')) <> ''));
        `);

        await queryInterface.addColumn('movimentacoes_estoque', 'devolucaoId', reference(Sequelize.UUID, 'devolucoes', true));
        await queryInterface.addIndex('movimentacoes_estoque', ['devolucaoId'], { name: 'movimentacoes_estoque_devolucao' });
        // O valor novo do ENUM so pode ser usado depois do commit que o criou: a CHECK
        // compara como texto, para rodar na mesma transacao do globalSetup dos testes.
        await query(`
            ALTER TABLE movimentacoes_estoque
              ADD CONSTRAINT movimentacoes_estoque_devolucao_com_id
                  CHECK (tipo::text NOT IN ('RETURN', 'LOSS') OR "devolucaoId" IS NOT NULL);
        `);
    },

    async down(queryInterface) {
        const [[{ total }]] = await queryInterface.sequelize.query(`
            SELECT ((SELECT COUNT(*) FROM devolucoes)
                  + (SELECT COUNT(*) FROM movimentacoes_estoque WHERE tipo::text IN ('RETURN', 'LOSS')))::int AS total;
        `);
        // Movimentacao nao se apaga: com devolucao gravada, quem desfaz decide o que fazer.
        if (total > 0) {
            throw new Error('Ha devolucao do PDV gravada. Resolva esses registros antes de desfazer esta migration.');
        }

        await queryInterface.sequelize.transaction(async (transaction) => {
            const query = (sql) => queryInterface.sequelize.query(sql, { transaction });

            await query(`
                ALTER TABLE movimentacoes_estoque
                  DROP CONSTRAINT movimentacoes_estoque_devolucao_com_id,
                  DROP COLUMN "devolucaoId",
                  DROP CONSTRAINT movimentacoes_estoque_venda_com_id,
                  DROP CONSTRAINT movimentacoes_estoque_ajuste_com_motivo,
                  DROP CONSTRAINT movimentacoes_estoque_pedido_com_id,
                  DROP CONSTRAINT movimentacoes_estoque_compra_com_id;
            `);
            // O Postgres nao remove valor de ENUM: recria o tipo sem ele.
            const type = 'enum_movimentacoes_estoque_tipo';
            await query(`ALTER TYPE "${type}" RENAME TO "${type}_antigo";`);
            await query(`CREATE TYPE "${type}" AS ENUM (${STOCK_TYPES.map((value) => `'${value}'`).join(', ')});`);
            await query(`ALTER TABLE movimentacoes_estoque ALTER COLUMN tipo TYPE "${type}" USING tipo::text::"${type}";`);
            await query(`DROP TYPE "${type}_antigo";`);
            // As CHECKs citam o tipo: saem antes da troca e voltam iguais.
            await query(`
                ALTER TABLE movimentacoes_estoque
                  ADD CONSTRAINT movimentacoes_estoque_venda_com_id CHECK (tipo::text <> 'SALE' OR "vendaId" IS NOT NULL),
                  ADD CONSTRAINT movimentacoes_estoque_ajuste_com_motivo
                      CHECK (tipo <> 'MANUAL_ADJUSTMENT' OR btrim(coalesce(motivo, '')) <> ''),
                  ADD CONSTRAINT movimentacoes_estoque_pedido_com_id
                      CHECK (tipo NOT IN ('ORDER_PLACED', 'ORDER_CANCELLED') OR "pedidoId" IS NOT NULL),
                  ADD CONSTRAINT movimentacoes_estoque_compra_com_id
                      CHECK (tipo <> 'PURCHASE' OR "compraId" IS NOT NULL);
            `);

            for (const table of ['reembolsos_devolucao', 'itens_devolucao', 'devolucoes']) {
                await query(`DROP TABLE ${table};`);
            }
            for (const name of ['devolucoes_origem', 'itens_devolucao_destino', 'reembolsos_devolucao_tipo']) {
                await query(`DROP TYPE IF EXISTS "enum_${name}";`);
            }
        });
    },
};
