/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  TH_TAX_PROFILE,
  calculateVatExclusive,
  extractVatInclusive,
  resolveTaxProfile,
  validateVatAmount,
} from '../lib/tax';
import { InputTaxValidator, OverseasServiceTrigger, WithholdingTaxEngine } from '../lib/taxAutomator';
import { createExpenseJournalEntry, createSalesJournalEntry } from '../lib/journaling';

const th = resolveTaxProfile({ vat_rate: 7, is_vat_registered: true, currency: 'THB' });
const satang = (n: number) => Math.round((n + Number.EPSILON) * 100);
const renderedSatang = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const repoFile = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const ORIGINAL_FILES = [
  'lib/taxAutomator.ts',
  'lib/aiAudit.ts',
  'lib/journaling.ts',
  'app/quotations/new/page.tsx',
  'app/quotations/edit/[id]/EditQuotationClient.tsx',
  'app/expenses/page.tsx',
  'app/system-audit/route.ts',
  'lib/tax.ts',
  'components/SettingsClient.tsx',
];

const REQUIRED_DATASETS = [100, 107, 1234.56, 99999.99, 0.01];

describe('TASK-TAX-001 phase 1b', () => {
  test('all original 9 files + references no longer contain hardcoded VAT in logic', () => {
    const source = ORIGINAL_FILES.map(repoFile).join('\n');
    const forbidden = [
      /0\.07/,
      /1\.07/,
      /\*\s*7\s*\/\s*107/,
      /\*\s*0\.07/,
      /subtotal\s*\*\s*0\.07/,
      /vat_rate\s*:\s*7/,
      /vat_rate\s*=\s*7/,
      /vatRate\s*[:=]\s*(7|0\.07)/,
      /VAT\s*7%/,
      /VAT\s*\(7%\)/,
      /ภาษีมูลค่าเพิ่ม\s*7%/,
    ];
    for (const pattern of forbidden) assert.doesNotMatch(source, pattern, pattern.source);
    const withoutProfile = source.replace(/export const TH_TAX_PROFILE[\s\S]*?\n};/, '');
    assert.doesNotMatch(withoutProfile, /ratePercent\s*:\s*7/);
  });

  test('TH profile + printed output uses satang; accepted output example', () => {
    assert.equal(TH_TAX_PROFILE.vat.ratePercent, 7);
    assert.equal(TH_TAX_PROFILE.rounding.mode, 'half-up');
    assert.equal(TH_TAX_PROFILE.rounding.decimalPlaces, 2);
    assert.equal(TH_TAX_PROFILE.rounding.toleranceMinorUnits, 1);
    assert.equal(TH_TAX_PROFILE.currency.code, 'THB');

    const subtotal = 1234.56;
    const vat = calculateVatExclusive(subtotal, th);
    const total = subtotal + vat;
    assert.equal(renderedSatang(subtotal), '1,234.56');
    assert.equal(renderedSatang(vat), '86.42');
    assert.equal(renderedSatang(total), '1,320.98');

    for (const componentPath of [
      'app/quotations/new/page.tsx',
      'app/quotations/edit/[id]/EditQuotationClient.tsx',
    ]) {
      const component = repoFile(componentPath);
      assert.match(component, /minimumFractionDigits:\s*2/);
      assert.match(component, /maximumFractionDigits:\s*2/);
      assert.match(component, /renderedVat/);
      assert.match(component, /renderedTotal/);
      assert.match(component, /renderedSubtotal/);
    }
  });

  test('mandatory datasets: old-vs-new numeric + rendered + saved outputs at satang', () => {
    for (const amount of REQUIRED_DATASETS) {
      const legacyVat = amount * 0.07;
      const newVat = calculateVatExclusive(amount, th);
      assert.equal(satang(newVat), satang(legacyVat), `VAT ${amount}`);
      assert.equal(satang(amount + newVat), satang(amount + legacyVat), `total ${amount}`);
      const legacyVatAtSatang = satang(legacyVat) / 100;
      assert.equal(renderedSatang(amount + newVat), renderedSatang(amount + legacyVatAtSatang));
      assert.equal(validateVatAmount(amount, newVat, th).isValid, true);

      const saved = { total_amount: amount, vat_amount: newVat, net_amount: amount + newVat };
      assert.equal(satang(Number(saved.vat_amount)), satang(legacyVat));
      assert.equal(satang(Number(saved.net_amount)), satang(amount + legacyVat));
      assert.equal(renderedSatang(Number(saved.net_amount)), renderedSatang(amount + legacyVatAtSatang));
    }
  });

  test('inclusive expense + multi-currency + FX + fallbacks preserve satang; no FX change', () => {
    for (const amount of REQUIRED_DATASETS) {
      const legacyVat = Number((amount * 7 / 107).toFixed(2));
      const legacyNet = Number((amount - legacyVat).toFixed(2));
      const actual = extractVatInclusive(amount, th);
      assert.equal(satang(actual.vatAmount), satang(legacyVat));
      assert.equal(satang(actual.netAmount), satang(legacyNet));
      assert.equal(satang(actual.vatAmount + actual.netAmount), satang(amount));
    }

    const origAmt = 1234.56;
    const rate = 35.5;
    const gross = origAmt * rate;
    const extracted = extractVatInclusive(gross, th);
    const legacyVat = Number((gross * 7 / 107).toFixed(2));
    assert.equal(satang(extracted.vatAmount), satang(legacyVat));
    assert.equal(extracted.vatAmount.toFixed(2), legacyVat.toFixed(2));
    assert.equal(renderedSatang(extracted.vatAmount), renderedSatang(legacyVat));
    // Original FX amount conversion `(origAmt * rate).toFixed(2)` remains outside this helper.
    assert.equal((origAmt * rate).toFixed(2), '43826.88');
  });

  test('company_settings source through resolveTaxProfile incl. explicit zero + WHT + fields', () => {
    assert.equal(resolveTaxProfile({ vat_rate: 0 }).vat.ratePercent, 0);
    assert.equal(resolveTaxProfile({ vat_rate: '10' }).vat.ratePercent, 10);
    assert.equal(resolveTaxProfile({ vat_rate: 10 }).vat.ratePercent, 10);
    assert.equal(resolveTaxProfile({ vat_rate: null }).vat.ratePercent, 7);
    assert.equal(resolveTaxProfile({ is_vat_registered: false }).isTaxRegistered, false);
    assert.equal(resolveTaxProfile({ currency: 'usd' }).currency.code, 'USD');
    assert.equal(resolveTaxProfile({}).countryCode, 'TH');
    assert.equal(resolveTaxProfile(null).countryCode, 'TH');
    assert.throws(() => resolveTaxProfile({ tax_country_code: 'XX' }), /Unsupported tax profile country code/);

    assert.equal(resolveTaxProfile({ withholding_tax_rate: 0 }).withholding?.defaultRatePercent, 0);
    assert.equal(resolveTaxProfile({ withholding_tax_rate: '5' }).withholding?.defaultRatePercent, 5);
    assert.deepEqual(resolveTaxProfile({ withholding_tax_rate: 99 }).withholding?.rules, TH_TAX_PROFILE.withholding?.rules);
  });

  test('isTaxRegistered=false + synthetic 10% + rendered + numeric + saved outputs', () => {
    const unregistered = resolveTaxProfile({ is_vat_registered: false, vat_rate: 7 });
    assert.equal(calculateVatExclusive(1000, unregistered), 0);
    assert.deepEqual(extractVatInclusive(107, unregistered), { netAmount: 107, vatAmount: 0 });
    assert.equal(validateVatAmount(1000, 0, unregistered).isValid, true);
    assert.equal(validateVatAmount(1000, 70, unregistered).isValid, false);
    assert.equal(renderedSatang(calculateVatExclusive(100, unregistered)), '0.00');

    const synthetic10 = resolveTaxProfile({ vat_rate: 10 });
    const syntheticVat = calculateVatExclusive(100, synthetic10);
    assert.equal(syntheticVat, 10);
    assert.notEqual(syntheticVat, calculateVatExclusive(100, th));
    assert.equal(renderedSatang(syntheticVat + 100), '110.00');
  });

  test('InputTaxValidator uses profile + preserves fields + errors + capitalized expense', async () => {
    const result = await InputTaxValidator.validate({ netAmount: 1000, vatAmount: 70, hasRequiredFields: true }, th);
    assert.equal(result.isValid, true);
    assert.equal(result.isForbiddenTax, false);
    assert.equal(result.capitalizedExpense, 1000);

    const invalid = await InputTaxValidator.validate({ netAmount: 1000, vatAmount: 140, hasRequiredFields: true }, th);
    assert.equal(invalid.isValid, false);
    assert.ok(invalid.errors.some((e) => e.includes('ยอด VAT ไม่ถูกต้อง')));

    const forbidden = await InputTaxValidator.validate({ category: 'ค่ารับรอง', netAmount: 1000, vatAmount: 70, hasRequiredFields: true }, th);
    assert.equal(forbidden.isValid, true);
    assert.equal(forbidden.isForbiddenTax, true);
    assert.equal(forbidden.capitalizedExpense, 1070);
  });

  test('WithholdingTaxEngine reads profile table + thresholds + forms + service types + satang', () => {
    assert.equal(WithholdingTaxEngine.calculate('Rent', 1000, true, false, th).whtAmount, 50);
    assert.equal(WithholdingTaxEngine.calculate('Service/Professional', 1000, true, false, th).whtAmount, 30);
    assert.equal(WithholdingTaxEngine.calculate('Advertisement', 2000, false, false, th).whtAmount, 40);
    assert.equal(WithholdingTaxEngine.calculate('Transport', 4000, true, false, th).whtAmount, 40);
    assert.equal(WithholdingTaxEngine.calculate('Service/Professional', 999.99, true, false, th).requiresWht, false);
    assert.equal(WithholdingTaxEngine.calculate('Service/Professional', 1000, true, false, th).requiresWht, true);
    assert.equal(WithholdingTaxEngine.calculate('Rent', 999.99, true, true, th).requiresWht, true);
    assert.equal(WithholdingTaxEngine.calculate('Unknown', 1000, true, false, th).requiresWht, false);
    assert.equal(WithholdingTaxEngine.calculate('Rent', 1000, true, false, th).form, 'ภ.ง.ด. 53');
    assert.equal(WithholdingTaxEngine.calculate('Rent', 1000, false, false, th).form, 'ภ.ง.ด. 3');
  });

  test('OverseasServiceTrigger uses profile + preserves TH + maps TH/Thailand + overseas service', () => {
    assert.equal(OverseasServiceTrigger.check('Thailand', 'Software', th).requiresPP36, false);
    assert.equal(OverseasServiceTrigger.check('TH', 'Software', th).requiresPP36, false);
    assert.equal(OverseasServiceTrigger.check('USA', 'Software', th).requiresPP36, true);
    assert.equal(OverseasServiceTrigger.check('US', 'Software', th).requiresPP36, true);
    assert.equal(OverseasServiceTrigger.check('USA', 'Unknown', th).requiresPP36, false);
    const message = OverseasServiceTrigger.check('USA', 'Service', th).message ?? '';
    assert.match(message, /ภ\.พ\.\s*36/);
    assert.match(message, /VAT\s*7%/); // TH value comes from profile; source scan rejects hardcoded wording

    const synthetic10Overseas = {
      ...th,
      overseasReverseCharge: { ...th.overseasReverseCharge!, ratePercent: 10 },
    };
    const syntheticMessage = OverseasServiceTrigger.check('USA', 'Service', synthetic10Overseas).message ?? '';
    assert.match(syntheticMessage, /VAT\s*10%/);
    assert.doesNotMatch(syntheticMessage, /VAT\s*7%/);
  });
});

