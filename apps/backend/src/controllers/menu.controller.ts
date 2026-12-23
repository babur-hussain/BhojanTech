import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { MenuCategory } from '../models/MenuCategory';
import { MenuItem } from '../models/MenuItem';
import { getIO } from '../utils/socket';
import { generatePresignedUrl, uploadToS3 } from '../utils/s3';
import { AuthRequest } from '../middleware/auth.middleware';
import { scheduleMenuSync } from '../services/menuSync.service';
import { redis } from '../config/redis';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';
import { verifyTableSessionToken } from '../utils/security';
import { Table } from '../models/Table';
import { resolveOutletContext } from '../utils/outletContext';

const clearMenuCache = async (restaurantId?: string, branchId?: string | null) => {
  if (!restaurantId) return;
  if (redis.status !== 'ready') return;
  const bId = branchId || 'all';
  const keys = [
    `menu_categories_v3:${restaurantId}:${bId}`,
    `menu_items_v3:${restaurantId}:${bId}`,
    `menu_categories_v2:${restaurantId}:${bId}`,
    `menu_items_v2:${restaurantId}:${bId}`,
    `menu_categories:${restaurantId}:${bId}`,
    `menu_items:${restaurantId}:${bId}`,
    `menu_public:${restaurantId}:${bId}`,
    `menu_public:${restaurantId}:all`,
    `menu_categories_v4:${restaurantId}:all`,
    `menu_items_v4:${restaurantId}:all`,
    `menu_categories_v3:${restaurantId}:all`,
    `menu_items_v3:${restaurantId}:all`,
    `menu_categories_v2:${restaurantId}:all`,
    `menu_items_v2:${restaurantId}:all`,
    `menu_categories:${restaurantId}:all`,
    `menu_items:${restaurantId}:all`,
  ];
  await redis.unlink(...keys).catch(() => {});
  // If it was a global (no-branch) update, wipe remaining branch keys asynchronously via UNLINK
  if (!branchId) {
    void (async () => {
      try {
        const pattern = `menu_*:${restaurantId}:*`;
        const stream = redis.scanStream({ match: pattern, count: 500 });
        for await (const batch of stream) {
          if (Array.isArray(batch) && batch.length > 0) {
            await redis.unlink(...batch);
          }
        }
      } catch { /* non-fatal */ }
    })();
  }
};

export const getUploadUrl = async (req: AuthRequest, res: Response) => {
  try {
    const { fileName, fileType } = req.body;
    if (!fileName || !fileType) {
      return res.status(400).json({ error: 'fileName and fileType are required' });
    }

    const { signedUrl, publicUrl } = await generatePresignedUrl(fileName, fileType);
    return res.json({ signedUrl, publicUrl });
  } catch (error) {
    console.error('Error generating upload URL', error);
    return res.status(500).json({ error: 'Failed to generate upload URL' });
  }
};

/**
 * Server-side image upload — accepts multipart files, uploads them to S3,
 * and returns the public URLs. No CORS config needed on S3.
 */
export const uploadImages = async (req: AuthRequest, res: Response) => {
  try {
    const files = req.files as Express.Multer.File[];
    if (!files || files.length === 0) {
      return res.status(400).json({ error: 'No files provided' });
    }

    const urls: string[] = [];
    for (const file of files) {
      const { publicUrl } = await uploadToS3(file.buffer, file.originalname, file.mimetype);
      urls.push(publicUrl);
    }

    return res.json({ urls });
  } catch (error) {
    console.error('Error uploading images', error);
    return res.status(500).json({ error: 'Failed to upload images' });
  }
};

