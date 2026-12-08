"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MessageCircle, X } from "lucide-react";
import { formatCep } from "@/components/account/AddressFields";

const STORAGE_KEY = "frete-endereco";
/** WhatsApp da loja que responde as consultas de frete. */
const FREIGHT_WHATSAPP = "5511939213922";

export type FreightAddress = {
  street?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  zip?: string;
};

type Form = Required<FreightAddress>;
const EMPTY: Form = { street: "", number: "", complement: "", neighborhood: "", city: "", state: "", zip: "" };

function freightMessage(a: FreightAddress) {
  const line1 = [
    a.street && `${a.street}${a.number ? `, ${a.number}` : ""}${a.complement ? ` - ${a.complement}` : ""}`,
    a.neighborhood,
  ]
    .filter(Boolean)
    .join(" - ");
  const line2 = [a.city && `${a.city}${a.state ? `/${a.state}` : ""}`, a.zip && `CEP ${formatCep(a.zip)}`]
    .filter(Boolean)
    .join(" - ");
  return ["Olá! Gostaria de saber o valor do frete para:", "", line1 ? `📍 ${line1}` : "", line2 ? `🏙️ ${line2}` : ""]
    .filter((l, i, arr) => l !== "" || arr[i - 1] !== "")
    .join("\n")
    .trim();
}

function toForm(a?: FreightAddress | null): Form {
  return {
    street: a?.street ?? "",
    number: a?.number ?? "",
    complement: a?.complement ?? "",
    neighborhood: a?.neighborhood ?? "",
    city: a?.city ?? "",
    state: a?.state ?? "",
    zip: a?.zip ? formatCep(a.zip) : "",
  };
}

/**
 * Botão "Consultar frete": abre um popup pra pessoa preencher CEP e endereço
 * (rua, bairro e cidade se completam pelo CEP) e, ao enviar, abre o WhatsApp
 * dela com a pergunta pronta pro WhatsApp da loja. `address` já preenche o
 * popup (checkout, pedido).
 */
export function FreightWhatsappButton({
  address,
  label,
  className = "",
}: {
  address?: FreightAddress;
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const lastLookup = useRef("");

  function openPopup() {
    let saved: FreightAddress | null = null;
    if (!address) {
      try {
        saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
      } catch {
        saved = null;
      }
    }
    setForm(toForm(address ?? saved));
    lastLookup.current = (address?.zip ?? saved?.zip ?? "").replace(/\D/g, "");
    setError(null);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const set = (key: keyof Form, value: string) => setForm((f) => ({ ...f, [key]: value }));

  // Completa rua, bairro e cidade quando o CEP fica com 8 números.
  async function onCepChange(value: string) {
    const cep = formatCep(value);
    set("zip", cep);
    const digits = cep.replace(/\D/g, "");
    if (digits.length !== 8 || digits === lastLookup.current) return;
    lastLookup.current = digits;
    setLookingUp(true);
    try {
      const res = await fetch(`/api/cep/${digits}`);
      const data = await res.json();
      const a = data?.address;
      if (a) {
        setForm((f) => ({
          ...f,
          street: a.street || f.street,
          neighborhood: a.neighborhood || f.neighborhood,
          city: a.city || f.city,
          state: a.state || f.state,
        }));
      }
    } catch {
      // sem o preenchimento automático: a pessoa digita
    } finally {
      setLookingUp(false);
    }
  }

  function send(e: React.FormEvent) {
    e.preventDefault();
    // O popup é desenhado fora da página, mas no React o envio "sobe" pros
    // componentes pais: sem isso, no checkout ele também finalizaria o pedido.
    e.stopPropagation();
    const digits = form.zip.replace(/\D/g, "");
    if (digits.length !== 8) return setError("Digite um CEP válido (8 números).");
    if (!form.street.trim() || !form.number.trim()) return setError("Preencha a rua e o número.");
    if (!form.city.trim()) return setError("Preencha a cidade.");
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...form, zip: digits }));
    } catch {
      // sem armazenamento: só não lembra o endereço
    }
    const link = `https://wa.me/${FREIGHT_WHATSAPP}?text=${encodeURIComponent(freightMessage({ ...form, zip: digits }))}`;
    // Abre direto no clique (sem esperar nada), pra não ser bloqueado como popup.
    const win = window.open(link, "_blank");
    if (win) win.opener = null;
    else window.location.href = link;
    setOpen(false);
  }

  const field = "input";

  return (
    <div className={className}>
      {label && <p className="mb-2 text-sm text-slate-700">{label}</p>}
      <button
        type="button"
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 py-2.5 font-display text-white shadow-sm transition hover:brightness-95"
        onClick={openPopup}
      >
        <MessageCircle size={18} /> Consultar frete
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] flex items-end justify-center bg-brand-ink/60 px-0 backdrop-blur-sm sm:items-center sm:px-4"
            onClick={() => setOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Consultar frete"
          >
            <form
              onSubmit={send}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-6"
            >
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl text-slate-900">Consultar frete</h2>
                  <p className="text-sm text-slate-600">
                    Informe o endereço de entrega. Vamos abrir o seu WhatsApp com a pergunta pronta pra loja.
                  </p>
                </div>
                <button
                  type="button"
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  onClick={() => setOpen(false)}
                  aria-label="Fechar"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="grid grid-cols-6 gap-3 text-sm">
                <label className="col-span-6 sm:col-span-3">
                  <span className="mb-1 block text-slate-700">CEP</span>
                  <input
                    className={field}
                    inputMode="numeric"
                    placeholder="00000-000"
                    value={form.zip}
                    onChange={(e) => onCepChange(e.target.value)}
                    autoFocus
                  />
                  {lookingUp && <span className="mt-1 block text-xs text-slate-500">Buscando endereço...</span>}
                </label>
                <label className="col-span-6">
                  <span className="mb-1 block text-slate-700">Rua</span>
                  <input className={field} value={form.street} onChange={(e) => set("street", e.target.value)} />
                </label>
                <label className="col-span-2">
                  <span className="mb-1 block text-slate-700">Número</span>
                  <input className={field} value={form.number} onChange={(e) => set("number", e.target.value)} />
                </label>
                <label className="col-span-4">
                  <span className="mb-1 block text-slate-700">Complemento</span>
                  <input
                    className={field}
                    placeholder="Opcional"
                    value={form.complement}
                    onChange={(e) => set("complement", e.target.value)}
                  />
                </label>
                <label className="col-span-6">
                  <span className="mb-1 block text-slate-700">Bairro</span>
                  <input className={field} value={form.neighborhood} onChange={(e) => set("neighborhood", e.target.value)} />
                </label>
                <label className="col-span-4">
                  <span className="mb-1 block text-slate-700">Cidade</span>
                  <input className={field} value={form.city} onChange={(e) => set("city", e.target.value)} />
                </label>
                <label className="col-span-2">
                  <span className="mb-1 block text-slate-700">UF</span>
                  <input
                    className={field}
                    maxLength={2}
                    value={form.state}
                    onChange={(e) => set("state", e.target.value.toUpperCase())}
                  />
                </label>
              </div>

              {error && <p className="mt-3 rounded-lg bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}

              <button
                type="submit"
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 py-3 font-display text-white shadow-sm transition hover:brightness-95"
              >
                <MessageCircle size={20} /> Enviar para o WhatsApp
              </button>
              <p className="mt-2 text-center text-xs text-slate-500">O frete é pago direto ao entregador na hora da entrega.</p>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
}
