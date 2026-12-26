# PROJECT_CONTEXT.md — scent-store-backend

> Reusable context file for AI chats. Source of truth: `graphify-out/GRAPH_REPORT.md`
> (graph built from commit `97c47d9a`, dated 2026-12-16), plus `CLAUDE.md`,
> `package.json`, `prisma/schema.prisma` and files in `src/`.
> For this repo, the repo type is **BACKEND** (REST API).
> Items that are not confirmed are listed under **8. Missing Details to Confirm**.

---

## 1. Project Overview & Stack

**What it is:** REST API for a fragrance e-commerce store. It has catalog,
categories/collections, product images, comments/likes/favorites, OTP login, and
a checkout flow with shipping methods, discount codes, provinces/cities and the
Zarinpal sandbox payment gateway.

**Runtime / language**
- Node.js (20+/24), ESM (`"type": "module"`)
- TypeScript 7 (`strict`, `module: NodeNext`, `.ts` in relative imports,
  `allowImportingTsExtensions` + `rewriteRelativeImportExtensions`)
- `tsx watch` for dev, `tsc` for build to `dist/`

**Main libraries (from `package.json`)**
- `express` ^5.3.0, `cors`, `helmet`, `cookie-parser`, `express-rate-limit`
- `zod` ^4.6.7 (validation)
- `jsonwebtoken`, `bcrypt` (auth)
- `multer` (image upload)
- `prisma` / `@prisma/client` / `@prisma/adapter-pg` ^7.10.1 + `pg`
- `redis` ^6.4.0 (OTP storage, list caches)
- `@aws-sdk/client-s3` (S3-compatible storage, see `src/util/s3-storage.ts`)
- `dotenv`
- Dev: `tsx`, `typescript`, `@types/*` (also `@types/kavenegar` is present, but no
  Kavenegar usage was seen in the files reviewed)

**Data stores**
- PostgreSQL 16 (Docker service `scent_db`, user `mersad`, database `scent-db`)
- Redis 7 (OTP codes and cached list responses)
- Prisma client generated into `src/generated/prisma` (gitignored)
- `prisma7.config.ts` supplies `DATABASE_URL` to the Prisma CLI; the schema
  `datasource` block has no `url`.

**Commands (from `package.json` and CLAUDE.md)**
```bash
npm run dev       # tsx watch src/app.ts
npm run build     # tsc -> dist/
npm start         # node dist/app.js
npx prisma validate / generate / migrate dev --name <name>
docker compose up -d
```
There is no test script (`npm test` exits 1). No linter or formatter.

---

## 2. Subsystems & Module Boundaries

The graph has **513 nodes, 1184 edges, 25 communities** (23 shown, 2 thin omitted).
The communities map to these subsystems:

| Subsystem | Main files / nodes | Role |
| --- | --- | --- |
| HTTP response & error core | `middleware/response_hanlder.ts` (`sendSuccess`, `AppError`, `validate`, `global_errorHandler`) | Shared contract used by every module |
| Auth middleware | `middleware/authenticate.ts` (`authenticate`, `optionalAuthenticate`), `middleware/authorize.ts` (`authorize`) | JWT check and role guard |
| Auth / user | `module/user/auth_route.ts`, `auth_controller.ts`, `user_route.ts`, `user_controller.ts`, `user_validate.ts` | OTP login, refresh token, user endpoints |
| Product catalog | `module/product/product_route.ts`, `product_controller_redis.ts`, `product_validate.ts`, `product_type.ts` | Products, variants, images, `isActive`, list cache |
| Categories & collections | `module/category&collection/category_route.ts`, `category_controller.ts`, `category_validate.ts` | Category tree, product-category links, cache |
| Engagement | `module/product_intraction/comment/*`, `module/product_intraction/favorite/*` | Comments, likes/dislikes, favorites |
| Orders | `module/order/order_route.ts`, `order_controller.ts`, `order_validate.ts` | Checkout, payment callback, cancel, status |
| Order dependencies | `module/order_Dependencies/shipping_method/*`, `discount_code/*`, `province/*`, `city/*` | Shipping, discounts, geo data; each has its own cache helpers |
| Utilities | `util/prisma.util.ts`, `token.util.ts`, `code.util.ts`, `bcrypt.util.ts`, `slug.util.ts`, `file.util.ts`, `redis.ts`, `s3-storage.ts`, `zarinpal.util.ts` | Shared helpers |
| Types | `types/express.d.ts`, `types/public_Types.ts` | `req.user` augmentation, `tokenType`, `userRole`, `AccountType` |
| Infra / config | `compose.yaml`, `dockerfile`, `package.json`, `tsconfig.json`, `prisma/schema.prisma` | Services, build, config |

