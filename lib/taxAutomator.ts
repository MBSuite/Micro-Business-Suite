/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */
import { getCompanySettings } from '@/lib/settings';
import {
  resolveTaxProfile,
  roundTaxAmount,
  validateVatAmount,
  type CompanyTaxSettingsInput,
  type ResolvedTaxProfile,
} from '@/lib/tax';

// ระบบ e-Filing กรมสรรพากร — ลิงก์ตรงเข้าฟอร์มยื่นจริง (RD e-Filing)
// บันทึกโดยพี่กีโร่ 2026-09-21: pnd53/pnd51 ไม่ได้ยื่นทุกเดือน แต่ควรมีลิงก์ไว้
// เพื่อให้รู้ว่าต้องทำถ้าเดือนใดมีรายการ (WHT / เงินได้นิติบุคคลประจำปี)
export const TAX_FILING_URLS: Record<string, string> = {
  pnd3: '', // ยังไม่มีลิงก์ตรงจาก RD
  pnd53: 'https://efiling.rd.go.th/rd-efiling-web/tax/wht/pnd53',
  pp30: 'https://efiling.rd.go.th/rd-efiling-web/tax/vat/form-pp30',
  pp36: 'https://efiling.rd.go.th/rd-efiling-web/tax/vat/pp36',
  pnd51: 'https://efiling.rd.go.th/rd-efiling-web/tax/cit/pnd51/step-1',
};

export const RD_EFILING_HOMEPAGE = 'https://efiling.rd.go.th';

export interface InvoiceDetails {
  taxId?: string;
  address?: string;
  category?: string;
  netAmount: number;
  vatAmount?: number;
  hasRequiredFields: boolean;
  isForeigner?: boolean;
}

export class InputTaxValidator {
  /**
   * คัดกรองใบกำกับภาษีซื้อ (Vat Input Validation)
   * ระบุตัวตนผู้เสียภาษี (tax_id/address) อ่านจาก company_settings
   */
  static async validate(invoice: InvoiceDetails, profile?: ResolvedTaxProfile) {
    const errors: string[] = [];
    let isForbiddenTax = false;
    let capitalizedExpense = invoice.netAmount;

    // Logic 1: Tax ID & Address Match
    const company = await getCompanySettings();
    const companyData = company.data ?? null;
    const resolvedProfile = profile ?? resolveTaxProfile(
      companyData ? (companyData as unknown as CompanyTaxSettingsInput) : null,
    );
    const companyTaxId = company.data?.tax_id || '';
    const companyAddress = company.data?.address || '';
    if (
      (invoice.taxId && companyTaxId && invoice.taxId !== companyTaxId) ||
      (invoice.address && companyAddress && invoice.address !== companyAddress)
    ) {
      isForbiddenTax = true;
      errors.push(`ข้อมูลระบุตัวตนผู้เสียภาษีไม่ตรงกับบริษัท (ต้องเป็น ${companyTaxId} และที่อยู่ ${companyAddress})`);
    }

    // Logic 2: Forbidden Tax (ภาษีซื้อต้องห้าม)
    const forbiddenCategories = ['รถยนต์นั่งส่วนบุคคลไม่เกิน 10 ที่นั่ง', 'ค่ารับรอง'];
    if (invoice.category && forbiddenCategories.includes(invoice.category)) {
      isForbiddenTax = true;
    }

    // Logic 3: Document Integrity
    if (!invoice.hasRequiredFields) {
      errors.push('ข้อมูลบังคับไม่ครบถ้วน (เลขที่ใบกำกับ, วันที่, ชื่อ-ที่อยู่, ยอด Net, ยอด VAT)');
    }

    if (invoice.vatAmount !== undefined) {
      const vatCheck = validateVatAmount(invoice.netAmount, invoice.vatAmount, resolvedProfile);
      const expectedVat = vatCheck.expectedVat;
      const actualVat = roundTaxAmount(invoice.vatAmount, resolvedProfile);
      
      if (!vatCheck.isValid) {
        errors.push(`ยอด VAT ไม่ถูกต้อง (คาดหวัง: ${expectedVat}, ระบุ: ${actualVat})`);
      }

      // Accounting Entry for Forbidden Tax
      if (isForbiddenTax) {
        capitalizedExpense = roundTaxAmount(invoice.netAmount + invoice.vatAmount, resolvedProfile);
      }
    }

    return {
      isValid: errors.length === 0,
      isForbiddenTax,
      capitalizedExpense,
      errors
    };
  }
}

