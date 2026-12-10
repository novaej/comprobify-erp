# Stock drift

## What you see

The worker's log, after the nightly `inventory.verify` at 02:45 (Quito):

- `inventory.verified`: "Checked N stock levels, M with drift".
- For each drift, an `inventory.drift` error with the company (`tenantId`), the product and warehouse ids, and the level's quantity, reserved and value against the ledger's sums.

The error also reaches Sentry.

## What's happening

Every stock change is a movement in the ledger (`stock_movements`), written by `applyMovement` together with the product's level (`stock_levels`), which holds the running totals (ADR-018). The ledger is the truth; the level is its sum, kept so screens don't add up the ledger every time. The nightly check compares them. A difference means some write changed a level without its movement: a bug, never a normal case.

The screens read the level, so a company with drift sees a wrong quantity or value for that product until it's fixed.

## What to do

1. **Write down each drift line**: company, product, warehouse, and both sets of numbers.
2. **Don't fix it with an adjustment in the app.** An adjustment adds a movement, so the ledger would stop being true too.
3. **Find the cause first.** Look at the product's movements around the last time the check passed (the previous night's `inventory.verified` with 0 drift), and at Sentry for errors in that window. Open an issue with what you found.
4. **Bring the level back to its ledger**, once the issue is open and only for the listed product and warehouse. Connect to the database as in [Reaching things](README.md#reaching-things), then:

   ```sql
   BEGIN;
   SELECT set_config('app.rls_system', 'on', true);
   -- See it first: the level, and the ledger's sums.
   SELECT l.on_hand, l.reserved, l.value, m.quantity, m.reserved, m.value
   FROM stock_levels l
   JOIN (SELECT sum(quantity) AS quantity, sum(reserved) AS reserved, sum(value) AS value
         FROM stock_movements
         WHERE tenant_id = '<tenantId>' AND product_id = '<productId>' AND warehouse_id = '<warehouseId>') m ON true
   WHERE l.tenant_id = '<tenantId>' AND l.product_id = '<productId>' AND l.warehouse_id = '<warehouseId>';
   -- Then set the level to them.
   UPDATE stock_levels l
   SET on_hand = m.quantity, reserved = m.reserved, value = m.value
   FROM (SELECT sum(quantity) AS quantity, sum(reserved) AS reserved, sum(value) AS value
         FROM stock_movements
         WHERE tenant_id = '<tenantId>' AND product_id = '<productId>' AND warehouse_id = '<warehouseId>') m
   WHERE l.tenant_id = '<tenantId>' AND l.product_id = '<productId>' AND l.warehouse_id = '<warehouseId>';
   COMMIT;
   ```

   The `UPDATE` should say `UPDATE 1`; anything else, `ROLLBACK`. The next night's check confirms it.

## Escalate when

Always: drift is a bug, so the issue is opened every time, even after the level is fixed.
