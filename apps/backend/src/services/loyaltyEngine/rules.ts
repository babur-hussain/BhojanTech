import { CustomerSegment, CustomerTier } from '../../models/Customer';
import { ILoyaltyRule } from '../../models/LoyaltyRule';
import { ILoyaltySettings, ITierConfig } from '../../models/LoyaltySettings';
import { getISTDateParts } from '../../utils/istDate';
import { LoyaltyEngineLine, LoyaltyEvaluateInput, LoyaltyRuleBreakdownItem } from './types';

// PURE FUNCTIONS ONLY: no database access, no Date.now(), time is always passed via `at`.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getISTDayOfWeek(at: Date): number {
    const shifted = new Date(at.getTime() + IST_OFFSET_MS);
    return shifted.getUTCDay();
}

export function parseHHmmMinutes(hhmm: string): number {
    const [h, m] = hhmm.split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/** Checks if `at` falls inside [timeFrom, timeTo] in IST; supports windows crossing midnight. */
export function isWithinISTTimeWindow(at: Date, timeFrom?: string, timeTo?: string): boolean {
    if (!timeFrom && !timeTo) return true;
    const { hours, minutes } = getISTDateParts(at);
    const cur = hours * 60 + minutes;
    const fromMin = timeFrom ? parseHHmmMinutes(timeFrom) : 0;
    const toMin = timeTo ? parseHHmmMinutes(timeTo) : 23 * 60 + 59;

    if (fromMin <= toMin) {
        return cur >= fromMin && cur <= toMin;
    }
    // Crosses midnight (e.g. 22:00 -> 02:00)
    return cur >= fromMin || cur <= toMin;
}

export function resolveTierPure(totalSpend: number, tiers: ITierConfig[]): ITierConfig | undefined {
    if (!tiers || tiers.length === 0) return undefined;
    const sorted = [...tiers].sort((a, b) => b.minSpend - a.minSpend);
    return sorted.find((t) => totalSpend >= t.minSpend) || sorted[sorted.length - 1];
}

export function computeEarnBaseINR(params: {
    subtotalINR: number;
    discountsINR: number;
    taxINR: number;
    grandTotalINR: number;
    redemptionDiscountINR: number;
    walletPaidINR?: number;
    earnPointsOnWalletSpend?: boolean;
    lines: LoyaltyEngineLine[];
    settings: Pick<
        ILoyaltySettings,
        'earnOn' | 'earnExcludesTax' | 'earnExcludesRedeemedAmount' | 'excludedCategoryIds'
    >;
}): number {
    const {
        subtotalINR,
        discountsINR,
        taxINR,
        grandTotalINR,
        redemptionDiscountINR,
        walletPaidINR = 0,
        earnPointsOnWalletSpend = true,
        lines,
        settings,
    } = params;
    const earnOn = settings.earnOn || 'GRAND_TOTAL';

    let base =
        earnOn === 'SUBTOTAL_BEFORE_DISCOUNT'
            ? subtotalINR
            : earnOn === 'SUBTOTAL_AFTER_DISCOUNT'
              ? Math.max(0, subtotalINR - discountsINR)
              : grandTotalINR;

    if (settings.earnExcludesTax && taxINR > 0) {
        base = Math.max(0, base - taxINR);
    }

    if (settings.earnExcludesRedeemedAmount && redemptionDiscountINR > 0 && earnOn !== 'SUBTOTAL_BEFORE_DISCOUNT') {
        base = Math.max(0, base - redemptionDiscountINR);
    }

    if (earnPointsOnWalletSpend === false && walletPaidINR > 0 && grandTotalINR > 0) {
        const nonWalletRatio = Math.max(0, 1 - Math.min(1, walletPaidINR / grandTotalINR));
        base = base * nonWalletRatio;
    }

    const excludedSet = new Set((settings.excludedCategoryIds || []).map((id) => id.toString()));
    if (excludedSet.size > 0 && lines.length > 0 && subtotalINR > 0) {
        const excludedLineSum = lines
            .filter((l) => l.categoryId && excludedSet.has(l.categoryId.toString()))
            .reduce((s, l) => s + (l.lineTotalINR || 0), 0);
        if (excludedLineSum > 0) {
            const excludedRatio = Math.min(1, excludedLineSum / subtotalINR);
            base = base * (1 - excludedRatio);
        }
    }

    return Math.max(0, +base.toFixed(2));
}

export function doesRuleMatchContext(
    rule: Pick<ILoyaltyRule, 'isActive' | 'branchIds' | 'conditions'>,
    ctx: {
        branchId?: string;
        channel: LoyaltyEvaluateInput['channel'];
        orderType: LoyaltyEvaluateInput['orderType'];
        tierName?: CustomerTier;
        segment?: CustomerSegment;
        billAmountINR: number;
        lines: LoyaltyEngineLine[];
        at: Date;
        isFirstVisit: boolean;
        isBirthdayMonth: boolean;
    }
): boolean {
    if (!rule.isActive) return false;

    if (rule.branchIds && rule.branchIds.length > 0) {
        if (!ctx.branchId) return false;
        const allowed = rule.branchIds.some((b) => b.toString() === ctx.branchId);
        if (!allowed) return false;
    }

    const c = rule.conditions || {};

    if (c.orderTypes && c.orderTypes.length > 0 && !c.orderTypes.includes(ctx.orderType)) return false;
    if (c.channels && c.channels.length > 0 && !c.channels.includes(ctx.channel)) return false;
    if (c.tiers && c.tiers.length > 0 && (!ctx.tierName || !c.tiers.includes(ctx.tierName))) return false;
    if (c.segments && c.segments.length > 0 && (!ctx.segment || !c.segments.includes(ctx.segment))) return false;
    if (typeof c.minBillINR === 'number' && ctx.billAmountINR < c.minBillINR) return false;
    if (c.firstVisitOnly && !ctx.isFirstVisit) return false;
    if (c.birthdayMonthOnly && !ctx.isBirthdayMonth) return false;
    if (c.dateFrom && ctx.at < new Date(c.dateFrom)) return false;
    if (c.dateTo && ctx.at > new Date(c.dateTo)) return false;

    if (c.daysOfWeek && c.daysOfWeek.length > 0) {
        const istDay = getISTDayOfWeek(ctx.at);
        if (!c.daysOfWeek.includes(istDay)) return false;
    }

    if (!isWithinISTTimeWindow(ctx.at, c.timeFrom, c.timeTo)) return false;

    const hasCatFilter = c.categoryIds && c.categoryIds.length > 0;
    const hasItemFilter = c.menuItemIds && c.menuItemIds.length > 0;
    if (hasCatFilter || hasItemFilter) {
        const catSet = new Set((c.categoryIds || []).map((id) => id.toString()));
        const itemSet = new Set((c.menuItemIds || []).map((id) => id.toString()));
        const anyMatch = ctx.lines.some(
            (l) =>
                (l.categoryId && catSet.has(l.categoryId.toString())) ||
                (l.menuItemId && itemSet.has(l.menuItemId.toString()))
        );
        if (!anyMatch) return false;
    }

    return true;
}

function computeScopedAmount(
    rule: Pick<ILoyaltyRule, 'conditions'>,
    earnBaseINR: number,
    subtotalINR: number,
    lines: LoyaltyEngineLine[]
): number {
    const c = rule.conditions || {};
    const hasCatFilter = c.categoryIds && c.categoryIds.length > 0;
    const hasItemFilter = c.menuItemIds && c.menuItemIds.length > 0;
    if (!hasCatFilter && !hasItemFilter) return earnBaseINR;
    if (subtotalINR <= 0 || lines.length === 0) return 0;

    const catSet = new Set((c.categoryIds || []).map((id) => id.toString()));
    const itemSet = new Set((c.menuItemIds || []).map((id) => id.toString()));
    const matchingSum = lines
        .filter(
            (l) =>
                (l.categoryId && catSet.has(l.categoryId.toString())) ||
                (l.menuItemId && itemSet.has(l.menuItemId.toString()))
        )
        .reduce((s, l) => s + (l.lineTotalINR || 0), 0);

    return +((earnBaseINR * Math.min(matchingSum, subtotalINR)) / subtotalINR).toFixed(2);
}

/**
 * Pure rule evaluator: evaluates earn points & breakdown for an order given settings,
 * active rules, customer context, and IST timestamp. Never touches DB or Date.now().
 */
export function evaluateEarnRulesPure(params: {
    earnBaseINR: number;
    subtotalINR: number;
    billAmountINR: number;
    settings: ILoyaltySettings;
    rules: ILoyaltyRule[];
    tierConfig?: ITierConfig;
    segment?: CustomerSegment;
    branchId?: string;
    channel: LoyaltyEvaluateInput['channel'];
    orderType: LoyaltyEvaluateInput['orderType'];
    lines: LoyaltyEngineLine[];
    at: Date;
    isFirstVisit: boolean;
    isBirthdayMonth: boolean;
}): {
    basePoints: number;
    bonusPoints: number;
    totalPoints: number;
    breakdown: LoyaltyRuleBreakdownItem[];
} {
    const {
        earnBaseINR,
        subtotalINR,
        billAmountINR,
        settings,
        rules,
        tierConfig,
        segment,
        branchId,
        channel,
        orderType,
        lines,
        at,
        isFirstVisit,
        isBirthdayMonth,
    } = params;

    if (settings.isEnabled === false) {
        return { basePoints: 0, bonusPoints: 0, totalPoints: 0, breakdown: [] };
    }

    const breakdown: LoyaltyRuleBreakdownItem[] = [];
    const maxMult = Math.max(1, settings.maxMultiplier || 5);

    const matchingRules = [...(rules || [])]
        .filter((r) =>
            doesRuleMatchContext(r, {
                branchId,
                channel,
                orderType,
                tierName: tierConfig?.name,
                segment,
                billAmountINR,
                lines,
                at,
                isFirstVisit,
                isBirthdayMonth,
            })
        )
        .sort((a, b) => a.priority - b.priority);

    const exclusiveRule = matchingRules.find((r) => r.stacking === 'EXCLUSIVE');
    let totalBasePoints = 0;
    let totalBonusPoints = 0;

    if (exclusiveRule) {
        const scopedAmount = computeScopedAmount(exclusiveRule, earnBaseINR, subtotalINR, lines);
        const unscopedAmount = Math.max(0, +(earnBaseINR - scopedAmount).toFixed(2));
        const unscopedPts = Math.floor(unscopedAmount * settings.pointsPerRupee);

        if (exclusiveRule.effect.type === 'RATE_OVERRIDE') {
            const overridePts = Math.floor(scopedAmount * exclusiveRule.effect.value);
            totalBasePoints = unscopedPts + overridePts;
            breakdown.push({
                source: 'RULE',
                ruleId: exclusiveRule._id?.toString(),
                name: exclusiveRule.name,
                effect: `RATE_OVERRIDE ${exclusiveRule.effect.value}/₹`,
                points: overridePts,
            });
        } else if (exclusiveRule.effect.type === 'MULTIPLIER') {
            const capped = Math.min(maxMult, Math.max(1, exclusiveRule.effect.value));
            const multPts = Math.floor(scopedAmount * settings.pointsPerRupee * capped);
            totalBasePoints = unscopedPts + multPts;
            breakdown.push({
                source: 'RULE',
                ruleId: exclusiveRule._id?.toString(),
                name: exclusiveRule.name,
                effect: `MULTIPLIER ${capped}x (EXCLUSIVE)`,
                points: multPts,
            });
        } else {
            // FLAT_BONUS
            totalBasePoints = Math.floor(earnBaseINR * settings.pointsPerRupee);
            totalBonusPoints += Math.floor(exclusiveRule.effect.value);
            breakdown.push({
                source: 'RULE',
                ruleId: exclusiveRule._id?.toString(),
                name: exclusiveRule.name,
                effect: `FLAT_BONUS +${Math.floor(exclusiveRule.effect.value)}`,
                points: Math.floor(exclusiveRule.effect.value),
            });
        }

        if (typeof exclusiveRule.maxPointsPerOrder === 'number') {
            const combined = totalBasePoints + totalBonusPoints;
            if (combined > exclusiveRule.maxPointsPerOrder) {
                const cap = exclusiveRule.maxPointsPerOrder;
                totalBasePoints = Math.min(totalBasePoints, cap);
                totalBonusPoints = Math.max(0, cap - totalBasePoints);
            }
        }

        return {
            basePoints: totalBasePoints,
            bonusPoints: totalBonusPoints,
            totalPoints: totalBasePoints + totalBonusPoints,
            breakdown,
        };
    }

    // STACKABLE path (also handles virtual built-in rules: tier earnMultiplier, birthday, festival, firstVisit)
    const activeFestivals = (settings.festivalOffers || []).filter(
        (f) => at >= new Date(f.from) && at <= new Date(f.to)
    );
    const bestFestival = activeFestivals.reduce<typeof activeFestivals[number] | undefined>(
        (best, cur) => (!best || cur.multiplier > best.multiplier ? cur : best),
        undefined
    );

    // Phase 0 virtual multiplier: max of birthday and active festivals (preserves exact Phase 0 parity)
    let virtualMultiplier = 1;
    let virtualSource: 'BIRTHDAY' | 'FESTIVAL' | null = null;
    let virtualName = '';

    if (isBirthdayMonth && settings.birthdayMultiplier > virtualMultiplier) {
        virtualMultiplier = settings.birthdayMultiplier;
        virtualSource = 'BIRTHDAY';
        virtualName = 'Birthday Month Multiplier';
    }
    if (bestFestival && bestFestival.multiplier > virtualMultiplier) {
        virtualMultiplier = bestFestival.multiplier;
        virtualSource = 'FESTIVAL';
        virtualName = bestFestival.name || 'Festival Offer';
    }

    const tierEarnMult =
        typeof tierConfig?.earnMultiplier === 'number' && tierConfig.earnMultiplier > 0
            ? tierConfig.earnMultiplier
            : 1;

    // Rate overrides (stackable): lowest priority matching RATE_OVERRIDE sets effective global/scoped rate
    const rateOverrides = matchingRules.filter((r) => r.effect.type === 'RATE_OVERRIDE');
    const globalRateOverride = rateOverrides.find(
        (r) => !(r.conditions?.categoryIds?.length || r.conditions?.menuItemIds?.length)
    );
    const effectiveBaseRate = globalRateOverride ? globalRateOverride.effect.value : settings.pointsPerRupee;

    // Global stackable multiplier = 1 + (virtual - 1) + (tierEarnMult - 1) + sum(global custom multipliers - 1), capped by maxMultiplier
    const globalMultRules = matchingRules.filter(
        (r) =>
            r.effect.type === 'MULTIPLIER' &&
            !(r.conditions?.categoryIds?.length || r.conditions?.menuItemIds?.length)
    );
    const scopedMultRules = matchingRules.filter(
        (r) =>
            r.effect.type === 'MULTIPLIER' &&
            Boolean(r.conditions?.categoryIds?.length || r.conditions?.menuItemIds?.length)
    );

    let extraMultDelta = Math.max(0, virtualMultiplier - 1) + Math.max(0, tierEarnMult - 1);
    for (const mr of globalMultRules) {
        extraMultDelta += Math.max(0, mr.effect.value - 1);
    }

    const globalMultiplier = Math.min(maxMult, 1 + extraMultDelta);

    // If scoped multiplier rules exist, compute per-line / scoped amounts cleanly; otherwise single global calculation
    if (scopedMultRules.length === 0 && rateOverrides.every((r) => r === globalRateOverride)) {
        totalBasePoints = Math.floor(earnBaseINR * effectiveBaseRate * globalMultiplier);
    } else {
        // Compute scoped bonus points on matching lines on top of global earn
        const baseGlobalPts = Math.floor(earnBaseINR * effectiveBaseRate * globalMultiplier);
        let extraScopedPts = 0;
        for (const sr of scopedMultRules) {
            const scopedAmt = computeScopedAmount(sr, earnBaseINR, subtotalINR, lines);
            const effMult = Math.min(maxMult, globalMultiplier + Math.max(0, sr.effect.value - 1));
            const deltaPts = Math.floor(scopedAmt * effectiveBaseRate * effMult) - Math.floor(scopedAmt * effectiveBaseRate * globalMultiplier);
            if (deltaPts > 0) {
                extraScopedPts += deltaPts;
                breakdown.push({
                    source: 'RULE',
                    ruleId: sr._id?.toString(),
                    name: sr.name,
                    effect: `MULTIPLIER ${sr.effect.value}x (Category/Item)`,
                    points: deltaPts,
                });
            }
        }
        totalBasePoints = baseGlobalPts + extraScopedPts;
    }

    const basePlainPoints = Math.floor(earnBaseINR * settings.pointsPerRupee);
    if (basePlainPoints > 0) {
        breakdown.push({
            source: 'BASE',
            name: 'Standard Earn Rate',
            effect: `${settings.pointsPerRupee} pts/₹`,
            points: basePlainPoints,
        });
    }

    if (virtualSource && virtualMultiplier > 1) {
        const virtualDelta = Math.floor(earnBaseINR * effectiveBaseRate * virtualMultiplier) - Math.floor(earnBaseINR * effectiveBaseRate);
        breakdown.push({
            source: virtualSource,
            name: virtualName,
            effect: `${virtualMultiplier}x`,
            points: Math.max(0, virtualDelta),
        });
    }

    if (tierConfig && tierEarnMult !== 1) {
        const tierDelta = Math.floor(earnBaseINR * effectiveBaseRate * tierEarnMult) - Math.floor(earnBaseINR * effectiveBaseRate);
        breakdown.push({
            source: 'TIER',
            name: `${tierConfig.name} Tier Multiplier`,
            effect: `${tierEarnMult}x`,
            points: Math.max(0, tierDelta),
        });
    }

    if (globalRateOverride) {
        breakdown.push({
            source: 'RULE',
            ruleId: globalRateOverride._id?.toString(),
            name: globalRateOverride.name,
            effect: `RATE_OVERRIDE ${globalRateOverride.effect.value}/₹`,
            points: totalBasePoints,
        });
    }

    for (const mr of globalMultRules) {
        breakdown.push({
            source: 'RULE',
            ruleId: mr._id?.toString(),
            name: mr.name,
            effect: `MULTIPLIER ${mr.effect.value}x`,
            points: Math.max(0, Math.floor(earnBaseINR * effectiveBaseRate * Math.max(0, mr.effect.value - 1))),
        });
    }

    // Flat bonuses (first visit virtual rule + custom FLAT_BONUS rules)
    if (isFirstVisit && settings.firstVisitBonusPoints > 0) {
        totalBonusPoints += settings.firstVisitBonusPoints;
        breakdown.push({
            source: 'FIRST_VISIT',
            name: 'First Visit Welcome Bonus',
            effect: `+${settings.firstVisitBonusPoints} pts`,
            points: settings.firstVisitBonusPoints,
        });
    }

    for (const fr of matchingRules.filter((r) => r.effect.type === 'FLAT_BONUS')) {
        const pts = Math.floor(fr.effect.value);
        if (pts > 0) {
            totalBonusPoints += pts;
            breakdown.push({
                source: 'RULE',
                ruleId: fr._id?.toString(),
                name: fr.name,
                effect: `FLAT_BONUS +${pts}`,
                points: pts,
            });
        }
    }

    // Respect lowest maxPointsPerOrder if any matching rule defines one
    const caps = matchingRules
        .map((r) => r.maxPointsPerOrder)
        .filter((v): v is number => typeof v === 'number' && v >= 0);
    if (caps.length > 0) {
        const minCap = Math.min(...caps);
        if (totalBasePoints + totalBonusPoints > minCap) {
            totalBasePoints = Math.min(totalBasePoints, minCap);
            totalBonusPoints = Math.max(0, minCap - totalBasePoints);
        }
    }

    return {
        basePoints: totalBasePoints,
        bonusPoints: totalBonusPoints,
        totalPoints: totalBasePoints + totalBonusPoints,
        breakdown,
    };
}
