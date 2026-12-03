import { Table, Column, Model, DataType, CreatedAt, UpdatedAt } from 'sequelize-typescript';

// A loja tem uma configuracao so, sempre nesta linha.
export const DELIVERY_CONFIG_ID = 1;

// DECIMAL volta do pg como string: o getter entrega numero para a conta e para o JSON.
function decimal(name: string, field: string, precision: [number, number], allowNull = false) {
    return Column({
        type: DataType.DECIMAL(...precision),
        allowNull,
        field,
        get(this: Model) {
            const value = this.getDataValue(name);
            return value === null || value === undefined ? value : Number(value);
        },
    });
}

@Table({ tableName: 'configuracao_entrega' })
export class DeliveryConfig extends Model {

    @Column({ type: DataType.INTEGER, primaryKey: true })
    declare id: number;

    @Column({ type: DataType.STRING(255), allowNull: false, field: 'enderecoOrigem' })
    declare originAddress: string;

    @decimal('originLatitude', 'latitudeOrigem', [10, 7])
    declare originLatitude: number;

    @decimal('originLongitude', 'longitudeOrigem', [10, 7])
    declare originLongitude: number;

    @decimal('baseFee', 'taxaBase', [10, 2])
    declare baseFee: number;

    @decimal('baseRadiusKm', 'raioBaseKm', [5, 2])
    declare baseRadiusKm: number;

    @decimal('feePerKm', 'valorPorKm', [10, 2])
    declare feePerKm: number;

    @decimal('roundingStep', 'degrauArredondamento', [10, 2])
    declare roundingStep: number;

    @decimal('minOrderAmount', 'pedidoMinimoEntrega', [10, 2])
    declare minOrderAmount: number;

    @decimal('maxRadiusKm', 'raioMaximoKm', [5, 2], true)
    declare maxRadiusKm: number | null;

    @decimal('freeDeliveryAbove', 'freteGratisAcimaDe', [10, 2], true)
    declare freeDeliveryAbove: number | null;

    @Column({ type: DataType.BOOLEAN, allowNull: false, defaultValue: true, field: 'ativo' })
    declare active: boolean;

    @CreatedAt
    declare createdAt: Date;

    @UpdatedAt
    declare updatedAt: Date;
}
