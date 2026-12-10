# Taste of Gratitude — Live Menu

An interactive React tasting menu, with an A16 controller and complementary HU6L/LG V40 browser displays. Intended hostname: **gratitude-menu.codewithsolo.com**. This hostname is proposed in configuration; publication and authoritative DNS have not yet been verified.

## Stack and recovery

React 19 + TypeScript + Vite; Three.js via React Three Fiber for the optional, on-demand bottle view. Cloudflare Workers serves the frontend and API. One SQLite-backed Durable Object per session owns the authoritative selection; hibernating WebSockets push changes and collect browser acknowledgments. No external database, polling service or always-on phone process is needed.

This app is kept in the existing `wizelements/Gratog` repository. It builds on PR #120 (`d6620a070f65eae0a33339911d1a3f92817e3a2b`) to recover its two verified merchant photos and existing GLB study. It imports the existing recipe data, approved price ledger and product-photo registry. It does not create another product catalog or change the main commerce deployment. The parent Next.js project excludes this independently checked app from its TypeScript compilation.

The GLB is a **packaging study**, not an approved digital twin. Cap, dimensions and label artwork still need merchant approval. 3D is optional, capped at 1.5 device pixel ratio and renders on demand. Rendering failure restores the photograph. Four products use clearly labeled flavor illustrations because a verified merchant photo was not recovered for them.

## Local development and checks

From this directory:

```sh
npm ci
npm run dev
npm run build
npm test
npm run test:live
```

`prepare:assets` copies only the two registered photos and GLB from the repository; generated copies are ignored. `test:live` starts the built app in the local Workers runtime and opens two independent simulated displays. It checks real delivery, acknowledgments, stale-write rejection, reconnect recovery, input boundaries and controller authorization. It never calls a commerce, payment, inventory or messaging API. The local runtime does not certify a physical phone/tablet or hosted Cloudflare deployment.

## Use on the three devices

1. On A16, open the published hostname, choose **Connect screens**, then **Use this A16 as controller**.
2. On HU6L, open the same hostname, choose **Connect screens**, enter the displayed code, choose **HU6L / Featured drink** and connect.
3. On LG V40, enter the same code and choose **LG V40 / Ingredients**. A full-menu display is also available.
4. Select Calm Waters on the A16. Check that HU6L shows its name, price and flavor, and V40 shows its exact ingredients. The A16 must show **2/2 screens updated** after browser acknowledgments.
5. Reconnect one display, confirm it recovers the selection, then reload the controller and confirm its control capability survives in that tab. Enter full screen from the screen's own button; wake lock is requested only after this tap and may depend on browser support.

These are synchronized complementary screens. They do not claim photogrammetric calibration, frame-accurate video synchronization or a seamless physical jumbotron across unequal panels.

## Session boundary

The viewer code has 50 random bits; the controller has a separate random 256-bit capability stored only in that tab's session storage and transmitted in an Authorization header. Only its hash is stored on the server. Viewer URLs cannot change menu selections. Browser mutations and socket upgrades require the same origin. Changes use an authoritative revision so concurrent stale commands are rejected. Inputs and clients are bounded, creation is limited per hashed source IP, and rooms expire after four hours. No customer data or payment credentials are stored in rooms. A browser acknowledgment proves that the browser committed a selection; it is not independent evidence of a physical screen being visible to a person.

## Cloudflare publication and rollback

Use the existing Cloudflare account that actually owns the authoritative **codewithsolo.com** zone. Check the exact hostname for an existing DNS record/Worker route before publishing; do not overwrite a conflicting record. `wrangler whoami` must identify the approved account. The account needs Workers script, Durable Object and zone-domain deployment permissions. Use the existing plan; do not upgrade a plan or enable paid add-ons without a specific owner decision.

After access and hostname checks:

```sh
npm run deploy
```

The Worker custom-domain route declares `gratitude-menu.codewithsolo.com`; Cloudflare manages the Worker route, DNS and certificate for its own zone. No CNAME to an unrelated host is invented. Record the returned Worker version ID, verify authoritative DNS and HTTPS at the actual hostname, then repeat the three-device procedure above using the actual A16, HU6L and LG V40. Check ordering links return to the correct existing product. Do not call physical acceptance complete from the local test or a successful upload.

Rollback uses the prior Worker version through Cloudflare's deployment rollback. The initial deployment has no previous version: detach only this new custom domain and stop this Worker if necessary, preserving unrelated records and the production storefront. SQLite-backed Durable Object migration `v1` is append-only; do not rewrite applied migration history or destroy room storage as a routine rollback.

## Current checkpoint — December 10, 2026

- Production frontend/Worker build and TypeScript check pass.
- 8 protocol tests and 18 checks against the built local Workers runtime pass.
- Browser QA exercised ingredient search, controller creation, two joined display views and selecting Calm Waters across all three tabs. Controller read back 2/2 display acknowledgments.
- The cloud browser disables WebGL. 3D source/build checks pass; GPU rendering and touch rotation on A16 remain unverified. This identified a recovery improvement: return to the photograph when WebGL fails.
- Cloudflare CLI reports no authenticated account, and its dashboard shows sign-in. Owner authentication is needed before account/zone inspection, Worker publication and DNS changes.
- Hosted acceptance and the physical three-device run remain pending. Owner supplies Cloudflare sign-in; executor deploys/verifies after that dependency clears.

Primary platform references: [React on Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/react/), [Durable Objects WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/), [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [React Three Fiber performance](https://r3f.docs.pmnd.rs/advanced/scaling-performance).
