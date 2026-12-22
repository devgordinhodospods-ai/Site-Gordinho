"use client";

import { useEffect, useRef, useState } from "react";
import { TicketPercent, X } from "lucide-react";

export type AppliedCoupon = { code: string; description: string | null; discountCents: number };

async function validate(code: string, subtotalCents: number) {
  const res = await fetch("/api/cupom", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, subtotalCents }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Cupom inválido.");
  return data.coupon as AppliedCoupon;
}

/**
 * Campo "Cupom de desconto" do checkout. Confere o cupom no servidor e, se o
 * valor dos produtos mudar, confere de novo (cupom de % ou com pedido mínimo).
 */
export function CouponInput({
  subtotalCents,
  applied,
  onChange,
}: {
  subtotalCents: number;
  applied: AppliedCoupon | null;
  onChange: (coupon: AppliedCoupon | null) => void;
}) {
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastSubtotal = useRef(subtotalCents);

  useEffect(() => {
    if (!applied || subtotalCents === lastSubtotal.current) return;
    lastSubtotal.current = subtotalCents;
    validate(applied.code, subtotalCents)
      .then((c) => onChange(c))
      .catch((err: Error) => {
        onChange(null);
        setError(err.message);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotalCents]);

  async function apply() {
    if (!code.trim()) return setError("Digite o código do cupom.");
    setLoading(true);
    setError(null);
    try {
      lastSubtotal.current = subtotalCents;
      onChange(await validate(code, subtotalCents));
      setCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cupom inválido.");
    } finally {
      setLoading(false);
    }
  }

  if (applied) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
        <span className="flex min-w-0 items-center gap-2">
          <TicketPercent size={16} className="shrink-0" />
          <span className="truncate">
            Cupom <strong>{applied.code}</strong> aplicado
          </span>
        </span>
        <button
          type="button"
          className="rounded-lg p-1 text-green-700 hover:bg-green-100"
          onClick={() => onChange(null)}
          aria-label="Remover cupom"
        >
          <X size={16} />
        </button>
      </div>
    );
  }

  return (
    <div>
      <label className="mb-1 flex items-center gap-1 text-sm text-slate-700" htmlFor="cupom">
        <TicketPercent size={14} className="text-brand" /> Cupom de desconto
      </label>
      <div className="flex gap-2">
        <input
          id="cupom"
          className="input uppercase"
          placeholder="Código"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            // Enter aqui aplica o cupom em vez de finalizar o pedido.
            if (e.key === "Enter") {
              e.preventDefault();
              apply();
            }
          }}
        />
        <button type="button" className="btn-secondary whitespace-nowrap px-4" onClick={apply} disabled={loading}>
          {loading ? "..." : "Aplicar"}
        </button>
      </div>
      {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
    </div>
  );
}
