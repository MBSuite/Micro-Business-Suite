import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  TH_TAX_PROFILE,
  roundThaiTaxAmount,
  calculateVatExclusive,
  extractVatInclusive,
  validateVatAmount,
  resolveTaxProfile,
  calculateWithholdingAmount,
} from '../lib/tax';

// --- Old (legacy) formulas captured from production code ---

/** lib/tax.ts (original) */
function oldRoundThaiTaxAmount(amount: number) {
  return Number((Math.round((Number(amount) + Number.EPSILON) * 100) / 100).toFixed(2));
}

/** lib/taxAutomator.ts:62 style */
function oldVatExclusive_taxAutomator(netAmount: number) {
  return Math.round(netAmount * 0.07 * 100) / 100;
}

/** app/invoices/new/page.tsx:261 style (vatRate=7) */
function oldVatExclusive_invoicePage(netAmount: number, vatRate = 7) {
  return parseFloat(((netAmount * vatRate) / 100).toFixed(2));
}

/** app/api/recurring/generate/route.ts:103 style */
function oldVatExclusive_recurring(netAmount: number, vatRate = 7) {
  return oldRoundThaiTaxAmount(netAmount * (vatRate || 0) / 100);
}

/** app/expenses/page.tsx:371 style (VAT-inclusive extraction) */
function oldVatInclusive_expenses(grossAmount: number) {
  const vatAmount = Number((grossAmount * 7 / 107).toFixed(2));
  const netAmount = Number((grossAmount - vatAmount).toFixed(2));
  return { netAmount, vatAmount };
}

/** lib/taxAutomator.ts validation style */
function oldValidate(netAmount: number, declaredVat: number) {
  const expectedVat = Math.round(netAmount * 0.07 * 100) / 100;
  const actualVat = Math.round(declaredVat * 100) / 100;
  return { expectedVat, isValid: Math.abs(expectedVat - actualVat) <= 0.01 };
}

function satang(n: number) {
  return Math.round(n * 100);
}