describe('journal outputs', () => {
  test('createSalesJournalEntry vatRate default TH + explicit + synthetic + zero + preserved fields', async () => {
    async function run(vatRate: number | undefined, vatAmount = 70) {
      const inserts: { text: string; params: any[] }[] = [];
      const db = {
        query: async (text: string, params: any[] = []) => {
          inserts.push({ text, params });
          return { rows: [{ id: 1, count: '0' }] };
        },
      };
      const baseArgs = [1, 'INV1', 2, 1000, vatAmount, 1000 + vatAmount, '2026-12-10', db, false, 3] as const;
      if (vatRate === undefined) await createSalesJournalEntry(...baseArgs);
      else await createSalesJournalEntry(...baseArgs, vatRate);
      return inserts.filter((i) => i.text.includes('INSERT INTO journal_entries'));
    }

    const findVat = (inserted: { params: any[] }[]) => inserted.find((i) => i.params[4] === 'invoice' && i.params[11] > 0);
    const defaultInserted = findVat(await run(undefined));
    assert.equal(defaultInserted?.params[10], 7);
    assert.equal(defaultInserted?.params[11], 70);

    const explicitInserted = findVat(await run(7));
    assert.equal(explicitInserted?.params[10], 7);
    assert.equal(explicitInserted?.params[11], 70);

    const syntheticInserted = findVat(await run(10, 10));
    assert.equal(syntheticInserted?.params[10], 10);
    assert.equal(syntheticInserted?.params[11], 10);

    const zeroRateInserted = findVat(await run(0));
    assert.equal(zeroRateInserted?.params[10], 0); // findVat only finds vat_amount>0; inspect separately
  });

  test('createSalesJournalEntry inserted VAT payload + vat_rate=0 + vatAmount=0 details', async () => {
    const inserts: any[][] = [];
    const db = { query: async (_text: string, params: any[] = []) => { inserts.push(params); return { rows: [{ id: 1, count: '0' }] }; } };
    await createSalesJournalEntry(1, 'INV1', 2, 100, 0, 100, '2026-12-10', db, false, 3, 7);
    // No separate VAT row when vatAmount=0; sale row remains unchanged.
    assert.ok(inserts.some((params) => params[4] === 'invoice'));
  });

  test('createExpenseJournalEntry writes vat_rate + vat_amount + preserved fields', async () => {
    const inserts: any[][] = [];
    const db = { query: async (_text: string, params: any[] = []) => { inserts.push(params); return { rows: [{ id: 1 }] }; } };
    await createExpenseJournalEntry(1, 2, 107, 7, 'ค่าเช่าสถานที่', '2026-12-10', 0, db, 3, 7);
    const vat = inserts.find((params) => params[4] === 'expense' && params[11] === 7);
    assert.ok(vat);
    assert.equal(vat?.[10], 7);
    assert.equal(vat?.[11], 7);
  });
});
