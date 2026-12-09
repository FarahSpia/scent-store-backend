# Scent Store Backend

REST API for a fragrance e-commerce store: catalog, categories/collections, product
images, comments/likes/favorites, OTP login, and a checkout flow with shipping
methods, discount codes, provinces/cities and the **Zarinpal sandbox** gateway.

The project is hand-written with no framework scaffolding: **route → validate →
controller**, business logic inline in the controller file under a `//logic`
section. There are no services, repositories, DTO classes, barrels, or tests.

## Stack

- Node.js (developed on 20+/24), ESM — `"type": "module"` in `package.json`
- Express 5.3
- TypeScript 7, `strict`, `module: NodeNext`, `.ts` import extensions,
  `allowImportingTsExtensions` + `rewriteRelativeImportExtensions`
- Prisma 7.10 with the `@prisma/adapter-pg` driver adapter; the client is generated
  into `src/generated/prisma` (gitignored)
- PostgreSQL 16 (Docker), Redis 7 (OTP storage)
- Zod 4 validation, `jsonwebtoken`, `bcrypt`, `multer`, `helmet`, `cors`,
  `express-rate-limit`, `cookie-parser`
- Dev server: `tsx watch`

## Commands

```bash
npm run dev                       # tsx watch src/app.ts
npm run build                     # tsc -> dist/
npm start                         # node dist/app.js
npx tsc --noEmit                  # type check only (currently clean)

npx prisma validate               # loads prisma7.config.ts
npx prisma generate               # writes src/generated/prisma
npx prisma migrate dev --name <name>

docker compose up -d              # scent_db + redis (+ scent_backend)
docker compose logs -f scent_db
```

