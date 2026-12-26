import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type ComplianceRuleCode,
  type ComplianceRuleResult,
  type ExecutionMode,
  buildMockRegulatoryStagingPayload,
  classifyDpdRbi90,
  evaluateKa2025MicroloanGuard,
  evaluateKaInterestCap,
  evaluateRbi7DayReleaseSla,
  evaluateRbiGoldTieredLtv,
  evaluateSec269CashLimit,
  isWithinRbiRecoveryHours
} from '@nbfc/shared';

const DEFAULT_RULE_MODES: Record<ComplianceRuleCode, ExecutionMode> = {
  KA_INTEREST_CAP: 'ENFORCE',
  KA_2025_MICROLOAN_GUARD: 'ENFORCE',
  KA_STATUTORY_REGISTERS: 'ENFORCE',
  SEC_269SS_269T_CASH_LIMIT: 'ENFORCE',
  GL_NOF_OPEX_GUARD: 'ENFORCE',
  RBI_GOLD_TIERED_LTV: 'SHADOW',
  RBI_GOLD_7DAY_RELEASE_SLA: 'SHADOW',
  RBI_90DPD_NPA_CLASSIFIER: 'SHADOW',
  RBI_DIGITAL_LENDING_2025: 'SHADOW',
  RBI_4CIC_FORTNIGHTLY_PUSH: 'DISABLED',
  RBI_CKYC_SYNC: 'DISABLED',
  RBI_CIMS_REPORTING: 'DISABLED'
};

export interface ComplianceEvaluationContext {
  entityType: string;
  entityId: string;
  roiPercent?: number;
  isSecured?: boolean;
  hasCollateral?: boolean;
  productCategory?: string;
  district?: string;
  feeComponents?: Array<{ type: string; amount: number }>;
  paymentMode?: string;
  amount?: number;
  // Gold & Pawnbroker
  principalAmount?: number;
  totalMaturityInterest?: number;
  netWeightGrams?: number;
  itemCategory?: 'ORNAMENT' | 'BANK_COIN' | 'BULLION';
  prevCloseRate?: number;
  trailing30dAvgRate?: number;
  tenureMonths?: number;
  existingOrnamentGrams?: number;
  existingCoinGrams?: number;
  hasIncomeAssessment?: boolean;
  workingDaysElapsed?: number;
  auctionPrice?: number;
  goldValue?: number;
  failedAuctionCount?: number;
  // DPD & Digital Lending
  dpd?: number;
  outstandingPrincipal?: number;
  istHour?: number;
  // Staging records for DISABLED external integrations
  stagingRecords?: Array<Record<string, unknown>>;
}

export const NBFC_READINESS_DASHBOARD_SQL = `
SELECT
  date_trunc('month', s.evaluated_at)::date AS readiness_month,
  r.rule_code,
  r.execution_mode,
  COUNT(*) AS total_evaluations,
  COUNT(*) FILTER (WHERE s.passed) AS passed_count,
  COUNT(*) FILTER (WHERE NOT s.passed) AS failed_count,
  ROUND(100.0 * COUNT(*) FILTER (WHERE s.passed) / NULLIF(COUNT(*), 0), 2) AS pass_rate_pct
FROM shadow_compliance_logs s
JOIN compliance_rule_registry r ON r.rule_code = s.rule_code
GROUP BY 1, 2, 3
ORDER BY 1 DESC, pass_rate_pct ASC;
`.trim();

export class MockRegulatoryAdapter {
  static async stage(
    supabase: SupabaseClient,
    ruleCode: 'RBI_4CIC_FORTNIGHTLY_PUSH' | 'RBI_CKYC_SYNC' | 'RBI_CIMS_REPORTING',
    records: Array<Record<string, unknown>>
  ) {
    const staged = buildMockRegulatoryStagingPayload(ruleCode, records);
    const { error } = await supabase.from('regulatory_staging_outbox').insert({
      rule_code: ruleCode,
      adapter_name: staged.adapterName,
      file_name: staged.fileName,
      format: staged.format,
      record_count: records.length,
      payload_preview: staged.payloadPreview.slice(0, 8000)
    });
    if (error) console.warn('[MockRegulatoryAdapter] Staging insert failed:', error.message);
    return staged;
  }
}