// CATEGORIES
export const getCategories = async (req: AuthRequest, res: Response) => {
  try {
    const rawBranchId = (req.query.branchId as string) || (req.query._b as string) || (req.headers['x-branch-id'] as string);
    if (rawBranchId && rawBranchId !== 'all' && !mongoose.Types.ObjectId.isValid(rawBranchId)) {
      return res.status(400).json({ error: 'Invalid branch ID' });
    }
    const branchId = req.user!.branchId || (rawBranchId ? rawBranchId : 'all');
    const cacheKey = `menu_categories_v4:${req.user!.restaurantId}:${branchId}`;
    const cached = await redis.get(cacheKey);
    if (cached) return res.json(JSON.parse(cached));

    const query = getBaseQuery(req);
    
    const categories = await MenuCategory.find(query).sort('order').lean();

    await redis.set(cacheKey, JSON.stringify(categories), 'EX', 3600);
    return res.json(categories);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const createCategory = async (req: AuthRequest, res: Response) => {
  try {
    const branchId = getCreateBranchId(req);
    if (!branchId) return res.status(400).json({ error: 'Branch ID is required' });
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ error: 'Category name is required' });
    const category = await MenuCategory.create({
      restaurantId: req.user!.restaurantId,
      branchId,
      name,
      order: req.body.order || 0,
      imageUrl: req.body.imageUrl,
    });
    await clearMenuCache(req.user!.restaurantId, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    return res.status(201).json(category);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateCategory = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid category ID' });
    }
    const query = getBaseQuery(req);
    query._id = id;

    // Whitelist updatable fields — prevent overwriting restaurantId/branchId
    const { name, order, imageUrl, isAvailable } = req.body;
    const updateData: any = {};
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Category name must be a non-empty string' });
      }
      updateData.name = name.trim();
    }
    if (order !== undefined) updateData.order = order;
    if (imageUrl !== undefined) updateData.imageUrl = imageUrl;
    if (isAvailable !== undefined) updateData.isAvailable = Boolean(isAvailable);

    const category = await MenuCategory.findOneAndUpdate(
      query,
      { $set: updateData },
      { new: true }
    );

    if (!category) return res.status(404).json({ error: 'Not found' });
    
    // Clear cache
    await clearMenuCache(req.user!.restaurantId, category.branchId?.toString());

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${req.user!.branchId}`).emit('menu_update', {
      type: 'CATEGORY_UPDATED',
      category,
    });

    return res.json(category);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const deleteCategory = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid category ID' });
    }
    const query = getBaseQuery(req);
    query._id = id;

    const category = await MenuCategory.findOneAndDelete(query);
    if (!category) return res.status(404).json({ error: 'Not found' });

    // Also delete associated items? Optional, but typical. For now, just clear cache.
    // Wait, let's keep items and maybe just disable them or leave them un-categorized?
    // Often it's better to just delete the category.

    await clearMenuCache(req.user!.restaurantId, category.branchId?.toString());

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${req.user!.branchId}`).emit('menu_update', {
      type: 'CATEGORY_DELETED',
      categoryId: id,
    });

    return res.json({ message: 'Category deleted successfully' });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateCategoryAvailability = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid category ID' });
    }
    const { isAvailable } = req.body;

    const query = getBaseQuery(req);
    query._id = id;
    const category = await MenuCategory.findOneAndUpdate(
      query,
      { isAvailable },
      { new: true }
    );

    if (!category) return res.status(404).json({ error: 'Not found' });
    await clearMenuCache(req.user!.restaurantId, category.branchId?.toString());

    // Emit live update to waiters
    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${req.user!.branchId}`).emit('menu_update', {
      type: 'CATEGORY_AVAILABILITY',
      categoryId: id,
      isAvailable,
    });

    return res.json(category);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ITEMS
export const getMenuItems = async (req: AuthRequest, res: Response) => {
  try {
    const rawBranchId = (req.query.branchId as string) || (req.query._b as string) || (req.headers['x-branch-id'] as string);
    if (rawBranchId && rawBranchId !== 'all' && !mongoose.Types.ObjectId.isValid(rawBranchId)) {
      return res.status(400).json({ error: 'Invalid branch ID' });
    }
    const branchId = req.user!.branchId || (rawBranchId ? rawBranchId : 'all');
    const cacheKey = `menu_items_v4:${req.user!.restaurantId}:${branchId}`;
    const cached = await redis.get(cacheKey);
    if (cached) return res.json(JSON.parse(cached));

    const query = getBaseQuery(req);
    
    const items = await MenuItem.find(query).lean();

    await redis.set(cacheKey, JSON.stringify(items), 'EX', 3600);
    return res.json(items);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

function areVariantsValid(variants: unknown): boolean {
  if (!Array.isArray(variants) || variants.length === 0) return false;
  return variants.every((v: any) => {
    const rawPrice = v?.priceINR ?? v?.price;
    if (rawPrice === undefined || rawPrice === null) return false;
    const price = Number(rawPrice);
    if (!Number.isFinite(price) || price < 0) return false;
    if (v?.specialPriceINR !== undefined && v?.specialPriceINR !== null) {
      const sp = Number(v.specialPriceINR);
      if (!Number.isFinite(sp) || sp < 0) return false;
    }
    return true;
  });
}

export const createMenuItem = async (req: AuthRequest, res: Response) => {
  try {
    const branchId = getCreateBranchId(req);
    if (!branchId) return res.status(400).json({ error: 'Branch ID is required' });
    const { categoryId, name, hindiName, description, variants, isVeg, gstSlab, imageUrl, imageUrls, isAvailable, allergenTags, dietaryTags, preparationTime, packingCharges, barcode, shortCode, costPriceINR, calories, order: itemOrder } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Item name is required' });
    }
    if (!categoryId || !mongoose.Types.ObjectId.isValid(String(categoryId))) {
      return res.status(400).json({ error: 'Valid categoryId is required' });
    }
    const catOwned = await MenuCategory.exists({ _id: categoryId, restaurantId: req.user!.restaurantId });
    if (!catOwned) {
      return res.status(404).json({ error: 'Category not found for this restaurant' });
    }
    if (variants !== undefined && !areVariantsValid(variants)) {
      return res.status(400).json({ error: 'All variants must have non-negative prices' });
    }
    if (gstSlab != null && (!Number.isFinite(Number(gstSlab)) || Number(gstSlab) < 0 || Number(gstSlab) > 100)) {
      return res.status(400).json({ error: 'gstSlab must be between 0 and 100' });
    }
    if (packingCharges != null && (!Number.isFinite(Number(packingCharges)) || Number(packingCharges) < 0)) {
      return res.status(400).json({ error: 'packingCharges must be non-negative' });
    }
    if (costPriceINR != null && (!Number.isFinite(Number(costPriceINR)) || Number(costPriceINR) < 0)) {
      return res.status(400).json({ error: 'costPriceINR must be non-negative' });
    }
    const item = await MenuItem.create({
      categoryId, name: name.trim(), hindiName, description, variants, isVeg, gstSlab, imageUrl, imageUrls, isAvailable, allergenTags, dietaryTags, preparationTime, packingCharges, barcode, shortCode, costPriceINR, calories, order: itemOrder,
      restaurantId: req.user!.restaurantId,
      branchId,
    });

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${req.user!.branchId}`).emit('menu_update', {
      type: 'ITEM_ADDED',
      item,
    });
    await clearMenuCache(req.user!.restaurantId, item.branchId?.toString());

    return res.status(201).json(item);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateMenuItem = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid menu item ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const { categoryId, name, hindiName, description, variants, isVeg, gstSlab, imageUrl, imageUrls, isAvailable, allergenTags, dietaryTags, preparationTime, packingCharges, barcode, shortCode, costPriceINR, calories, order: itemOrder } = req.body;
    const updateData: any = {};
    if (categoryId !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(String(categoryId))) {
        return res.status(400).json({ error: 'Invalid categoryId' });
      }
      const catOwned = await MenuCategory.exists({ _id: categoryId, restaurantId: req.user!.restaurantId });
      if (!catOwned) {
        return res.status(404).json({ error: 'Category not found for this restaurant' });
      }
      updateData.categoryId = categoryId;
    }
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Item name must be non-empty' });
      }
      updateData.name = name.trim();
    }
    if (hindiName !== undefined) updateData.hindiName = hindiName;
    if (description !== undefined) updateData.description = description;
    if (variants !== undefined) {
      if (!areVariantsValid(variants)) {
        return res.status(400).json({ error: 'All variants must have non-negative prices' });
      }
      updateData.variants = variants;
    }
    if (isVeg !== undefined) updateData.isVeg = isVeg;
    if (gstSlab !== undefined) {
      if (!Number.isFinite(Number(gstSlab)) || Number(gstSlab) < 0 || Number(gstSlab) > 100) {
        return res.status(400).json({ error: 'gstSlab must be between 0 and 100' });
      }
      updateData.gstSlab = Number(gstSlab);
    }
    if (imageUrl !== undefined) updateData.imageUrl = imageUrl;
    if (imageUrls !== undefined) updateData.imageUrls = imageUrls;
    if (isAvailable !== undefined) updateData.isAvailable = isAvailable;
    if (allergenTags !== undefined) updateData.allergenTags = allergenTags;
    if (dietaryTags !== undefined) updateData.dietaryTags = dietaryTags;
    if (preparationTime !== undefined) updateData.preparationTime = preparationTime;
    if (packingCharges !== undefined) {
      if (!Number.isFinite(Number(packingCharges)) || Number(packingCharges) < 0) {
        return res.status(400).json({ error: 'packingCharges must be non-negative' });
      }
      updateData.packingCharges = Number(packingCharges);
    }
    if (barcode !== undefined) updateData.barcode = barcode;
    if (shortCode !== undefined) updateData.shortCode = shortCode;
    if (costPriceINR !== undefined) {
      if (costPriceINR !== null && (!Number.isFinite(Number(costPriceINR)) || Number(costPriceINR) < 0)) {
        return res.status(400).json({ error: 'costPriceINR must be non-negative' });
      }
      updateData.costPriceINR = costPriceINR;
    }
    if (calories !== undefined) updateData.calories = calories;
    if (itemOrder !== undefined) updateData.order = itemOrder;

    const item = await MenuItem.findOneAndUpdate(
      query,
      updateData,
      { new: true }
    );

    if (!item) return res.status(404).json({ error: 'Not found' });

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${req.user!.branchId}`).emit('menu_update', {
      type: 'ITEM_UPDATED',
      item,
    });

    // Enqueue third-party aggregator sync
    scheduleMenuSync(item._id.toString());
    await clearMenuCache(req.user!.restaurantId, item.branchId?.toString());

    return res.json(item);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const deleteMenuItem = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid menu item ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const item = await MenuItem.findOneAndDelete(query);
    if (!item) return res.status(404).json({ error: 'Not found' });

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${req.user!.branchId}`).emit('menu_update', {
      type: 'ITEM_DELETED',
      itemId: item._id,
    });

    await clearMenuCache(req.user!.restaurantId, item.branchId?.toString());
    return res.json({ message: 'Item deleted successfully' });
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateItemAvailability = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid menu item ID' });
    }
    const { isAvailable } = req.body;

    const query = getBaseQuery(req);
    query._id = id;
    const item = await MenuItem.findOneAndUpdate(
      query,
      { isAvailable },
      { new: true }
    );

    if (!item) return res.status(404).json({ error: 'Not found' });

    getIO()?.to(`restaurant_${req.user!.restaurantId}_branch_${req.user!.branchId}`).emit('menu_update', {
      type: 'ITEM_AVAILABILITY',
      itemId: id,
      isAvailable,
    });

    // Enqueue third-party aggregator sync
    scheduleMenuSync(item._id.toString());
    await clearMenuCache(req.user!.restaurantId, item.branchId?.toString());

    return res.json(item);
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const getPublicMenu = async (req: Request, res: Response) => {
  try {
    const { restaurantId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
      return res.status(400).json({ error: 'Invalid restaurant ID' });
    }
    let branchId = typeof req.query.branchId === 'string' ? req.query.branchId : 'all';
    if (branchId !== 'all' && !mongoose.Types.ObjectId.isValid(branchId)) {
      return res.status(400).json({ error: 'Invalid branch ID' });
    }

    // If a customer is in a table QR session, strictly lock menu access to their verified table's restaurant & branch
    const rawTableHeader = req.headers['x-table-token'];
    const rawTableToken =
      typeof rawTableHeader === 'string'
        ? rawTableHeader
        : Array.isArray(rawTableHeader)
          ? rawTableHeader[0]
          : undefined;
    if (rawTableToken) {
      const decodedTable = verifyTableSessionToken(rawTableToken);
      if (!decodedTable) {
        return res.status(403).json({
          error: 'Table session expired or invalid. Please re-scan the table QR code.',
          code: 'TABLE_SESSION_REQUIRED',
        });
      }
      if (String(decodedTable.restaurantId) !== String(restaurantId)) {
        return res.status(403).json({
          error: 'Cannot view menu of another restaurant from this table session.',
          code: 'TABLE_MENU_MISMATCH',
        });
      }
      const tableDoc = await Table.findOne({
        _id: decodedTable.tableId,
        restaurantId: decodedTable.restaurantId,
      })
        .select('branchId qrVersion')
        .lean();
      if (!tableDoc || (tableDoc.qrVersion ?? 1) !== decodedTable.qrVersion) {
        return res.status(403).json({
          error: 'Table QR has been rotated or removed. Please re-scan your table QR.',
          code: 'TABLE_SESSION_REQUIRED',
        });
      }
      if (tableDoc.branchId) {
        const lockedBranch = String(tableDoc.branchId);
        if (branchId !== 'all' && branchId !== lockedBranch) {
          return res.status(403).json({
            error: 'Cannot switch branch menu from a table session.',
            code: 'TABLE_BRANCH_MISMATCH',
          });
        }
        branchId = lockedBranch;
      }
    }
    
    // We could use cache here as well, but for simplicity we fetch direct, or reuse the cache
    const cacheKey = `menu_public:${restaurantId}:${branchId}`;
    const cached = await redis.get(cacheKey);
    if (cached) return res.json(JSON.parse(cached));

    const queryParams: any = { restaurantId, isAvailable: true };
    if (branchId !== 'all') {
      queryParams.branchId = branchId;
    }

    const categories = await MenuCategory.find(queryParams).sort('order').lean();
    const items = await MenuItem.find(queryParams).lean();
    
    const Restaurant = mongoose.model('Restaurant');
    const [restaurant, outletContext] = await Promise.all([
      Restaurant.findById(restaurantId).lean(),
      resolveOutletContext(restaurantId, branchId !== 'all' ? branchId : null),
    ]);

    const result = {
      restaurant,
      outletContext: {
        currencyCode: outletContext.currencyCode,
        currencySymbol: outletContext.currencySymbol,
        locale: outletContext.locale,
        timezone: outletContext.timezone,
        countryCode: outletContext.countryCode,
        decimals: outletContext.decimals,
        taxConfig: outletContext.taxConfig,
      },
      categories,
      items
    };

    await redis.set(cacheKey, JSON.stringify(result), 'EX', 3600);
    return res.json(result);
  } catch (error) {
    console.error('getPublicMenu error:', error);
    return res.status(500).json({ error: 'Server error' });
  }
};

