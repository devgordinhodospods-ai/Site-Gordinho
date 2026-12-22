"use client";

import { useEffect, useMemo, useState } from "react";
import { Pause, Pencil, Play, Plus, TicketPercent, Trash2, Users, X } from "lucide-react";
import { adminApi } from "@/lib/adminApi";
import { centsToBRL } from "@/lib/money";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { HelpTip } from "@/components/ui/HelpTip";
import { LoaderPage } from "@/components/ui/Loader";
import type { Coupon, CouponStats } from "@/lib/coupons";

type FormState = {
  id?: string;
  code: string;
  description: string;
  discount_type: "percent" | "fixed";
  discount_value: string; // % ou reais
  min_subtotal: string; // reais
  max_uses: string;
  once_per_customer: boolean;
  expires_at: string; // yyyy-mm-dd
  active: boolean;
};

const EMPTY: FormState = {
  code: "",
  description: "",
  discount_type: "percent",
  discount_value: "",
  min_subtotal: "",
  max_uses: "",
  once_per_customer: true,
  expires_at: "",
  active: true,
};

const NO_STATS: CouponStats = { uses: 0, customers: 0, paidUses: 0, discountCents: 0, revenueCents: 0 };

function reaisToCents(v: string) {
  const n = Number(v.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

function centsToReais(c: number) {
  return (c / 100).toFixed(2).replace(".", ",");
}

/** Situação do cupom pra mostrar na lista. */
function couponStatus(c: Coupon, stats: CouponStats) {
  if (!c.active) return { label: "Pausado", className: "bg-slate-100 text-slate-600" };
  if (c.expires_at && new Date(c.expires_at).getTime() < Date.now()) {
    return { label: "Expirado", className: "bg-red-50 text-red-700" };
  }
  if (c.max_uses != null && stats.uses >= c.max_uses) {
    return { label: "Esgotado", className: "bg-amber-50 text-amber-700" };
  }
  return { label: "Ativo", className: "bg-green-50 text-green-700" };
}

function discountLabel(c: Pick<Coupon, "discount_type" | "discount_value">) {
  return c.discount_type === "percent" ? `${c.discount_value}% OFF` : `${centsToBRL(c.discount_value)} OFF`;
}

/** Fim do dia escolhido, no horário de Brasília (o cupom vale o dia inteiro). */
function endOfDayBrasilia(date: string) {
  return date ? `${date}T23:59:59-03:00` : null;
}

export function CouponsManager() {
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const [stats, setStats] = useState<Record<string, CouponStats>>({});
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();

  async function load() {
    try {
      const data = await adminApi<{ coupons: Coupon[]; stats: Record<string, CouponStats> }>("listCoupons");
      setCoupons(data.coupons);
      setStats(data.stats);
      setError(null);
    } catch (err) {
      setCoupons([]);
      setError(err instanceof Error ? err.message : "Não foi possível carregar os cupons.");
    }
  }

  useEffect(() => {
    load();
  }, []);

  const summary = useMemo(() => {
    const list = coupons ?? [];
    const statOf = (c: Coupon) => stats[c.code] ?? NO_STATS;
    const all = Object.values(stats);
    return {
      active: list.filter((c) => couponStatus(c, statOf(c)).label === "Ativo").length,
      uses: all.reduce((n, s) => n + s.uses, 0),
      customers: all.reduce((n, s) => n + s.customers, 0),
      discount: all.reduce((n, s) => n + s.discountCents, 0),
    };
  }, [coupons, stats]);

  function edit(c: Coupon) {
    setFormError(null);
    setForm({
      id: c.id,
      code: c.code,
      description: c.description ?? "",
      discount_type: c.discount_type,
      discount_value: c.discount_type === "percent" ? String(c.discount_value) : centsToReais(c.discount_value),
      min_subtotal: c.min_subtotal_cents ? centsToReais(c.min_subtotal_cents) : "",
      max_uses: c.max_uses != null ? String(c.max_uses) : "",
      once_per_customer: c.once_per_customer,
      // Data no horário de Brasília.
      expires_at: c.expires_at
        ? new Date(new Date(c.expires_at).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10)
        : "",
      active: c.active,
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setFormError(null);
    const value =
      form.discount_type === "percent" ? Math.round(Number(form.discount_value)) : reaisToCents(form.discount_value);
    const min = form.min_subtotal ? reaisToCents(form.min_subtotal) : 0;
    if (!Number.isFinite(value) || value <= 0) return setFormError("Informe o valor do desconto.");
    if (form.discount_type === "percent" && value > 100) return setFormError("A porcentagem vai de 1 a 100.");
    if (!Number.isFinite(min) || min < 0) return setFormError("Pedido mínimo inválido.");
    setSaving(true);
    try {
      await adminApi("saveCoupon", {
        coupon: {
          id: form.id,
          code: form.code,
          description: form.description,
          discount_type: form.discount_type,
          discount_value: value,
          min_subtotal_cents: min,
          max_uses: form.max_uses.trim() ? Number(form.max_uses) : null,
          once_per_customer: form.once_per_customer,
          expires_at: endOfDayBrasilia(form.expires_at),
          active: form.active,
        },
      });
      setForm(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  }

  async function toggle(c: Coupon) {
    await adminApi("setCouponActive", { id: c.id, active: !c.active });
    await load();
  }

  async function remove(c: Coupon) {
    const used = (stats[c.code]?.uses ?? 0) > 0;
    const ok = await confirm(
      used
        ? `O cupom ${c.code} já foi usado em pedidos, então ele vai ser pausado (fica no histórico) em vez de excluído.`
        : `Excluir o cupom ${c.code}?`,
      { title: used ? "Pausar cupom" : "Excluir cupom", confirmLabel: used ? "Pausar" : "Excluir" }
    );
    if (!ok) return;
    await adminApi("deleteCoupon", { id: c.id });
    await load();
  }

  if (coupons === null) return <LoaderPage label="Carregando cupons..." />;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));

  return (
    <div className="space-y-6">
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display flex items-center gap-2 text-2xl text-slate-900">
            <TicketPercent className="text-brand" /> Cupons
          </h1>
          <p className="text-sm text-slate-500">Crie códigos de desconto e acompanhe quem usou.</p>
        </div>
        {!form && (
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setFormError(null);
              setForm({ ...EMPTY });
            }}
          >
            <Plus size={16} /> Novo cupom
          </button>
        )}
      </div>

      {error && <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">{error}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Cupons ativos", value: String(summary.active) },
          { label: "Pedidos com cupom", value: String(summary.uses) },
          { label: "Clientes que usaram", value: String(summary.customers) },
          { label: "Desconto dado (pagos)", value: centsToBRL(summary.discount) },
        ].map((m) => (
          <div key={m.label} className="card p-4">
            <p className="text-xs text-slate-500">{m.label}</p>
            <p className="font-display mt-1 text-2xl text-slate-900">{m.value}</p>
          </div>
        ))}
      </div>

      {form && (
        <form onSubmit={save} className="card space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg text-slate-900">{form.id ? `Editar ${form.code}` : "Novo cupom"}</h2>
            <button
              type="button"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              onClick={() => setForm(null)}
              aria-label="Fechar"
            >
              <X size={18} />
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 flex items-center gap-1 text-slate-700">
                Código <HelpTip text="O que o cliente digita no checkout. Ex.: BEMVINDO10. Sem espaços." />
              </span>
              <input
                className="input uppercase"
                value={form.code}
                onChange={(e) => set("code", e.target.value.toUpperCase().replace(/\s/g, ""))}
                placeholder="BEMVINDO10"
                required
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 flex items-center gap-1 text-slate-700">
                Descrição <HelpTip text="Só pra vocês lembrarem do que é o cupom (opcional)." />
              </span>
              <input
                className="input"
                value={form.description}
                onChange={(e) => set("description", e.target.value)}
                placeholder="Primeira compra"
              />
            </label>

            <div className="text-sm">
              <span className="mb-1 block text-slate-700">Tipo de desconto</span>
              <div className="flex gap-2">
                {(
                  [
                    ["percent", "% sobre os produtos"],
                    ["fixed", "Valor fixo (R$)"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => set("discount_type", value)}
                    className={`flex-1 rounded-xl border px-3 py-2 ${
                      form.discount_type === value ? "border-brand bg-blue-50 text-brand" : "border-blue-100 text-slate-600"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <label className="text-sm">
              <span className="mb-1 block text-slate-700">
                {form.discount_type === "percent" ? "Desconto (%)" : "Desconto (R$)"}
              </span>
              <input
                className="input"
                inputMode="decimal"
                value={form.discount_value}
                onChange={(e) => set("discount_value", e.target.value)}
                placeholder={form.discount_type === "percent" ? "10" : "15,00"}
                required
              />
            </label>

            <label className="text-sm">
              <span className="mb-1 flex items-center gap-1 text-slate-700">
                Pedido mínimo (R$) <HelpTip text="Valor mínimo em produtos pra o cupom valer. Vazio = sem mínimo." />
              </span>
              <input
                className="input"
                inputMode="decimal"
                value={form.min_subtotal}
                onChange={(e) => set("min_subtotal", e.target.value)}
                placeholder="Sem mínimo"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 flex items-center gap-1 text-slate-700">
                Limite de usos <HelpTip text="Quantos pedidos no total podem usar o cupom. Vazio = sem limite. Pedido cancelado devolve o uso." />
              </span>
              <input
                className="input"
                inputMode="numeric"
                value={form.max_uses}
                onChange={(e) => set("max_uses", e.target.value.replace(/\D/g, ""))}
                placeholder="Sem limite"
              />
            </label>

            <label className="text-sm">
              <span className="mb-1 flex items-center gap-1 text-slate-700">
                Vale até <HelpTip text="Último dia que o cupom funciona (até 23:59). Vazio = sem prazo." />
              </span>
              <input
                type="date"
                className="input"
                value={form.expires_at}
                onChange={(e) => set("expires_at", e.target.value)}
              />
            </label>
            <div className="space-y-2 text-sm">
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={form.once_per_customer}
                  onChange={(e) => set("once_per_customer", e.target.checked)}
                />
                Cada cliente usa uma vez só
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} />
                Cupom ativo
              </label>
            </div>
          </div>

          {formError && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{formError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setForm(null)}>
              Cancelar
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? "Salvando..." : "Salvar cupom"}
            </button>
          </div>
        </form>
      )}

      {coupons.length === 0 && !error ? (
        <div className="card p-8 text-center text-sm text-slate-500">
          Nenhum cupom ainda. Clique em <b>Novo cupom</b> pra criar o primeiro.
        </div>
      ) : (
        <div className="space-y-3">
          {coupons.map((c) => {
            const s = stats[c.code] ?? NO_STATS;
            const status = couponStatus(c, s);
            return (
              <div key={c.id} className="card flex flex-wrap items-center gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-lg tracking-wide text-slate-900">{c.code}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${status.className}`}>{status.label}</span>
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-brand">{discountLabel(c)}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {[
                      c.description,
                      c.min_subtotal_cents ? `mínimo ${centsToBRL(c.min_subtotal_cents)}` : null,
                      c.once_per_customer ? "1 por cliente" : "uso livre por cliente",
                      c.expires_at ? `até ${new Date(c.expires_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : "sem prazo",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-4 text-center text-sm">
                  <div>
                    <p className="font-display text-lg text-slate-900">
                      {s.uses}
                      {c.max_uses != null && <span className="text-sm text-slate-400">/{c.max_uses}</span>}
                    </p>
                    <p className="text-xs text-slate-500">usos</p>
                  </div>
                  <div>
                    <p className="font-display flex items-center justify-center gap-1 text-lg text-slate-900">
                      <Users size={14} className="text-slate-400" />
                      {s.customers}
                    </p>
                    <p className="text-xs text-slate-500">clientes</p>
                  </div>
                  <div>
                    <p className="font-display text-lg text-slate-900">{centsToBRL(s.discountCents)}</p>
                    <p className="text-xs text-slate-500">desconto dado</p>
                  </div>
                </div>

                <div className="flex gap-1">
                  <button
                    type="button"
                    className="rounded-lg p-2 text-slate-500 hover:bg-blue-50 hover:text-brand"
                    onClick={() => edit(c)}
                    aria-label="Editar"
                    title="Editar"
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    type="button"
                    className="rounded-lg p-2 text-slate-500 hover:bg-blue-50 hover:text-brand"
                    onClick={() => toggle(c)}
                    aria-label={c.active ? "Pausar" : "Ativar"}
                    title={c.active ? "Pausar" : "Ativar"}
                  >
                    {c.active ? <Pause size={16} /> : <Play size={16} />}
                  </button>
                  <button
                    type="button"
                    className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600"
                    onClick={() => remove(c)}
                    aria-label="Excluir"
                    title="Excluir"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <p className="text-xs text-slate-500">
        &quot;Usos&quot; conta pedidos com o cupom que não foram cancelados (aguardando pagamento também). &quot;Desconto dado&quot;
        soma só os pedidos pagos.
      </p>
    </div>
  );
}
