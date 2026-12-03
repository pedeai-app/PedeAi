import { Transaction } from 'sequelize';
import { sequelize } from '../config/database';
import { CustomerAddress } from '../models/CustomerAddress';
import { DeliveryAddress } from './delivery/routingProvider';

// Limite por cliente: o bastante para casa, trabalho e alguns outros lugares.
export const MAX_ADDRESSES = 10;

const ADDRESS_FIELDS = [
    'label', 'zipCode', 'street', 'number', 'complement', 'neighborhood', 'city', 'state', 'latitude', 'longitude',
] as const;

export type AddressData = Partial<Pick<CustomerAddress, (typeof ADDRESS_FIELDS)[number]>>;

export class AddressNotFoundError extends Error {
    constructor() {
        super('Endereço não encontrado.');
    }
}

// So os campos conhecidos, e vazio vira null: o corpo nao escolhe id, dono nem principal.
function pick(data: AddressData) {
    return Object.fromEntries(ADDRESS_FIELDS.map((field) => [field, data[field] || data[field] === 0 ? data[field] : null]));
}

class AddressService {

    list(customerId: number) {
        return CustomerAddress.findAll({
            where: { customerId },
            order: [['isPrimary', 'DESC'], ['createdAt', 'ASC'], ['id', 'ASC']],
        });
    }

    // Endereco de outra pessoa responde igual a inexistente: nao revela que existe.
    async findOwned(customerId: number, addressId: number, transaction?: Transaction) {
        const address = await CustomerAddress.findOne({ where: { id: addressId, customerId }, transaction });
        if (!address) {
            throw new AddressNotFoundError();
        }
        return address;
    }

    // O primeiro endereco ja nasce principal.
    async create(customerId: number, data: AddressData) {
        return sequelize.transaction(async (transaction) => {
            const count = await CustomerAddress.count({ where: { customerId }, transaction });
            if (count >= MAX_ADDRESSES) {
                throw new Error(`Você pode salvar até ${MAX_ADDRESSES} endereços. Apague um para cadastrar outro.`);
            }

            return CustomerAddress.create(
                { ...pick(data), customerId, isPrimary: count === 0 },
                { transaction, fields: [...ADDRESS_FIELDS, 'customerId', 'isPrimary'] },
            );
        });
    }

    async update(customerId: number, addressId: number, data: AddressData) {
        const address = await this.findOwned(customerId, addressId);

        return address.update(pick(data), { fields: [...ADDRESS_FIELDS] });
    }

    async setPrimary(customerId: number, addressId: number) {
        return sequelize.transaction(async (transaction) => {
            const address = await this.findOwned(customerId, addressId, transaction);
            // Desmarca antes de marcar: o banco aceita um principal so por cliente.
            await CustomerAddress.update(
                { isPrimary: false },
                { where: { customerId, isPrimary: true }, transaction },
            );
            return address.update({ isPrimary: true }, { transaction });
        });
    }

    // Se o apagado era o principal, o mais antigo que sobrou assume.
    async remove(customerId: number, addressId: number) {
        await sequelize.transaction(async (transaction) => {
            const address = await this.findOwned(customerId, addressId, transaction);
            await address.destroy({ transaction });

            if (address.isPrimary) {
                const next = await CustomerAddress.findOne({
                    where: { customerId },
                    order: [['createdAt', 'ASC'], ['id', 'ASC']],
                    transaction,
                });
                await next?.update({ isPrimary: true }, { transaction });
            }
        });
    }

    toDeliveryAddress(address: CustomerAddress): DeliveryAddress {
        return {
            street: address.street,
            number: address.number,
            complement: address.complement ?? undefined,
            neighborhood: address.neighborhood ?? undefined,
            city: address.city,
            state: address.state,
            zipCode: address.zipCode ?? undefined,
        };
    }
}

export default new AddressService();