export class ComplianceEvaluator {
  static async getRuleConfig(
    supabase: SupabaseClient,
    ruleCode: ComplianceRuleCode
  ): Promise<{ mode: ExecutionMode; params: Record<string, any> }> {
    try {
      const { data, error } = await supabase
        .from('compliance_rule_registry')
        .select('execution_mode, rule_params')
        .eq('rule_code', ruleCode)
        .maybeSingle();
      if (error) {
        console.warn(`[ComplianceEvaluator] Failed reading rule ${ruleCode}:`, error.message);
      }
      if (data) {
        return {
          mode: data.execution_mode as ExecutionMode,
          params: (data.rule_params && typeof data.rule_params === 'object' ? data.rule_params : {}) as Record<string, any>
        };
      }
    } catch (err: any) {
      console.warn(`[ComplianceEvaluator] Exception reading rule ${ruleCode}:`, err?.message);
    }
    return { mode: DEFAULT_RULE_MODES[ruleCode] || 'SHADOW', params: {} };
  }

  static async evaluate(
    supabase: SupabaseClient,
    ruleCode: ComplianceRuleCode,
    ctx: ComplianceEvaluationContext
  ): Promise<ComplianceRuleResult> {
    const { mode, params } = await this.getRuleConfig(supabase, ruleCode);

    if (
      mode === 'DISABLED' &&
      (ruleCode === 'RBI_4CIC_FORTNIGHTLY_PUSH' || ruleCode === 'RBI_CKYC_SYNC' || ruleCode === 'RBI_CIMS_REPORTING')
    ) {
      const staged = await MockRegulatoryAdapter.stage(supabase, ruleCode, ctx.stagingRecords || []);
      return {
        ruleCode,
        mode,
        passed: true,
        blocked: false,
        message: `Routed to ${staged.adapterName} staging (${staged.fileName}).`,
        variancePayload: { stagedFile: staged.fileName, format: staged.format }
      };
    }

    let passed = true;
    let message = 'Compliant';
    let variancePayload: Record<string, unknown> = {};

    if (ruleCode === 'KA_INTEREST_CAP') {
      let capParams = { securedMaxRoi: Number(params.securedMaxRoi ?? 14), unsecuredMaxRoi: Number(params.unsecuredMaxRoi ?? 16) };
      try {
        const { data: capRow, error: capErr } = await supabase
          .from('regulatory_rate_caps')
          .select('max_roi_percent')
          .eq('regime', 'PHASE_1_KA')
          .eq('is_secured', Boolean(ctx.isSecured))
          .eq('is_active', true)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (capErr) {
          console.warn('[ComplianceEvaluator] regulatory_rate_caps read warning:', capErr.message);
        }
        if (capRow?.max_roi_percent) {
          if (ctx.isSecured) capParams.securedMaxRoi = Number(capRow.max_roi_percent);
          else capParams.unsecuredMaxRoi = Number(capRow.max_roi_percent);
        }
      } catch (err: any) {
        console.warn('[ComplianceEvaluator] regulatory_rate_caps exception:', err?.message);
      }
      const res = evaluateKaInterestCap(Number(ctx.roiPercent || 0), Boolean(ctx.isSecured), capParams);
      passed = res.passed;
      message = res.message;
      variancePayload = { roiPercent: ctx.roiPercent, cap: res.cap, isSecured: Boolean(ctx.isSecured) };
    } else if (ruleCode === 'KA_2025_MICROLOAN_GUARD') {
      const res = evaluateKa2025MicroloanGuard({
        isSecured: Boolean(ctx.isSecured),
        hasCollateral: ctx.hasCollateral,
        productCategory: ctx.productCategory,
        feeComponents: ctx.feeComponents
      });
      passed = res.passed;
      message = res.message;
      variancePayload = { violations: res.violations };
    } else if (ruleCode === 'SEC_269SS_269T_CASH_LIMIT') {
      const res = evaluateSec269CashLimit(ctx.paymentMode || 'UPI', Number(ctx.amount || 0));
      passed = res.passed;
      message = res.message;
      variancePayload = { paymentMode: ctx.paymentMode, amount: ctx.amount };
    } else if (ruleCode === 'RBI_GOLD_TIERED_LTV') {
      const res = evaluateRbiGoldTieredLtv({
        principalAmount: Number(ctx.principalAmount || 0),
        totalMaturityInterest: Number(ctx.totalMaturityInterest || 0),
        netWeightGrams: Number(ctx.netWeightGrams || 0),
        itemCategory: ctx.itemCategory || 'ORNAMENT',
        prevCloseRate: Number(ctx.prevCloseRate || 6800),
        trailing30dAvgRate: Number(ctx.trailing30dAvgRate || 6750),
        tenureMonths: Number(ctx.tenureMonths || 12),
        existingOrnamentGrams: ctx.existingOrnamentGrams,
        existingCoinGrams: ctx.existingCoinGrams,
        hasIncomeAssessment: ctx.hasIncomeAssessment
      });
      passed = res.passed;
      message = res.violations.join(' ') || 'Gold LTV & weight limits compliant.';
      variancePayload = res;
    } else if (ruleCode === 'RBI_GOLD_7DAY_RELEASE_SLA') {
      const res = evaluateRbi7DayReleaseSla({
        workingDaysElapsed: Number(ctx.workingDaysElapsed || 0),
        auctionPrice: ctx.auctionPrice,
        goldValue: ctx.goldValue,
        failedAuctionCount: ctx.failedAuctionCount
      });
      passed = res.passed;
      message = res.violations.join(' ') || '7-day release SLA & auction floor compliant.';
      variancePayload = res;
    } else if (ruleCode === 'RBI_90DPD_NPA_CLASSIFIER') {
      const res = classifyDpdRbi90(Number(ctx.dpd || 0), Number(ctx.outstandingPrincipal || 0));
      passed = res.assetClass !== 'NPA';
      message = `Shadow Asset Class: ${res.assetClass} (Ind-AS provision ₹${res.shadowProvisionInr}).`;
      variancePayload = { dpd: ctx.dpd || 0, ...res };
    } else if (ruleCode === 'RBI_DIGITAL_LENDING_2025') {
      const hrs = isWithinRbiRecoveryHours(ctx.istHour);
      passed = hrs.allowed;
      message = hrs.allowed
        ? `Within RBI recovery window (${hrs.istHour}:00 IST).`
        : `Outside RBI 8:00 AM–7:00 PM IST recovery window (${hrs.istHour}:00 IST).`;
      variancePayload = hrs;
    }

    if (mode === 'SHADOW') {
      try {
        const { error: shErr } = await supabase.from('shadow_compliance_logs').insert({
          rule_code: ruleCode,
          entity_type: ctx.entityType,
          entity_id: ctx.entityId,
          passed,
          variance_payload: variancePayload
        });
        if (shErr) console.warn('[ComplianceEvaluator] Shadow log insert failed:', shErr.message);
      } catch (e) {
        console.warn('[ComplianceEvaluator] Shadow log error:', e);
      }
      return { ruleCode, mode, passed, blocked: false, message, variancePayload };
    }

    if (mode === 'DISABLED') {
      return { ruleCode, mode, passed: true, blocked: false, message: `${ruleCode} is DISABLED.`, variancePayload };
    }

    return { ruleCode, mode, passed, blocked: !passed, message, variancePayload };
  }
}
