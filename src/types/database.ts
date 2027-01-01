export type ProductStatus = 'draft' | 'active' | 'archived';

export interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  fabric_info: string;
  fit_info: string;
  care_instructions: string;
  price: number;
  original_price: number | null;
  category: string;
  collection_name: string;
  is_new_arrival: boolean;
  is_best_seller: boolean;
  is_trending: boolean;
  is_featured: boolean;
  is_published: boolean;
  /** 013 — explicit console status, kept in sync with is_published. */
  product_status?: ProductStatus;
  tags?: string[];
  sort_order: number;
  created_at: string;
  updated_at: string;
  images?: ProductImage[];
  variants?: ProductVariant[];
  size_charts?: SizeChartRow[];
}

export interface ProductImage {
  id: string;
  product_id: string;
  url: string;
  alt_text: string;
  color_name: string | null;
  display_order: number;
  is_primary: boolean;
  created_at: string;
}

export interface ProductVariant {
  id: string;
  product_id: string;
  sku: string | null;
  color_name: string;
  color_hex: string;
  size_name: string;
  stock_quantity: number;
  low_stock_threshold: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SizeChartRow {
  id: string;
  product_id: string;
  size_name: string;
  size_order: number;
  weight_min_kg: number;
  weight_max_kg: number;
  height_min_cm: number;
  height_max_cm: number;
  waist_cm: string;
  hip_cm: string;
  inseam_cm: string;
  length_cm: string;
  thigh_cm: string;
  created_at: string;
}

export interface Customer {
  id: string;
  auth_user_id?: string | null;
  full_name: string | null;
  email: string;
  phone: string | null;
  governorate: string | null;
  city: string | null;
  address: string | null;
  is_registered?: boolean;
  registered_at?: string | null;
  created_at: string;
  updated_at: string;
}

export type LoyaltyModel = 'cycle' | 'legacy';

export type OrderStatus =
  | 'pending'
  | 'confirmed'
  | 'processing'
  | 'ready'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refused';

export interface OrderTrackingStage {
  step: number;
  code: 'accepted' | 'preparing' | 'ready' | 'out_for_delivery' | 'delivered' | 'cancelled';
  label: string;
  description: string;
  is_completed: boolean;
  is_cancelled: boolean;
}

export interface OrderItem {
  id?: string;
  order_id?: string;
  product_id?: string | null;
  variant_id?: string | null;
  product_name: string;
  product_slug: string | null;
  product_image: string | null;
  color_name: string;
  color_hex: string | null;
  size_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface Order {
  id: string;
  order_reference: string;
  customer_id: string;
  auth_user_id?: string | null;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  governorate: string;
  city: string;
  delivery_address: string;
  order_notes: string;
  payment_method: 'COD';
  payment_status?: 'pending' | 'unpaid' | 'confirmed' | 'collected' | 'paid' | 'refunded';
  payment_collected_at?: string | null;
  subtotal: number;
  shipping_cost?: number;
  email_discount_amount: number;
  loyalty_model?: LoyaltyModel | null;
  loyalty_discount_amount?: number;
  loyalty_discount_percent?: number;
  loyalty_reward_type?: LoyaltyRewardType | null;
  loyalty_order_seq?: number | null;
  loyalty_order_in_cycle?: number | null;
  promo_discount_amount: number;
  discount_total: number;
  applied_promo_code: string | null;
  total_amount: number;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
  order_items?: OrderItem[];
}

export interface DiscountRule {
  id: string;
  code: string | null;
  name: string;
  description: string;
  rule_type: 'email_auto' | 'promo_code';
  discount_percent: number;
  min_order_amount: number;
  max_uses: number | null;
  uses_count: number;
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface NavLinkItem {
  label: string;
  path: string;
}

export interface SocialLinks {
  instagram?: string;
  tiktok?: string;
  youtube?: string;
  x?: string;
  facebook?: string;
  whatsapp?: string;
}

/** One ordered, individually switchable social destination shown on the site. */
export interface SocialChannel {
  key: keyof SocialLinks;
  label: string;
  url: string;
  enabled: boolean;
}

export interface SiteSettings {
  id: string;
  hero_bg_text: string;
  hero_script_text: string;
  hero_tagline: string;
  hero_collection_label: string;
  hero_cta_label: string;
  products_heading: string;
  products_subheading: string;
  newsletter_text: string;
  footer_tagline: string;
  copyright_text: string;
  nav_links: NavLinkItem[];
  footer_links: NavLinkItem[];
  social_links: SocialLinks;
  /** 013 — website control without code. */
  hero_cta_href: string;
  hero_image_url: string;
  newsletter_description: string;
  newsletter_cta_label: string;
  contact_email: string;
  contact_phone: string;
  whatsapp_url: string;
  announcement_text: string;
  announcement_enabled: boolean;
  social_channels: SocialChannel[];
  content_blocks: Record<string, string>;
  home_collection_mode: 'catalog' | 'featured';
  home_collection_limit: number;
  updated_at?: string;
}

export interface CartItem {
  variant_id: string;
  product_id: string;
  product_name: string;
  product_slug: string;
  product_image: string | null;
  color_name: string;
  color_hex: string;
  size_name: string;
  unit_price: number;
  original_price: number | null;
  quantity: number;
  max_stock: number;
}

export interface QuoteResponse {
  valid: boolean;
  stock_errors: string[];
  items: Array<{
    variant_id: string;
    product_id: string;
    product_name: string;
    product_slug: string;
    product_image: string | null;
    color_name: string;
    color_hex: string;
    size_name: string;
    unit_price: number;
    quantity: number;
    available_stock: number;
    line_total: number;
  }>;
  subtotal: number;
  shipping_cost?: number;
  email_discount_applied: boolean;
  email_discount_percent: number;
  email_discount_amount: number;
  email_discount_eligible?: boolean;
  email_discount_already_used?: boolean;
  loyalty_discount_eligible?: boolean;
  loyalty_discount_applied?: boolean;
  loyalty_discount_percent?: number;
  loyalty_discount_amount?: number;
  loyalty_reward_type?: LoyaltyRewardType | null;
  loyalty_order_seq?: number | null;
  loyalty_order_in_cycle?: number | null;
  loyalty_membership_active?: boolean;
  loyalty_completed_orders?: number;
  loyalty_next_reward_available?: boolean;
  loyalty_first_order_reward?: boolean;
  both_discounts_eligible?: boolean;
  /** Historical wire field; new cycle quotes always return zero. */
  promo_code_applied: string | null;
  promo_discount_percent: number;
  promo_discount_amount: number;
  promo_error: string | null;
  discount_total: number;
  final_total: number;
}

export interface OrderConfirmationData {
  order_id: string;
  order_reference: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  governorate: string;
  city: string;
  delivery_address: string;
  order_notes: string;
  payment_method: 'COD';
  payment_status?: 'pending' | 'unpaid' | 'confirmed' | 'collected' | 'paid' | 'refunded';
  payment_collected_at?: string | null;
  subtotal: number;
  shipping_cost?: number;
  email_discount_amount: number;
  loyalty_model?: LoyaltyModel | null;
  loyalty_discount_amount?: number;
  loyalty_discount_percent?: number;
  loyalty_reward_type?: LoyaltyRewardType | null;
  loyalty_order_seq?: number | null;
  loyalty_order_in_cycle?: number | null;
  promo_discount_amount: number;
  discount_total: number;
  applied_promo_code: string | null;
  total_amount: number;
  status: OrderStatus;
  tracking?: OrderTrackingStage;
  created_at: string;
  updated_at?: string;
  items: OrderItem[];
}

export interface TrackedOrderData {
  order_reference: string;
  status: OrderStatus;
  tracking: OrderTrackingStage;
  payment_method: 'COD';
  payment_status?: 'pending' | 'unpaid' | 'confirmed' | 'collected' | 'paid' | 'refunded';
  payment_collected_at?: string | null;
  subtotal: number;
  shipping_cost?: number;
  email_discount_amount: number;
  loyalty_model?: LoyaltyModel | null;
  loyalty_discount_amount?: number;
  loyalty_discount_percent?: number;
  loyalty_reward_type?: LoyaltyRewardType | null;
  loyalty_order_seq?: number | null;
  loyalty_order_in_cycle?: number | null;
  promo_discount_amount: number;
  discount_total: number;
  applied_promo_code: string | null;
  total_amount: number;
  city: string;
  governorate: string;
  created_at: string;
  updated_at?: string;
  items: OrderItem[];
}

export interface CustomerOrderHistoryItem extends TrackedOrderData {
  order_id: string;
  is_completed: boolean;
  is_cancelled: boolean;
}

export type LoyaltyRewardType =
  | 'percent_10'
  | 'percent_15'
  | 'percent_20'
  | 'percent_25'
  | 'percent_30';

export interface LoyaltyActivationResult {
  activated: boolean;
  already_active: boolean;
  email: string;
  membership_id: string;
  first_order_reward_percent: number;
  first_order_reward_unlocked: boolean;
  completed_orders: number;
  next_position: number;
  next_position_percent: number;
  next_reward_available: boolean;
}

export type LoyaltyRewardStatus = 'reserved' | 'redeemed' | 'released';

/** Server answer to `get_loyalty_membership_status()` for the signed-in account.
 * The storefront hides the activation promotion only on `active === true`, never
 * on a local click or a stored flag. */
export interface LoyaltyMembershipStatus {
  /** A real `loyalty_memberships` row exists for this account. */
  active: boolean;
  /** The account may still activate a card (no membership yet). */
  eligible: boolean;
  email: string | null;
  membership_id?: string | null;
  completed_orders?: number;
  progress_in_cycle?: number;
  next_position?: number | null;
  next_reward_type?: LoyaltyRewardType | null;
  next_reward_percent?: number | null;
  next_reward_available?: boolean;
  first_order_reward_percent?: number;
  first_order_reward_unlocked?: boolean;
}

/** One percentage-reward reservation or completion in the cycle ledger. */
export interface LoyaltyReward {
  id: string;
  reward_type: LoyaltyRewardType;
  label: string | null;
  status: LoyaltyRewardStatus;
  abs_seq: number;
  cycle_position: number;
  percent: number;
  order_reference: string | null;
  order_status: OrderStatus | null;
  payment_status?: Order['payment_status'];
  discount_amount: number;
  created_at: string;
}

/** The server-derived reward waiting for the next eligible order. */
export interface LoyaltyNextReward {
  reward_type: LoyaltyRewardType | null;
  label: string | null;
  target_order: number;
  target_seq?: number | null;
  orders_remaining: number;
  available?: boolean;
  percent?: number | null;
}

export interface LoyaltyProgramMilestone {
  slot: number;
  reward_type: LoyaltyRewardType | null;
  label: string;
  percent: number;
}

export interface LoyaltyProgram {
  cycle_length: number;
  milestones: LoyaltyProgramMilestone[];
  effective_from: string | null;
}

export type LoyaltyMilestoneState =
  | 'upcoming'
  | 'next'
  | 'completed'
  | 'reserved'
  | 'available';

export interface LoyaltyMilestone {
  seq: number;
  order_in_cycle: number;
  reward_type: LoyaltyRewardType | null;
  label: string | null;
  state: LoyaltyMilestoneState;
  order_reference: string | null;
  discount_amount: number;
}

export interface CustomerAccountOverview {
  profile: {
    id: string;
    email: string;
    full_name: string;
    phone: string;
    governorate: string;
    city: string;
    created_at: string | null;
  };
  purchase_summary: {
    completed_purchases: number;
    total_orders: number;
  };
  loyalty: {
    target_purchases: number;
    completed_purchases: number;
    qualifying_purchases: number;
    progress_in_cycle: number;
    purchases_remaining: number;
    in_flight_purchases: number;
    next_order_seq: number | null;
    next_order_in_cycle: number | null;
    next_reward: LoyaltyNextReward | null;
    milestones: LoyaltyMilestone[];
    rewards: LoyaltyReward[];
  };
  discounts: {
    loyalty_target_purchases: number;
    loyalty_discount_percent: number;
    loyalty_discount_eligible: boolean;
    purchases_until_loyalty_discount: number | null;
    email_discount_percent: number;
    email_submitted: boolean;
    email_discount_used: boolean;
    email_discount_eligible: boolean;
    both_eligible_non_stacking: boolean;
    effective_discount_percent: number;
  };
  orders: CustomerOrderHistoryItem[];
}
