/** Região de entrega: o frete é calculado a partir do CEP dela, com os preços dela. */
export type ShippingRegion = {
  id: string;
  name: string;
  cep: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  base_fee_cents: number;
  per_km_cents: number;
  max_km: number;
};

export type SiteSettings = {
  store_name: string;
  store_logo_url: string | null;
  store_favicon_url: string | null;
  footer_image_url: string | null;
  contact_whatsapp: string | null;
  contact_email: string | null;
  contact_instagram: string | null;
  origin_cep: string | null;
  origin_address: string | null;
  origin_lat: number | null;
  origin_lng: number | null;
  shipping_base_fee_cents: number;
  shipping_per_km_cents: number;
  shipping_max_km: number;
  /** Regiões de entrega (cada uma com o próprio ponto de saída e preços). */
  shipping_regions: ShippingRegion[];
  service_fee_percent: number;
  service_fee_fixed: number;
  announcement_text: string | null;
  hero_image_url: string | null;
  hero_images: string[];
  hero_images_mobile: string[];
  whatsapp_alert_number: string | null;
  closed_popup_enabled: boolean;
  closed_days: number[];
  open_time: string | null;
  close_time: string | null;
  closed_manual: boolean;
  closed_popup_title: string;
  closed_popup_message: string;
  /**
   * "pix": Pix automático (QR na hora, confirma sozinho).
   * "whatsapp": o cliente manda o pedido no WhatsApp da loja e a loja passa o
   * Pix por lá (enquanto não tem empresa de pagamento integrada).
   */
  payment_mode: PaymentMode;
};

export type PaymentMode = "pix" | "whatsapp" | "infinitepay";

export type Category = {
  id: string;
  name: string;
  slug: string;
  image_url: string | null;
  position: number;
  active: boolean;
};

export type Product = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  price_cents: number;
  compare_at_price_cents: number | null;
  cost_cents: number | null;
  images: string[];
  category_id: string | null;
  stock: number;
  active: boolean;
  created_at: string;
};

export type ProductFlavor = {
  id: string;
  product_id: string;
  name: string;
  stock: number;
  image_url: string | null;
  position: number;
};

export type ProductWithFlavors = Product & {
  product_flavors?: Pick<ProductFlavor, "id" | "stock">[];
};

export type ProductWithFullFlavors = Product & {
  product_flavors?: ProductFlavor[];
};

export type ProductWithCategory = Product & {
  category?: Pick<Category, "id" | "name" | "slug"> | null;
};

export type OrderStatus =
  | "awaiting_payment"
  | "paid"
  | "confirmed"
  | "preparing"
  | "shipped"
  | "delivered"
  | "cancelled";

export type Order = {
  id: string;
  user_id: string | null;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  shipping_address: Record<string, unknown>;
  shipping_zone_id: string | null;
  status: OrderStatus;
  subtotal_cents: number;
  shipping_fee_cents: number;
  service_fee_cents: number;
  total_cents: number;
  /** Cupom usado no pedido e o desconto dado (centavos). */
  coupon_code?: string | null;
  discount_cents?: number | null;
  payment_provider: string;
  payment_id: string | null;
  payment_status: string | null;
  pix_qr_code: string | null;
  payment_url: string | null;
  payment_expires_at: string | null;
  order_day: string | null;
  day_number: number | null;
  created_at: string;
  updated_at: string;
};

export type OrderItem = {
  id: string;
  order_id: string;
  product_id: string | null;
  product_name: string;
  flavor_id: string | null;
  flavor_name: string | null;
  unit_price_cents: number;
  unit_cost_cents: number | null;
  quantity: number;
};

export type UserAddress = {
  id: string;
  user_id: string;
  label: string | null;
  street: string;
  number: string;
  complement: string | null;
  neighborhood: string;
  city: string;
  state: string;
  zip: string;
  is_default: boolean;
  created_at: string;
};

export type CartItem = {
  productId: string;
  name: string;
  slug: string;
  priceCents: number;
  image: string | null;
  quantity: number;
  stock: number;
  flavorId?: string | null;
  flavorName?: string | null;
};
