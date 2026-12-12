import 'dotenv/config';
import mongoose from 'mongoose';
import crypto from 'crypto';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { fieldEncryption } = require('mongoose-field-encryption');

const LEGACY_DEFAULT_SECRET = Buffer.from(
  'Y2hhbmdlLW1lLXRvLWEtMzItY2hhci1zZWNyZXQhIQ==',
  'base64'
).toString('utf8');

function computeHash(phone: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(String(phone || '').trim()).digest('hex');
}

function extractLast4(phone: string): string {
  return String(phone || '').replace(/\D/g, '').slice(-4);
}

function makeCodecModel(
  name: string,
  fieldDefs: Record<string, any>,
  secret: string,
  collection: string
) {
  const schema = new mongoose.Schema(fieldDefs, { strict: false });
  schema.plugin(fieldEncryption, {
    fields: Object.keys(fieldDefs),
    secret,
    saltGenerator: (s: string) => s.substring(0, 16),
  });
  return mongoose.models[name] || mongoose.model(name, schema, collection);
}

function tryDecryptField(
  Model: mongoose.Model<any>,
  rawDoc: Record<string, any>,
  field: string
): { ok: boolean; value?: any } {
  try {
    const encMarker = `__enc_${field}`;
    const encDataKey = `__enc_${field}_d`;
    if (!rawDoc[encMarker]) {
      return { ok: true, value: rawDoc[field] };
    }
    const inst = new Model({
      [field]: rawDoc[field],
      [encMarker]: true,
      ...(rawDoc[encDataKey] ? { [encDataKey]: rawDoc[encDataKey] } : {}),
    });
    if (typeof (inst as any).decryptFieldsSync === 'function') {
      (inst as any).decryptFieldsSync();
    }
    const val = (inst as any)[field];
    if (val === undefined || val === null) return { ok: false };
    if (typeof val === 'string' && val.includes(':') && /^[0-9a-f]{32}:[0-9a-f]+$/i.test(val)) {
      return { ok: false };
    }
    return { ok: true, value: val };
  } catch {
    return { ok: false };
  }
}

function buildEncryptedSetAndUnset(
  Model: mongoose.Model<any>,
  field: string,
  plainValue: any
): { set: Record<string, any>; unset: Record<string, any> } {
  const encMarker = `__enc_${field}`;
  const encDataKey = `__enc_${field}_d`;
  const inst = new Model({ [field]: plainValue });
  if (typeof (inst as any).encryptFieldsSync === 'function') {
    (inst as any).encryptFieldsSync();
  }
  const set: Record<string, any> = { [encMarker]: true };
  const unset: Record<string, any> = {};
  if ((inst as any)[encDataKey]) {
    set[encDataKey] = (inst as any)[encDataKey];
    unset[field] = '';
  } else {
    set[field] = (inst as any)[field];
    unset[encDataKey] = '';
  }
  return { set, unset };
}

