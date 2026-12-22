import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export type Coupon = {
  id: string;
  code: string;
  description: string | null;
  discount_type: "percent" | "fixed";
  discount_value: number;
  min_subtotal_cents: number;
  max_uses: number | null;
  once_per_customer: boolean;
  expires_at: string | null;
  active: boolean;
  created_at: string;
};

export function normalizeCouponCode(code: string) {
  return code.trim().toUpperCase().replace(/\s+/g, "");
}

/** O pedido nunca fica de graça: sobra pelo menos isso em produtos (Pix/cartão não cobram R$ 0). */
const MIN_PAYABLE_CENTS = 100;

/** Desconto em centavos sobre os produtos (deixa sempre pelo menos R$ 1,00 pra pagar). */
export function couponDiscount(coupon: Pick<Coupon, "discount_type" | "discount_value">, subtotalCents: number) {
  const raw =
    coupon.discount_type === "percent"
      ? Math.round((subtotalCents * Math.min(coupon.discount_value, 100)) / 100)
      : coupon.discount_value;
  return Math.max(0, Math.min(raw, subtotalCents - MIN_PAYABLE_CENTS));
}

/** Pedidos que contam como "uso" do cupom: todos, menos os cancelados. */
const COUNTED = "status.neq.cancelled";

export type CouponCheck =
  | { ok: true; coupon: Coupon; discountCents: number }
  | { ok: false; error: string };

/**
 * Confere se o cupom vale pra esse pedido: existe, está ativo, no prazo, pedido
 * mínimo, limite de usos e uso único por cliente.
 */
export async function checkCoupon(params: { code: string; subtotalCents: number; customerEmail?: string | null }): Promise<CouponCheck> {
  const code = normalizeCouponCode(params.code);
  if (!code) return { ok: false, error: "Digite o código do cupom." };
  const db = getSupabaseAdmin();

  const { data: coupon, error } = await db.from("coupons").select("*").eq("code", code).maybeSingle();
  if (error) {
    // eslint-disable-next-line no-console
    console.error("[cupom]", error.message);
    return { ok: false, error: "Não foi possível validar o cupom agora." };
  }
  if (!coupon || !coupon.active) return { ok: false, error: "Cupom inválido." };
  if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now()) {
    return { ok: false, error: "Esse cupom expirou." };
  }
  if (params.subtotalCents < coupon.min_subtotal_cents) {
    const min = (coupon.min_subtotal_cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    return { ok: false, error: `Esse cupom vale pra pedidos a partir de ${min} em produtos.` };
  }

  if (coupon.max_uses != null) {
    const { count } = await db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("coupon_code", code)
      .or(COUNTED);
    if ((count ?? 0) >= coupon.max_uses) return { ok: false, error: "Esse cupom já atingiu o limite de usos." };
  }

  if (coupon.once_per_customer && params.customerEmail) {
    const { count } = await db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("coupon_code", code)
      .eq("customer_email", params.customerEmail.toLowerCase())
      .or(COUNTED);
    if (count) return { ok: false, error: "Você já usou esse cupom." };
  }

  const discountCents = couponDiscount(coupon, params.subtotalCents);
  if (discountCents <= 0) return { ok: false, error: "Esse cupom não dá desconto nesse pedido." };
  return { ok: true, coupon: coupon as Coupon, discountCents };
}

export type CouponStats = {
  uses: number;
  customers: number;
  paidUses: number;
  discountCents: number;
  revenueCents: number;
};

const PAID_LIKE = new Set(["paid", "confirmed", "preparing", "shipped", "delivered"]);

/** Uso de cada cupom: pedidos (não cancelados), clientes diferentes e desconto dado. */
export async function couponStats(): Promise<Record<string, CouponStats>> {
  const db = getSupabaseAdmin();
  const stats: Record<string, CouponStats> = {};
  const emails = new Map<string, Set<string>>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("orders")
      .select("coupon_code, customer_email, status, discount_cents, total_cents")
      .not("coupon_code", "is", null)
      .neq("status", "cancelled")
      .range(from, from + 999);
    if (error) throw error;
    for (const o of data ?? []) {
      const code = o.coupon_code as string;
      const s = (stats[code] ??= { uses: 0, customers: 0, paidUses: 0, discountCents: 0, revenueCents: 0 });
      s.uses += 1;
      if (PAID_LIKE.has(o.status)) {
        s.paidUses += 1;
        s.discountCents += o.discount_cents ?? 0;
        s.revenueCents += o.total_cents ?? 0;
      }
      if (!emails.has(code)) emails.set(code, new Set());
      emails.get(code)!.add(String(o.customer_email).toLowerCase());
    }
    if (!data || data.length < 1000) break;
  }
  for (const [code, set] of emails) stats[code].customers = set.size;
  return stats;
}
