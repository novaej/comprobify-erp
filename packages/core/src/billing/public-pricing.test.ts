import { describe, expect, it } from 'vitest';
import { linkPlans, type PublicPlan } from './public-pricing';

const mod = (key: string) => ({ key, nameEs: key, nameEn: key });
const plan = (key: string, monthly: string, modules: string[]): PublicPlan => ({
  key,
  nameEs: key,
  nameEn: key,
  monthly,
  yearly: '0.00',
  upcoming: null,
  limits: { documents: null, users: null, branches: null, issuePoints: null },
  modules: modules.map(mod),
  extends: null,
  adds: [],
  bundleSaving: null,
});
const addOns = [
  { ...mod('CREDIT_NOTES'), monthly: '5.00' },
  { ...mod('BRANDING'), monthly: '3.00' },
  { ...mod('INVENTORY'), monthly: '15.00' },
  { ...mod('PURCHASING'), monthly: '10.00' },
  { ...mod('SALES'), monthly: '10.00' },
];

// FR-UX-5: the pricing cards say what a plan adds over the one before it, and what that saves.
describe('linkPlans', () => {
  const [free, starter, business, other] = linkPlans(
    [
      plan('FREE', '0.00', ['INVOICING']),
      plan('STARTER', '9.90', ['INVOICING', 'CREDIT_NOTES', 'BRANDING']),
      plan('BUSINESS', '29.90', [
        'INVOICING',
        'CREDIT_NOTES',
        'BRANDING',
        'INVENTORY',
        'PURCHASING',
        'SALES',
      ]),
      // Drops Marca, so it builds on nothing.
      plan('OTHER', '49.90', ['INVOICING', 'CREDIT_NOTES', 'INVENTORY']),
    ],
    addOns,
  );

  it('lists every module of the first plan', () => {
    expect(free).toMatchObject({ extends: null, bundleSaving: null });
    expect(free!.adds.map((m) => m.key)).toEqual(['INVOICING']);
  });

  it('shows only what a plan adds, and no saving when the parts cost less', () => {
    expect(starter!.extends?.key).toBe('FREE');
    expect(starter!.adds.map((m) => m.key)).toEqual(['CREDIT_NOTES', 'BRANDING']);
    // 0 + 5 + 3 is below 9.90.
    expect(starter!.bundleSaving).toBeNull();
  });

  it('works out the saving against the previous plan plus the add-ons', () => {
    expect(business!.extends?.key).toBe('STARTER');
    // 9.90 + 15 + 10 + 10 - 29.90
    expect(business!.bundleSaving).toBe('15.00');
  });

  it('builds on nothing when it lacks a module of the plan before', () => {
    expect(other).toMatchObject({ extends: null, bundleSaving: null });
    expect(other!.adds).toHaveLength(3);
  });

  it('gives no saving when an added module is not sold on its own', () => {
    const [, linked] = linkPlans(
      [plan('A', '10.00', ['INVOICING']), plan('B', '50.00', ['INVOICING', 'BULK'])],
      addOns,
    );
    expect(linked).toMatchObject({ extends: { key: 'A' }, bundleSaving: null });
  });
});
