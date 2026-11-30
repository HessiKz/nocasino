import { db } from 'sdk';
import { eq, lt } from 'sdk/db';
import { processedUpdates } from 'schema';

export async function claimUpdate(updateId, nowSec = Math.floor(Date.now() / 1000)) {
  const rows = await db
    .insert(processedUpdates)
    .values({ updateId, seenAt: nowSec })
    .onConflictDoNothing({ target: processedUpdates.updateId })
    .returning()
    .run();
  return rows.length > 0;
}

export async function releaseUpdate(updateId) {
  await db.delete(processedUpdates).where(eq(processedUpdates.updateId, updateId)).run();
}

export async function withUpdateClaim(ctx, work, opts = {}) {
  const updateId = ctx?.update?.update_id;
  if (updateId == null) {
    return await work(() => {});
  }
  const claimed = await claimUpdate(updateId, opts.nowSec);
  if (!claimed) return undefined;

  let committed = false;
  const markCommitted = () => {
    committed = true;
  };
  try {
    return await work(markCommitted);
  } catch (err) {
    if (!committed) {
      try {
        await releaseUpdate(updateId);
      } catch {
        // Ignore cleanup failure so original error is preserved
      }
    }
    throw err;
  }
}

export async function pruneProcessed(olderThanSec = 86400, nowSec = Math.floor(Date.now() / 1000)) {
  const cutoff = nowSec - olderThanSec;
  await db.delete(processedUpdates).where(lt(processedUpdates.seenAt, cutoff)).run();
}
