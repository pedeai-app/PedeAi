import webpush from "web-push";
import { Op, Transaction, UniqueConstraintError } from "sequelize";
import { sequelize } from "../config/database";
import { PushSubscription } from "../models/PushSubscription";
import { Customer } from "../models/Customer";
import { UserPermission } from "../models/UserPermission";
import { Order } from "../models/Order";
import { CustomerStatus } from "../enum/CustomerStatus";
import { OrderStatus } from "../enum/OrderStatus";
import { CancellationReason } from "../enum/CancellationReason";
import { DeliveryType } from "../enum/DeliveryType";
import { Permission, ROLE_PERMISSIONS } from "../enum/Permission";
import { Role } from "../enum/Role";

// Notificacao push do navegador (Web Push, VAPID), ADR-0005 §2.7: aviso de pedido
// novo para quem atende e de mudanca de status para o cliente, sem o painel ficar
// consultando a API (o Neon gratis cobra por hora acordado).

// Servicos de push dos navegadores. A API faz POST no endpoint que o navegador
// informou: sem esta lista, uma assinatura forjada faria a API chamar qualquer
// endereco (inclusive da rede interna).
// Subdominio so com letra, numero e hifen: o new URL() deixa passar ; ' " ` { } no
// host, e o url.parse() do web-push corta o host neles ("127.0.0.1;.push.apple.com").
const PUSH_SERVICE_HOSTS: readonly RegExp[] = [
    /^fcm\.googleapis\.com$/, // Chrome, Edge, Android
    /^updates\.push\.services\.mozilla\.com$/, // Firefox
    /^([a-z0-9-]+\.)*push\.apple\.com$/, // Safari, iPhone com o site na tela de inicio
    /^([a-z0-9-]+\.)*notify\.windows\.com$/, // Edge antigo no Windows
];

const DNS_HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;

// Dispositivos por usuario. Passou disso, o mais antigo sai: cada navegador
// reinstalado gera uma assinatura nova, e as velhas nao avisam que morreram.
export const MAX_SUBSCRIPTIONS_PER_CUSTOMER = 10;

// Aviso de pedido que chega depois de uma hora ja nao serve.
const PUSH_TTL_SECONDS = 60 * 60;

// Servico de push travado nao segura o socket nem o idle() dos testes.
const PUSH_TIMEOUT_MS = 10_000;

export const MAX_ENDPOINT_LENGTH = 2048;

const CANCELLATION_REASON_TEXT: Record<CancellationReason, string> = {
    [CancellationReason.OUT_OF_STOCK]: "produto sem estoque",
    [CancellationReason.OUTSIDE_DELIVERY_AREA]: "endereço fora da área de entrega",
    [CancellationReason.STORE_CLOSED]: "loja fechada",
    [CancellationReason.PAYMENT_ISSUE]: "problema no pagamento",
    [CancellationReason.CUSTOMER_REQUEST]: "a pedido do cliente",
    [CancellationReason.OTHER]: "outro motivo",
};

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

// Devolve o endpoint na forma normalizada (url.href), ou null se nao for de um
// servico de push conhecido. Espaco e caractere de controle sao recusados antes:
// o new URL() os descarta, mas o url.parse() que o web-push usa no envio corta o
// host neles, e "https://127.0.0.1\t.push.apple.com/" viraria POST em 127.0.0.1.
export function normalizePushEndpoint(endpoint: string): string | null {
    if (/[\s\x00-\x1f\x7f]/.test(endpoint)) {
        return null;
    }
    let url: URL;
    try {
        url = new URL(endpoint);
    } catch {
        return null;
    }
    const allowed = url.protocol === "https:"
        && url.port === ""
        && url.username === ""
        && url.password === ""
        && DNS_HOSTNAME.test(url.hostname)
        && PUSH_SERVICE_HOSTS.some((host) => host.test(url.hostname))
        && url.href.length <= MAX_ENDPOINT_LENGTH;
    return allowed ? url.href : null;
}

export function isAllowedPushEndpoint(endpoint: string): boolean {
    return normalizePushEndpoint(endpoint) !== null;
}

// O que o service worker do site mostra. `url` e o endereco do site aberto no toque;
// `tag` faz o aviso novo do mesmo pedido substituir o anterior.
export interface PushPayload {
    title: string;
    body: string;
    url: string;
    tag: string;
}

export interface SubscriptionInput {
    endpoint: string;
    p256dh: string;
    auth: string;
}

export interface StatusChangeEvent {
    order: Order;
    from: OrderStatus;
    reason: CancellationReason | null;
    note: string | null;
    actorId: number;
    // Veio da rota do proprio cliente (cancelar o pedido pendente). Nao da para
    // deduzir de actorId === customerId: quem atende tambem compra com a mesma conta.
    byCustomer: boolean;
}

interface VapidDetails {
    subject: string;
    publicKey: string;
    privateKey: string;
}

