'use strict';

/**
 * Enderecos salvos do cliente (ADR-0001). clientes.endereco continua, para quem
 * ainda nao cadastrou endereco estruturado.
 * latitude/longitude so vem do GPS do aparelho: o geocoding do Mapbox nao pode ser guardado.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('enderecos_cliente', {
            id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
            clienteId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: 'clientes', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            apelido: { type: Sequelize.STRING(60), allowNull: true },
            cep: { type: Sequelize.STRING(8), allowNull: true },
            logradouro: { type: Sequelize.STRING(150), allowNull: false },
            numero: { type: Sequelize.STRING(20), allowNull: false },
            complemento: { type: Sequelize.STRING(100), allowNull: true },
            bairro: { type: Sequelize.STRING(100), allowNull: true },
            cidade: { type: Sequelize.STRING(100), allowNull: false },
            uf: { type: Sequelize.STRING(2), allowNull: false },
            latitude: { type: Sequelize.DECIMAL(10, 7), allowNull: true },
            longitude: { type: Sequelize.DECIMAL(10, 7), allowNull: true },
            principal: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
            createdAt: { type: Sequelize.DATE, allowNull: false },
            updatedAt: { type: Sequelize.DATE, allowNull: false },
        });
        await queryInterface.addIndex('enderecos_cliente', ['clienteId']);
        // No maximo um principal por cliente, garantido pelo banco.
        await queryInterface.addIndex('enderecos_cliente', ['clienteId'], {
            name: 'enderecos_cliente_um_principal',
            unique: true,
            where: { principal: true },
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('enderecos_cliente');
    },
};