**Cross-module dependencies (confirmed)**
- All controllers depend on `sendSuccess` and `AppError` (`response_hanlder.ts`).
- Middleware (`authenticate.ts`, `authorize.ts`) and `zarinpal.util.ts` also
  throw `AppError` from the middleware layer.
- Route files depend on controller, `validate`, auth middleware and their own
  validate file.
- Controllers depend on `prisma.util.ts`, and several on `redis.ts` for caches.
- Product routes use `file.util.ts` (`productImage_Uploader`).
- `app.ts` mounts every route file and `global_errorHandler`, and serves
  `/uploads/product` as static files.

**Import cycles:** none detected.

---

## 3. Folder & Layer Structure (confirmed only)

Each module follows **route → validate → controller**, with business logic
inline in the controller file. There are no services, repositories, DTO classes
or barrels.

```
prisma/schema.prisma              single schema file
prisma7.config.ts                 Prisma CLI config (supplies DATABASE_URL)
graphify-out/                     graph report + graph artifacts
compose.yaml, dockerfile, tsconfig.json, package.json, README.md, CLAUDE.md
src/
  app.ts                          middleware + route mounting + listen
  middleware/
    response_hanlder.ts           sendSuccess, AppError, validate, global_errorHandler
    authenticate.ts               authenticate, optionalAuthenticate
    authorize.ts                  authorize(["Admin"])
  module/
    user/                         auth_route, auth_controller, user_route, user_controller, user_validate
    product/                      product_route, product_controller_redis, product_validate, product_type
                                  (also product_controller.md — purpose unconfirmed)
    category&collection/          category_route, category_controller, category_validate
    product_intraction/
      comment/                    comment_route, comment_controller, comment_validate
      favorite/                   favorite_route, favorite_controller, favorite_validate
    order/                        order_route, order_controller, order_validate
    order_Dependencies/
      shipping_method/            shipping_route, shipping_controller, shipping_validate
      discount_code/              discount_route, discount_controller, discount_validate
      province/                   province_route, province_controller, province_validate
      city/                       city_route, city_controller, city_validate
  types/
    express.d.ts                  global Express.Request.user
    public_Types.ts               tokenType, userRole, AccountType, AuthRequest
  util/
    prisma.util.ts                PrismaClient singleton with PrismaPg adapter
    token.util.ts                 JWT + refresh-token helpers
    code.util.ts                  OTP helpers + timings
    bcrypt.util.ts, slug.util.ts, file.util.ts
    redis.ts                      shared Redis client
    s3-storage.ts                 S3Client built from S3_* env vars
    zarinpal.util.ts              Zarinpal sandbox request/verify
  uploads/product/                local uploaded image files (served at /uploads/product)
```

Note: the folder name `category&collection` contains `&`.
Note: `product_route.ts` imports `product_controller_redis.ts`, not a
`product_controller.ts`.

---

## 4. Key Hubs & Dependencies

**God nodes (most connected, from graph report)**
| Node | Edges | Where |
| --- | --- | --- |
| `sendSuccess()` | 86 | `src/middleware/response_hanlder.ts` |
| `AppError` | 85 | `src/middleware/response_hanlder.ts` |
| `express` | 31 | package dependency |
| `validate()` | 13 | `src/middleware/response_hanlder.ts` |
| `authenticate()` | 13 | `src/middleware/authenticate.ts` |
| `zod` | 13 | package dependency |
| `prisma` | 13 | `src/util/prisma.util.ts` |
| `clearProductsCache()` | 12 | product module |
| `deleteProductImageFile()` | 9 | `src/util/file.util.ts` |
| `compilerOptions` | 11 | `tsconfig.json` |

