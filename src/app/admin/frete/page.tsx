import { redirect } from "next/navigation";

// O frete agora é combinado pelo WhatsApp (botão "Consultar frete"): não há
// mais estimativa pra configurar.
export default function FretePage() {
  redirect("/admin/configuracoes");
}
