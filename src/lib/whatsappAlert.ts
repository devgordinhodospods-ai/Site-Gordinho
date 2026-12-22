import { centsToBRL } from "@/lib/money";
import { sendAdminAlertEmail } from "@/lib/email";
import { orderCode } from "@/lib/orderCode";
import type { Order, OrderItem, SiteSettings } from "@/lib/types";

/**
 * Avisos de pedido por WhatsApp, via o serviço whatsapp-alert (pasta do
 * mesmo nome, rodando no Railway com o WhatsApp do dono conectado por QR).
 */
function serviceConfig() {
  const url = process.env.WHATSAPP_ALERT_URL?.replace(/\/+$/, "");
  const token = process.env.WHATSAPP_ALERT_TOKEN;
  return url && token ? { url, token } : null;
}

export function whatsappAlertConfigured() {
  return serviceConfig() != null;
}

/** Link da página do serviço com o QR code (só pro painel do admin). */
export function whatsappQrPageUrl() {
  const cfg = serviceConfig();
  return cfg ? `${cfg.url}/?token=${encodeURIComponent(cfg.token)}` : null;
}

export type WhatsappHealth = {
  status: string;
  number: string | null;
  /** false = sessão fora de um volume no Railway (pede QR a cada reinício). */
  persistent: boolean | null;
  lastDisconnect: { code: number | null; reason: string; at: string } | null;
  /** Conteúdo do QR code enquanto espera leitura (o painel desenha a imagem). */
  qr: string | null;
};