/**
 * One-time migration: Convert all direct S3 URLs to proxy URLs (/api/media/...).
 * This fixes existing images that are inaccessible because the S3 bucket is private.
 */
export const migrateImageUrls = async (req: AuthRequest, res: Response) => {
  try {
    const { extractS3Key } = require('../utils/s3');
    const restaurantId = req.user!.restaurantId;
    if (!restaurantId) return res.status(400).json({ error: 'Restaurant context required' });

    // Pattern to match direct S3 URLs for the bhojan-tech bucket
    const s3UrlPattern = /https?:\/\/[^/]*\.s3[^/]*\.amazonaws\.com\//;

    let migratedItems = 0;
    let migratedCategories = 0;

    // Migrate MenuItem imageUrl and imageUrls (strictly scoped to caller's restaurant)
    const items = await MenuItem.find({
      restaurantId,
      $or: [
        { imageUrl: { $regex: s3UrlPattern } },
        { imageUrls: { $elemMatch: { $regex: s3UrlPattern } } },
        { thumbnailUrl: { $regex: s3UrlPattern } },
      ]
    });

    for (const item of items) {
      let changed = false;

      if (item.imageUrl && s3UrlPattern.test(item.imageUrl)) {
        const key = extractS3Key(item.imageUrl);
        if (key) {
          item.imageUrl = `/api/media/${key}`;
          changed = true;
        }
      }

      if (item.imageUrls && item.imageUrls.length > 0) {
        item.imageUrls = item.imageUrls.map((url: string) => {
          if (s3UrlPattern.test(url)) {
            const key = extractS3Key(url);
            if (key) {
              changed = true;
              return `/api/media/${key}`;
            }
          }
          return url;
        });
      }

      if (item.thumbnailUrl && s3UrlPattern.test(item.thumbnailUrl)) {
        const key = extractS3Key(item.thumbnailUrl);
        if (key) {
          item.thumbnailUrl = `/api/media/${key}`;
          changed = true;
        }
      }

      if (changed) {
        await item.save();
        migratedItems++;
      }
    }

    // Migrate MenuCategory imageUrl (strictly scoped to caller's restaurant)
    const categories = await MenuCategory.find({
      restaurantId,
      imageUrl: { $regex: s3UrlPattern }
    });

    for (const cat of categories) {
      if (cat.imageUrl && s3UrlPattern.test(cat.imageUrl)) {
        const key = extractS3Key(cat.imageUrl);
        if (key) {
          cat.imageUrl = `/api/media/${key}`;
          await cat.save();
          migratedCategories++;
        }
      }
    }

    // Clear menu caches only for this restaurant
    await clearMenuCache(restaurantId.toString());

    return res.json({
      success: true,
      migratedItems,
      migratedCategories,
      message: `Migrated ${migratedItems} items and ${migratedCategories} categories to proxy URLs.`
    });
  } catch (error) {
    console.error('migrateImageUrls error:', error);
    return res.status(500).json({ error: 'Migration failed' });
  }
};

