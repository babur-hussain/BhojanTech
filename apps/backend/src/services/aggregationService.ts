import { Restaurant } from '../models/Restaurant';
import { Branch } from '../models/Branch';
import { Order } from '../models/Order';
import { redis } from '../config/redis';
import { getISTDateISO, getISTDayRange } from '../utils/istDate';

export const computeAndCacheAggregatedStats = async () => {
    try {
        const { start: startOfDay } = getISTDayRange(getISTDateISO());

        // Single-pass reads + 1 grouped aggregation across all restaurants/branches
        const [restaurants, branches, orderAgg] = await Promise.all([
            Restaurant.find().select('_id').lean(),
            Branch.find().select('_id restaurantId name').lean(),
            Order.aggregate([
                { $match: { createdAt: { $gte: startOfDay } } },
                {
                    $group: {
                        _id: { restaurantId: '$restaurantId', branchId: '$branchId' },
                        totalRevenue: { $sum: '$totalAmountINR' },
                        orderCount: { $sum: 1 },
                    },
                },
            ]),
        ]);

        const statsByBranch = new Map<string, { totalRevenue: number; orderCount: number }>();
        for (const row of orderAgg) {
            const key = `${row._id.restaurantId}:${row._id.branchId || 'none'}`;
            statsByBranch.set(key, {
                totalRevenue: row.totalRevenue || 0,
                orderCount: row.orderCount || 0,
            });
        }

        const branchesByRestaurant = new Map<string, Array<{ _id: any; name: string }>>();
        for (const b of branches) {
            const rid = b.restaurantId.toString();
            const list = branchesByRestaurant.get(rid) || [];
            list.push({ _id: b._id, name: b.name });
            branchesByRestaurant.set(rid, list);
        }

        const pipeline = redis.pipeline();
        for (const restaurant of restaurants) {
            const rid = restaurant._id.toString();
            const restBranches = branchesByRestaurant.get(rid) || [];
            const result: Record<string, any> = {
                restaurantId: restaurant._id,
                totalRevenue: 0,
                totalOrders: 0,
                branches: {},
            };

            for (const branch of restBranches) {
                const branchStats = statsByBranch.get(`${rid}:${branch._id.toString()}`) || {
                    totalRevenue: 0,
                    orderCount: 0,
                };
                result.branches[branch._id.toString()] = {
                    name: branch.name,
                    ...branchStats,
                };
                result.totalRevenue += branchStats.totalRevenue;
                result.totalOrders += branchStats.orderCount;
            }

            const cacheKey = `restaurant_${rid}_aggregated_stats`;
            pipeline.set(cacheKey, JSON.stringify(result), 'EX', 300);
        }

        if (restaurants.length > 0 && redis.status === 'ready') {
            await pipeline.exec();
        }

        console.log('Successfully completed multi-branch aggregation cache jobs');
    } catch (err) {
        console.error('Error computing aggregated stats:', err);
    }
};