export type PushSender = (
    subscription: webpush.PushSubscription,
    payload: string,
    options: webpush.RequestOptions,
) => Promise<unknown>;

// Sem as tres variaveis o push fica desligado: as rotas respondem 503 e os eventos
// nao disparam nada. Lido a cada uso, como as outras chaves opcionais.
function vapidDetails(): VapidDetails | null {
    const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) {
        return null;
    }
    return { subject: VAPID_SUBJECT, publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY };
}

function statusCodeOf(error: unknown): number | undefined {
    const code = (error as { statusCode?: unknown })?.statusCode;
    return typeof code === "number" ? code : undefined;
}

class PushService {
    private sender: PushSender = (subscription, payload, options) =>
        webpush.sendNotification(subscription, payload, options);

    // Envios em andamento. O pedido nao espera por eles; os testes, sim (idle()).
    private readonly inFlight = new Set<Promise<void>>();

    // So para os testes trocarem o envio de verdade por um simulado.
    setSender(sender: PushSender): void {
        this.sender = sender;
    }

    isConfigured(): boolean {
        return vapidDetails() !== null;
    }

    publicKey(): string | null {
        return vapidDetails()?.publicKey ?? null;
    }

    // Registra o dispositivo para o usuario logado. O mesmo navegador assinando de
    // novo (ou outra pessoa entrando nele) atualiza a linha: o endpoint e unico.
    async subscribe(customerId: number, input: SubscriptionInput, userAgent: string | null): Promise<PushSubscription> {
        const endpoint = normalizePushEndpoint(input.endpoint);
        if (!endpoint) {
            throw new Error("Endpoint de push fora da lista; o validator deveria ter barrado.");
        }
        try {
            return await this.saveSubscription(customerId, { ...input, endpoint }, userAgent);
        } catch (error) {
            // Duas pessoas assinando o mesmo navegador novo ao mesmo tempo: a segunda
            // bate no UNIQUE do endpoint. Na nova tentativa ela acha a linha e atualiza.
            if (error instanceof UniqueConstraintError) {
                return this.saveSubscription(customerId, { ...input, endpoint }, userAgent);
            }
            throw error;
        }
    }

    private saveSubscription(customerId: number, input: SubscriptionInput, userAgent: string | null): Promise<PushSubscription> {
        return sequelize.transaction(async (transaction) => {
            // Trava o dono: duas assinaturas dele ao mesmo tempo passam uma de cada vez,
            // e o corte dos mais antigos ve a linha da outra.
            await Customer.findByPk(customerId, { attributes: ["id"], transaction, lock: Transaction.LOCK.UPDATE });

            const values = {
                customerId,
                p256dh: input.p256dh,
                auth: input.auth,
                userAgent: userAgent?.slice(0, 255) || null,
            };
            const existing = await PushSubscription.findOne({
                where: { endpoint: input.endpoint },
                transaction,
                lock: Transaction.LOCK.UPDATE,
            });
            let subscription: PushSubscription;
            if (existing) {
                existing.set(values);
                // Reassinar conta como uso recente, para o corte abaixo nao tirar este.
                existing.changed("updatedAt", true);
                subscription = await existing.save({ fields: ["customerId", "p256dh", "auth", "userAgent", "updatedAt"], transaction });
            } else {
                subscription = await PushSubscription.create(
                    { ...values, endpoint: input.endpoint },
                    { fields: ["customerId", "endpoint", "p256dh", "auth", "userAgent"], transaction },
                );
            }

            const stale = await PushSubscription.findAll({
                where: { customerId },
                attributes: ["id"],
                order: [["updatedAt", "DESC"], ["id", "DESC"]],
                offset: MAX_SUBSCRIPTIONS_PER_CUSTOMER,
                transaction,
            });
            if (stale.length > 0) {
                // customerId junto: a linha pode ter mudado de dono depois da consulta.
                await PushSubscription.destroy({ where: { id: stale.map((s) => s.id), customerId }, transaction });
            }

            return subscription;
        });
    }

    // Desativa so o dispositivo informado, e so se for do proprio usuario.
    async unsubscribe(customerId: number, endpoint: string): Promise<void> {
        const normalized = normalizePushEndpoint(endpoint);
        if (normalized) {
            await PushSubscription.destroy({ where: { customerId, endpoint: normalized } });
        }
    }

    // Chamado depois do commit do checkout.
    notifyOrderPlaced(order: Order): void {
        this.dispatch(async () => {
            const payload: PushPayload = {
                title: "Pedido novo",
                body: `Pedido #${order.id} de ${brl.format(Number(order.totalAmount))} — toque para abrir.`,
                url: `/admin/pedidos?pedido=${order.id}`,
                tag: `pedido-${order.id}`,
            };
            await this.sendTo(await this.orderManagerIds(), payload);
        });
    }

