# Campus Marketplace

Students and verified brands sell in one marketplace. Buyers contact sellers through Campinity's existing 1:1 messaging.

**Campinity takes no payments.** There is no checkout, escrow, payout or buyer protection, and the app never claims any. Every contact point shows a notice saying so (`PAYMENT_NOTICE` in `src/marketplace/policy.js`).

## Who can sell

| Seller | How they get access | Verified badge |
|---|---|---|
| **Student** | The user must have a verified campus and an active account, and accept the seller terms (`v1`). This creates `sellerProfiles/{uid}` from the client; the rules enforce eligibility. | Never |
| **Brand** | The user applies at `brandApplications/{uid}` with private evidence. Only an Admin approval creates `brands/{uid}` with `verified: true`, and only the server can write it. | Yes, read only from `brands/{uid}` |

The rules ignore whatever the client says about seller type, brand verification or moderation status. A listing's `sellerType`, `brandId`, `sellerName` and `collegeId` are checked against `sellerProfiles`, `brands` and `users` on every write.

## Firestore schema

| Path | Written by | Read by | Notes |
|---|---|---|---|
| `products/{id}` | Owner (rules-validated). Server-only fields come from triggers. | Signed-in users; `archived` listings only by their owner | Fields: `sellerId`, `sellerType` (`student`/`brand`), `brandId`, `sellerName`, `name`, `description`, `category`, `price` (whole INR), `compareAtPrice`, `negotiable`, `condition` (`new`/`like_new`/`good`/`used`), `quantity`, `images[1..6]`, `imageUrl` (= `images[0]`), `fulfilment{pickup,delivery,note}`, `status` (`active`/`paused`/`sold`/`archived`), `collegeId`, `collegeName`, `locationLabel`, `createdAt`, `updatedAt`. Server-only: `searchTokens`, `onSale`, `enquiryCount`, `saveCount`, `pausedByAdmin`. |
| `sellerProfiles/{uid}` | Owner create (eligibility + terms), owner edits name/bio. The server sets `status`. | Signed-in users | No email or phone is stored. |
| `brandApplications/{uid}` | Owner, `draft` → `submitted` only; locked from `under_review` onwards. Admin callables handle review. | Owner only | `evidencePaths` must be under `brandEvidence/{uid}/`. |
| `brands/{uid}` | Server creates it on approval. The owner can edit presentation fields only. | Signed-in users | `verified`, `status` (`active`/`suspended`) |
| `marketplaceEnquiries/{productId}_{buyer}` | Server (message trigger) | Seller and buyer | `messageCount`, `lastAt` |
| `productViews/{productId}_{viewer}` | Viewer creates once (deterministic id, never their own listing) | Viewer and seller | Used for seller stats |
| `hiddenProducts/{id}` | Server | Nobody (server only) | A removed listing plus its evidence photos |
| `savedItems/{uid}/items/product_{id}` | Owner (existing collection) | Owner | Saves; the trigger maintains `products.saveCount` |

Storage:

| Path | Who can access it | Limits |
|---|---|---|
| `products/{uid}/…` | Verified students or active brands upload; signed-in users read | Photos, 8 MB |
| `brandLogos/{uid}/…` | Owner uploads; signed-in users read | Photos, 5 MB |
| `brandEvidence/{uid}/…` | Owner reads and writes. Admins read only through `adminGetBrandEvidence`, which logs every view. | Photo or PDF, 10 MB, never public |

## Cloud Functions (new; none deployed)

| Function | Type | Purpose |
|---|---|---|
| `onMarketplaceListingWritten` | Firestore `products/{id}` | Screens the listing against prohibited items and removes it (`hideProduct`, then the `listing_removed` notification). Computes `searchTokens` and `onSale`, and clears `pausedByAdmin` on re-activation. |
| `onMarketplaceSaveWritten` | Firestore `savedItems/{uid}/items/{id}` | Keeps `saveCount` (never below 0) |
| `notifyOnBrandApplication` | Firestore `brandApplications/{uid}` | Sends `brand_application_submitted` |
| `adminListBrandApplications`, `adminGetBrandApplication`, `adminGetBrandEvidence`, `adminReviewBrandApplication`, `adminSetBrandStatus`, `adminSetSellerStatus`, `adminListMarketplaceSellers` | Callable (Admin session + device proof) | Review, suspension and lists. Every action goes into `moderationActions`. |

