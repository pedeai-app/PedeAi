import bcrypt from "bcryptjs";
import { UniqueConstraintError } from "sequelize";
import { sequelize } from "../config/database";
import sessionService from "./sessionService";

import { Customer } from "../models/Customer";
import { CustomerStatus } from "../enum/CustomerStatus";
import { Role } from "../enum/Role";
import { AuditAction } from "../enum/AuditAction";
import auditLogService, { AuditEntry } from "./auditLogService";
import permissionService from "./permissionService";
import { PRIVACY_POLICY_VERSION } from "../config/privacy";

// Log de login nao pode derrubar o login: se o INSERT falhar, a pessoa entra (ou
// recebe a recusa) igual, e a falha fica no console.
async function recordLogin(entry: AuditEntry) {
    try {
        await auditLogService.record(entry);
    } catch (error) {
        console.error("Falha ao gravar o log de login:", error);
    }
}

// Comparado quando o email nao existe, para a recusa demorar o mesmo que a de senha
// errada. Mesmo custo (10) dos hashes de verdade.
const DUMMY_HASH = bcrypt.hashSync("conta-que-nao-existe", 10);

const PROFILE_FIELDS = ["name", "phone", "address"] as const;

export type ProfileData = Partial<Record<(typeof PROFILE_FIELDS)[number], string>>;

// O que o app guarda sobre quem entrou. As permissoes efetivas vem do banco
// (papel + extras), para o site montar menu e guards sem copiar ROLE_PERMISSIONS.
async function toProfile(customer: Customer) {
    return {
        id: customer.id,
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        address: customer.address,
        role: customer.role,
        // O app usa isto para obrigar a troca antes de seguir: a senha atual foi
        // definida pelo lojista, que a conhece.
        temporaryPassword: customer.temporaryPassword,
        effectivePermissions: await permissionService.effectivePermissions(customer),
    };
}

export class CustomerNotFoundError extends Error {
    constructor() {
        super('Cliente nao encontrado.');
    }
}

class AuthService {

    async register(
        name: string,
        cpf: string | null,
        phone: string,
        address: string,
        email: string,
        password: string
    ){
        const existingCustomer = await Customer.findOne({
            where: { email }
        });

        if (existingCustomer){
            throw new Error('Email ja cadastrado.');
        }

        // O CPF e opcional no cadastro, entao a checagem de duplicidade so roda
        // quando ele vem: um where com null nao encontraria o que se procura, e
        // varios clientes sem CPF sao legitimos. Quando vem, o UNIQUE do banco
        // ainda vale — sem esta checagem o conflito apareceria como "Validation
        // error" cru do Sequelize, que nao diz nada a quem cadastra.
        if (cpf) {
            const existingCpf = await Customer.findOne({
                where: { cpf }
            });

            if (existingCpf){
                throw new Error('CPF ja cadastrado.');
            }
        }

        const passwordHash = await bcrypt.hash(password, 10);

        try {
            const customer = await Customer.create({
                name,
                cpf: cpf || null,
                phone,
                address,
                email,
                password: passwordHash,
                role: Role.CUSTOMER,
                // O validator so deixa chegar aqui quem aceitou a politica.
                privacyAcceptedAt: new Date(),
                privacyVersion: PRIVACY_POLICY_VERSION,
            });

            return Customer.findByPk(customer.id);
        } catch (error) {
            // Duas requisicoes simultaneas passam pelas checagens acima e so
            // colidem no indice unico. Traduz para a mesma mensagem do caminho
            // normal, em vez de vazar o erro do banco.
            if (error instanceof UniqueConstraintError) {
                const field = error.errors?.[0]?.path;
                throw new Error(field === 'cpf' ? 'CPF ja cadastrado.' : 'Email ja cadastrado.');
            }
            throw error;
        }
    }

    async login(
        email: string,
        password: string
    ){

        const customer = await Customer.scope('withPassword').findOne({
            where: { email }
        });

        // Compara antes de qualquer recusa: o tempo de resposta nao pode dizer se o
        // email existe nem se a conta esta desativada.
        const validPassword = await bcrypt.compare(password, customer?.password ?? DUMMY_HASH);

        if (!customer){
            await recordLogin({ action: AuditAction.LOGIN_FAILED });
            throw new Error('Credenciais invalidas.');
        }

        // Mesma mensagem de senha errada, de proposito: dizer "conta desativada"
        // confirmaria a um estranho que aquele email existe na base.
        if (customer.status !== CustomerStatus.ACTIVE){
            await recordLogin({ action: AuditAction.LOGIN_DENIED_INACTIVE, userId: customer.id });
            throw new Error('Credenciais invalidas.');
        }

        if (!validPassword){
            await recordLogin({ action: AuditAction.LOGIN_FAILED, userId: customer.id });
            throw new Error('Credenciais invalidas.');
        }

        await recordLogin({ action: AuditAction.LOGIN_SUCCEEDED, userId: customer.id, createdBy: customer.id });

        return {
            token: sessionService.signToken(customer),
            customer: await toProfile(customer),
        };
    }

    async getProfile(customerId: number) {
        const customer = await Customer.findByPk(customerId);

        if (!customer){
            throw new CustomerNotFoundError();
        }

        return await toProfile(customer);
    }

    // Email e papel ficam de fora de proposito: tem caminho proprio.
    async updateProfile(customerId: number, data: ProfileData) {
        const customer = await sequelize.transaction(async (transaction) => {
            const customer = await Customer.findByPk(customerId, { transaction });

            if (!customer){
                throw new CustomerNotFoundError();
            }

            const changes: Record<string, { from: string; to: string }> = {};
            for (const field of PROFILE_FIELDS) {
                const value = data[field];
                if (value !== undefined && value !== customer[field]) {
                    changes[field] = { from: customer[field], to: value };
                    customer[field] = value;
                }
            }

            if (Object.keys(changes).length > 0) {
                await customer.save({ transaction, fields: [...PROFILE_FIELDS] });
                await auditLogService.record(
                    { action: AuditAction.PROFILE_UPDATED, userId: customerId, createdBy: customerId, details: changes },
                    transaction,
                );
            }

            return customer;
        });

        // Fora da transacao: as permissoes sao leitura e nao mudam aqui.
        return toProfile(customer);
    }

    async changePassword(customerId: number, currentPassword: string, newPassword: string) {

        const customer = await Customer.scope('withPassword').findByPk(customerId);

        if (!customer){
            throw new Error('Cliente nao encontrado.');
        }

        const passwordMatches = await bcrypt.compare(currentPassword, customer.password);

        if (!passwordMatches){
            throw new Error('Senha atual incorreta.');
        }

        if (currentPassword === newPassword){
            throw new Error('A nova senha deve ser diferente da atual.');
        }

        customer.password = await bcrypt.hash(newPassword, 10);
        // Deixa de ser temporaria: agora so o dono conhece o valor.
        customer.temporaryPassword = false;
        // Derruba as outras sessoes; esta continua com o token novo.
        customer.passwordChangedAt = new Date();
        await customer.save();

        return { message: 'Senha alterada com sucesso.', token: sessionService.signToken(customer) };
    }
    }

export default new AuthService();
