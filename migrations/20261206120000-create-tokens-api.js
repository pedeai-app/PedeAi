'use strict';

/**
 * Tokens de API do ADMIN (ADR-0003, Fase 1): credencial do servidor MCP.
 * So o hash SHA-256 e gravado; o token puro aparece uma vez, na criacao. Revogar
 * grava revogadoEm, nao apaga. Id inteiro: so nasce na API.
 *
 * A FK cascateia: cadastro nao se apaga (vira INATIVO), e se um dia for apagado
 * de verdade, credencial orfa nao tem por que ficar.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('tokens_api', {
            id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
            usuarioId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: 'clientes', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            nome: { type: Sequelize.STRING(60), allowNull: false },
            prefixo: { type: Sequelize.STRING(20), allowNull: false },
            hashToken: { type: Sequelize.STRING(64), allowNull: false },
            escopo: {
                type: Sequelize.ENUM('READ_ONLY', 'OPERATIONS_WRITE'),
                allowNull: false,
                defaultValue: 'READ_ONLY',
            },
            expiraEm: { type: Sequelize.DATE, allowNull: true },
            ultimoUsoEm: { type: Sequelize.DATE, allowNull: true },
            revogadoEm: { type: Sequelize.DATE, allowNull: true },
            createdAt: { type: Sequelize.DATE, allowNull: false },
            updatedAt: { type: Sequelize.DATE, allowNull: false },
        });

        // A autenticacao busca pelo hash: indice unico, comparacao por igualdade.
        await queryInterface.addIndex('tokens_api', ['hashToken'], {
            name: 'tokens_api_hash_token',
            unique: true,
        });
        await queryInterface.addIndex('tokens_api', ['usuarioId', 'createdAt'], {
            name: 'tokens_api_usuario_data',
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('tokens_api');

        // dropTable nao remove o tipo ENUM que o createTable criou.
        await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_tokens_api_escopo";');
    },
};
