-- Additive checkout scope ledger. Never derive a variation/location balance
-- from the historical product aggregate. Only separately verified merchant
-- and provider reconciliation may create scoped inventory records.
CREATE TABLE IF NOT EXISTS checkout_inventory_scopes (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  variation_id TEXT NOT NULL REFERENCES product_variations(id) ON DELETE RESTRICT,
  location_id TEXT NOT NULL CHECK(length(trim(location_id))>0),
  current_stock INTEGER NOT NULL CHECK(typeof(current_stock)='integer' AND current_stock>=0),
  active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1)),
  source TEXT NOT NULL CHECK(source='square_rest_merchant_reconciled'),
  merchant_receipt_id TEXT NOT NULL CHECK(length(trim(merchant_receipt_id))>0),
  square_readback_id TEXT NOT NULL CHECK(length(trim(square_readback_id))>0),
  verified_at TEXT NOT NULL CHECK(julianday(verified_at) IS NOT NULL),
  verified_until TEXT NOT NULL CHECK(julianday(verified_until) IS NOT NULL AND julianday(verified_until)>julianday(verified_at)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(product_id,variation_id,location_id)
);

-- Extend the existing claim header; all historical claims retain version zero.
ALTER TABLE checkout_stock_claims ADD COLUMN scope_version INTEGER NOT NULL DEFAULT 0 CHECK(scope_version IN (0,1));
ALTER TABLE checkout_stock_claims ADD COLUMN scope_location_id TEXT;
ALTER TABLE checkout_stock_claims ADD COLUMN payment_key TEXT;
ALTER TABLE checkout_stock_claims ADD COLUMN payment_state TEXT CHECK(payment_state IN ('ready','dispatching','declined','completed'));
CREATE UNIQUE INDEX checkout_stock_claim_payment_key_once
  ON checkout_stock_claims(payment_key) WHERE payment_key IS NOT NULL;
CREATE TABLE checkout_stock_claim_scopes (
  order_id TEXT NOT NULL REFERENCES checkout_stock_claims(order_id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL,
  variation_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(typeof(quantity)='integer' AND quantity>0),
  unit_price_cents INTEGER NOT NULL CHECK(typeof(unit_price_cents)='integer' AND unit_price_cents>0),
  currency TEXT NOT NULL CHECK(currency='USD'),
  merchant_receipt_id TEXT NOT NULL,
  square_readback_id TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  PRIMARY KEY(order_id,product_id,variation_id,location_id),
  FOREIGN KEY(product_id,variation_id,location_id)
    REFERENCES checkout_inventory_scopes(product_id,variation_id,location_id) ON DELETE RESTRICT
);

-- A new reconciliation must not replace the snapshot beneath an outstanding
-- claim; an unknown payment may still settle against that original snapshot.
CREATE TRIGGER checkout_scope_pending_claim_snapshot_guard
BEFORE UPDATE OF merchant_receipt_id,square_readback_id,verified_at,verified_until
ON checkout_inventory_scopes
WHEN (NEW.merchant_receipt_id<>OLD.merchant_receipt_id OR
      NEW.square_readback_id<>OLD.square_readback_id OR
      NEW.verified_at<>OLD.verified_at OR NEW.verified_until<>OLD.verified_until)
 AND EXISTS (
   SELECT 1 FROM checkout_stock_claim_scopes s JOIN checkout_stock_claims c ON c.order_id=s.order_id
   WHERE s.product_id=OLD.product_id AND s.variation_id=OLD.variation_id
     AND s.location_id=OLD.location_id AND c.status='reserved'
 )
BEGIN
  SELECT RAISE(ABORT,'CHECKOUT_SCOPE_HAS_OUTSTANDING_CLAIM');
END;

-- Bind retries to the same signed event object; legacy claims remain quarantined.
ALTER TABLE webhook_events ADD COLUMN square_object_id TEXT;
-- Durable commissioning receipt. No automatic overwrite/reconciliation of stock.
CREATE TABLE checkout_scope_commission_receipts (
  receipt_id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  variation_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  evidence_sha256 TEXT NOT NULL,
  evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
  created_at TEXT NOT NULL,
  FOREIGN KEY(product_id,variation_id,location_id)
    REFERENCES checkout_inventory_scopes(product_id,variation_id,location_id) ON DELETE RESTRICT
);
