import mongoose from 'mongoose';

export interface UniqueIndexSpec {
  collection: string;
  name: string;
  keys: Record<string, 1 | -1>;
  partialFilter?: Record<string, any>;
  sparse?: boolean;
}

export const UNIQUE_INDEX_SPECS: UniqueIndexSpec[] = [
  {
    collection: 'alerts',
    name: 'alert_dedupe_unique',
    keys: { restaurantId: 1, kind: 1, 'subject.type': 1, 'subject.id': 1, 'window.days': 1, 'window.endDate': 1 },
  },
  {
    collection: 'coupons',
    name: 'coupon_code_partial_unique',
    keys: { restaurantId: 1, code: 1 },
    partialFilter: { code: { $type: 'string' } },
  },
  { collection: 'couponcodes', name: 'couponcode_code_unique', keys: { restaurantId: 1, code: 1 } },
  { collection: 'couponcustomerusages', name: 'coupon_cust_usage_unique', keys: { couponId: 1, customerId: 1 } },
  { collection: 'couponredemptions', name: 'coupon_redemption_idem_unique', keys: { idempotencyKey: 1 } },
  { collection: 'customermetrics', name: 'cust_metrics_unique', keys: { restaurantId: 1, customerId: 1 } },
  {
    collection: 'giftcards',
    name: 'giftcard_codehash_unique',
    keys: { restaurantId: 1, codeHash: 1 },
    partialFilter: { codeHash: { $type: 'string' } },
  },
  { collection: 'giftcards', name: 'giftcard_idem_unique', keys: { restaurantId: 1, idempotencyKey: 1 }, sparse: true },
  { collection: 'insightnarratives', name: 'insight_narrative_hash_unique', keys: { restaurantId: 1, inputHash: 1 } },
  { collection: 'journeys', name: 'journey_key_unique', keys: { restaurantId: 1, key: 1 } },
  { collection: 'journeyenrollments', name: 'journey_enr_occ_unique', keys: { journeyId: 1, customerId: 1, occurrenceKey: 1 } },
  { collection: 'loyaltydailysnapshots', name: 'loyalty_snapshot_unique', keys: { restaurantId: 1, branchId: 1, date: 1 } },
  { collection: 'loyaltyholds', name: 'loyalty_hold_idem_unique', keys: { idempotencyKey: 1 } },
  {
    collection: 'loyaltyincidents',
    name: 'incident_external_event_unique',
    keys: { restaurantId: 1, externalEventId: 1 },
    partialFilter: { externalEventId: { $type: 'string' } },
  },
  { collection: 'loyaltyspendentries', name: 'loyalty_spendentry_unique', keys: { restaurantId: 1, orderId: 1 } },
  { collection: 'loyaltytransactions', name: 'loyalty_tx_idem_unique', keys: { idempotencyKey: 1 }, sparse: true },
  { collection: 'messagesuppressions', name: 'msg_suppression_unique', keys: { restaurantId: 1, phoneHash: 1, channel: 1 } },
  { collection: 'messagetemplates', name: 'msg_template_unique', keys: { restaurantId: 1, key: 1 } },
  { collection: 'messagingsettings', name: 'msg_settings_rest_unique', keys: { restaurantId: 1 } },
  { collection: 'milestonegrants', name: 'milestone_grant_unique', keys: { milestoneId: 1, customerId: 1, occurrenceKey: 1 } },
  { collection: 'rewardvouchers', name: 'reward_voucher_code_unique', keys: { restaurantId: 1, code: 1 } },
  { collection: 'rewardvouchers', name: 'reward_voucher_idem_unique', keys: { idempotencyKey: 1 }, sparse: true },
  {
    collection: 'stampcards',
    name: 'stampcard_active_unique',
    keys: { restaurantId: 1, customerId: 1, programId: 1 },
    partialFilter: { status: 'ACTIVE' },
  },
  { collection: 'stampentries', name: 'stampentry_order_unique', keys: { programId: 1, orderId: 1 } },
  { collection: 'wallets', name: 'wallet_rest_cust_unique', keys: { restaurantId: 1, customerId: 1 } },
  { collection: 'walletadjustmentrequests', name: 'wallet_adj_idem_unique', keys: { idempotencyKey: 1 } },
  { collection: 'walletholds', name: 'wallet_hold_idem_unique', keys: { idempotencyKey: 1 } },
  { collection: 'walletrefundrequests', name: 'wallet_refund_idem_unique', keys: { idempotencyKey: 1 } },
  { collection: 'walletsettings', name: 'wallet_settings_rest_unique', keys: { restaurantId: 1 } },
  { collection: 'wallettopups', name: 'wallet_topup_idem_unique', keys: { idempotencyKey: 1 } },
  { collection: 'wallettransactions', name: 'wallet_tx_idem_unique', keys: { idempotencyKey: 1 } },
];

