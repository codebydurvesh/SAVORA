import type { Role } from '../types';

/** Food-science sentence per culinary role; the rule-based "why it works" is assembled from these. */
export const ROLE_SCIENCE: Record<Role, string> = {
  binder: 'holds the mixture together as proteins coagulate or starches and gums gel',
  leavener: 'traps gas so baked goods rise and stay light',
  fat: 'coats flour proteins and carries flavour, giving tenderness and richness',
  moisture: 'hydrates starches and proteins so the dish stays soft and juicy',
  sweetener: 'adds sweetness and helps browning through caramelisation and Maillard reactions',
  acid: 'brightens flavour and tenderises by loosening proteins',
  thickener: 'swells and gels in hot liquid, giving body to sauces and fillings',
  protein: 'provides body and a savoury, filling bite',
  umami: 'adds deep savoury flavour from glutamates',
  aroma: 'delivers the signature fragrance and flavour of the dish',
  structure: 'builds the crumb or bite of the finished dish',
  colour: 'gives the dish its characteristic colour',
  crunch: 'adds contrast and a crisp bite',
  base: 'forms the bulk of the dish that other flavours sit on',
};

const FLAVOUR_WORDS = ['no noticeable', 'a slight', 'a clear', 'a strong'];
const TEXTURE_WORDS = ['no', 'a slight', 'a noticeable', 'a big'];

export function flavourWord(level: number): string {
  return FLAVOUR_WORDS[Math.max(0, Math.min(3, Math.round(level)))];
}
export function textureWord(level: number): string {
  return TEXTURE_WORDS[Math.max(0, Math.min(3, Math.round(level)))];
}
export const IMPACT_LABELS = ['None', 'Slight', 'Noticeable', 'Strong'] as const;
