'use strict';

/**
 * Compras e custo medio ponderado (PedeAi#83, ADR-0002 §2.5).
 *
 * - produtos.custoMedio: nulo ate a primeira compra (ou o custo do CSV do PDV).
 * - compras / itens_compra: movimentacao, so INSERT; UUID gerado na origem.
 * - movimentacoes_estoque.compraId: a entrada PURCHASE aponta a compra.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('produtos', 'custoMedio', {
            type: Sequelize.DECIMAL(10, 2),
            allowNull: true,
        });

        await queryInterface.createTable('compras', {
            id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
            fornecedor: { type: Sequelize.STRING(150), allowNull: true },
            numeroNota: { type: Sequelize.STRING(60), allowNull: true },
            observacao: { type: Sequelize.STRING(500), allowNull: true },
            // Dia da compra no calendario da loja (o da nota), que pode ser antes do lancamento.
            dataCompra: { type: Sequelize.DATEONLY, allowNull: false },
            // Soma dos itens, copiada no momento do lancamento.
            valorTotal: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
            criadoPor: {
                type: Sequelize.INTEGER,
                allowNull: true,
                references: { model: 'clientes', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'NO ACTION',
            },
            origem: { type: Sequelize.ENUM('API', 'PDV'), allowNull: false },
            criadoEm: { type: Sequelize.DATE, allowNull: false },
        });
        // A listagem filtra pelo dia da compra e ordena por ele, desempatando pelo lancamento.
        await queryInterface.addIndex('compras', ['dataCompra', 'criadoEm'], { name: 'compras_data' });
        await queryInterface.sequelize.query(
            'ALTER TABLE compras ADD CONSTRAINT compras_valor_total_nao_negativo CHECK ("valorTotal" >= 0);',
        );

        await queryInterface.createTable('itens_compra', {
            id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
            compraId: {
                type: Sequelize.UUID,
                allowNull: false,
                references: { model: 'compras', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'NO ACTION',
            },
            produtoId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: 'produtos', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'RESTRICT',
            },
            quantidade: { type: Sequelize.INTEGER, allowNull: false },
            custoUnitario: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
            // Custo medio do produto antes e depois desta compra, para conferir a conta.
            custoMedioAnterior: { type: Sequelize.DECIMAL(10, 2), allowNull: true },
            custoMedioNovo: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
        });
        await queryInterface.addIndex('itens_compra', ['compraId'], { name: 'itens_compra_compra' });
        await queryInterface.addIndex('itens_compra', ['produtoId'], { name: 'itens_compra_produto' });
        await queryInterface.sequelize.query(`
            ALTER TABLE itens_compra
              ADD CONSTRAINT itens_compra_quantidade_positiva CHECK (quantidade > 0),
              ADD CONSTRAINT itens_compra_custo_nao_negativo CHECK ("custoUnitario" >= 0),
              ADD CONSTRAINT itens_compra_produto_unico UNIQUE ("compraId", "produtoId");
        `);

        await queryInterface.addColumn('movimentacoes_estoque', 'compraId', {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: 'compras', key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'NO ACTION',
        });
        await queryInterface.sequelize.query(`
            ALTER TABLE movimentacoes_estoque
              ADD CONSTRAINT movimentacoes_estoque_compra_com_id
                  CHECK (tipo <> 'PURCHASE' OR "compraId" IS NOT NULL);
        `);
    },

    async down(queryInterface) {
        await queryInterface.sequelize.query(
            'ALTER TABLE movimentacoes_estoque DROP CONSTRAINT IF EXISTS movimentacoes_estoque_compra_com_id;',
        );
        await queryInterface.removeColumn('movimentacoes_estoque', 'compraId');
        await queryInterface.dropTable('itens_compra');
        await queryInterface.dropTable('compras');
        await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_compras_origem";');
        await queryInterface.removeColumn('produtos', 'custoMedio');
    },
};
