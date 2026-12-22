import { NextResponse, after } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession } from "@/lib/auth";
import { computeServiceFee } from "@/lib/money";
import { getSiteSettings } from "@/lib/settings";
import { createPixPayment, describeMercadoPagoError } from "@/lib/mercadopago";
import { createCheckoutLink, infinitepayConfigured } from "@/lib/infinitepay";
import {
  INFINITEPAY_PAYMENT_WINDOW_MS,
  MANUAL_PAYMENT_WINDOW_MS,
  PAYMENT_WINDOW_MS,
  releaseAbandonedOrders,
} from "@/lib/orders";
import { sendPixPendingEmail } from "@/lib/email";
import { orderCode } from "@/lib/orderCode";
import { checkCoupon } from "@/lib/coupons";
import { verifyRecaptcha } from "@/lib/recaptchaServer";

const schema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().positive(),
        flavorId: z.string().uuid().optional(),
      })
    )
    .min(1),
  address: z.object({
    street: z.string().min(1),
    number: z.string().min(1),
    complement: z.string().optional(),
    neighborhood: z.string().min(1),
    city: z.string().min(1),
    state: z.string().min(2),
    zip: z.string().min(5),
  }),
  customerPhone: z.string().refine((v) => v.replace(/\D/g, "").length >= 10, {
    message: "Informe um telefone/WhatsApp com DDD.",
  }),
  couponCode: z.string().max(40).optional(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "É preciso estar logado para finalizar o pedido." }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  // Pedido reserva estoque por 30 min: robô fazendo pedido em massa travaria a loja.
  const human = await verifyRecaptcha(body?.recaptchaToken, "checkout");
  if (!human.ok) return NextResponse.json({ error: human.error }, { status: 400 });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados de checkout inválidos" },
      { status: 400 }
    );
  }

  const { items, address, customerPhone, couponCode } = parsed.data;
  const db = getSupabaseAdmin();

  await releaseAbandonedOrders();

  const settings = await getSiteSettings();

  const { data: productsData } = await db
    .from("products")
    .select("id, price_cents")
    .in("id", items.map((i) => i.productId));

  // Soma por linha do carrinho (o mesmo produto pode vir em mais de uma
  // linha, uma por sabor).
  const priceById = new Map((productsData ?? []).map((p) => [p.id, p.price_cents]));
  const subtotalCents = items.reduce((sum, i) => sum + (priceById.get(i.productId) ?? 0) * i.quantity, 0);

  // Cupom: conferido de novo aqui (não confia no desconto vindo do navegador).
  let coupon: { code: string; discountCents: number } | null = null;
  if (couponCode?.trim()) {
    const check = await checkCoupon({ code: couponCode, subtotalCents, customerEmail: session.user.email });
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
    coupon = { code: check.coupon.code, discountCents: check.discountCents };
  }
  const discountCents = coupon?.discountCents ?? 0;

  // A taxa de serviço é calculada sobre os produtos já com o desconto.
  const serviceFeeCents = computeServiceFee({
    subtotalCents: subtotalCents - discountCents,
    percent: settings.service_fee_percent,
    fixedCents: settings.service_fee_fixed,
  });

  const { data: orderId, error: rpcError } = await db.rpc("create_order_with_items", {
    p_customer_name: session.user.name ?? "Cliente",
    p_customer_email: session.user.email,
    p_customer_phone: customerPhone,
    p_user_id: session.user.id ?? null,
    p_shipping_address: address,
    p_shipping_zone_id: null,
    // Frete combinado pelo WhatsApp e pago ao entregador: não entra no pedido.
    p_shipping_fee_cents: 0,
    p_service_fee_cents: serviceFeeCents,
    p_shipping_breakdown: null,
    p_items: items.map((i) => ({
      product_id: i.productId,
      quantity: i.quantity,
      flavor_id: i.flavorId ?? null,
    })),
  });

  if (rpcError || !orderId) {
    return NextResponse.json(
      { error: rpcError?.message ?? "Não foi possível criar o pedido." },
      { status: 400 }
    );
  }

  const { data: createdOrder } = await db.from("orders").select("*").eq("id", orderId).single();
  const { data: orderItems } = await db.from("order_items").select("*").eq("order_id", orderId);

  // O total cobrado no site é produtos + taxa de serviço − desconto do cupom;
  // o frete é pago ao entregador. Garante isso mesmo se a função do banco for
  // de uma versão antiga que somava o frete.
  let order = createdOrder;
  if (order) {
    const expectedTotal = order.subtotal_cents + order.service_fee_cents - discountCents;
    if (coupon || order.total_cents !== expectedTotal) {
      const { data: fixed, error: fixError } = await db
        .from("orders")
        .update({
          total_cents: expectedTotal,
          ...(coupon ? { coupon_code: coupon.code, discount_cents: discountCents } : {}),
        })
        .eq("id", orderId)
        .select("*")
        .single();
      if (fixError && coupon) {
        // Ex.: a migração dos cupons ainda não foi rodada no banco.
        await db.rpc("cancel_order", { p_order_id: orderId });
        // eslint-disable-next-line no-console
        console.error("[create-order] cupom:", fixError.message);
        return NextResponse.json({ error: "Não foi possível aplicar o cupom agora. Tente sem ele." }, { status: 500 });
      }
      order = fixed ?? { ...order, total_cents: expectedTotal };
    }
  }

  // Modo WhatsApp: sem empresa de pagamento. O cliente manda o pedido no
  // WhatsApp da loja, a loja passa o Pix por lá e confirma o pagamento no painel.
  if (settings.payment_mode === "whatsapp") {
    await db
      .from("orders")
      .update({
        payment_provider: "whatsapp",
        payment_status: "pending",
        payment_expires_at: new Date(Date.now() + MANUAL_PAYMENT_WINDOW_MS).toISOString(),
      })
      .eq("id", orderId);
    return NextResponse.json({ orderId });
  }

  const appUrl = process.env.APP_URL ?? "http://localhost:3000";

  // InfinitePay: o cliente paga (Pix ou cartão) na página da InfinitePay e
  // volta pro pedido; a confirmação chega pelo webhook e pelo retorno.
  if (settings.payment_mode === "infinitepay") {
    const code = order ? orderCode(order) : orderId.slice(0, 8).toUpperCase();
    try {
      if (!infinitepayConfigured()) throw new Error("INFINITEPAY_HANDLE não configurado.");
      const total = order?.total_cents ?? 0;
      let items = (orderItems ?? []).map((i) => ({
        description: `${i.product_name}${i.flavor_name ? ` (${i.flavor_name})` : ""}`,
        quantity: i.quantity,
        priceCents: i.unit_price_cents,
      }));
      if (order && order.service_fee_cents > 0) {
        items.push({ description: "Taxa de serviço", quantity: 1, priceCents: order.service_fee_cents });
      }
      // Se a soma não bater com o total (ex.: arredondamento), cobra o pedido como um item só.
      if (items.reduce((n, i) => n + i.priceCents * i.quantity, 0) !== total) {
        items = [{ description: `Pedido #${code} - ${settings.store_name}`, quantity: 1, priceCents: total }];
      }
      const { data: customer } = await db
        .from("site_users")
        .select("name")
        .eq("email", session.user.email.toLowerCase())
        .maybeSingle();
      const url = await createCheckoutLink({
        orderId,
        items,
        redirectUrl: `${appUrl}/pedidos/${orderId}`,
        webhookUrl: `${appUrl}/api/infinitepay/webhook`,
        customer: { name: customer?.name ?? session.user.name ?? undefined, email: session.user.email, phone: customerPhone },
        address: { cep: address.zip, number: address.number, complement: address.complement },
      });
      await db
        .from("orders")
        .update({
          payment_provider: "infinitepay",
          payment_status: "pending",
          payment_url: url,
          payment_expires_at: new Date(Date.now() + INFINITEPAY_PAYMENT_WINDOW_MS).toISOString(),
        })
        .eq("id", orderId);
      return NextResponse.json({ orderId, paymentUrl: url });
    } catch (err) {
      await db.rpc("cancel_order", { p_order_id: orderId });
      // eslint-disable-next-line no-console
      console.error("[create-order] InfinitePay:", err instanceof Error ? err.message : err);
      return NextResponse.json(
        { error: "Não foi possível abrir o pagamento agora. Tente de novo em instantes ou fale com a loja no WhatsApp." },
        { status: 502 }
      );
    }
  }

  const expiresAt = new Date(Date.now() + PAYMENT_WINDOW_MS);
  const notificationUrl = `${appUrl}/api/mercadopago/webhook`;

  let payment: { id: string; qrCode: string | null; url: string | null; status: string };
  try {
    // Pix direto: QR code e copia e cola aparecem no próprio pedido.
    const { data: customer } = await db
      .from("site_users")
      .select("name, cpf")
      .eq("email", session.user.email.toLowerCase())
      .maybeSingle();
    const [firstName, ...rest] = (customer?.name ?? session.user.name ?? "Cliente").trim().split(/\s+/);
    const pix = await createPixPayment({
      orderId,
      amountCents: order?.total_cents ?? 0,
      description: `Pedido #${order ? orderCode(order) : orderId.slice(0, 8).toUpperCase()} - ${settings.store_name}`,
      payer: { email: session.user.email, firstName, lastName: rest.join(" ") || undefined, cpf: customer?.cpf },
      notificationUrl,
      expiresAt,
    });
    // Pix de conta de teste do Mercado Pago (token da aba "Teste"): não é pagável.
    if (process.env.NODE_ENV === "production" && /TESTUSER/i.test(pix.qrCode)) {
      throw new Error(
        "Access Token de TESTE: use o Access Token da aba Produção da aplicação no Mercado Pago (MERCADOPAGO_ACCESS_TOKEN na Vercel)."
      );
    }
    payment = { id: pix.id, qrCode: pix.qrCode, url: pix.ticketUrl, status: "pending" };
  } catch (pixErr) {
    // A loja recebe só por Pix: sem QR code não tem como pagar. Cancela
    // (devolve o estoque) e mostra o motivo que o Mercado Pago deu.
    await db.rpc("cancel_order", { p_order_id: orderId });
    const reason = describeMercadoPagoError(pixErr);
    // eslint-disable-next-line no-console
    console.error("[create-order] Pix:", reason.detail);
    return NextResponse.json({ error: reason.message }, { status: 502 });
  }

  const { data: updated } = await db
    .from("orders")
    .update({
      payment_id: payment.id,
      payment_status: payment.status,
      pix_qr_code: payment.qrCode,
      payment_url: payment.url,
      payment_expires_at: expiresAt.toISOString(),
    })
    .eq("id", orderId)
    .select("*")
    .single();

  // O e-mail sai depois da resposta: o cliente vê o Pix na hora, mesmo que o
  // envio demore ou falhe.
  if (updated) {
    after(() => sendPixPendingEmail({ order: updated, items: orderItems ?? [], settings }));
  }

  return NextResponse.json({ orderId });
}
