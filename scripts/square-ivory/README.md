# Square product image pilot

A small image-only utility for explicit Square item or item-variation IDs. It uploads PNG, JPEG or GIF images, sets each as the first image, keeps the previous image IDs in their existing order, and checks the item after the write. It does not deliberately edit product names, descriptions, prices, inventory, visibility, tax settings or variations.

The default is a dry run. The tool is an implementation candidate and has only been exercised against a local fake service. A real Square Sandbox run and verification in Square Dashboard are still required before trusting it with a live catalog. A website image also requires a separate storefront check. The merchant identity, exact product ID, live variation mapping and packaging artwork must come from current authorized sources. Do not guess them from names.

## Requirements

Python 3.10 or newer. No third-party packages. A Square access token supplied through `SQUARE_ACCESS_TOKEN` with permissions for merchant profile and catalog reads. The execute phase also needs catalog write permission. Choose `sandbox` or `production` explicitly. Sandbox and production use different Square hosts. Avoid putting tokens in arguments, files, logs, source control or shell history.

The API is pinned to `2026-12-16` for both reads and writes. Square's catalog upsert is full replacement, including nested variations. The tool retrieves and retains the complete object and current version, changes only the image list, refuses a stale object before submission, and verifies the resulting non-image fields. Square may change version and update timestamps. The tool ignores only server metadata on catalog objects during the comparison.

## Manifest

Fill in confirmed IDs and the absolute path to each approved image. Each product appears once. The exact `name` is an additional identity check. For variation-specific artwork, provide the variation ID and its exact variation name instead of the parent item ID. A single versioned item is planned from the fresh Square response. A variation may inherit or display parent imagery differently in Square and the storefront, so verify actual presentation.

```json
{
  "merchant_id": "MERCHANT_ID_FROM_SQUARE",
  "products": [
    {
      "id": "EXACT_SQUARE_ITEM_ID",
      "name": "Pineapple Basil",
      "file": "/absolute/path/Pineapple-Basil-Ivory.png"
    }
  ]
}
```

The manifest and plan contain private merchant and catalog information. Keep them in a private directory. Do not commit plan files, receipts, or credentials to a repository.

## Workflow

Run tests first and run a sandbox pilot before using a real merchant. Read-only planning and dry run can use a read-scoped token. When executing, use a scoped token for the intended account.

```sh
python3 -m unittest -v
python3 square_images.py plan --environment sandbox --manifest manifest.json --out private/plan.json
python3 square_images.py apply --plan private/plan.json --receipt-dir private/receipts
python3 square_images.py apply --plan private/plan.json --receipt-dir private/receipts --execute
```

Planning saves the exact image checksum, full catalog object, merchant, current item version and old image IDs. Review it before execution. The tool checks that the same merchant, original image file and same item are still present. Each image is created unattached first, then the full item is upserted with its original version. The new image is placed first and old images remain attached. Execute items sequentially to avoid Square's serialized update limit. Each operation has stable idempotency keys. A per-item receipt is persisted before each write. On rerun, the tool checks Square and marks an already-completed identical update as verified. A stale record, unexpected field change, wrong merchant or altered image stops that item. A partial bulk run leaves prior verified items intact and stops at the first error.

A failed call can have an unknown outcome. Inspect the receipt and Square directly before retrying. If image creation succeeded but the item changes before attachment, an unattached image may remain. The tool does not delete images. If a readback fails, compare the saved `before` and `after`, including variation data and `old_image_ids`. To restore, retrieve the complete current Square object, carefully restore only the old image IDs while retaining current non-image fields and current version, then verify the item again. Do not blindly overwrite a changed item with the saved `before` object. This package does not automate rollback.

The local tests simulate responses, concurrent edits, network uncertainty, wrong merchant, idempotent replay and changed source files. They do not prove Square's actual API behavior or production synchronization. A current, authenticated Square Sandbox test is still needed.

## Primary references

- https://developer.squareup.com/reference/square/catalog-api/create-catalog-image
- https://developer.squareup.com/reference/square/catalog-api/upsert-catalog-object
- https://developer.squareup.com/docs/build-basics/common-api-patterns/optimistic-concurrency
- https://developer.squareup.com/docs/catalog-api/upload-and-attach-images