export async function run() {
  const uri = process.env.MONGODB_URI;
  const targetSecret = process.env.FIELD_ENCRYPTION_SECRET;
  const dryRun = process.argv.includes('--dry-run');

  if (!uri) throw new Error('MONGODB_URI must be set');
  if (!targetSecret || targetSecret.length < 32) {
    throw new Error('FIELD_ENCRYPTION_SECRET must be set (min 32 chars)');
  }

  await mongoose.connect(uri);
  const db = mongoose.connection.db!;

  const CCur = makeCodecModel('MigCustCur', { phone: String }, targetSecret, 'customers');
  const CLeg = makeCodecModel('MigCustLeg', { phone: String }, LEGACY_DEFAULT_SECRET, 'customers');

  const SCur = makeCodecModel('MigStaffCur', { salaryAmount: Number, phone: String }, targetSecret, 'staffmembers');
  const SLeg = makeCodecModel('MigStaffLeg', { salaryAmount: Number, phone: String }, LEGACY_DEFAULT_SECRET, 'staffmembers');

  const TCur = makeCodecModel('MigTdsCur', { panNumber: String }, targetSecret, 'tdslogs');
  const TLeg = makeCodecModel('MigTdsLeg', { panNumber: String }, LEGACY_DEFAULT_SECRET, 'tdslogs');

  let custMigrated = 0;
  let custBackfilled = 0;
  let custFailed = 0;
  let duplicateConflicts = 0;
  const seenCustomerPhones = new Set<string>();

  const customers = await db.collection('customers').find({}).toArray();
  for (const raw of customers) {
    const isEncrypted = Boolean(raw.__enc_phone);
    let plainPhone: string | undefined;
    let needsReencrypt = false;

    if (!isEncrypted) {
      plainPhone = String(raw.phone || '');
      needsReencrypt = plainPhone.length > 0;
    } else {
      const curRes = tryDecryptField(CCur, raw, 'phone');
      if (curRes.ok) {
        plainPhone = String(curRes.value);
      } else {
        const legRes = tryDecryptField(CLeg, raw, 'phone');
        if (legRes.ok) {
          plainPhone = String(legRes.value);
          needsReencrypt = true;
        }
      }
    }

    if (!plainPhone) {
      custFailed++;
      continue;
    }

    const uniqKey = `${String(raw.restaurantId)}::${plainPhone.trim()}`;
    if (seenCustomerPhones.has(uniqKey)) {
      duplicateConflicts++;
      continue;
    }
    seenCustomerPhones.add(uniqKey);

    const expectedHash = computeHash(plainPhone, targetSecret);
    const expectedLast4 = extractLast4(plainPhone);
    const needsHash = raw.phoneHash !== expectedHash || raw.phoneLast4 !== expectedLast4;

    if (needsReencrypt || needsHash) {
      const update: Record<string, any> = {
        phoneHash: expectedHash,
        phoneLast4: expectedLast4,
      };
      if (needsReencrypt) {
        const enc = buildEncryptedSetAndUnset(CCur, 'phone', plainPhone);
        Object.assign(update, enc.set);
        custMigrated++;
      } else {
        custBackfilled++;
      }
      if (!dryRun) {
        await db.collection('customers').updateOne({ _id: raw._id }, { $set: update });
      }
    }
  }

  let staffMigrated = 0;
  let staffFailed = 0;
  const staffRows = await db.collection('staffmembers').find({}).toArray();
  for (const raw of staffRows) {
    const setOps: Record<string, any> = {};
    const unsetOps: Record<string, any> = {};
    for (const field of ['salaryAmount', 'phone']) {
      const encMarker = `__enc_${field}`;
      const encDataKey = `__enc_${field}_d`;
      const hasAnyValue =
        (raw[field] !== undefined && raw[field] !== null && raw[field] !== '') ||
        Boolean(raw[encDataKey]);
      if (!hasAnyValue) continue;

      if (!raw[encMarker]) {
        const enc = buildEncryptedSetAndUnset(SCur, field, raw[field]);
        Object.assign(setOps, enc.set);
        Object.assign(unsetOps, enc.unset);
      } else {
        const curRes = tryDecryptField(SCur, raw, field);
        if (!curRes.ok) {
          const legRes = tryDecryptField(SLeg, raw, field);
          if (legRes.ok) {
            const enc = buildEncryptedSetAndUnset(SCur, field, legRes.value);
            Object.assign(setOps, enc.set);
            Object.assign(unsetOps, enc.unset);
          } else {
            staffFailed++;
          }
        }
      }
    }
    if (Object.keys(setOps).length > 0) {
      staffMigrated++;
      if (!dryRun) {
        const mongoUpdate: Record<string, any> = { $set: setOps };
        if (Object.keys(unsetOps).length > 0) mongoUpdate.$unset = unsetOps;
        await db.collection('staffmembers').updateOne({ _id: raw._id }, mongoUpdate);
      }
    }
  }

  let tdsMigrated = 0;
  let tdsFailed = 0;
  const tdsRows = await db.collection('tdslogs').find({}).toArray();
  for (const raw of tdsRows) {
    if (!raw.panNumber) continue;
    let plainPan: string | undefined;
    let needsReencrypt = false;
    if (!raw.__enc_panNumber) {
      plainPan = String(raw.panNumber);
      needsReencrypt = true;
    } else {
      const curRes = tryDecryptField(TCur, raw, 'panNumber');
      if (!curRes.ok) {
        const legRes = tryDecryptField(TLeg, raw, 'panNumber');
        if (legRes.ok) {
          plainPan = String(legRes.value);
          needsReencrypt = true;
        } else {
          tdsFailed++;
        }
      }
    }
    if (needsReencrypt && plainPan) {
      tdsMigrated++;
      if (!dryRun) {
        const enc = buildEncryptedSetAndUnset(TCur, 'panNumber', plainPan);
        await db.collection('tdslogs').updateOne({ _id: raw._id }, { $set: enc.set });
      }
    }
  }

  console.log(
    JSON.stringify({
      dryRun,
      customersTotal: customers.length,
      custMigrated,
      custBackfilled,
      custFailed,
      duplicateConflicts,
      staffTotal: staffRows.length,
      staffMigrated,
      staffFailed,
      tdsTotal: tdsRows.length,
      tdsMigrated,
      tdsFailed,
    })
  );

  await mongoose.disconnect();
}

if (require.main === module) {
  run().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
