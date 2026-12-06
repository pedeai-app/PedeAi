import { Table, Column, Model, DataType, ForeignKey, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import { Customer } from './Customer';
import { Origin } from '../enum/Origin';
import { PaymentAvailability, PaymentBaseType, SettlementTermUnit } from '../enum/PaymentMethod';

// Configuracao que nasce na API e no PDV: id UUID gerado na origem, e o PDV manda
// o seu. Nunca e apagada (vendas vao apontar para ela): sai de uso com active=false.
// Toda alteracao vai para logs_auditoria, na mesma transacao.
@Table({ tableName: 'formas_pagamento' })
export class PaymentMethod extends Model {

    @Column({ type: DataType.UUID, defaultValue: DataType.UUIDV4, primaryKey: true })
    declare id: string;

    @Column({ type: DataType.STRING(60), allowNull: false, field: 'nome' })
    declare name: string;

    @Column({ type: DataType.ENUM(...Object.values(PaymentBaseType)), allowNull: false, field: 'tipoBase' })
    declare baseType: PaymentBaseType;

    // DECIMAL volta do pg como string: o getter entrega numero para a conta e o JSON.
    @Column({
        type: DataType.DECIMAL(5, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'taxaPercentual',
        get(this: PaymentMethod) {
            const value = this.getDataValue('feePercentage');
            return value === null || value === undefined ? value : Number(value);
        },
    })
    declare feePercentage: number;

    @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 0, field: 'prazoRecebimento' })
    declare settlementTerm: number;

    @Column({
        type: DataType.ENUM(...Object.values(SettlementTermUnit)),
        allowNull: false,
        defaultValue: SettlementTermUnit.BUSINESS_DAYS,
        field: 'unidadePrazo',
    })
    declare settlementTermUnit: SettlementTermUnit;

    @Column({
        type: DataType.ENUM(...Object.values(PaymentAvailability)),
        allowNull: false,
        defaultValue: PaymentAvailability.BOTH,
        field: 'disponivelEm',
    })
    declare availableIn: PaymentAvailability;

    @Column({ type: DataType.BOOLEAN, allowNull: false, defaultValue: true, field: 'ativo' })
    declare active: boolean;

    @ForeignKey(() => Customer)
    @Column({ type: DataType.INTEGER, allowNull: true, field: 'criadoPor' })
    declare createdBy: number | null;

    @Column({ type: DataType.ENUM(...Object.values(Origin)), allowNull: false, field: 'origem' })
    declare origin: Origin;

    @CreatedAt
    @Column({ field: 'criadoEm' })
    declare createdAt: Date;

    @UpdatedAt
    @Column({ field: 'atualizadoEm' })
    declare updatedAt: Date;
}