export async function getWhatsappStatus(): Promise<WhatsappHealth | { error: string }> {
  const cfg = serviceConfig();
  if (!cfg) return { error: "Serviço de WhatsApp não configurado na Vercel (WHATSAPP_ALERT_URL e WHATSAPP_ALERT_TOKEN)." };
  try {
    const res = await fetch(`${cfg.url}/health`, {
      headers: { Authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { error: data.error ?? `O serviço respondeu ${res.status}.` };
    return {
      status: data.status,
      number: data.number ?? null,
      persistent: data.persistent ?? null,
      lastDisconnect: data.lastDisconnect ?? null,
      qr: data.qr ?? null,
    };
  } catch {
    return { error: "Não foi possível falar com o serviço de WhatsApp (ele está no ar no Railway?)." };
  }
}

export async function sendWhatsappText(to: string, text: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const cfg = serviceConfig();
  if (!cfg) return { ok: false, error: "Serviço de WhatsApp não configurado na Vercel." };
  try {
    const res = await fetch(`${cfg.url}/send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to, text }),
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true } : { ok: false, error: data.error ?? `O serviço respondeu ${res.status}.` };
  } catch {
    return { ok: false, error: "Não foi possível falar com o serviço de WhatsApp." };
  }
}

export async function disconnectWhatsapp(): Promise<{ ok: true } | { ok: false; error: string }> {
  const cfg = serviceConfig();
  if (!cfg) return { ok: false, error: "Serviço de WhatsApp não configurado na Vercel." };
  try {
    const res = await fetch(`${cfg.url}/logout?token=${encodeURIComponent(cfg.token)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok || res.status === 303) return { ok: true };
    const data = await res.json().catch(() => ({}));
    return { ok: false, error: data.error ?? `O serviço respondeu ${res.status}.` };
  } catch {
    return { ok: false, error: "Não foi possível falar com o serviço de WhatsApp." };
  }
}

function formatAddress(address: Record<string, unknown>) {
  const a = address as Record<string, string | undefined>;
  if (!a.street) return null;
  return [
    `${a.street}, ${a.number}${a.complement ? ` - ${a.complement}` : ""}`,
    a.neighborhood,
    [a.city, a.state].filter(Boolean).join(" - "),
    a.zip,
  ]
    .filter(Boolean)
    .join(" - ");
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function customerWhatsapp(phone: string | null) {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (!digits) return null;
  const full = digits.length <= 11 ? `55${digits}` : digits;
  return `+${full}`;
}

/**
 * Mesmas informações do card do pedido no painel. `manual`: o operador
 * confirmou o pedido no painel (ex.: pagamento em dinheiro), não o Pix.
 */
export function newOrderAlertText(order: Order, items: OrderItem[], opts: { manual?: boolean } = {}) {
  const address = formatAddress(order.shipping_address);
  const phone = customerWhatsapp(order.customer_phone);
  const lines = [
    opts.manual ? "🛒 *Pedido confirmado no painel!*" : "🛒 *Pedido novo pago!*",
    "",
    `*Pedido #${orderCode(order)}*`,
    `*Data:* ${formatDateTime(order.created_at)}`,
    `*Cliente:* ${order.customer_name}`,
    `*E-mail:* ${order.customer_email}`,
    phone ? `*WhatsApp:* ${phone}` : null,
    address ? `*Endereço:* ${address}` : null,
    opts.manual
      ? "*Pagamento:* confirmado manualmente no painel ✅"
      : order.payment_provider === "infinitepay"
        ? `*Pagamento:* InfinitePay · ${order.payment_status === "approved" ? "aprovado" : "confirmado"} ✅`
        : "*Pagamento:* aprovado ✅",
    (order.discount_cents ?? 0) > 0
      ? `*Cupom:* ${order.coupon_code} (− ${centsToBRL(order.discount_cents ?? 0)})`
      : null,
    `*${opts.manual ? "Total do pedido" : "Total pago no site"}:* ${centsToBRL(order.total_cents)}`,
    order.shipping_fee_cents > 0
      ? `*Frete a cobrar do cliente na entrega:* ${centsToBRL(order.shipping_fee_cents)}`
      : "*Frete:* combinar com o cliente pelo WhatsApp (pago na entrega)",
    "",
    "*Itens:*",
    ...items.map((i) => `• ${i.quantity}x ${i.product_name}${i.flavor_name ? ` (${i.flavor_name})` : ""}`),
    "",
    `Painel: ${process.env.APP_URL ?? ""}/admin/pedidos`,
  ];
  return lines.filter((l) => l !== null).join("\n");
}

/**
 * Envia pro WhatsApp da loja, com uma 2ª tentativa se a 1ª falhar. Se o
 * WhatsApp estiver desconectado, o aviso vai por e-mail pros admins, pra
 * loja não perder pedido.
 */
async function alertStore(settings: SiteSettings, text: string, opts: { emailFallback?: boolean } = {}) {
  const to = settings.whatsapp_alert_number;
  if (!to || !whatsappAlertConfigured()) return false;
  let result = await sendWhatsappText(to, text);
  if (!result.ok) {
    await new Promise((r) => setTimeout(r, 3000));
    result = await sendWhatsappText(to, text);
  }
  if (!result.ok) {
    // eslint-disable-next-line no-console
    console.error("[whatsapp-alert]", result.error);
    if (opts.emailFallback === false) return false;
    await sendAdminAlertEmail({
      settings,
      subject: "Aviso de pedido (WhatsApp não enviou)",
      title: "O WhatsApp de avisos não conseguiu enviar",
      intro: `Motivo: ${result.error} Abaixo está o aviso que iria pro WhatsApp da loja. Pra voltar a receber por lá, abra Configurações → Avisos no painel e leia o QR code.`,
      text: text.replace(/\*/g, ""),
    });
  }
  return result.ok;
}

/** +55 (35) 99911-2233 */
function prettyPhone(phone: string | null) {
  const full = customerWhatsapp(phone);
  if (!full) return null;
  const d = full.replace(/\D/g, "");
  return d.length >= 12 ? `+${d.slice(0, 2)} (${d.slice(2, 4)}) ${d.slice(4, -4)}-${d.slice(-4)}` : full;
}

/**
 * Mensagem pronta pro dono copiar (ou encaminhar) pro cliente que fez o
 * pedido, confirmando o pedido com os itens e o total.
 */
export function customerConfirmationText(order: Order, items: OrderItem[], storeName: string) {
  const line = "━━━━━━━━━━━━━━━━━━━━";
  const created = new Date(order.created_at).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const itemLines = items.flatMap((i) => [
    `• ${i.product_name}`,
    ...(i.flavor_name ? [`  Sabor: ${i.flavor_name}`] : []),
    `  Qtd: ${i.quantity}x ${centsToBRL(i.unit_price_cents)} = ${centsToBRL(i.unit_price_cents * i.quantity)}`,
  ]);
  return [
    `Olá *${order.customer_name.trim()}*! 👋`,
    "",
    `Seu pedido no ${storeName} foi confirmado com sucesso!`,
    "",
    "📋 *DETALHES DO PEDIDO*",
    line,
    `🔢 Pedido: #${orderCode(order)}`,
    `📅 Data: ${created.replace(",", "")}`,
    "",
    "👤 *SEUS DADOS*",
    `Nome: ${order.customer_name.trim()}`,
    ...(prettyPhone(order.customer_phone) ? [`Telefone: ${prettyPhone(order.customer_phone)}`] : []),
    ...(order.customer_email ? [`E-mail: ${order.customer_email}`] : []),
    ...(formatAddress(order.shipping_address) ? [`Endereço: ${formatAddress(order.shipping_address)}`] : []),
    "",
    "🛒 *ITENS:*",
    ...itemLines,
  ].join("\n");
}

/** Cabeçalho que vem antes da mensagem pronta, com o link da conversa do cliente. */
export function customerConfirmationHeader(order: Order) {
  const phone = customerWhatsapp(order.customer_phone);
  const digits = phone?.replace(/\D/g, "") ?? "";
  const pretty = prettyPhone(order.customer_phone);
  return [
    "🎉 *PEDIDO CONFIRMADO! COPIE E MANDE AO CLIENTE A MENSAGEM ABAIXO!* 👇",
    "",
    `👤 *Cliente:* ${order.customer_name.trim()}`,
    phone
      ? `📱 *WhatsApp:* ${pretty}\n👉 Toque pra abrir a conversa: https://wa.me/${digits}`
      : "📱 O cliente não informou WhatsApp.",
  ].join("\n");
}

/** Avisa a loja no WhatsApp que caiu um pedido pago (nunca derruba o webhook). */
export async function sendNewOrderAlert(params: {
  order: Order;
  items: OrderItem[];
  settings: SiteSettings;
  manual?: boolean;
}) {
  const sent = await alertStore(
    params.settings,
    newOrderAlertText(params.order, params.items, { manual: params.manual })
  );
  // Depois do aviso, a mensagem pronta pro cliente (sozinha numa mensagem,
  // pra dar pra encaminhar ou copiar inteira com um toque).
  if (!sent) return;
  await alertStore(params.settings, customerConfirmationHeader(params.order), { emailFallback: false });
  await alertStore(
    params.settings,
    customerConfirmationText(params.order, params.items, params.settings.store_name),
    { emailFallback: false }
  );
}

/** Pix aprovado num pedido que já estava cancelado: o dono precisa resolver. */
export async function sendPaidAfterCancelAlert(params: { order: Order; settings: SiteSettings }) {
  const { order } = params;
  const phone = (order.customer_phone ?? "").replace(/\D/g, "");
  const text = [
    "⚠️ *Pagamento em pedido cancelado*",
    `*#${orderCode(order)}* · ${centsToBRL(order.total_cents)}`,
    "",
    "O cliente pagou depois que o pedido já tinha sido cancelado (prazo de pagamento). O dinheiro entrou na conta de pagamentos da loja.",
    "Fale com o cliente pra entregar mesmo assim ou devolver o valor.",
    "",
    `👤 ${order.customer_name}${phone ? ` · wa.me/${phone.length <= 11 ? `55${phone}` : phone}` : ""}`,
    `Painel: ${process.env.APP_URL ?? ""}/admin/pedidos`,
  ].join("\n");
  await alertStore(params.settings, text);
}

/** O cliente confirmou pelo site que recebeu o pedido. */
export async function sendDeliveryConfirmedAlert(params: { order: Order; settings: SiteSettings }) {
  const { order } = params;
  const text = [
    "✅ *Entrega confirmada pelo cliente*",
    `*Pedido #${orderCode(order)}* · ${order.customer_name}`,
    `*Total:* ${centsToBRL(order.total_cents)}`,
  ].join("\n");
  await alertStore(params.settings, text);
}
