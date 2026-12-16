/**
 * Migration script: Reconstructs FIFO LoyaltyLot documents from historical LoyaltyTransactions.
 *
 * Usage:
 *   npx ts-node scripts/migrate-loyalty-lots.ts --dry-run
 *   npx ts-node scripts/migrate-loyalty-lots.ts --apply [--restaurant=<restaurantId>]
 *
 * Safety:
 *   - Default mode is --dry-run (no database writes).
 *   - Never modifies Customer.loyaltyPoints.
 *   - Idempotent: skips customers that already have LoyaltyLot records matching their balance.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { Customer } from '../src/models/Customer';
import { LoyaltyLot } from '../src/models/LoyaltyLot';
import { LoyaltyTransaction } from '../src/models/LoyaltyTransaction';
import { getOrInitSettings } from '../src/services/loyaltyEngine';
import { computeExpiryDate, sortLotsFIFO } from '../src/services/loyaltyEngine/lots';

export interface MigrationReport {
    dryRun: boolean;
    customersScanned: number;
    customersSkippedAlreadyMigrated: number;
    lotsCreated: number;
    legacyFallbackLotsCreated: number;
    discrepancies: {
        customerId: string;
        restaurantId: string;
        storedBalance: number;
        reconstructedSum: number;
        legacyDelta: number;
    }[];
}

export async function runLoyaltyLotsMigration(options: {
    apply: boolean;
    restaurantId?: string;
}): Promise<MigrationReport> {
    const { apply, restaurantId } = options;
    const report: MigrationReport = {
        dryRun: !apply,
        customersScanned: 0,
        customersSkippedAlreadyMigrated: 0,
        lotsCreated: 0,
        legacyFallbackLotsCreated: 0,
        discrepancies: [],
    };

    const filter: Record<string, any> = {};
    if (restaurantId) {
        if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
            throw new Error(`Invalid restaurantId: ${restaurantId}`);
        }
        filter.restaurantId = new mongoose.Types.ObjectId(restaurantId);
    }

    const cursor = Customer.find(filter).cursor({ batchSize: 200 });

    for await (const customer of cursor) {
        report.customersScanned += 1;
        const rid = customer.restaurantId.toString();

        const existingLots = await LoyaltyLot.find({
            customerId: customer._id,
            restaurantId: customer.restaurantId,
        }).lean();

        if (existingLots.length > 0) {
            report.customersSkippedAlreadyMigrated += 1;
            continue;
        }

        const settings = await getOrInitSettings(rid);
        const txs = await LoyaltyTransaction.find({
            customerId: customer._id,
            restaurantId: customer.restaurantId,
        })
            .sort({ createdAt: 1 })
            .lean();

        const creditTxs = txs.filter(
            (t) =>
                (t.type === 'EARNED' || t.type === 'BONUS' || t.type === 'APOLOGY_BONUS' || t.type === 'REVERSAL') &&
                t.points > 0
        );
        const totalDebits = txs
            .filter((t) => t.points < 0)
            .reduce((sum, t) => sum + Math.abs(t.points), 0);

        const simulatedLots = creditTxs.map((t: any) => ({
            sourceTxId: t._id,
            orderId: t.orderId,
            source:
                t.type === 'APOLOGY_BONUS'
                    ? ('APOLOGY' as const)
                    : t.type === 'BONUS'
                      ? ('BONUS' as const)
                      : t.type === 'REVERSAL'
                        ? ('RESTORED' as const)
                        : ('EARN' as const),
            pointsOriginal: t.points,
            pointsRemaining: t.points,
            earnedAt: new Date(t.createdAt || Date.now()),
            expiresAt:
                t.expiresAt !== undefined
                    ? (t.expiresAt ? new Date(t.expiresAt) : null)
                    : computeExpiryDate(settings.expiryMonths, new Date(t.createdAt || Date.now())),
        }));

        // FIFO simulation of historical debits across simulated lots
        const ordered = sortLotsFIFO(simulatedLots);
        let remDebit = totalDebits;
        for (const lot of ordered) {
            if (remDebit <= 0) break;
            const take = Math.min(lot.pointsRemaining, remDebit);
            lot.pointsRemaining -= take;
            remDebit -= take;
        }

        const docsToInsert = ordered
            .filter((l) => l.pointsRemaining > 0)
            .map((l) => ({
                customerId: customer._id,
                restaurantId: customer.restaurantId,
                sourceTxId: l.sourceTxId,
                ...(l.orderId ? { orderId: l.orderId } : {}),
                source: l.source,
                pointsOriginal: l.pointsOriginal,
                pointsRemaining: l.pointsRemaining,
                earnedAt: l.earnedAt,
                expiresAt: l.expiresAt,
                status: 'ACTIVE' as const,
            }));

        const reconstructedSum = docsToInsert.reduce((s, d) => s + d.pointsRemaining, 0);
        const storedBalance = customer.loyaltyPoints || 0;
        const delta = storedBalance - reconstructedSum;

        if (delta !== 0) {
            report.discrepancies.push({
                customerId: customer._id.toString(),
                restaurantId: rid,
                storedBalance,
                reconstructedSum,
                legacyDelta: delta,
            });
        }

        if (delta > 0) {
            docsToInsert.push({
                customerId: customer._id,
                restaurantId: customer.restaurantId,
                sourceTxId: new mongoose.Types.ObjectId(),
                source: 'LEGACY' as any,
                pointsOriginal: delta,
                pointsRemaining: delta,
                earnedAt: new Date(),
                expiresAt: computeExpiryDate(settings.expiryMonths, new Date()),
                status: 'ACTIVE' as const,
            });
            report.legacyFallbackLotsCreated += 1;
        }

        report.lotsCreated += docsToInsert.length;

        if (apply && docsToInsert.length > 0) {
            await LoyaltyLot.insertMany(docsToInsert);
        }
    }

    return report;
}

async function main() {
    const args = process.argv.slice(2);
    const apply = args.includes('--apply');
    const restaurantArg = args.find((a) => a.startsWith('--restaurant='));
    const restaurantId = restaurantArg ? restaurantArg.split('=')[1] : undefined;

    const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) {
        console.error('MONGO_URI / MONGODB_URI is required');
        process.exit(1);
    }

    await mongoose.connect(uri);
    try {
        const report = await runLoyaltyLotsMigration({ apply, restaurantId });
        console.log('=== Loyalty Lots Migration Report ===');
        console.log(JSON.stringify(report, null, 2));
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('Migration failed:', err);
        process.exit(1);
    });
}