export class WithholdingTaxEngine {
  /**
   * คำนวณภาษีหัก ณ ที่จ่าย
   */
  static calculate(
    serviceType: string,
    amount: number,
    isJuristicPerson: boolean,
    hasContinuousContract: boolean = false,
    profile: ResolvedTaxProfile = resolveTaxProfile(),
  ) {
    const empty = { requiresWht: false, rate: 0, whtAmount: 0, form: null };
    const withholding = profile.withholding;
    if (!withholding) return empty;

    const thresholdAmount = withholding.thresholdAmount;
    const hasContinuousExemption = hasContinuousContract && withholding.thresholdExemptIfContinuous;
    if (thresholdAmount !== null && amount < thresholdAmount && !hasContinuousExemption) {
      return empty;
    }

    const rule = withholding.rules.find((entry) => entry.serviceType === serviceType);
    if (!rule) return empty;

    const rate = rule.ratePercent;
    const form = isJuristicPerson
      ? withholding.formByPayeeType.juristic ?? null
      : withholding.formByPayeeType.natural ?? null;
    // Preserve legacy satang rounding order for WHT (not necessarily `roundTaxAmount`'s EPSILON policy).
    const whtAmount = Math.round(amount * (rate / 100) * 100) / 100;

    return {
      requiresWht: true,
      rate,
      whtAmount,
      form,
    };
  }
}

function normalizeCountryCode(value: string) {
  const normalized = value.trim().toUpperCase();
  return normalized === 'THAILAND' ? 'TH' : normalized;
}

export class OverseasServiceTrigger {
  /**
   * ธุรกรรมต่างประเทศ (ภ.พ. 36)
   */
  static check(vendorCountry: string, category: string, profile: ResolvedTaxProfile = resolveTaxProfile()) {
    const overseas = profile.overseasReverseCharge;
    const serviceCategories = overseas?.serviceCategories ?? [];
    const homeCountry = overseas?.domesticCountryCode ?? profile.countryCode;
    const vendorCountryCode = normalizeCountryCode(vendorCountry);
    const homeCountryCode = normalizeCountryCode(homeCountry);
    const isOverseas = vendorCountryCode !== homeCountryCode;
    const requiresPP36 = overseas?.enabled !== false
      && isOverseas
      && serviceCategories.includes(category);

    if (requiresPP36) {
      const formCode = overseas?.formCode ?? '';
      const ratePercent = overseas?.ratePercent ?? profile.vat.ratePercent;
      return {
        requiresPP36: true,
        message: `ระบบตรวจพบการจ่ายเงินให้ Vendor ต่างประเทศ: กรุณาจัดทำ ${formCode} เพื่อนำส่ง VAT ${ratePercent}% แทนผู้ให้บริการ`,
      };
    }

    return { requiresPP36: false, message: null };
  }
}

export class TaxCalendarAlerts {
  /**
   * ระบบแจ้งเตือน Deadline ปฏิทินภาษี
   */
  static getAlertsForDate(currentDate: Date) {
    const alerts: string[] = [];
    const day = currentDate.getDate();
    const month = currentDate.getMonth() + 1; // 1-12

    // ทุกวันที่ 1, 5, 10
    if ([1, 5, 10].includes(day)) {
      alerts.push('แจ้งเตือน (แบบกระดาษ): กรุณาเตรียมการยื่น ภ.พ. 30, ภ.ง.ด. 3, 53 และ ภ.พ. 36 สำหรับเดือนนี้');
    }

    // ทุกวันที่ 15-20
    if (day >= 15 && day <= 20) {
      alerts.push(`แจ้งเตือน (e-Filing): ช่วงเวลาสำหรับการยื่น ภ.พ. 30, ภ.ง.ด. 3, 53 และ ภ.พ. 36 ผ่านระบบ e-Filing — ยื่นได้ที่ ${RD_EFILING_HOMEPAGE} (ภ.พ. 30: ${TAX_FILING_URLS.pp30} / ภ.พ. 36: ${TAX_FILING_URLS.pp36})`);
    }

    // สิงหาคม (เดือน 8)
    if (month === 8 && day === 1) { // Alert at the beginning of August
      alerts.push('แจ้งเตือนประจำปี: เดือนสิงหาคมถึงกำหนดการประมาณการ ภ.ง.ด. 51 (ต้องไม่ต่ำกว่า 25% ของกำไรจริงตอนปลายปีเพื่อเลี่ยงเงินเพิ่ม 20%)');
    }

    return alerts;
  }
}
