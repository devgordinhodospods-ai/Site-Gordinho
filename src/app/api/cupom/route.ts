import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { checkCoupon } from "@/lib/coupons";

/** Confere um cupom no carrinho/checkout e devolve o desconto (o pedido confere de novo no servidor). */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Entre na sua conta pra usar cupom." }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const code = String(body?.code ?? "");
  const subtotalCents = Math.max(0, Math.round(Number(body?.subtotalCents) || 0));
  const result = await checkCoupon({ code, subtotalCents, customerEmail: session.user.email });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({
    coupon: {
      code: result.coupon.code,
      description: result.coupon.description,
      discountCents: result.discountCents,
    },
  });
}
