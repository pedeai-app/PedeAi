'use strict';

/**
 * Historico de status do pedido (ADR-0005 §2.2). Movimentacao: so INSERT.
 *
 * Backfill: pedido antigo ganha "null -> PENDING" na data do pedido e, se ja
 * saiu de PENDING, "PENDING -> status atual" na data da ultima alteracao. O
 * caminho do meio nao foi gravado e nao e inventado; criadoPor fica nulo.
 *
 * O indice parcial atende o contador de pendentes do painel
 * (GET /orders/pending-count) sem varrer a tabela de pedidos.
 */
const STATUS = ['PENDING', 'CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'];
const REASONS = ['OUT_OF_STOCK', 'OUTSIDE_DELIVERY_AREA', 'STORE_CLOSED', 'PAYMENT_ISSUE', 'CUSTOMER_REQUEST', 'OTHER'];

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('historico_pedido', {
            id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
            pedidoId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: 'pedidos', key: 'id' },
                onUpdate: 'CASCADE',
                // Pedido nao se apaga; se um dia for, o historico nao some calado.
                onDelete: 'NO ACTION',
            },
            statusAnterior: { type: Sequelize.ENUM(...STATUS), allowNull: true },
            statusNovo: { type: Sequelize.ENUM(...STATUS), allowNull: false },
            motivo: { type: Sequelize.ENUM(...REASONS), allowNull: true },
            observacao: { type: Sequelize.STRING(500), allowNull: true },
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

        await queryInterface.addIndex('historico_pedido', ['pedidoId', 'criadoEm'], {
            name: 'historico_pedido_pedido_data',
        });

        // Cancelamento sem motivo nao entra, nem pela sincronizacao do PDV.
        await queryInterface.sequelize.query(
            'ALTER TABLE historico_pedido ADD CONSTRAINT historico_pedido_cancelamento_com_motivo ' +
            `CHECK ("statusNovo" <> 'CANCELLED' OR "motivo" IS NOT NULL);`,
        );

        await queryInterface.sequelize.query(`
            INSERT INTO historico_pedido (id, "pedidoId", "statusAnterior", "statusNovo", origem, "criadoEm")
            SELECT gen_random_uuid(), id, NULL, 'PENDING', 'API', "createdAt" FROM pedidos;
        `);
        // Pedido antigo cancelado nao tem motivo registrado: OTHER, com a observacao dizendo isso.
        await queryInterface.sequelize.query(`
            INSERT INTO historico_pedido (id, "pedidoId", "statusAnterior", "statusNovo", motivo, observacao, origem, "criadoEm")
            SELECT gen_random_uuid(), id, 'PENDING', status::text::"enum_historico_pedido_statusNovo",
                   CASE WHEN status = 'CANCELLED' THEN 'OTHER'::"enum_historico_pedido_motivo" END,
                   CASE WHEN status = 'CANCELLED' THEN 'Cancelado antes do registro de motivo.' END,
                   'API', GREATEST("updatedAt", "createdAt")
              FROM pedidos
             WHERE status <> 'PENDING';
        `);

        await queryInterface.sequelize.query(
            `CREATE INDEX IF NOT EXISTS pedidos_pendentes ON pedidos ("createdAt") WHERE status = 'PENDING';`,
        );
    },

    async down(queryInterface) {
        await queryInterface.sequelize.query('DROP INDEX IF EXISTS pedidos_pendentes;');
        await queryInterface.dropTable('historico_pedido');

        // dropTable nao remove os tipos ENUM que o createTable criou.
        for (const column of ['statusAnterior', 'statusNovo', 'motivo', 'origem']) {
            await queryInterface.sequelize.query(`DROP TYPE IF EXISTS "enum_historico_pedido_${column}";`);
        }
    },
};
