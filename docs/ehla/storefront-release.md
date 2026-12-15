# Taste of Gratitude storefront release

## Source and rollback

- The redesign starts from recovery commit [868edf16](https://github.com/wizelements/Gratog/commit/868edf167e0a8c9434ea41de51182a8d7a848d71).
- On December 4, 2026, Vercel associated the live apex domain with project `gratog`. Its recorded production deployment is [dpl_KVo3qJdfuMRgAPSsRKJeHAmsNSHJ](https://vercel.com/theangelsilvers-projects/gratog/KVo3qJdfuMRgAPSsRKJeHAmsNSHJ) from [a9353bf2](https://github.com/wizelements/Gratog/commit/a9353bf21d6ea68f5456e7ca7977cb7ec50fe88a). Recheck the live alias and rollback compatibility before production approval.

## Product media

Kissed by Gods and SuppleMint use 960-pixel WebP derivatives of the verified Square photos in the [merchant reference manifest](https://github.com/wizelements/Gratog/tree/8ec0a5f70b65804fc6a6b29b04baf7bc05fec2a5/docs/asset-references/merchant-originals). The gallery preserves the source composition and keeps failed media from obscuring the product and order details.

The Kissed by Gods GLB is a dimensionally unverified study with a blank wrap. In a protected preview, set `PRODUCT_3D_PILOT=1` to enable the optional viewer. The renderer and GLB download only after activation. The button is disabled by the production build definition. Regenerate the study with `node scripts/generate-product-model-study.mjs`. Treat each package size as a separate approval. Capture an uncropped front, back, side, top and base, measured dimensions, current label artwork, and merchant confirmation of ingredients and sizes before publishing a faithful model. The cropped Square photo lists agave for Kissed by Gods. Confirm the current formulation against the current package before changing its ingredient disclosures.

## Preview and commerce sign-off

- Use the existing `gratog` Vercel project and the exact reviewed branch revision. Branch-specific variables isolate the read-only visual preview from shared preview database and provider settings. `STOREFRONT_READ_ONLY=1` restricts its API to explicitly allowed reads. Leave Vercel access protection enabled.
- Run `STOREFRONT_REVAMP=1 PRODUCT_3D_PILOT=1 STOREFRONT_READ_ONLY=1 BASE_URL=<preview-url> npm run test:e2e:headless` with approved preview access. API writes in this browser suite are limited to explicit loopback tests.
- Use the protected Square sandbox and disposable order sandbox workflows for transaction checks. Record matching Square payment, order, stock, and notification evidence. Provider acceptance and delivery are separate milestones. The read-only visual preview does not connect to those services.
- Keep Melon Rita's Square listing and sales channels under merchant control. [Catalog issue #111](https://github.com/wizelements/Gratog/issues/111) requires item/version readback and evidence that a copy update preserves menu and channel assignments.
- Certify the exact candidate with the independent release workflows. Check the physical Galaxy A16 and Safari/iOS, mobile tap targets, reduced motion, renderer failure and production performance before release. Record merchant packaging and operational approval and the authorization for promotion. After release, recheck the served SHA and customer journeys before closing.

## December 4 commerce audit

The live GET-only audit completed with 14 passing checks, four blocked checks, one unproven check and three untested checks. Square counts did not reconcile to the merchant recount for the six lemonades and Herbal Vibe. The payment route still has an ad-hoc Square line fallback for approved products, and the inventory webhook has yet to prove a fresh receipt in the first-party checkout stock ledger. Independent concurrent payment and inventory tests must demonstrate that two customers cannot buy the same final unit. These are release gates even when the visual preview passes.

The candidate upgrades Next.js to 15.5.29 and Mongoose to 8.24.12, removes the unused react-email preview CLI dependency, and pins transitive cross-spawn to 7.1.2. The existing email templates use @react-email/components.
