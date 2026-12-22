-- Cupons de desconto.
-- Rode uma vez no Supabase: SQL Editor > New query > cole tudo > Run.
-- Pode rodar de novo sem problema (não apaga nada).

create table if not exists coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,                       -- sempre em MAIÚSCULAS
  description text,
  discount_type text not null check (discount_type in ('percent', 'fixed')),
  discount_value int not null check (discount_value > 0), -- % (1 a 100) ou centavos
  min_subtotal_cents int not null default 0,       -- pedido mínimo (produtos)
  max_uses int check (max_uses is null or max_uses > 0), -- limite total de usos
  once_per_customer boolean not null default true, -- cada cliente usa uma vez
  expires_at timestamptz,                          -- vale até (vazio = sem prazo)
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Só o servidor (chave service_role) mexe nos cupons: sem políticas, a chave
-- pública não lê nem altera nada.
alter table coupons enable row level security;

-- O pedido guarda o cupom usado e o desconto dado.
alter table orders add column if not exists coupon_code text;
alter table orders add column if not exists discount_cents int not null default 0;
create index if not exists orders_coupon_code_idx on orders(coupon_code) where coupon_code is not null;