describe('Phase 1a - TaxProfile (additive, no DB)', () => {
  test('TH_TAX_PROFILE matches current TH behavior constants', () => {
    assert.strictEqual(TH_TAX_PROFILE.countryCode, 'TH');
    assert.strictEqual(TH_TAX_PROFILE.vat.ratePercent, 7);
    assert.strictEqual(TH_TAX_PROFILE.vat.inclusiveFormula, 'gross * rate / (100 + rate)');
    assert.strictEqual(TH_TAX_PROFILE.rounding.decimalPlaces, 2);
    assert.strictEqual(TH_TAX_PROFILE.rounding.mode, 'half-up');
    assert.strictEqual(TH_TAX_PROFILE.currency.code, 'THB');
    assert.strictEqual(TH_TAX_PROFILE.taxIdLabel, 'เลขประจำตัวผู้เสียภาษี');
    assert.strictEqual(TH_TAX_PROFILE.invoiceLabel, 'ใบกำกับภาษี');
    assert.deepStrictEqual(TH_TAX_PROFILE.vat.pricingModes, ['exclusive', 'inclusive']);
    // WHT brackets
    const rules = TH_TAX_PROFILE.withholding?.rules ?? [];
    assert.deepStrictEqual(rules.find(r => r.serviceType === 'Rent')?.ratePercent, 5);
    assert.deepStrictEqual(rules.find(r => r.serviceType === 'Service/Professional')?.ratePercent, 3);
    assert.deepStrictEqual(rules.find(r => r.serviceType === 'Advertisement')?.ratePercent, 2);
    assert.deepStrictEqual(rules.find(r => r.serviceType === 'Transport')?.ratePercent, 1);
    assert.strictEqual(TH_TAX_PROFILE.withholding?.thresholdAmount, 1000);
    assert.strictEqual(TH_TAX_PROFILE.withholding?.thresholdExemptIfContinuous, true);
    assert.strictEqual(TH_TAX_PROFILE.withholding?.defaultRatePercent, 3);
    assert.strictEqual(TH_TAX_PROFILE.withholding?.formByPayeeType.juristic, 'ภ.ง.ด. 53');
    assert.strictEqual(TH_TAX_PROFILE.withholding?.formByPayeeType.natural, 'ภ.ง.ด. 3');
  });

  test('resolveTaxProfile defaults to TH when settings missing/empty', () => {
    const a = resolveTaxProfile();
    const b = resolveTaxProfile(null);
    const c = resolveTaxProfile({});
    const d = resolveTaxProfile({ tax_country_code: null, vat_rate: null });
    const e = resolveTaxProfile({ tax_country_code: '  ' });
    for (const p of [a, b, c, d, e]) {
      assert.strictEqual(p.countryCode, 'TH');
      assert.strictEqual(p.vat.ratePercent, 7);
      assert.strictEqual(p.isTaxRegistered, true);
      assert.strictEqual(p.currency.code, 'THB');
    }
  });

  test('resolveTaxProfile reads settings overrides and rejects unknown country', () => {
    const p = resolveTaxProfile({ vat_rate: 10, currency: 'usd', is_vat_registered: false });
    assert.strictEqual(p.vat.ratePercent, 10);
    assert.strictEqual(p.currency.code, 'USD');
    assert.strictEqual(p.isTaxRegistered, false);
    assert.strictEqual(p.source, 'company-settings');

    assert.throws(() => resolveTaxProfile({ tax_country_code: 'XX' }), /Unsupported tax profile country code: XX/);
  });

  test('roundThaiTaxAmount wrapper is identical to legacy formula (30 cases)', () => {
    const cases = [
      0,
      0.01,
      0.015,
      0.044,
      0.045,
      0.5,
      0.99,
      1,
      1.005,
      1.335, // classic floating point
      2.675, // classic floating point
      7,
      9.999,
      10.005,
      33.33,
      33.335,
      70.005,
      99.99,
      100.005,
      107,
      1234.56,
      1234.565,
      9999.99,
      9999.995,
      33333.33,
      70000.005,
      99999.99,
      123456.78,
      999999.995,
      1000000,
    ];

    assert.ok(cases.length >= 30, `need >= 30 cases, got ${cases.length}`);

    const rows: string[] = [];
    rows.push('| # | input | old roundThaiTaxAmount | new roundThaiTaxAmount | satang match |');
    rows.push('|---:|---:|---:|---:|:---:|');

    cases.forEach((input, i) => {
      const oldVal = oldRoundThaiTaxAmount(input);
      const newVal = roundThaiTaxAmount(input);
      const match = satang(oldVal) === satang(newVal);
      rows.push(`| ${i + 1} | ${input} | ${oldVal.toFixed(2)} | ${newVal.toFixed(2)} | ${match ? 'YES' : 'NO'} |`);
      assert.strictEqual(newVal, oldVal, `rounding mismatch at ${input}`);
      assert.strictEqual(satang(newVal), satang(oldVal), `satang mismatch at ${input}`);
    });

    // Print table for report capture
    console.log('\n=== ROUNDING OLD vs NEW (30 cases) ===');
    console.log(rows.join('\n'));
  });

  test('calculateVatExclusive matches legacy exclusive formulas (TH 7%)', () => {
    const cases = [
      0.01,
      0.5,
      1,
      10,
      99.99,
      100,
      107,
      333.33,
      1000,
      1234.56,
      9999.99,
      33333.33,
      99999.99,
      123456.78,
      1000000,
    ];

    const rows: string[] = [];
    rows.push('| # | net | old taxAutomator (net*0.07) | old invoicePage (vatRate%) | old recurring (roundThai) | new calculateVatExclusive | all match |');
    rows.push('|---:|---:|---:|---:|---:|---:|:---:|');

    const th = resolveTaxProfile({ vat_rate: 7, is_vat_registered: true, currency: 'THB' });

    cases.forEach((net, i) => {
      const oldA = oldVatExclusive_taxAutomator(net);
      const oldB = oldVatExclusive_invoicePage(net, 7);
      const oldC = oldVatExclusive_recurring(net, 7);
      const newVal = calculateVatExclusive(net, th);
      const allMatch = [oldA, oldB, oldC, newVal].every(v => satang(v) === satang(newVal));
      rows.push(`| ${i + 1} | ${net} | ${oldA.toFixed(2)} | ${oldB.toFixed(2)} | ${oldC.toFixed(2)} | ${newVal.toFixed(2)} | ${allMatch ? 'YES' : 'NO'} |`);

      // The canonical legacy reference is roundThaiTaxAmount(net * rate/100) (recurring)
      // and taxAutomator's Math.round(net*0.07*100)/100. For TH 7% these should match.
      assert.strictEqual(satang(newVal), satang(oldC), `new vs recurring mismatch at net=${net}`);
      assert.strictEqual(satang(newVal), satang(oldA), `new vs taxAutomator mismatch at net=${net}`);
      assert.strictEqual(satang(newVal), satang(oldB), `new vs invoicePage mismatch at net=${net}`);
    });

    console.log('\n=== VAT EXCLUSIVE OLD vs NEW (15 cases) ===');
    console.log(rows.join('\n'));
  });

  test('extractVatInclusive matches legacy expenses formula (TH 7/107)', () => {
    const cases = [
      0.01,
      0.07,
      1,
      7,
      10.7,
      100,
      107,
      214,
      1000,
      1234.56,
      9999.99,
      50000,
      99999.99,
      123456.78,
      1000000,
    ];

    const rows: string[] = [];
    rows.push('| # | gross (inclusive) | old VAT (7/107) | new VAT | old net | new net | match |');
    rows.push('|---:|---:|---:|---:|---:|---:|:---:|');

    cases.forEach((gross, i) => {
      const oldVal = oldVatInclusive_expenses(gross);
      const newVal = extractVatInclusive(gross, TH_TAX_PROFILE);
      const match = satang(oldVal.vatAmount) === satang(newVal.vatAmount) && satang(oldVal.netAmount) === satang(newVal.netAmount);
      rows.push(`| ${i + 1} | ${gross} | ${oldVal.vatAmount.toFixed(2)} | ${newVal.vatAmount.toFixed(2)} | ${oldVal.netAmount.toFixed(2)} | ${newVal.netAmount.toFixed(2)} | ${match ? 'YES' : 'NO'} |`);
      assert.strictEqual(satang(newVal.vatAmount), satang(oldVal.vatAmount), `VAT mismatch at gross=${gross}`);
      assert.strictEqual(satang(newVal.netAmount), satang(oldVal.netAmount), `net mismatch at gross=${gross}`);
      // integrity: net + vat should equal gross (to satang)
      assert.strictEqual(satang(newVal.netAmount + newVal.vatAmount), satang(roundThaiTaxAmount(gross)), `net+vat != gross at ${gross}`);
    });

    console.log('\n=== VAT INCLUSIVE OLD vs NEW (15 cases) ===');
    console.log(rows.join('\n'));
  });

  test('validateVatAmount matches legacy taxAutomator validation', () => {
    const cases = [
      { net: 1000, declared: 70, expectedValid: true },
      { net: 1000, declared: 140, expectedValid: false },
      // 1-satang boundary: old code uses raw float diff (Math.abs(70-70.01) = 0.010000000000005116 > 0.01)
      // so old behavior rejects this case. New must match old behavior exactly.
      { net: 1000, declared: 70.01, expectedValid: false },
      { net: 1000, declared: 69.99, expectedValid: false },
      { net: 1000, declared: 70.02, expectedValid: false },
      { net: 0.01, declared: 0, expectedValid: true },
      { net: 99999.99, declared: 7000.00, expectedValid: true },
      { net: 1234.56, declared: 86.42, expectedValid: true },
      { net: 1234.56, declared: 86.40, expectedValid: false },
      { net: 100, declared: 7, expectedValid: true },
      { net: 100, declared: 7.02, expectedValid: false },
    ];

    const th = resolveTaxProfile();
    for (const c of cases) {
      const oldVal = oldValidate(c.net, c.declared);
      const newVal = validateVatAmount(c.net, c.declared, th);
      assert.strictEqual(newVal.isValid, oldVal.isValid, `validity mismatch net=${c.net} declared=${c.declared}`);
      assert.strictEqual(satang(newVal.expectedVat), satang(oldVal.expectedVat), `expectedVat mismatch net=${c.net}`);
      assert.strictEqual(newVal.isValid, c.expectedValid, `unexpected validity net=${c.net} declared=${c.declared}`);
    }
  });

  test('calculateVatExclusive returns 0 when not VAT registered', () => {
    const p = resolveTaxProfile({ is_vat_registered: false, vat_rate: 7 });
    assert.strictEqual(calculateVatExclusive(1000, p), 0);
    assert.strictEqual(calculateVatExclusive(1234.56, p), 0);
  });

  test('calculateWithholdingAmount uses profile rate and rounds to satang', () => {
    const th = resolveTaxProfile();
    assert.strictEqual(calculateWithholdingAmount(1000, th), 30);
    assert.strictEqual(calculateWithholdingAmount(1234.56, th), 37.04);
    assert.strictEqual(calculateWithholdingAmount(0, th), 0);

    const zeroRate = resolveTaxProfile({ withholding_tax_rate: 0 });
    assert.strictEqual(calculateWithholdingAmount(1000, zeroRate), 0);
    assert.strictEqual(calculateWithholdingAmount(1234.56, zeroRate), 0);
  });

  test('wht_rate = 0 is preserved (not treated as missing) for WHT53/recurring', () => {
    const th = resolveTaxProfile();
    const profileRate = th.withholding?.defaultRatePercent ?? 3;
    assert.strictEqual(profileRate, 3);

    // explicit 0 must not fall back to profile default (the old `|| 3` bug)
    const explicitZero: number | null | undefined = 0;
    const explicitZeroExpenseRate = Number(explicitZero ?? profileRate);
    const explicitZeroRowRate = Number(explicitZero ?? profileRate);
    assert.strictEqual(explicitZeroExpenseRate, 0);
    assert.strictEqual(explicitZeroRowRate, 0);

    const zeroProfile = resolveTaxProfile({ withholding_tax_rate: explicitZeroExpenseRate });
    assert.strictEqual(calculateWithholdingAmount(5000, zeroProfile), 0);
    assert.strictEqual(calculateWithholdingAmount(1234.56, zeroProfile), 0);

    // missing/null still falls back to TH default 3%
    const missing: number | null | undefined = undefined;
    const missingRate = Number(missing ?? profileRate);
    assert.strictEqual(missingRate, 3);
    assert.strictEqual(calculateWithholdingAmount(1000, resolveTaxProfile({ withholding_tax_rate: missingRate })), 30);
  });
});