**Bridge nodes (high betweenness)**
- `express` (0.182), `AppError` (0.147), `sendSuccess()` (0.136) — these connect
  most controller communities.
- `validate()` and `authenticate()` sit between route files and controllers.

**Dependency direction**
- `app.ts` → route files → (`validate`, `authenticate`, `authorize`) → controller
- controller → (`prisma`, `redis`, `AppError`, `sendSuccess`, util helpers)
- `zarinpal.util.ts` → `AppError`
- No back-edges from controllers to routes, and no cycles.

**HTTP contract (confirmed from `response_hanlder.ts`)**
```ts
sendSuccess(res, data = null, { statusCode = 200, message, meta })
// body: { success: true, message, data, meta }
// meta: { page, limit, totalPage?, total }

new AppError(message, statusCode = 500, code = "INTERNAL_ERROR", details?)
// details: { field?, message, redirect? }[]
// error body: { success: false, message, error: { code, details? } }
```

**`validate()` rule (confirmed):** parses `body`, `query`, `params`.
- On failure: throws `AppError("Validation failed", 400, "VALIDATION_ERROR", details)`
  with fields like `body.price`.
- On success: `query` is written to `res.locals.query`; `body` and `params`
  are written back to `req.body` / `req.params`.
- Handlers must read query from `res.locals.query`, not `req.query`.

**Auth (confirmed from middleware)**
- `authenticate`: reads `Authorization: Bearer <token>`, verifies, sets
  `req.user = { userId, role }`; throws 401 `AppError` if missing/invalid.
- `optionalAuthenticate`: never throws; sets `req.user` only if a valid token
  is present.
- `authorize(roles)`: checks `req.user.role` against the role list; 401 otherwise.
- Roles: `AccountType` = `{ User: "User", Admin: "Admin" }`.

---

## 5. Code Style & Naming Conventions

Confirmed from files in `src/` (samples available in repo):

- **Three files per module:** `<name>_route.ts`, `<name>_controller.ts`,
  `<name>_validate.ts`. Route file declares `const <name>_route = express.Router()`
  first, then imports, then one line per route, then named export.
- **Controller:** plain async functions, a `//logic` block, then a thin
  `//controller` block, then a single default exported object. Handlers do not
  use try/catch; errors go to `global_errorHandler`.
- **Validation:** Zod schemas exported as `{ body?, query?, params? }` objects,
  with inferred types at the bottom. Query values are coerced explicitly;
  booleans are parsed from `"true"`/`"false"` strings (e.g. `boolFromString`).
- **Imports:** always `.ts` extension in relative imports; type-only imports
  use `import type`.
- **Naming:** snake_case file names and route/controller identifiers
  (`shipping_route`, `order_controller`); camelCase function names
  (`sendSuccess`, `clearProductsCache`); folders for sub-modules are snake_case
  except `category&collection`.
- **Caching:** each cached module has `build<X>CacheKey` and `clear<X>Cache`
  helpers (`buildCitiesCacheKey`/`clearCitiesCache`,
  `buildprovincesCacheKey`/`clearprovincesCache`,
  `buildshippingCacheKey`/`clearshippingCache`, `clearCategoriesCache`,
  `clearProductsCache`).
- **Money:** integer Toman (`Int` in schema).
- **Comments:** minimal, English.
- **Formatting:** 4-space indentation, semicolons present.

Style is **confirmed**, not TBD, because actual source files were read.

---

## 6. Rules for AI

1. Repo type is **BACKEND**. Do not add frontend code here.
2. Keep the structure: **route → validate → controller**. Put business logic
   inline in the controller file under `//logic`. Do not add services,
   repositories, DTO classes, barrels or tests unless asked.
3. Add a new module as three sibling files:
   `<name>_route.ts`, `<name>_controller.ts`, `<name>_validate.ts`.
   Mount the router in `src/app.ts`.
4. Match existing style:
   - `const <name>_route = express.Router()` before imports
   - `//logic` then `//controller`, single default-exported object
   - `AppError` + `sendSuccess` for responses
   - `.ts` extension on every relative import
   - `res.locals.query` for validated query, `req.body` for body,
     `req.params` for params