export interface DuplicateViolation {
  collection: string;
  indexName: string;
  duplicateGroups: number;
  excessDocuments: number;
  samples: Array<{ key: any; count: number; sampleIds: string[] }>;
}

export interface CollectionPreflightStat {
  collection: string;
  docCount: number;
  existingIndexes: number;
  estimatedEffort: 'TRIVIAL (<1s)' | 'LOW (1-5s)' | 'MODERATE (5-30s)' | 'HIGH (>30s, off-peak)';
}

export interface PreflightReport {
  readOnly: true;
  ok: boolean;
  totalViolations: number;
  violations: DuplicateViolation[];
  collectionStats: CollectionPreflightStat[];
}

function estimateEffort(docCount: number): CollectionPreflightStat['estimatedEffort'] {
  if (docCount < 10_000) return 'TRIVIAL (<1s)';
  if (docCount < 100_000) return 'LOW (1-5s)';
  if (docCount < 1_000_000) return 'MODERATE (5-30s)';
  return 'HIGH (>30s, off-peak)';
}

export async function runIndexPreflight(
  db: mongoose.mongo.Db,
  specs: UniqueIndexSpec[] = UNIQUE_INDEX_SPECS
): Promise<PreflightReport> {
  const existingCols = new Set(
    (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name)
  );

  const uniqueCols = Array.from(new Set(specs.map((s) => s.collection)));
  const collectionStats: CollectionPreflightStat[] = [];

  for (const colName of uniqueCols) {
    if (!existingCols.has(colName)) {
      collectionStats.push({
        collection: colName,
        docCount: 0,
        existingIndexes: 0,
        estimatedEffort: 'TRIVIAL (<1s)',
      });
      continue;
    }
    const col = db.collection(colName);
    const [docCount, indexes] = await Promise.all([
      col.estimatedDocumentCount(),
      col.indexes().catch(() => []),
    ]);
    collectionStats.push({
      collection: colName,
      docCount,
      existingIndexes: indexes.length,
      estimatedEffort: estimateEffort(docCount),
    });
  }

  const violations: DuplicateViolation[] = [];

  for (const spec of specs) {
    if (!existingCols.has(spec.collection)) continue;
    const col = db.collection(spec.collection);

    const matchStage: Record<string, any> = {};
    if (spec.partialFilter) {
      Object.assign(matchStage, spec.partialFilter);
    } else if (spec.sparse) {
      for (const k of Object.keys(spec.keys)) {
        matchStage[k] = { $exists: true, $ne: null };
      }
    }

    const groupId: Record<string, string> = {};
    Object.keys(spec.keys).forEach((field, idx) => {
      groupId[`f${idx}`] = `$${field}`;
    });

    const pipeline: any[] = [];
    if (Object.keys(matchStage).length > 0) {
      pipeline.push({ $match: matchStage });
    }
    pipeline.push(
      {
        $group: {
          _id: groupId,
          count: { $sum: 1 },
          sampleIds: { $push: { $toString: '$_id' } },
        },
      },
      { $match: { count: { $gt: 1 } } },
      {
        $project: {
          _id: 1,
          count: 1,
          sampleIds: { $slice: ['$sampleIds', 5] },
        },
      },
      { $limit: 20 }
    );

    const dupRows = await col.aggregate(pipeline, { allowDiskUse: true }).toArray();
    if (dupRows.length > 0) {
      const excessDocuments = dupRows.reduce((s, r) => s + Math.max(0, Number(r.count) - 1), 0);
      violations.push({
        collection: spec.collection,
        indexName: spec.name,
        duplicateGroups: dupRows.length,
        excessDocuments,
        samples: dupRows.slice(0, 5).map((r) => ({
          key: r._id,
          count: r.count,
          sampleIds: r.sampleIds,
        })),
      });
    }
  }

  return {
    readOnly: true,
    ok: violations.length === 0,
    totalViolations: violations.length,
    violations,
    collectionStats,
  };
}

