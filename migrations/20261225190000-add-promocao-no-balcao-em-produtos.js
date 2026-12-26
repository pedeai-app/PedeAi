'use strict';

/**
 * Se o preco promocional do produto vale tambem no balcao. Falso por padrao: as
 * promocoes ja cadastradas seguem so no site, como nasceram.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('produtos', 'promocaoNoBalcao', {
            type: Sequelize.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('produtos', 'promocaoNoBalcao');
    },
};
