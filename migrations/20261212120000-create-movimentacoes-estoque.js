'use strict';

/**
 * Movimentacoes de estoque (PedeAi#82, ADR-0002 Onda 2). Movimentacao: so INSERT.
 * `produtos.estoque` continua sendo o saldo, materializado; cada mudanca dele grava
 * uma linha aqui na mesma transacao, com o saldo depois dela.
 *
 * Backfill: produto com estoque gravado ganha um SALDO_INICIAL com o valor de
 * hoje, para o extrato fechar com o saldo desde o primeiro dia. criadoPor fica nulo.
 */
const TYPES = ['INITIAL_BALANCE', 'ORDER_PLACED', 'ORDER_CANCELLED', 'PURCHASE', 'MANUAL_ADJUSTMENT', 'PDV_IMPORT'];

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('movimentacoes_estoque', {
            id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
            produtoId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: 'produtos', key: 'id' },
                onUpdate: 'CASCADE',
                // Produto com historico nao se apaga: se desativa.
                onDelete: 'RESTRICT',
            },
            tipo: { type: Sequelize.ENUM(...TYPES), allowNull: false },
            // Com sinal: entrada positiva, saida negativa.
            quantidade: { type: Sequelize.INTEGER, allowNull: false },
            saldoApos: { type: Sequelize.INTEGER, allowNull: false },
            pedidoId: {
                type: Sequelize.INTEGER,
                allowNull: true,
                references: { model: 'pedidos', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'NO ACTION',
            },
            motivo: { type: Sequelize.STRING(500), allowNull: true },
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

        await queryInterface.addIndex('movimentacoes_estoque', ['produtoId', 'criadoEm'], {
            name: 'movimentacoes_estoque_produto_data',
        });
        await queryInterface.addIndex('movimentacoes_estoque', ['criadoEm'], {
            name: 'movimentacoes_estoque_data',
        });

        await queryInterface.sequelize.query(`
            ALTER TABLE movimentacoes_estoque
              ADD CONSTRAINT movimentacoes_estoque_quantidade_nao_zero CHECK (quantidade <> 0),
              ADD CONSTRAINT movimentacoes_estoque_saldo_nao_negativo CHECK ("saldoApos" >= 0),
              ADD CONSTRAINT movimentacoes_estoque_ajuste_com_motivo
                  CHECK (tipo <> 'MANUAL_ADJUSTMENT' OR btrim(coalesce(motivo, '')) <> ''),
              ADD CONSTRAINT movimentacoes_estoque_pedido_com_id
                  CHECK (tipo NOT IN ('ORDER_PLACED', 'ORDER_CANCELLED') OR "pedidoId" IS NOT NULL);
        `);

        await queryInterface.sequelize.query(`
            INSERT INTO movimentacoes_estoque (id, "produtoId", tipo, quantidade, "saldoApos", motivo, origem, "criadoEm")
            SELECT gen_random_uuid(), id, 'INITIAL_BALANCE', estoque, estoque,
                   'Saldo na criação do extrato.', 'API', NOW()
              FROM produtos
             WHERE estoque > 0;
        `);
    },

    async down(queryInterface) {
        await queryInterface.dropTable('movimentacoes_estoque');
        for (const column of ['tipo', 'origem']) {
            await queryInterface.sequelize.query(`DROP TYPE IF EXISTS "enum_movimentacoes_estoque_${column}";`);
        }
    },
};