5. Use an existing error code if one fits; add a new SCREAMING_SNAKE code only
   if none fits.
6. Wrap multi-step writes in `prisma.$transaction`. Guard stock and discount
   updates with `updateMany` + a `where` condition (checkout flow).
7. Keep money as integer Toman (never Float/Decimal).
8. Enforce auth with existing middleware: `authenticate`, `optionalAuthenticate`,
   `authorize(["Admin"])`. Existing admin guards: all `/discount` routes,
   `/order/all`, `PATCH /order/:orderId/status`, and mutations of
   `/shipping-method`, `/province`, `/city`.
9. If you add or change routes, update the Redis cache clearing helpers where
   cached data changes.
10. Do not introduce a test framework, linter, or formatter. The repo has none.
11. When something is unclear or missing, say what is unknown instead of
    guessing. If you propose a change with trade-offs, state pros and cons
    honestly.

---

## 7. Architecture Risks & Bottlenecks Found

**From the graph report**
- **Thin cohesion in core communities:** `sendSuccess` community cohesion 0.06,
  `order_controller.ts` 0.09, `auth_controller.ts` 0.11, `scent_backend` 0.06.
  These groups are weakly connected, mostly because `sendSuccess` and `AppError`
  are used everywhere (hub concentration).
- **High betweenness:** `express`, `AppError`, `sendSuccess()` are single bridges
  between many modules. A change to the response contract or error handling
  touches almost every file.
- **Large controllers:** `order_controller.ts` (35 nodes) and
  `auth_controller.ts` (29 nodes) hold many functions in one file. The graph
  suggests splitting them, but the repo convention is inline logic, so balance
  this against convention.
- **Graph freshness:** report was built from commit `97c47d9a`. Re-run
  `graphify update .` if code changed since then. Current `HEAD` was not
  compared in this pass.

**From source files reviewed**
- **`authorize()` bug:** it reads `user.role` before the `if (!user)` check.
  An unauthenticated request throws a `TypeError` (500) instead of 401.
- **S3 env check at import time:** `s3-storage.ts` throws on missing `S3_*`
  env vars at module load, which can crash startup if S3 is not configured.
- **Duplicate `express.json()`:** `app.ts` calls `app.use(express.json())` twice.
- **Rate limiter disabled:** the `rateLimit` middleware is commented out in
  `app.ts`.
- **Unguarded product and category mutations:** per `CLAUDE.md`, anyone can
  create, edit, deactivate or delete products, variants, images and categories.
- **User listing leak:** `GET /user` and `GET /user/:userId` are open to any
  authenticated user.
- **Single-device refresh token:** `RefreshToken.userId` is `@unique`, so a
  second login invalidates the first device's refresh token.
- **Known config issues (from `CLAUDE.md`, not re-verified here):**
  `compose.yaml` connection URL mismatch (`postgres@db` vs `mersad@scent_db`),
  `dockerfile` build order and exposed port, `.env.example` `@schema` typo,
  dead OTP code paths, README lists `nodemailer`.

---

## 8. Missing Details to Confirm

- **Graph staleness:** current `git HEAD` vs commit `97c47d9a`.
- **`src/module/product/product_controller.md`:** what it is and whether it is
  meant to replace `product_controller_redis.ts`.
- **S3 usage:** which code path calls `s3-storage.ts` and whether uploads go to
  S3, local `src/uploads/product`, or both. `CLAUDE.md` does not mention S3.
- **New env vars:** `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`
  are read in `s3-storage.ts` but not in the `CLAUDE.md` env table.
- **Exact full folder tree:** deeper than `src/` 2–3 levels (e.g., contents of
  `src/generated/prisma`, `src/uploads/product`, `graphify-out/` subfolders).
- **Zod validate schemas:** exact shapes of each module's schemas (endpoint
  request/response contracts) were not listed in the graph report. Paste the
  validate files if exact contracts are needed.
- **Error code list:** `CLAUDE.md` lists codes, and `s3-storage.ts` adds
  `S3_REQUIREMENt_ERROR` (typo casing). Confirm the canonical list.
- **`product_type.ts`** contents and where it is used.
- **Rate limiting and CORS production values** (the limiter is commented out;
  `FRONTEND_URL` is split on commas).
