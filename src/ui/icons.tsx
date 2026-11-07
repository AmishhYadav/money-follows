// The icons used by starter categories, common account types, and neutral fallbacks stay in
// the initial bundle so transaction rows never wait for a secondary icon chunk.
import { Suspense, lazy } from 'react';
import type { Icon, IconWeight } from '@phosphor-icons/react';
import {
  AirplaneTilt,
  Armchair,
  ArrowsClockwise,
  ArrowsLeftRight,
  Baby,
  Bank,
  Basket,
  BowlFood,
  Briefcase,
  Bus,
  Camera,
  Car,
  ChartLineUp,
  Coffee,
  Coins,
  CreditCard,
  CurrencyInr,
  DeviceMobile,
  DotsThreeCircle,
  Fire,
  FirstAidKit,
  ForkKnife,
  GasPump,
  Gift,
  HandCoins,
  Heart,
  House,
  HouseLine,
  Laptop,
  Lightbulb,
  Lightning,
  Money,
  Moped,
  PiggyBank,
  Receipt,
  Repeat,
  ShoppingBag,
  Sparkle,
  Train,
  TrainRegional,
  TrendUp,
  Users,
  UsersThree,
  Wallet,
} from '@phosphor-icons/react';

export const ICONS: Record<string, Icon> = {
'airplane-tilt': AirplaneTilt,
armchair: Armchair,
'arrows-clockwise': ArrowsClockwise,
'arrows-left-right': ArrowsLeftRight,
baby: Baby,
bank: Bank,
basket: Basket,
'bowl-food': BowlFood,
briefcase: Briefcase,
bus: Bus,
camera: Camera,
car: Car,
'chart-line-up': ChartLineUp,
coffee: Coffee,
coins: Coins,
'credit-card': CreditCard,
'currency-inr': CurrencyInr,
'device-mobile': DeviceMobile,
'dots-three-circle': DotsThreeCircle,
fire: Fire,
'first-aid-kit': FirstAidKit,
'fork-knife': ForkKnife,
'gas-pump': GasPump,
gift: Gift,
'hand-coins': HandCoins,
heart: Heart,
house: House,
'house-line': HouseLine,
laptop: Laptop,
lightbulb: Lightbulb,
lightning: Lightning,
money: Money,
moped: Moped,
'piggy-bank': PiggyBank,
receipt: Receipt,
repeat: Repeat,
'shopping-bag': ShoppingBag,
sparkle: Sparkle,
train: Train,
'train-regional': TrainRegional,
'trend-up': TrendUp,
users: Users,
'users-three': UsersThree,
wallet: Wallet,
};

/** The category/account icon picker, grouped the way people look for them. */
export const ICON_GROUPS: Array<{ label: string; icons: string[] }> = [
  { label: 'Food', icons: ['fork-knife', 'bowl-food', 'coffee', 'hamburger', 'pizza', 'cookie', 'cake', 'carrot', 'basket', 'beer-bottle', 'wine', 'martini'] },
  { label: 'Getting around', icons: ['train', 'train-regional', 'bus', 'taxi', 'car', 'moped', 'motorcycle', 'scooter', 'bicycle', 'gas-pump', 'airplane-tilt', 'suitcase'] },
  { label: 'Home & bills', icons: ['house-line', 'house', 'buildings', 'couch', 'armchair', 'lightbulb', 'lightning', 'drop', 'fire', 'wifi-high', 'device-mobile', 'plug', 'shower', 'wrench', 'key'] },
  { label: 'Shopping', icons: ['shopping-bag', 't-shirt', 'pants', 'sneaker', 'watch', 'eyeglasses', 'laptop', 'desktop', 'headphones', 'camera', 'gift', 'tag', 'storefront'] },
  { label: 'Health & care', icons: ['first-aid-kit', 'pill', 'stethoscope', 'tooth', 'bandaids', 'heart', 'barbell', 'scissors', 'hair-dryer', 'sparkle'] },
  { label: 'Fun', icons: ['film-slate', 'popcorn', 'ticket', 'game-controller', 'music-notes', 'television', 'confetti', 'soccer-ball', 'basketball', 'mountains', 'island', 'umbrella', 'sun'] },
  { label: 'Study & work', icons: ['graduation-cap', 'books', 'book', 'notebook', 'student', 'briefcase', 'calculator', 'flask', 'envelope'] },
  { label: 'Money', icons: ['wallet', 'bank', 'credit-card', 'money', 'coins', 'hand-coins', 'piggy-bank', 'vault', 'jar', 'chart-line-up', 'trend-up', 'percent', 'receipt', 'invoice', 'qr-code', 'currency-inr', 'scales', 'diamond', 'repeat', 'arrows-clockwise', 'arrow-u-up-left', 'arrows-left-right'] },
  { label: 'People & more', icons: ['users', 'users-three', 'handshake', 'hand-heart', 'baby', 'dog', 'paw-print', 'plant', 'leaf', 'globe', 'phone', 'shield-check', 'lock', 'star', 'trophy', 'target', 'dots-three-circle', 'circles-three'] },
];

export function iconFor(name: string | null | undefined): Icon {
  return (name && ICONS[name]) || DotsThreeCircle;
}

const PICKER_ICON_NAMES = new Set(ICON_GROUPS.flatMap((group) => group.icons));
const LazyExtraGlyph = lazy(() => import('./icons-extra').then((module) => ({ default: module.ExtraGlyph })));

/** A stored icon name rendered as a Phosphor glyph. Less common picker icons load on demand. */
export function Glyph({
  name,
  size = 20,
  weight = 'fill',
  className,
}: {
  name: string | null | undefined;
  size?: number | string;
  weight?: IconWeight;
  className?: string;
}) {
  const IconComponent = (name && ICONS[name]) || null;
  if (IconComponent) return <IconComponent size={size} weight={weight} className={className} aria-hidden />;
  if (!name || !PICKER_ICON_NAMES.has(name)) {
    return <DotsThreeCircle size={size} weight={weight} className={className} aria-hidden />;
  }
  return (
    <Suspense fallback={<DotsThreeCircle size={size} weight={weight} className={className} aria-hidden />}>
      <LazyExtraGlyph name={name} size={size} weight={weight} className={className} />
    </Suspense>
  );
}