Existing functions changed:
- `notifyOnMessage` verifies the `marketplaceEnquiry` context against the real listing. It then sends `marketplace_enquiry`, records the enquiry and skips the duplicate "shared with you" notification.
- `adminModerateProduct` notifies the seller.
- `hideProduct`/`unhideProduct` keep all photos as evidence.
- `onProductDeletedCleanup` removes every photo.
- Account deletion removes seller, brand, enquiry, view and evidence data.

New notification types (category `marketplace`): `listing_removed`, `brand_application_submitted`, `brand_application_approved`, `brand_application_rejected` and `marketplace_seller_status`. They are server-side only and use the existing preferences, blocks and dedupe.

## Indexes

26 composite indexes were added to `firestore.indexes.json`; nothing was removed.

- **`products`:** each filter field (`status`, `category`, `sellerType`, `condition`, `collegeId`, `sellerId`, `onSale`, and `searchTokens` as array-contains), each combined with `createdAt desc`, `price asc` and `price desc`.
- **`marketplaceEnquiries`:** `(sellerId, lastAt desc)`.
- **`brandApplications`:** `(status, submittedAt desc)`.

Search uses one indexed filter plus the sort, then applies any other filters to that page. It reads at most 4 pages per request, so it never downloads the collection.

## Production deployment (in order, after review)

None of these steps has been run. Each one needs explicit approval.

1. **Back up.** Run a Firestore export, following `docs/BACKUP_RECOVERY_PLAN.md`.
2. **Indexes first, then wait until they're built:**
   `firebase deploy --only firestore:indexes --project campinity-app`
3. **Functions.** Deploy the new and changed functions:
   ```
   firebase deploy --only functions:onMarketplaceListingWritten,functions:onMarketplaceSaveWritten,functions:notifyOnBrandApplication,functions:adminListBrandApplications,functions:adminGetBrandApplication,functions:adminGetBrandEvidence,functions:adminReviewBrandApplication,functions:adminSetBrandStatus,functions:adminSetSellerStatus,functions:adminListMarketplaceSellers,functions:notifyOnMessage,functions:adminModerateProduct,functions:onProductDeletedCleanup,functions:deleteMyAccount --project campinity-app
   ```
   Check that `deleteMyAccount` and the notification engine are already live. If they aren't, deploy them with their own rollout plan.
4. **Backfill legacy listings.** Run a dry run first:
   ```
   node functions/scripts/backfill-marketplace-listings.cjs --project=campinity-app
   node functions/scripts/backfill-marketplace-listings.cjs --project=campinity-app --execute --confirm=campinity-app
   ```
   The dry run lists any legacy listing that the prohibited-items screen will remove.
5. **Rules:**
   - `firebase deploy --only firestore:rules --project campinity-app`
   - `firebase deploy --only storage --project campinity-app`

   Deploy the rules only after step 4. The new rules reject edits to listings without `status`/`sellerType`.
6. **Web and Android app build** with the new client.
7. **Smoke test with a test account:**
   1. Student onboarding, then create a listing.
   2. Search for it.
   3. Message the seller as a second account, then check the enquiry notification.
   4. Submit a brand application.
   5. Approve it in the Admin panel. The verified badge should appear.
   6. Suspend and then restore a seller.

**Rollback:**
- Redeploy the previous `firestore.rules`/`storage.rules` from git.
- Redeploy the previous functions from the commit before the Marketplace work.
- Indexes and the backfilled fields are additive and harmless to keep.

## Known limitations

- Search is prefix-based on title words; it isn't full-text or typo-tolerant. Very narrow filter combinations can return short pages, and "Load more" continues them.
- There are no payments, ratings, reviews, order tracking or shipping integration (by design).
- A listing's `collegeName` and `sellerName` are snapshots taken when it was saved.
- Brand analytics are simple counts: views, enquiries and saves.
- The prohibited-items screen is a keyword list. It can miss items that are described evasively, and it can flag innocent wording (e.g. "weed-free"). Admin review and user reports are the backstop.
- Evidence documents open in the Admin panel through the server (6 MB preview limit).