export const shareMenu = async (req: AuthRequest, res: Response) => {
  try {
    const { targetBranchIds, categoryIds, itemIds, overwrite } = req.body;
    const restaurantId = req.user!.restaurantId;

    if (!targetBranchIds || !Array.isArray(targetBranchIds) || targetBranchIds.length === 0) {
      return res.status(400).json({ error: 'Target branches required' });
    }
    const uniqueBranchIds = Array.from(new Set(targetBranchIds.map(String)));
    if (uniqueBranchIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
      return res.status(400).json({ error: 'Invalid target branch ID' });
    }
    const safeCategoryIds = Array.isArray(categoryIds)
      ? categoryIds.filter((id) => mongoose.Types.ObjectId.isValid(String(id)))
      : [];
    const safeItemIds = Array.isArray(itemIds)
      ? itemIds.filter((id) => mongoose.Types.ObjectId.isValid(String(id)))
      : [];

    const { Branch } = require('../models/Branch');

    // Verify all targetBranchIds belong to this restaurant
    const validBranches = await Branch.find({
      _id: { $in: uniqueBranchIds },
      restaurantId,
    }).select('_id').lean();
    if (validBranches.length !== uniqueBranchIds.length) {
      return res.status(403).json({ error: 'Forbidden: One or more target branches do not belong to your restaurant' });
    }

    // 1. Fetch source categories and items
    const sourceCategories = safeCategoryIds.length > 0
      ? await MenuCategory.find({ _id: { $in: safeCategoryIds }, restaurantId }).lean()
      : [];
    const sourceItems = safeItemIds.length > 0
      ? await MenuItem.find({ _id: { $in: safeItemIds }, restaurantId }).lean()
      : [];

    for (const branchId of uniqueBranchIds) {
      // Create a map to link old category IDs to new category IDs for this branch
      const categoryMap = new Map<string, any>();

      // 2. Process Categories
      for (const cat of sourceCategories) {
        let existingCat = await MenuCategory.findOne({ name: cat.name, restaurantId, branchId });
        
        if (existingCat) {
          categoryMap.set(cat._id.toString(), existingCat._id);
        } else {
          const newCat = new MenuCategory({
            ...cat,
            _id: undefined,
            createdAt: undefined,
            updatedAt: undefined,
            branchId
          });
          await newCat.save();
          categoryMap.set(cat._id.toString(), newCat._id);
        }
      }

      // 3. Process Items
      for (const item of sourceItems) {
        const targetCategoryId = categoryMap.get(item.categoryId.toString());
        if (!targetCategoryId) continue;

        let existingItem = await MenuItem.findOne({ name: item.name, restaurantId, branchId });

        const itemData = { ...item };
        delete (itemData as any)._id;
        delete (itemData as any).createdAt;
        delete (itemData as any).updatedAt;
        delete (itemData as any).__v;

        if (existingItem) {
          if (overwrite) {
            await MenuItem.updateOne({ _id: existingItem._id }, {
              $set: {
                ...itemData,
                categoryId: targetCategoryId,
                branchId
              }
            });
          }
        } else {
          const newItem = new MenuItem({
            ...itemData,
            categoryId: targetCategoryId,
            branchId
          });
          await newItem.save();
        }
      }

      // Clear cache for target branch
      await clearMenuCache(restaurantId?.toString(), branchId);
      getIO()?.to(`restaurant_${restaurantId}_branch_${branchId}`).emit('menu_update', { timestamp: new Date().toISOString() });
    }

    res.json({ success: true, message: 'Menu shared successfully' });
  } catch (error) {
    console.error('Share Menu Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