    // Chamado depois do commit da mudanca de status. Quem mudou nao recebe aviso
    // do que acabou de fazer: o cliente que cancela avisa a loja, a loja que muda
    // avisa o cliente.
    notifyStatusChanged(event: StatusChangeEvent): void {
        const { order, actorId, byCustomer } = event;
        this.dispatch(async () => {
            if (byCustomer) {
                if (order.status !== OrderStatus.CANCELLED) {
                    return;
                }
                const managers = (await this.orderManagerIds()).filter((id) => id !== actorId);
                await this.sendTo(managers, {
                    title: "Pedido cancelado",
                    body: `O cliente cancelou o pedido #${order.id}.`,
                    url: `/admin/pedidos?pedido=${order.id}`,
                    tag: `pedido-${order.id}`,
                });
                return;
            }

            // Atendente mexendo no pedido que fez com a propria conta: ja sabe.
            if (actorId === order.customerId) {
                return;
            }
            await this.sendTo([order.customerId], {
                title: `Pedido #${order.id}`,
                body: customerMessage(event),
                url: `/pedidos/${order.id}`,
                tag: `pedido-${order.id}`,
            });
        });
    }

    // Espera os envios em andamento. So os testes usam.
    async idle(): Promise<void> {
        while (this.inFlight.size > 0) {
            await Promise.all([...this.inFlight]);
        }
    }

    // Fora da resposta: falha so vai para o log, nunca desfaz pedido nem status.
    private dispatch(task: () => Promise<void>): void {
        if (!this.isConfigured()) {
            return;
        }
        const running: Promise<void> = task()
            .catch((error: unknown) => {
                console.error("[push] falha ao preparar o aviso:", error instanceof Error ? error.message : error);
            })
            .finally(() => this.inFlight.delete(running));
        this.inFlight.add(running);
    }

    // Quem atende pedido agora: ativo, sem senha temporaria pendente, com
    // MANAGE_ORDERS pelo papel ou como extra. Conferido a cada aviso, para quem
    // perdeu o acesso (ou teve a senha redefinida) deixar de receber.
    private async orderManagerIds(): Promise<number[]> {
        const roles = (Object.keys(ROLE_PERMISSIONS) as Role[])
            .filter((role) => ROLE_PERMISSIONS[role].includes(Permission.MANAGE_ORDERS));
        const extras = await UserPermission.findAll({
            where: { permission: Permission.MANAGE_ORDERS },
            attributes: ["userId"],
        });
        const managers = await Customer.findAll({
            where: {
                status: CustomerStatus.ACTIVE,
                temporaryPassword: false,
                [Op.or]: [
                    { role: roles },
                    // Extra so vale para quem trabalha na loja (ver permissionService).
                    { id: extras.map((e) => e.userId), role: { [Op.ne]: Role.CUSTOMER } },
                ],
            },
            attributes: ["id"],
        });
        return managers.map((m) => m.id);
    }

    private async sendTo(customerIds: number[], payload: PushPayload): Promise<void> {
        const vapid = vapidDetails();
        if (!vapid || customerIds.length === 0) {
            return;
        }
        const subscriptions = await PushSubscription.findAll({ where: { customerId: customerIds } });
        const body = JSON.stringify(payload);

        await Promise.all(subscriptions.map(async (subscription) => {
            try {
                await this.sender(
                    { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
                    body,
                    { TTL: PUSH_TTL_SECONDS, urgency: "high", timeout: PUSH_TIMEOUT_MS, vapidDetails: vapid },
                );
            } catch (error) {
                const status = statusCodeOf(error);
                // 404/410: o navegador desfez a assinatura; nao adianta tentar de novo.
                if (status === 404 || status === 410) {
                    await subscription.destroy();
                    return;
                }
                console.error(`[push] envio falhou (${status ?? "sem status"}):`, error instanceof Error ? error.message : error);
            }
        }));
    }
}

function customerMessage({ order, from, reason, note }: StatusChangeEvent): string {
    switch (order.status) {
        case OrderStatus.CONFIRMED:
            return "Seu pedido foi confirmado.";
        case OrderStatus.PREPARING:
            return "Seu pedido está sendo preparado.";
        case OrderStatus.OUT_FOR_DELIVERY:
            return "Seu pedido saiu para entrega.";
        case OrderStatus.DELIVERED:
            return order.deliveryType === DeliveryType.PICKUP
                ? "Pedido retirado. Obrigado pela compra!"
                : "Pedido entregue. Obrigado pela compra!";
        case OrderStatus.CANCELLED: {
            const verb = from === OrderStatus.PENDING ? "recusado" : "cancelado";
            // Observacao so de pontuacao ("...") vira o texto padrao do motivo.
            const typed = reason === CancellationReason.OTHER && note
                ? note.slice(0, 120).replace(/[\s.!?]+$/, "")
                : "";
            const why = typed || CANCELLATION_REASON_TEXT[reason ?? CancellationReason.OTHER];
            return `Seu pedido foi ${verb}: ${why}.`;
        }
        default:
            return "Seu pedido foi atualizado.";
    }
}

export default new PushService();