`npx prisma` auto-discovers `prisma7.config.ts`; that file is what supplies
`DATABASE_URL` to Prisma (the schema's `datasource` block has no `url`).

Compose services: `scent_db` (Postgres, user `mersad`, database `scent-db`),
`redis`, `scent_backend`.

## Environment

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port (`4000` in `.env.example`) |
| `BASE_URL` | Public API origin, used to build the payment callback URL |
| `FRONTEND_URL` | Allowed CORS origin + credential sharing |
| `DATABASE_URL` | `postgresql://mersad:1234@localhost:5432/scent-db?schema=public` |
| `REDIS_URL` | `redis://127.0.0.1:6379` |
| `JWT_ACCESS_SECRET` | Access-token signing secret (15m lifetime) |
| `ZARINPAL_BASE` | `https://sandbox.zarinpal.com` |
| `ZARINPAL_MERCHANT_ID` | Sandbox merchant id |

`EMAIL_USER` / `EMAIL_PASS` exist in `.env.example` but nothing reads them —
there is no mailer and no `nodemailer` dependency.

## Layout

```
prisma/schema.prisma         single schema file
prisma7.config.ts            Prisma CLI config (supplies DATABASE_URL to the CLI)
src/
  app.ts                     app wiring: middleware, route mounting, listen
  middleware/
    response_hanlder.ts      sendSuccess, AppError, validate, global_errorHandler
    authenticate.ts          authenticate + optionalAuthenticate
    authorize.ts             role guard: authorize(["Admin"])
  module/
    user/                    auth_route, auth_controller, user_controller, user_validate
    product/                 product_route, product_controller, product_validate, product_type
    category&collection/     category_* (folder name contains "&")
    product_intraction/      comment/, favorite/
    order/                   order_route, order_controller, order_validate
    order_Dependencies/      shipping_method/, discount_code/, province/, city/
  util/
    prisma.util.ts           PrismaClient singleton with PrismaPg adapter
    token.util.ts            JWT sign/verify, refresh-token generate/hash/expiry
    code.util.ts             OTP generate/hash + codeProperties timings
    bcrypt.util.ts, slug.util.ts, file.util.ts, redis.ts, zarinpal.util.ts
  types/
    express.d.ts             global Express.Request.user
    public_Types.ts          tokenType, userRole, AccountType
  uploads/product/           multer destination, served at /uploads/product
```

## Module conventions

Every module is three sibling files named `<name>_route.ts`, `<name>_controller.ts`,
`<name>_validate.ts`.

**Route file** — router first, then imports, then one line per route:

```ts
import express from "express";
const shipping_route = express.Router();

import shipping_controller from "./shipping_controller.ts";
import { validate } from "../../../middleware/response_hanlder.ts";
import { authenticate, optionalAuthenticate } from "../../../middleware/authenticate.ts";
import { authorize } from "../../../middleware/authorize.ts";
import { listShippingSchema, shippingIdSchema } from "./shipping_validate.ts";

shipping_route.get("/", optionalAuthenticate, validate(listShippingSchema), shipping_controller.getAllShipping);
shipping_route.post("/", authenticate, authorize(["Admin"]), validate(createShippingSchema), shipping_controller.postShipping);

export { shipping_route }
```

**Validate file** — Zod schemas exported as `{ body?, query?, params? }` objects,
plus the inferred types at the bottom:

```ts
export const shippingIdSchema = { params: shippingIdParams };
export type UpdateShippingBody = z.infer<typeof updateShippingSchema.body>;
```

Query params are coerced explicitly (`z.coerce.number()`) and booleans arrive as
strings (`z.enum(["true","false"]).transform(v => v === "true")`). Partial-update
schemas are `.partial().refine(v => Object.keys(v).length > 0, ...)`.

**Controller file** — imports, then a `//logic` block of plain async functions,
then a `//controller` block of thin Express handlers, then a single default export:

```ts
const getAllShipping = async (req: Request, res: Response) => { /* ... */ };

export default {
    getAllShipping,
    getShipping,
    postShipping,
    editShipping,
    removeShipping
}
```

Handlers never `try/catch`; Express 5 forwards rejected promises to
`global_errorHandler`. They throw `AppError` and return `sendSuccess`.

## HTTP contract

```ts
new AppError(message, statusCode = 500, code = "INTERNAL_ERROR", details?)

sendSuccess(res, data, { statusCode, message, meta })
// meta: { page, limit, total, totalPage }
```

Success:

```json
{ "success": true, "message": "...", "data": {}, "meta": { "page": 1, "limit": 20, "total": 42, "totalPage": 3 } }
```

Error:

```json
{ "success": false, "message": "Validation failed", "error": { "code": "VALIDATION_ERROR", "details": [{ "field": "body.price", "message": "..." }] } }
```

Error codes in use: `VALIDATION_ERROR`, `OUT_OF_STOCK`, `VARIANT_NOT_FOUND`,
`ORDER_NOT_FOUND`, `ORDER_NOT_CANCELLABLE`, `ORDER_NOT_PAID`,
`INVALID_STATUS_CHANGE`, `SHIPPING_METHOD_NOT_FOUND`, `DISCOUNT_INVALID`,
`DISCOUNT_EXPIRED`, `DISCOUNT_LIMIT_REACHED`, `DISCOUNT_MIN_AMOUNT`,
`PAYMENT_NOT_FOUND`, `GATEWAY_UNAVAILABLE`, `GATEWAY_REQUEST_FAILED`,
`REDIS_ISNOT_READY`, `RESEND_TIME`, `EXESSIVE_EFFORT`, `OTP_INVALID`,
`EXPIRED_NOTFOUND`, `REFRESHTOKEN_INVALID`, `REFRESHTOKEN_MISSING`,
`JWTSECRET_UNDEFINED`, `INVALID_FILE_TYPE`.

### `validate()` — the one non-obvious rule

`validate(schema)` parses all three parts but **writes parsed query into
`res.locals.query`, not `req.query`**. Body and params are written back onto
`req`. So handlers read:

```ts
const q = res.locals.query as ListShippingQuery;
const { orderId } = req.params;
const body = req.body as CreateOrderBody;
```

Passing the raw `req.query` object anywhere will see unparsed strings.

## Authentication

- `POST /auth/login` — phone only, writes a hashed 6-digit OTP to Redis under
  `OTPCODE:<phone>` with `EX: 60` and a `createdAt` resend guard (60s).
- `POST /auth/login/otpCode` — checks hash + attempt counter (max 5), upserts the
  user by phone, returns an access token and sets the refresh token in an
  httpOnly cookie scoped to `/auth/refresh`.
- `POST /auth/refresh` — rotates the refresh token (stored hashed, SHA-256, in
  `RefreshToken`).
- `authenticate` requires `Authorization: Bearer <token>` and sets
  `req.user = { userId, role }`.
- `optionalAuthenticate` never throws; it just leaves `req.user` unset.
- `authorize(["Admin"])` is applied after `authenticate` on admin-only routes.

Admin-only: all `/discount` routes, all `/order/all` and `PATCH /order/:id/status`,
and all mutations of `/shipping-method`, `/province`, `/city`.

## Data model

**Users & geo** — `User` (unique `phoneNumber`, optional `cityId`, denormalized
`addressLine` / `postalCode`), `RefreshToken` (one row per user — `userId` is
`@unique`, so single-device), `Province`, `City` (`@@unique([provinceId, name])`),
`otpCode` (legacy, no longer used by the active Redis login).

**Catalog** — `Product` (`slug` unique, `details Json?`, required `rateAvg` /
`rateCount`), `ProductVariant` (`sku` unique, `price` / `discount` / `stock`),
`ProductImage` (`isMain`, `sortOrder`), `Category` (self-referencing tree,
int autoincrement id), `ProductCategory`, `Collection`
(`Manual` / `Dynamic` + `rule`), `ProductCollection` (`sortOrder`).

**Engagement** — `Favorite` (composite PK `[userId, productId]`), `Comment`
(`rate`, `content`, counters `like` / `dislike`), `LikeComment` (composite PK,
`Like` / `DisLike`), `Reply`.

**Commerce** — `ShippingMethod` (`price`), `DiscountCode`
(`Percent` / `Fixed`, `minOrderAmount`, `usageLimit` / `usedCount`, `startAt` /
`expireAt`), `Order`, `OrderItem`, `Payment`.

Enums: `UserRole` (`User` / `Admin`), `LikeType`, `OrderStatus`
(`Processing` / `SHipping` / `Completed` / `Cancelled`), `PaymentMethod`
(`Online_Gateway`), `PaymentStatus` (`Pending` / `Paid` / `Failed` / `Cancelled`),
`DiscountType`, `CollectionType`, `CollectionRule`, `ReviewStatus` (unused).

Points that bite:

- `OrderStatus.SHipping` really has a capital `H`. Match it exactly in code,
  queries and API payloads.
- All money is `Int` in **Toman** (`IRT`), never `Float` or `Decimal`.
- `Order` stores `province`, `city`, `addressLine`, `postalCode` as plain
  strings, not FKs — order history survives edits to the geo tables.
- `OrderItem` snapshots `productTitle`, `variantTitle` and `unitPrice` where
  `unitPrice = variant.price - (variant.discount ?? 0)`.
- `Product.rateAvg` and `rateCount` are required with no default.
- `ProductVariant.discount` is a per-unit amount, not a percentage.

## Checkout flow

1. `POST /order` with `items[{ variantId, quantity }]`, `shippingMethodId`,
   optional `discountCode`, and receiver/address fields.
2. Loads active variants under active products, computes `unitPrice`, derives
   `subtotalPrice`, validates the discount (active, in window, usage limit,
   minimum amount) and clamps `discountAmount` to the subtotal.
3. In one `prisma.$transaction`: decrements each variant with a guarded
   `updateMany({ where: { id, stock: { gte: quantity } } })`, increments
   `DiscountCode.usedCount` with a guarded `updateMany`, then creates the order
   with nested `items` and a `Pending` payment.
4. Requests a Zarinpal sandbox payment (`currency: "IRT"`, callback
   `${BASE_URL}/order/payment/callback`) and stores the `authority`; returns
   `{ order, paymentUrl }`.
5. `GET /order/payment/callback?Authority=&Status=` verifies with
   `verify.json` (codes `100` and `101` = success), marks the payment `Paid`, and
   is idempotent: a non-`Pending` payment returns its current state.
6. Failure paths (`Status != OK`, unverified, gateway error) run `failOrder`,
   which atomically claims the `Pending` payment, cancels the order, restores
   stock and decrements `usedCount`. `PATCH /order/:id/cancel` uses the same path
   and only accepts `Processing` + `Pending` orders.

Status transitions are enforced: `Processing → SHipping → Completed`, and only
after the payment is `Paid`.

## Endpoints

| Method | Path | Guard |
| --- | --- | --- |
| POST | `/auth/login` | public |
| POST | `/auth/login/otpCode` | public |
| POST | `/auth/refresh` | refresh cookie |
| GET | `/auth/logout` | authenticate |
| GET | `/user`, `/user/:userId` | User or Admin |
| POST/GET | `/category` | public |
| DELETE | `/category/:categoryId` | public |
| POST/DELETE | `/category/:categoryId/product/:productId` | public |
| GET | `/product`, `/product/:productId`, `/product/slug/:slug` | public |
| POST/PATCH/DELETE | `/product/...` (incl. variants, images, `isActive`) | public |
| POST | `/product/comment` | authenticate |
| PUT/DELETE | `/product/comment/:commentId` | authenticate |
| POST | `/product/comment/:commentId/like`, `/dislike` | authenticate |
| POST | `/favorite/:productId`, GET `/favorite` | authenticate |
| POST | `/order` | authenticate |
| GET | `/order/payment/callback` | public |
| GET | `/order` | authenticate |
| GET | `/order/all` | Admin |
| GET | `/order/:orderId` | authenticate (owner or Admin) |
| PATCH | `/order/:orderId/cancel` | authenticate (owner) |
| PATCH | `/order/:orderId/status` | Admin |
| GET | `/shipping-method`, `/:id` | public |
| POST/PATCH/DELETE | `/shipping-method` | Admin |
| GET | `/province`, `/:id`, `/city`, `/:id` | public |
| POST/PATCH/DELETE | `/province`, `/city` | Admin |
| GET/POST/PATCH/DELETE | `/discount` | Admin |

Product images: `POST /product/:productId/image`, multipart field `images`
(max 10 files, 5 MB each, jpeg/png/webp), served from `/uploads/product`.

## Known issues (documented, not fixed)

- `src/middleware/authorize.ts` reads `user.role` before the `if (!user)` check,
  so an unauthenticated request throws a `TypeError` (500) instead of 401.
- Every product and category mutation route is unguarded — anyone can create,
  edit, deactivate or delete products, variants, images and categories.
- `GET /user` and `GET /user/:userId` are open to any authenticated user, so any
  user can page through the user table or read another user's record.
- `compose.yaml` gives `scent_backend` the URL
  `postgresql://postgres:1234@db:5432/scent-db?schema=public`, but the database
  service is `scent_db` and the role is `mersad`.
- `dockerfile` runs `npm run build` before `npx prisma generate`, while
  `src/generated/prisma` is gitignored — a clean image build compiles against a
  missing client. It also exposes `3001` while compose sets `PORT=3000`.
- `.env.example` uses `@schema=public` instead of `?schema=public` in
  `DATABASE_URL`, which makes the connection string invalid.
- `LoginChecker_redis` still calls `prisma.otpCode.deleteMany` on the happy path,
  a leftover from the Prisma OTP implementation; `code_Sender` and
  `code_Sender`/`LoginChecker` (non-Redis variants) are dead code.
- `RefreshToken.userId` is `@unique`, so logging in on a second device silently
  invalidates the first device's refresh token.
- `README.md` lists `nodemailer`, which is not installed and not used.

## Working rules for this repo

- Match the existing style exactly: three-file modules, `//logic` then
  `//controller`, one default-exported object, no classes/services/repositories.
- Always use `.ts` in relative imports.
- Read query input from `res.locals.query`, body from `req.body`, params from
  `req.params`.
- Use `AppError` + `sendSuccess` with an existing error code where one fits;
  add a new SCREAMING_SNAKE code when it doesn't.
- Wrap multi-step writes in `prisma.$transaction` and keep stock/discount updates
  guarded with `updateMany` + a `where` condition.
- Money is integer Toman.
- Keep comments minimal and in English.
- Do not introduce a test framework, linter or formatter — the repo has none.
