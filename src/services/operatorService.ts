import bcrypt from "bcryptjs";
import { Op } from "sequelize";
import { sequelize } from "../config/database";
import { Customer } from "../models/Customer";
import { UserPermission } from "../models/UserPermission";
import { CustomerStatus } from "../enum/CustomerStatus";
import { Permission, ROLE_PERMISSIONS } from "../enum/Permission";
import { Role } from "../enum/Role";
import { AuditAction } from "../enum/AuditAction";
import auditLogService from "./auditLogService";
import permissionService, { NOT_AN_OPERATOR } from "./permissionService";
import { AccessError } from "./accessError";

// Quem trabalha na loja: so estes papeis tem PIN e permissao extra.
const OPERATOR_ROLES = [Role.ADMIN, Role.CASHIER];

export interface OperatorSummary {
    id: number;
    name: string;
    email: string;
    role: Role;
    hasPin: boolean;
    rolePermissions: Permission[];
    extraPermissions: Permission[];
}

class OperatorService {

    // Operadores ativos, com o que o painel precisa para a tela de PIN e permissoes.
    // O hash do PIN so serve para responder hasPin: nunca sai daqui.
    async listOperators(): Promise<OperatorSummary[]> {
        const operators = await Customer.scope("withPin").findAll({
            where: { role: OPERATOR_ROLES, status: CustomerStatus.ACTIVE },
            attributes: ["id", "name", "email", "role", "pinHash"],
            order: [["name", "ASC"], ["id", "ASC"]],
        });

        const extras = await UserPermission.findAll({
            where: { userId: operators.map((operator) => operator.id) },
            attributes: ["userId", "permission"],
            order: [["permission", "ASC"]],
        });

        return operators.map((operator) => ({
            id: operator.id,
            name: operator.name,
            email: operator.email,
            role: operator.role,
            hasPin: operator.pinHash !== null,
            rolePermissions: [...ROLE_PERMISSIONS[operator.role]].sort(),
            extraPermissions: extras
                .filter((extra) => extra.userId === operator.id)
                .map((extra) => extra.permission),
        }));
    }

    async listPermissions(id: number) {
        await this.findOperator(id);
        return permissionService.listPermissions(id);
    }

    // O permissionService recusa CUSTOMER, trava o usuario e grava o log na mesma
    // transacao, tanto ao conceder quanto ao revogar.
    async grantPermission(id: number, permission: Permission, adminId: number) {
        return permissionService.grant(id, permission, adminId);
    }

    async revokePermission(id: number, permission: Permission, adminId: number) {
        return permissionService.revoke(id, permission, adminId);
    }

    // O PDV entra so com o PIN, sem escolher o usuario: dois ativos com o mesmo PIN
    // tornariam o login ambiguo. O hash nao permite busca, entao a checagem compara
    // com o PIN de cada um (sao poucos). O PIN e o hash nunca vao para o log.
    async setPin(id: number, pin: string, adminId: number) {
        return sequelize.transaction(async (transaction) => {
            // Trava o dono e todos os operadores ativos, na mesma ordem (id) em toda
            // chamada: dois PUT simultaneos com o mesmo PIN para pessoas diferentes
            // passariam os dois pela comparacao se nao esperassem um pelo outro. A
            // ordem fixa evita deadlock entre eles.
            const locked = await Customer.scope("withPin").findAll({
                where: {
                    [Op.or]: [
                        { id },
                        { role: OPERATOR_ROLES, status: CustomerStatus.ACTIVE },
                    ],
                },
                attributes: ["id", "role", "status", "pinHash"],
                order: [["id", "ASC"]],
                lock: transaction.LOCK.UPDATE,
                transaction,
            });

            const operator = locked.find((customer) => customer.id === id);
            if (!operator) {
                throw new AccessError("NOT_FOUND", "Usuário não encontrado.");
            }
            if (!OPERATOR_ROLES.includes(operator.role)) {
                throw new AccessError("INVALID", NOT_AN_OPERATOR);
            }

            const others = locked.filter((customer) =>
                customer.id !== id
                && customer.status === CustomerStatus.ACTIVE
                && OPERATOR_ROLES.includes(customer.role)
                && customer.pinHash !== null,
            );
            for (const other of others) {
                if (await bcrypt.compare(pin, other.pinHash as string)) {
                    throw new AccessError("CONFLICT", "Este PIN já está em uso por outro operador.");
                }
            }

            const hadPin = operator.pinHash !== null;
            operator.pinHash = await bcrypt.hash(pin, 10);
            await operator.save({ transaction, fields: ["pinHash"] });

            await auditLogService.record(
                { action: AuditAction.PIN_CHANGED, userId: id, createdBy: adminId, details: { hadPin } },
                transaction,
            );
        });
    }

    private async findOperator(id: number) {
        const customer = await Customer.findByPk(id, { attributes: ["id", "role"] });
        if (!customer) {
            throw new AccessError("NOT_FOUND", "Usuário não encontrado.");
        }
        if (!OPERATOR_ROLES.includes(customer.role)) {
            throw new AccessError("INVALID", NOT_AN_OPERATOR);
        }
        return customer;
    }
}

export default new OperatorService();
