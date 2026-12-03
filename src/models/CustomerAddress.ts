import { Table, Column, Model, DataType, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { Customer } from './Customer';

// DECIMAL volta do pg como string: o getter entrega numero.
function coordinate(name: string, field: string) {
    return Column({
        type: DataType.DECIMAL(10, 7),
        allowNull: true,
        field,
        get(this: Model) {
            const value = this.getDataValue(name);
            return value === null || value === undefined ? null : Number(value);
        },
    });
}

// Endereco salvo pelo cliente ("Casa", "Trabalho"). A coordenada so existe quando
// veio do GPS do aparelho; nunca do geocoding, que os termos do Mapbox nao deixam guardar.
@Table({ tableName: 'enderecos_cliente' })
export class CustomerAddress extends Model {

    @ForeignKey(() => Customer)
    @Column({ type: DataType.INTEGER, allowNull: false, field: 'clienteId' })
    declare customerId: number;

    @BelongsTo(() => Customer)
    declare customer: Customer;

    @Column({ type: DataType.STRING(60), allowNull: true, field: 'apelido' })
    declare label: string | null;

    @Column({ type: DataType.STRING(8), allowNull: true, field: 'cep' })
    declare zipCode: string | null;

    @Column({ type: DataType.STRING(150), allowNull: false, field: 'logradouro' })
    declare street: string;

    @Column({ type: DataType.STRING(20), allowNull: false, field: 'numero' })
    declare number: string;

    @Column({ type: DataType.STRING(100), allowNull: true, field: 'complemento' })
    declare complement: string | null;

    @Column({ type: DataType.STRING(100), allowNull: true, field: 'bairro' })
    declare neighborhood: string | null;

    @Column({ type: DataType.STRING(100), allowNull: false, field: 'cidade' })
    declare city: string;

    @Column({ type: DataType.STRING(2), allowNull: false, field: 'uf' })
    declare state: string;

    @coordinate('latitude', 'latitude')
    declare latitude: number | null;

    @coordinate('longitude', 'longitude')
    declare longitude: number | null;

    @Column({ type: DataType.BOOLEAN, allowNull: false, defaultValue: false, field: 'principal' })
    declare isPrimary: boolean;
}