export interface IndexDiffEntry {
  model: string;
  collection: string;
  status: 'MISSING' | 'DIFFERS' | 'EXTRA_DROP_CANDIDATE';
  keys: Record<string, any>;
  options?: Record<string, any>;
  existingName?: string;
}

export interface SyncIndexesReport {
  mode: 'dry-run' | 'apply';
  created: IndexDiffEntry[];
  missing: IndexDiffEntry[];
  differing: IndexDiffEntry[];
  extraDropCandidates: IndexDiffEntry[];
}

function stableKeySig(keys: Record<string, any>): string {
  return JSON.stringify(Object.entries(keys).map(([k, v]) => [k, v]));
}

export async function runSyncIndexes(opts: { apply?: boolean } = {}): Promise<SyncIndexesReport> {
  const apply = Boolean(opts.apply);
  const missing: IndexDiffEntry[] = [];
  const differing: IndexDiffEntry[] = [];
  const extraDropCandidates: IndexDiffEntry[] = [];
  const created: IndexDiffEntry[] = [];

  for (const modelName of mongoose.modelNames()) {
    const Model = mongoose.model(modelName);
    const col = Model.collection;
    const schemaIndexes = Model.schema.indexes();
    const existingIndexes = await col.indexes().catch(() => [] as any[]);

    const existingBySig = new Map<string, any>();
    for (const ex of existingIndexes) {
      if (ex.name === '_id_') continue;
      existingBySig.set(stableKeySig(ex.key || {}), ex);
    }

    const expectedSigs = new Set<string>();
    for (const [keys, rawOpts] of schemaIndexes) {
      const sig = stableKeySig(keys);
      expectedSigs.add(sig);
      const ex = existingBySig.get(sig);
      if (!ex) {
        const entry: IndexDiffEntry = {
          model: modelName,
          collection: col.collectionName,
          status: 'MISSING',
          keys,
          options: rawOpts || {},
        };
        missing.push(entry);
        if (apply) {
          await col.createIndex(keys as any, (rawOpts || {}) as any);
          created.push(entry);
        }
      } else {
        const expectUnique = Boolean(rawOpts?.unique);
        const actualUnique = Boolean(ex.unique);
        const expectSparse = Boolean(rawOpts?.sparse);
        const actualSparse = Boolean(ex.sparse);
        const expectPartial = JSON.stringify(rawOpts?.partialFilterExpression || null);
        const actualPartial = JSON.stringify(ex.partialFilterExpression || null);
        if (
          expectUnique !== actualUnique ||
          expectSparse !== actualSparse ||
          expectPartial !== actualPartial
        ) {
          differing.push({
            model: modelName,
            collection: col.collectionName,
            status: 'DIFFERS',
            keys,
            options: rawOpts || {},
            existingName: ex.name,
          });
        }
      }
    }

    for (const [sig, ex] of Array.from(existingBySig.entries())) {
      if (!expectedSigs.has(sig)) {
        extraDropCandidates.push({
          model: modelName,
          collection: col.collectionName,
          status: 'EXTRA_DROP_CANDIDATE',
          keys: ex.key,
          existingName: ex.name,
        });
      }
    }
  }

  return {
    mode: apply ? 'apply' : 'dry-run',
    created,
    missing,
    differing,
    extraDropCandidates,
  };
}
