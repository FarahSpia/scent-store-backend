# Scent Store Backend — API Concept

This document describes every HTTP API exposed by the backend so a frontend (or an AI building it) can call them correctly.

---

## 1. General conventions

### Base URL
- Local: `http://localhost:<PORT>` (`PORT` comes from `.env`)
- Production example: `https://scent-store-backend.onrender.com`
- All paths below are relative to the base URL.

### Response envelope
Every JSON endpoint returns one of these shapes.

**Success**
```json
{
  "success": true,
  "message": "optional message",
  "data": { },
  "meta": { "page": 1, "limit": 12, "total": 100, "totalPage": 9 }
}
```
- `meta` is only present on paginated list endpoints.
- `data` can be `null` for delete/toggle actions.

**Error**
```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "VALIDATION_ERROR",
    "details": [{ "field": "body.title", "message": "..." }]
  }
}
```
- Validation errors are HTTP `400` with `error.code = "VALIDATION_ERROR"`. `details[].field` is prefixed with `body.`, `query.` or `params.` (for array bodies, indexes appear like `body.0.title`).

### Content types
- Normal requests: `Content-Type: application/json`
- Image upload: `multipart/form-data`

### Authentication
- Protected endpoints expect: `Authorization: Bearer <accessToken>`
- `accessToken` is a JWT valid for **15 minutes**. Payload: `{ userId, role }`, where `role` is `"User"` or `"Admin"`.
- A refresh token is stored in an **httpOnly cookie** named `refreshToken` (7 days, `sameSite: "lax"`). The browser must send it automatically: use `credentials: "include"` in `fetch` and allow credentials in CORS.
- CORS origin is configured from `FRONTEND_URL` (comma-separated list). Requests from any other origin are blocked.
- Auth levels used in this doc:
  - **Public** — no token needed
  - **Optional auth** — works without token, but if an Admin/User token is sent some behavior changes (sees inactive items, favorites flag)
  - **Auth** — valid access token required
  - **Admin** — valid token whose role is `Admin` required (non-Admin gets `401` with message `"you dont have premission"`)

### Pagination
- `page` is 1-based.
- `limit` has per-endpoint defaults and maximums (documented below).
- Response `meta`: `{ page, limit, total, totalPage }`.

### Caching
Some list endpoints (products, categories, shipping methods, provinces, cities) are cached in Redis for 5 minutes. Writes clear the related cache automatically. No frontend action is needed.

---

## 2. Auth — `/auth`

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/auth/login` | Public | Request OTP code for a phone number |
| POST | `/auth/login/otpCode` | Public | Verify OTP, log in / auto-register |
| POST | `/auth/refresh` | Refresh cookie | Get a new access token |
| GET | `/auth/logout` | Auth | Log out and clear refresh cookie |

### POST `/auth/login`
Request body:
```json
{ "phoneNumber": "09123456789" }
```
- `phoneNumber` is trimmed and normalized: `+98...` becomes `0...`; must match `/^09\d{9}$/`.

Response `200`:
```json
{
  "success": true,
  "message": "code sent to your phone Number",
  "data": { "otpCode": "123456" }
}
```
- Note: the OTP code is returned in `data.otpCode` (the current implementation does not send SMS).
- OTP expires after 1 minute; a new code can only be requested once per minute.

Errors: `429 RESEND_TIME` (wait 1 minute), `500 REDIS_ISNOT_READY`.

### POST `/auth/login/otpCode`
Request body:
```json
{ "phoneNumber": "09123456789", "otpCode": "123456" }
```
- `otpCode` min length 6.
- If the user does not exist, it is created automatically with role `"User"`.

Response `200`:
```json
{
  "success": true,
  "message": "Login done successfully",
  "data": {
    "user": { "userId": "uuid", "role": "User" },
    "accessToken": "jwt..."
  }
}
```
- Also sets the `refreshToken` httpOnly cookie (7 days).
- The refresh token is **not** in the JSON body.

Errors: `400 EXPIRED_NOTFOUND` (expired/not found), `429 EXESSIVE_EFFORT` (5 wrong attempts), `400 OTP_INVALID`.

### POST `/auth/refresh`
- No body. Reads the `refreshToken` cookie.
- Rotates the refresh cookie and returns a new access token.

Response `200`:
```json
{ "success": true, "data": { "accessToken": "jwt..." } }
```
Errors: `401 REFRESHTOKEN_MISSING`, `400 REFRESHTOKEN_INVALID`.

### GET `/auth/logout`
- Requires `Authorization: Bearer <accessToken>`.
- Expires the stored refresh token and clears the cookie.

Response `200`:
```json
{ "success": true, "message": "Logged out successfully", "data": {} }
```

---

## 3. Users — `/user`

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/user` | Auth (User or Admin) | Paginated list of users |
| GET | `/user/:userId` | Auth (User or Admin) | One user with relations |

### GET `/user`
Query params:
| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `12` | `1..50` |
| `search` | string | — | matches `firstName`, `lastName`, `phoneNumber` (case-insensitive) |
| `sort` | string | `"desc"` | `"desc"` \| `"asc"` by `createdAt` |

Response `200`: `data` is an array of `{ id, firstName, lastName, phoneNumber, city }` with pagination `meta`.

### GET `/user/:userId`
- `userId` must be a UUID.

Response `200`: `data` is the user object with `favorites`, `comments`, `city`, `orders` included.
Errors: `404 USER_NOT_FOUND`.

---

## 4. Products — `/product`

> Note: none of the product endpoints currently require authentication (including create/update/delete).

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/product` | Optional auth | Paginated product list with filters |
| GET | `/product/:productId` | Public | Product detail by id |
| GET | `/product/slug/:slug` | Public | Product detail by slug |
| POST | `/product` | Public | Create one product or a list of products |
| POST | `/product/:productId/image` | Public | Upload product images (multipart) |
| DELETE | `/product/:productId/image/:imageId` | Public | Delete a product image |
| PATCH | `/product/:productId/image/:imageId/main` | Public | Set an image as main |
| PATCH | `/product/:productId` | Public | Update product fields |
| DELETE | `/product/:productId` | Public | Delete product |
| POST | `/product/:productId/variant` | Public | Add variant |
| PATCH | `/product/:productId/variant/:variantId` | Public | Update variant |
| DELETE | `/product/:productId/variant/:variantId` | Public | Delete variant |
| PATCH | `/product/:productId/isActive` | Public | Toggle product active flag |
| PATCH | `/product/:productId/:variantId/isActive` | Public | Toggle variant active flag |

### GET `/product`
Query params:
| Param | Type | Default | Rules / Notes |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `12` | `1..50` |
| `search` | string | — | matches `title`, `shortDescription`, `description` (case-insensitive) |
| `categoryId` | int | — | positive integer |
| `collectionId` | int | — | positive integer |
| `minPrice` | int | — | `>= 0` (variant price filter) |
| `maxPrice` | int | — | `>= 0` (variant price filter) |
| `inStock` | `"true"`/`"false"` | — | if `true`, only variants with `stock > 0` |
| `isActive` | `"true"`/`"false"` | — | product active filter |
| `minRate` | number | — | `0..5` |
| `sort` | string | `"newest"` | `"newest"`, `"price_asc"`, `"price_desc"`, `"rate"`, `"popular"` |

- Only products that have at least one active variant are returned.
- If authenticated (optional auth), each product includes an `isFavorites` flag for the current user.

Response `200`:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "title": "Perfume A",
      "slug": "perfume-a",
      "shortDescription": "text or null",
      "rateAvg": 4.5,
      "rateCount": 12,
      "images": [{ "id": "uuid", "url": "...", "alt": null, "sortOrder": 0, "isMain": true, "productId": "uuid", "createdAt": "..." }],
      "favorites": [{ "productId": "uuid" }],
      "variants": [{ "id": "uuid", "title": "50ml", "price": 1000, "discount": 0, "stock": 5, "isDefault": true }],
      "isFavorites": true,
      "minPrice": 1000,
      "maxPrice": 1000,
      "inStock": true
    }
  ],
  "meta": { "page": 1, "limit": 12, "total": 1, "totalPage": 1 }
}
```
- `images` contains only main images (`isMain: true`).
- `variants` contains only active variants.
- `minPrice` / `maxPrice` are computed from `price - (discount ?? 0)`; `null` if no variants.
- `favorites` is `false` when the request is unauthenticated.
- `price_asc` / `price_desc` sort by computed `minPrice`.

### GET `/product/:productId`
Response `200`: `data` is the product with:
- all scalar fields (`id`, `title`, `slug`, `shortDescription`, `description`, `details`, `howToUse`, `Warning`, `rateAvg`, `rateCount`, `isActive`, `createdAt`, `updatedAt`)
- `comments`: array (fields `id`, `rate`, `content`, `like`, `dislike`, `createdAt`, `updatedAt`; `userId` and `productId` are omitted)
- `variants`: ordered by `price` ascending
- `images`: ordered by `sortOrder` ascending
- `categories`: `[{ "category": { "id": 1, "title": "...", "slug": "...", "imageUrl": null } }]`

Note: the current controller returns `data: null` (HTTP 200) when the product is not found.

### GET `/product/slug/:slug`
Same response shape as `GET /product/:productId`. Returns `data: null` if not found.

### POST `/product`
Accepts **either one product object or an array of product objects**.

Single object body:
```json
{
  "title": "Perfume A",
  "shortDescription": "optional",
  "description": "required description",
  "details": { "notes": ["vanilla"] },
  "howToUse": "optional",
  "warning": "optional",
  "isActive": true,
  "variants": [
    {
      "title": "50ml",
      "sku": "A-50",
      "volume": "50ml",
      "price": 1000,
      "discount": 0,
      "stock": 5,
      "isDefault": false,
      "isActive": true
    }
  ],
  "categoryIds": [1, 2]
}
```
Field rules:
- `title`: string, min 2
- `description`: string, min 1
- `details`: object (any JSON), optional
- `isActive`: boolean, default `true`
- `variants`: array, min 1
  - `title` min 1, `sku` min 1, `volume` optional
  - `price`: int `>= 0`
  - `discount`: int `>= 0`, must be `<= price`
  - `stock`: int `>= 0`, default `0`
  - `isDefault`: boolean, default `false` (if no variant is marked default, the first one becomes default)
  - `isActive`: boolean, default `true`
  - SKUs must be unique inside one product; at most one `isDefault: true`
- `categoryIds`: array of positive ints, default `[]` (all must exist)

Bulk body: an array of the objects above:
```json
[
  { "title": "Perfume A", "description": "...", "variants": [ ... ], "categoryIds": [1] },
  { "title": "Perfume B", "description": "...", "variants": [ ... ], "categoryIds": [1] }
]
```

Behavior:
- `slug` is generated automatically from `title` (`slugify`).
- All products in a bulk request are created in one transaction: if any fails, nothing is created.
- Duplicate slugs inside the batch are rejected.

Response `201`:
- Single input → `data` is the created product object.
- Array input → `data` is an array of created product objects.
- Each created product includes `variants`, `images`, `categories` (with `category`), `collections` (with `collection`).
- `message`: `"Product created"` (single) or `"Products created"` (array).

Errors:
- `400 VALIDATION_ERROR`
- `400 CATEGORY_NOT_FOUND` — some `categoryIds` do not exist
- `409 SKU_EXISTS` — duplicate SKU
- `409 SLUG_EXISTS` — duplicate slug
- `409 DUPLICATE` — other unique conflict

### POST `/product/:productId/image`
- `Content-Type: multipart/form-data`
- File field name: `images` (up to 10 files per request; each file max 5 MB; allowed MIME types: `image/jpeg`, `image/png`, `image/webp`)
- Optional text field `alts`: string or array of strings (one alt per image)
- A product can have at most 10 images in total.
- If the product has no main image yet, the first uploaded image becomes main.

Response `201`:
```json
{
  "success": true,
  "message": "Image uploaded",
  "data": [{ "id": "uuid", "productId": "uuid", "url": "https://...", "alt": null, "isMain": true, "sortOrder": 0, "createdAt": "..." }]
}
```
Errors: `400 FILE_REQUIRED`, `404 PRODUCT_NOT_FOUND`, `400 IMAGE_LIMIT_EXCEEDED`, `400 INVALID_FILE_TYPE`.

### DELETE `/product/:productId/image/:imageId`
- Deletes the image row and the file from storage.
- If the deleted image was main, the next image (by `sortOrder`) becomes main.

Response `200`: `{ "success": true, "message": "Image deleted", "data": null }`
Errors: `404 IMAGE_NOT_FOUND`.

### PATCH `/product/:productId/image/:imageId/main`
- Makes the given image the only main image.

Response `200`: `data` is the updated image object, `message: "Main image updated"`.
Errors: `404 IMAGE_NOT_FOUND`.

### PATCH `/product/:productId`
Body: any subset of:
```json
{
  "title": "string",
  "description": "string",
  "shortDescription": "string",
  "details": "string",
  "howToUse": "string",
  "warning": "string | null",
  "isActive": true,
  "categoryIds": [1, 2]
}
```
- At least one field is required.
- `categoryIds`, if provided, must have at least 1 item and all categories must exist; existing relations are replaced.
- The slug is intentionally **not** changed on update.
- Note: in this update schema `details` is validated as a string (unlike create where it is an object).

Response `200`: `data` is the updated product with `variants`, `images`, `categories`; `message: "Product updated"`.
Errors: `404 PRODUCT_NOT_FOUND`, `404 CATEGORY_NOT_FOUND`.

### DELETE `/product/:productId`
Deletes the product, its images (and files), variants, category/collection relations.

Response `200`: `{ "success": true, "message": "Product deleted", "data": null }`
Errors: `404 PRODUCT_NOT_FOUND`.

### POST `/product/:productId/variant`
Body:
```json
{
  "sku": "A-50",
  "title": "50ml",
  "volume": "50ml",
  "price": 1000,
  "discount": 0,
  "stock": 5
}
```
- `sku`: 1..64 chars; `title`: 1..100; `volume`: 1..20 (required here)
- `price`: int `>= 0`
- `discount`: int `0..100`, default `0`
- `stock`: int `>= 0`, default `0`

Response: `data` is the created variant, `message: "Variant created"` (note: the actual HTTP status is `200`).
Errors: `404 PRODUCT_NOT_FOUND`, `409 SKU_EXISTS` (unique conflict).

### PATCH `/product/:productId/variant/:variantId`
Body: any subset of `{ sku, title, volume, price, discount, stock }`, at least one field.

Response `200`: `data` is the updated variant, `message: "Variant updated"`.
Errors: `404 VARIANT_NOT_FOUND`.

### DELETE `/product/:productId/variant/:variantId`
- A product must keep at least one variant.

Response `200`: `{ "success": true, "message": "Variant deleted", "data": null }`
Errors: `404 VARIANT_NOT_FOUND`, `409 LAST_VARIANT`.

### PATCH `/product/:productId/isActive`
Toggles `isActive` on the product.

Response `200`: `{ "success": true, "message": "product active situation changed", "data": null }`
Errors: `404 PRODUCT_NOT_FOUND`.

### PATCH `/product/:productId/:variantId/isActive`
Toggles `isActive` on the variant.

Response `200`: `{ "success": true, "message": "product active situation changed", "data": null }`
Errors: `404 VARIANT_NOT_FOUND`.

---

## 5. Categories — `/category`

> Note: category endpoints currently do not require authentication.

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/category` | Public | Paginated categories |
| POST | `/category` | Public | Create one category or a list of categories |
| DELETE | `/category/:categoryId` | Public | Delete category |
| POST | `/category/:categoryId/product/:productId` | Public | Add product to category |
| DELETE | `/category/:categoryId/product/:productId` | Public | Remove product from category |

### GET `/category`
Query params:
| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `20` | `1..100` |
| `search` | string | — | matches `title` or `slug` |
| `parentId` | int | — | positive int |
| `root` | `"true"`/`"false"` | — | if `true`, only root categories (`parentId = null`) |
| `isActive` | `"true"`/`"false"` | — | active filter |
| `sort` | string | `"newest"` | `"newest"`, `"oldest"`, `"title"` |

Response `200`: `data` is an array of category objects including `_count: { products, children }`, plus pagination `meta`.
Note: the category list computes `totalPage` as `Math.ceil(total / page)` (different from other endpoints); rely on `total` and `limit` for client-side pagination if needed.

### POST `/category`
Accepts **either one category object or an array of category objects**.

Category object:
```json
{
  "title": "Perfumes",
  "description": "All perfumes",
  "parentId": 1
}
```
- `title`: string, min 3
- `description`: string, min 5
- `parentId`: optional positive integer

Bulk example:
```json
[
  { "title": "Perfumes", "description": "All perfumes" },
  { "title": "Colognes", "description": "All colognes", "parentId": 1 }
]
```

Behavior:
- `slug` is generated from `title`.
- Bulk creation is transactional; duplicate slugs in the batch or already existing slugs are rejected.

Response `200`:
- Single input → `data` is the created category, `message: "category created successfully"`.
- Array input → `data` is an array of created categories, `message: "categories created successfully"`.

Errors: `400 VALIDATION_ERROR`, `409 CATEGORY_EXIST` (or `CATEGORY_EXISTS`).

### DELETE `/category/:categoryId`
- `categoryId` is a positive integer.

Response `200`: `{ "success": true, "message": "category removed successfully", "data": null }`
Errors: `404 CATEGORY_NOT_FOUND`.

### POST `/category/:categoryId/product/:productId`
- `categoryId` positive integer, `productId` UUID/string.

Response `200`: `{ "success": true, "message": "product added to category successfully", "data": null }`
Errors: `404 PRODUCT_NOT_FOUND`, `404 CATEGORY_NOT_FOUND`, `409 PRODUCT_CATEGORY_NOT_EXIST` (already added).

### DELETE `/category/:categoryId/product/:productId`
Response `200`: `{ "success": true, "message": "product removed from the category", "data": null }`
Errors: `404 PRODUCT_CATEGORY_NOT_FOUND`.

---

## 6. Comments — `/product/comment`

All endpoints require **Auth**.

| Method | Path | Description |
|---|---|---|
| POST | `/product/comment` | Create comment |
| PUT | `/product/comment/:commentId` | Edit own comment |
| DELETE | `/product/comment/:commentId` | Delete own comment |
| POST | `/product/comment/:commentId/like` | Toggle like on comment |
| POST | `/product/comment/:commentId/dislike` | Toggle dislike on comment |

### POST `/product/comment`
Body:
```json
{
  "productId": "uuid",
  "content": "Great perfume",
  "rate": 5
}
```
- `content`: min 5 chars
- `rate`: integer `1..5`
- `productId`: UUID

Response `200`: `{ "success": true, "message": "comment successfully", "data": null }`

### PUT `/product/comment/:commentId`
Body: `{ "content": "min 5 chars", "rate": 1..5 }`
- Only the comment owner can edit.

Response `200`: `{ "success": true, "message": "comment edited successfully", "data": null }`
Errors: `404 COMMENT_NOT_FOUND`.

### DELETE `/product/comment/:commentId`
- Only the comment owner can delete.

Response `200`: `{ "success": true, "message": "comment removed successfully", "data": null }`
Errors: `404 COMMENT_NOT_FOUND`.

### POST `/product/comment/:commentId/like`
- Toggles the user's like. If the user had disliked it, the reaction switches to like. Calling again removes the like.

Response `200`: `{ "success": true, "message": "comment liked" | "like removed", "data": null }`

### POST `/product/comment/:commentId/dislike`
- Same toggle behavior for dislike.

Response `200`: `{ "success": true, "message": "comment disliked" | "dislike removed", "data": null }`

### GET `/product/comment/good` (Public)
Returns approved comments (`check: true`) for the landing page.

Query params:
| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `20` | `1..100` |
| `rate` | int | — | `1..5` |
| `sort` | string | `"newest"` | `"newest"`, `"oldest"` |

Response `200`: `data` is an array of comments with `user { id, firstName, lastName }`, `product { id, title, slug, images(main) }`, `replies`, plus pagination `meta`.

### GET `/product/comment/admin/all` (Admin)
Query params:
| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `20` | `1..100` |
| `check` | `"true"`/`"false"` | — | filter by approved flag |
| `rate` | int | — | `1..5` |
| `search` | string | — | matches `content` |
| `sort` | string | `"newest"` | `"rate_desc"`, `"rate_asc"`, `"newest"`, `"oldest"` |

Response `200`: array of comments (with `user`, `product`, `replies`) plus pagination `meta`.

### GET `/product/comment/admin/product/:productId` (Admin)
- `productId` UUID.
- Same filters as `/admin/all` (`check`, `rate`, `search`, `sort`, `page`, `limit`), scoped to one product.

Errors: `404 PRODUCT_NOT_FOUND`.

### POST `/product/comment/:commentId/reply` (Admin)
Body: `{ "message": "min 1 char" }` (max 1000).

Response `201`: `data` is the created reply with `author { id, firstName, lastName }`, `message: "reply created successfully"`.
Errors: `404 COMMENT_NOT_FOUND`.

### PATCH `/product/comment/admin/:commentId/check` (Admin)
Body: `{ "check": true }` or `{ "check": false }` — show/hide comment.
- New comments default to `check: false`.

Response `200`: `data` is the updated comment, `message: "comment shown" | "comment hidden"`.
Errors: `404 COMMENT_NOT_FOUND`.

### DELETE `/product/comment/admin/:commentId` (Admin)
Deletes any comment (and its replies/likes).

Response `200`: `{ "success": true, "message": "comment removed successfully", "data": null }`
Errors: `404 COMMENT_NOT_FOUND`.

---

## 7. Favorites — `/favorite`

All endpoints require **Auth**.

| Method | Path | Description |
|---|---|---|
| POST | `/favorite/:productId` | Toggle product in favorites |
| GET | `/favorite` | Paginated list of favorite products |

### POST `/favorite/:productId`
- Adds the product to favorites if not present, removes it if present.

Response `200`:
```json
{
  "success": true,
  "message": "the product added to favorite list",
  "data": null
}
```
`message` is either `"the product added to favorite list"` or `"the product remove from favorite list"`.

### GET `/favorite`
Query params: `page` (default 1), `limit` (default 12, max 50).

Response `200`:
```json
{
  "success": true,
  "data": [
    {
      "product": {
        "id": "uuid",
        "title": "...",
        "slug": "...",
        "shortDescription": "...",
        "rateAvg": 4.5,
        "rateCount": 3,
        "images": [{ "id": "uuid", "url": "...", "isMain": true }],
        "variants": [{ "id": "uuid", "title": "50ml", "price": 1000, "discount": 0, "stock": 5, "isDefault": true }]
      }
    }
  ],
  "meta": { "page": 1, "limit": 12, "total": 1, "totalPage": 1 }
}
```

---

## 7.1 Cart — `/cart`

All endpoints require **Auth**. The cart is scoped to the authenticated user. `GET /cart` is cached in Redis (`cart:<userId>`, 300s); every add/edit/delete clears that user's cache.

| Method | Path | Description |
|---|---|---|
| GET | `/cart` | Get the current user's cart |
| POST | `/cart` | Add a product variant to the cart (increments if already present) |
| PATCH | `/cart/:cartId` | Edit quantity of a cart item |
| DELETE | `/cart/:cartId` | Remove one item from the cart |
| DELETE | `/cart` | Clear the whole cart |

### POST `/cart`
Body:
```json
{
  "productId": "uuid",
  "variantId": "uuid",
  "quantity": 2
}
```
- `productId`, `variantId`: UUIDs; the variant must belong to the given product.
- `quantity`: integer `1..20`, default `1`.
- The variant and its product must be active.
- If the variant is already in the cart, `quantity` is added to the existing amount.
- The resulting total quantity must not exceed variant `stock`.

Response `201`:
```json
{
  "success": true,
  "message": "Product added to cart",
  "data": {
    "id": "cart-item-uuid",
    "quantity": 2,
    "variantId": "uuid",
    "productId": "uuid",
    "unitPrice": 1000,
    "lineTotal": 2000,
    "inStock": true,
    "variant": { "id": "uuid", "title": "50ml", "sku": "A-50", "volume": "50ml", "price": 1000, "discount": 0, "stock": 5, "isActive": true, "isDefault": true },
    "product": { "id": "uuid", "title": "Perfume A", "slug": "perfume-a", "shortDescription": "text or null", "isActive": true, "image": { "id": "uuid", "url": "...", "alt": null } }
  }
}
```
- `unitPrice = variant.price - (variant.discount ?? 0)`; `lineTotal = unitPrice * quantity`.
- `product.image` is the main image or `null`.

Errors: `400 VALIDATION_ERROR`, `404 VARIANT_NOT_FOUND`, `400 VARIANT_NOT_AVAILABLE`, `409 OUT_OF_STOCK`.

### GET `/cart`
Response `200`:
```json
{
  "success": true,
  "data": {
    "items": [ /* same item shape as POST /cart */ ],
    "totalItems": 2,
    "totalQuantity": 3,
    "subtotal": 5000
  }
}
```
- `totalItems` is the number of distinct cart lines; `totalQuantity` is the sum of quantities; `subtotal` is the sum of `lineTotal`.

### PATCH `/cart/:cartId`
- `cartId` is the cart item UUID (from `GET /cart` → `items[].id`).
- Body: `{ "quantity": 3 }` (integer `1..20`).

Response `200`: `data` is the updated cart item, `message: "Cart item updated"`.
Errors: `404 CART_ITEM_NOT_FOUND`, `400 VARIANT_NOT_AVAILABLE`, `409 OUT_OF_STOCK`.

### DELETE `/cart/:cartId`
Response `200`: `{ "success": true, "message": "Product removed from cart", "data": null }`
Errors: `404 CART_ITEM_NOT_FOUND`.

### DELETE `/cart`
- Removes every item in the user's cart.

Response `200`: `{ "success": true, "message": "Cart cleared", "data": null }`

---

## 8. Orders — `/order`

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/order` | Auth | Create order and get payment URL |
| GET | `/order` | Auth | Current user's orders |
| GET | `/order/all` | Admin | All orders |
| GET | `/order/:orderId` | Auth (owner or Admin) | Order detail |
| PATCH | `/order/:orderId/cancel` | Auth (owner) | Cancel unpaid order |
| PATCH | `/order/:orderId/status` | Admin | Change order status |
| GET | `/order/payment/callback` | Public | Payment gateway callback |

### POST `/order`
Request body:
```json
{
  "items": [
    { "variantId": "uuid", "quantity": 1 }
  ],
  "shippingMethodId": "uuid",
  "discountCode": "OPTIONAL_CODE",
  "receiverName": "Ali Rezaei",
  "receiverPhone": "09123456789",
  "province": "Tehran",
  "city": "Tehran",
  "addressLine": "Street, number, unit",
  "postalCode": "1234567890",
  "note": "optional note"
}
```
Field rules:
- `items`: min 1; each `variantId` UUID, `quantity` int `1..20`; `variantId` must be unique within the order
- `shippingMethodId`: UUID of an active shipping method
- `discountCode`: optional string
- `receiverName`: 2..100 chars
- `receiverPhone`: `/^09\d{9}$/`
- `province`, `city`: non-empty strings (plain text)
- `addressLine`: min 5 chars
- `postalCode`: exactly 10 digits
- `note`: optional, max 500 chars

Behavior:
- Stock is checked and decremented atomically.
- Discount code is validated (active, date window, usage limit, minimum order amount).
- Prices are computed server-side: `unitPrice = variant.price - (variant.discount ?? 0)`.

Response `201`:
```json
{
  "success": true,
  "message": "Order created, redirect user to paymentUrl",
  "data": {
    "order": { "id": "uuid", "status": "Processing", "totalPrice": 105000, "items": [ ... ] },
    "paymentUrl": "https://gateway.zarinpal.com/..."
  }
}
```
- Frontend should redirect the browser to `data.paymentUrl` to pay.

Errors:
- `404 SHIPPING_METHOD_NOT_FOUND`
- `404 VARIANT_NOT_FOUND`
- `409 OUT_OF_STOCK`
- `400 DISCOUNT_INVALID` / `DISCOUNT_EXPIRED` / `DISCOUNT_LIMIT_REACHED` / `DISCOUNT_MIN_AMOUNT`

### GET `/order`
Query params:
| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `10` | `1..50` |
| `status` | string | — | `"Processing"` \| `"SHipping"` \| `"Completed"` \| `"Cancelled"` |
| `sort` | string | `"desc"` | `"asc"` \| `"desc"` by `createdAt` |

Response `200`: `data` is an array of orders, each including `items` and `payment: { status, amount, paidAt }`; plus pagination `meta`.

### GET `/order/all`
- Admin only. Same query and response as `GET /order`, but returns all users' orders.

### GET `/order/:orderId`
- `orderId` UUID.
- A normal user can only access their own order; Admin can access any.

Response `200`: `data` is the order with `items`, `payment` (`authority` field omitted), `shippingMethod`.
Errors: `404 ORDER_NOT_FOUND`.

### PATCH `/order/:orderId/cancel`
- Only the owner can cancel, and only when `status === "Processing"` and payment status is `"Pending"`.
- Restores stock and discount usage.

Response `200`: `{ "success": true, "message": "order cancelled successfully", "data": null }`
Errors: `404 ORDER_NOT_FOUND`, `409 ORDER_NOT_CANCELLABLE`.

### PATCH `/order/:orderId/status`
- Admin only.
- Body:
```json
{ "status": "SHipping" }
```
- Allowed values: `"SHipping"`, `"Completed"`.
- Order must be paid. Transitions: `Processing -> SHipping`, `SHipping -> Completed`.

Response `200`: `data` is the updated order, `message: "order status updated"`.
Errors: `404 ORDER_NOT_FOUND`, `409 ORDER_NOT_PAID`, `409 INVALID_STATUS_CHANGE`.

### GET `/order/payment/callback`
- Payment gateway redirects the user's browser here with query params `Authority` and `Status`.
- Not called by frontend JS; the response is JSON: `data: { orderId, status: "Paid" | "Failed" | "Pending" | "Cancelled", refId }`, `message: "payment successful"` or `"payment failed"`.
- Errors: `404 PAYMENT_NOT_FOUND`.

---

## 9. Shipping methods — `/shipping-method`

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/shipping-method` | Optional auth | Paginated shipping methods |
| GET | `/shipping-method/:shippingId` | Optional auth | One shipping method |
| POST | `/shipping-method` | Admin | Create |
| PATCH | `/shipping-method/:shippingId` | Admin | Update |
| DELETE | `/shipping-method/:shippingId` | Admin | Delete |

### GET `/shipping-method`
Query params:
| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `20` | `1..100` |
| `search` | string | — | matches `title` |
| `isActive` | `"true"`/`"false"` | — | only respected for Admin; non-admin always sees active only |
| `sort` | string | `"newest"` | `"newest"`, `"oldest"`, `"price_asc"`, `"price_desc"` |

Response `200`: `data` is an array of shipping method objects (`id`, `title`, `description`, `price`, `isActive`, `createdAt`, `updatedAt`), plus `meta`.

### GET `/shipping-method/:shippingId`
- `shippingId` UUID. Non-admin gets `404` for inactive methods.

Response `200`: `data` is the shipping method.
Errors: `404 SHIPPING_METHOD_NOT_FOUND`.

### POST `/shipping-method`
Accepts **either one shipping method object or an array of shipping method objects**.

Single object body:
```json
{
  "title": "Express",
  "description": "optional",
  "price": 50000,
  "isActive": true
}
```
- `title`: 2..100 chars
- `description`: optional, 1..500 chars
- `price`: int `>= 0`
- `isActive`: default `true`

Bulk body: an array of the objects above (created in one transaction).

Response `201`:
- Single input → `data` is the created shipping method, `message: "Shipping method created"`.
- Array input → `data` is an array of created shipping methods, `message: "Shipping methods created"`.

### PATCH `/shipping-method/:shippingId`
Body: any subset of `{ title, description (string or null), price, isActive }`, at least one field.

Response `200`: `data` is the updated shipping method, `message: "Shipping method updated"`.
Errors: `404 SHIPPING_METHOD_NOT_FOUND`.

### DELETE `/shipping-method/:shippingId`
Response `200`: `{ "success": true, "message": "Shipping method deleted", "data": null }`
Errors: `404 SHIPPING_METHOD_NOT_FOUND`.

---

## 10. Discount codes — `/discount`

All endpoints require **Auth + Admin**.

| Method | Path | Description |
|---|---|---|
| GET | `/discount` | Paginated discount codes |
| GET | `/discount/:discountId` | One discount code |
| POST | `/discount` | Create |
| PATCH | `/discount/:discountId` | Update |
| DELETE | `/discount/:discountId` | Delete |

### GET `/discount`
Query params:
| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `20` | `1..100` |
| `search` | string | — | matches `code` |
| `type` | string | — | `"Percent"` \| `"Fixed"` |
| `isActive` | `"true"`/`"false"` | — | active filter |
| `sort` | string | `"newest"` | `"newest"`, `"oldest"` |

Response `200`: `data` is an array of discount objects (`id`, `code`, `type`, `value`, `minOrderAmount`, `usageLimit`, `usedCount`, `startAt`, `expireAt`, `isActive`, `createdAt`, `updatedAt`), plus `meta`.

### GET `/discount/:discountId`
- `discountId` UUID.
- Response `data` includes `_count: { orders }`.

Errors: `404 DISCOUNT_NOT_FOUND`.

### POST `/discount`
Body:
```json
{
  "code": "SUMMER10",
  "type": "Percent",
  "value": 10,
  "minOrderAmount": 100000,
  "usageLimit": 100,
  "startAt": "2026-01-01T00:00:00.000Z",
  "expireAt": "2026-12-31T23:59:59.000Z",
  "isActive": true
}
```
Rules:
- `code`: 3..50 chars
- `type`: `"Percent"` or `"Fixed"`
- `value`: positive int; for `Percent` must be `<= 100`
- `minOrderAmount`: optional int `>= 0`
- `usageLimit`: optional positive int
- `startAt`, `expireAt`: optional ISO date strings; if both given, `expireAt > startAt`
- `isActive`: default `true`

Response `201`: `data` is the created discount code, `message: "Discount code created"`.
Errors: `409 DISCOUNT_EXISTS`, `400 VALIDATION_ERROR`.

### PATCH `/discount/:discountId`
Body: any subset of the create fields; `minOrderAmount`, `usageLimit`, `startAt`, `expireAt` can be set to `null`. At least one field.

Response `200`: `data` is the updated discount code, `message: "Discount code updated"`.
Errors: `404 DISCOUNT_NOT_FOUND`, `400 DISCOUNT_VALUE_INVALID`, `400 DISCOUNT_DATE_INVALID`, `400 DISCOUNT_LIMIT_INVALID`, `409 DISCOUNT_EXISTS`.

### DELETE `/discount/:discountId`
Response `200`: `{ "success": true, "message": "Discount code deleted", "data": null }`
Errors: `404 DISCOUNT_NOT_FOUND`.

---

## 11. Provinces — `/province`

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/province` | Optional auth | Paginated provinces |
| GET | `/province/:provinceId` | Optional auth | Province with cities |
| POST | `/province` | Admin | Create |
| PATCH | `/province/:provinceId` | Admin | Update |
| DELETE | `/province/:provinceId` | Admin | Delete |

### GET `/province`
Query params:
| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `50` | `1..100` |
| `search` | string | — | matches `name` |
| `isActive` | `"true"`/`"false"` | — | only respected for Admin; non-admin sees active only |
| `sort` | string | `"name"` | `"name"`, `"newest"`, `"oldest"` |

Response `200`: `data` is an array of provinces including `_count: { cities }`, plus `meta`.

### GET `/province/:provinceId`
- `provinceId` UUID. Includes `cities` (for non-admin only active cities; for Admin all cities).
- Non-admin gets `404` for inactive provinces.

Errors: `404 PROVINCE_NOT_FOUND`.

### POST `/province`
Accepts **either one province object or an array of province objects**.

Single object body: `{ "name": "Tehran", "isActive": true }`
- `name`: 2..100 chars, unique; `isActive`: default `true`

Bulk body: an array of the objects above, e.g. `[{ "name": "Tehran" }, { "name": "Fars" }]` (created in one transaction; duplicate names in the batch or DB are rejected).

Response `201`:
- Single input → `data` is the created province, `message: "Province created"`.
- Array input → `data` is an array of created provinces, `message: "Provinces created"`.

Errors: `409 PROVINCE_EXISTS`.

### PATCH `/province/:provinceId`
Body: any subset of `{ name, isActive }`, at least one field.

Response `200`: `data` is the updated province, `message: "Province updated"`.
Errors: `404 PROVINCE_NOT_FOUND`, `409 PROVINCE_EXISTS`.

### DELETE `/province/:provinceId`
Response `200`: `{ "success": true, "message": "Province deleted", "data": null }`
Errors: `404 PROVINCE_NOT_FOUND`.

---

## 12. Cities — `/city`

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/city` | Optional auth | Paginated cities |
| GET | `/city/:cityId` | Optional auth | City with province |
| POST | `/city` | Admin | Create |
| PATCH | `/city/:cityId` | Admin | Update |
| DELETE | `/city/:cityId` | Admin | Delete |

### GET `/city`
Query params:
| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | int | `1` | `>= 1` |
| `limit` | int | `50` | `1..100` |
| `search` | string | — | matches `name` |
| `provinceId` | uuid | — | filter by province |
| `isActive` | `"true"`/`"false"` | — | only respected for Admin; non-admin sees active cities in active provinces |
| `sort` | string | `"name"` | `"name"`, `"newest"`, `"oldest"` |

Response `200`: `data` is an array of cities including `province: { id, name }`, plus `meta`.

### GET `/city/:cityId`
- `cityId` UUID. Includes `province: { id, name, isActive }`.
- Non-admin gets `404` for inactive cities or cities in inactive provinces.

Errors: `404 CITY_NOT_FOUND`.

### POST `/city`
Accepts **either one city object or an array of city objects**.

Single object body: `{ "name": "Tehran", "provinceId": "uuid", "isActive": true }`
- `name`: 2..100 chars; `provinceId`: UUID of existing province; `isActive`: default `true`
- City name is unique per province.

Bulk body: an array of the objects above (created in one transaction; every `provinceId` must exist, duplicate `(provinceId, name)` pairs in the batch are rejected).

Response `201`:
- Single input → `data` is the created city, `message: "City created"`.
- Array input → `data` is an array of created cities, `message: "Cities created"`.

Errors: `404 PROVINCE_NOT_FOUND`, `409 CITY_EXISTS`.

### PATCH `/city/:cityId`
Body: any subset of `{ name, provinceId, isActive }`, at least one field.

Response `200`: `data` is the updated city, `message: "City updated"`.
Errors: `404 CITY_NOT_FOUND`, `404 PROVINCE_NOT_FOUND`, `409 CITY_EXISTS`.

### DELETE `/city/:cityId`
Response `200`: `{ "success": true, "message": "City deleted", "data": null }`
Errors: `404 CITY_NOT_FOUND`.

---

## 13. Health / misc

| Method | Path | Response |
|---|---|---|
| GET | `/health` | `200 { "status": "ok" }` (not wrapped in envelope) |
| GET | `/` | `200` HTML info page |

---

## 14. Key data shapes

### Product (list item)
```ts
{
  id: string;
  title: string;
  slug: string;
  shortDescription: string | null;
  rateAvg: number;
  rateCount: number;
  images: ProductImage[];        // main image only in list
  favorites?: { productId: string }[] | false;
  variants: { id: string; title: string; price: number; discount: number | null; stock: number; isDefault: boolean }[];
  isFavorites: boolean;
  minPrice: number | null;       // price - discount
  maxPrice: number | null;
  inStock: boolean;
}
```

### ProductVariant
```ts
{
  id: string;
  productId: string;
  title: string;
  sku: string;
  volume: string | null;
  price: number;
  discount: number | null;
  stock: number;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
```

### ProductImage
```ts
{
  id: string;
  productId: string;
  url: string;
  alt: string | null;
  sortOrder: number;
  isMain: boolean;
  createdAt: string;
}
```

### Category
```ts
{
  id: number;
  title: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  parentId: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  // list also has: _count: { products: number; children: number }
}
```

### Order
```ts
{
  id: string;
  userId: string;
  status: "Processing" | "SHipping" | "Completed" | "Cancelled";
  items: OrderItem[];
  payment?: { status: "Pending" | "Paid" | "Failed" | "Cancelled"; amount: number; paidAt: string | null };
  shippingMethodId: string | null;
  shippingMethod?: ShippingMethod;
  discountCodeId: string | null;
  subtotalPrice: number;
  shippingPrice: number;
  discountAmount: number;
  totalPrice: number;
  receiverName: string;
  receiverPhone: string;
  province: string;
  city: string;
  addressLine: string;
  postalCode: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}
```

### OrderItem
```ts
{
  id: string;
  orderId: string;
  productId: string;
  variantId: string;
  productTitle: string;
  variantTitle: string | null;
  unitPrice: number;
  quantity: number;
  totalPrice: number;
  createdAt: string;
}
```

### ShippingMethod
```ts
{ id: string; title: string; description: string | null; price: number; isActive: boolean; createdAt: string; updatedAt: string }
```

### DiscountCode
```ts
{
  id: string;
  code: string;
  type: "Percent" | "Fixed";
  value: number;
  minOrderAmount: number | null;
  usageLimit: number | null;
  usedCount: number;
  startAt: string | null;
  expireAt: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
```

### Province
```ts
{ id: string; name: string; isActive: boolean; createdAt: string; updatedAt: string; cities?: City[]; _count?: { cities: number } }
```

### City
```ts
{ id: string; name: string; provinceId: string; isActive: boolean; createdAt: string; updatedAt: string; province?: { id: string; name: string; isActive?: boolean } }
```

### Comment (embedded in product detail)
```ts
{ id: string; rate: number; content: string; like: number; dislike: number; createdAt: string; updatedAt: string }
```

---

## 15. Frontend fetch helper (example)

```ts
const BASE_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000";

let accessToken: string | null = null;

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isFormData = options.body instanceof FormData;

  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    credentials: "include", // sends the refreshToken cookie
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(options.headers ?? {}),
    },
  });

  const json = await res.json();

  if (!res.ok || json.success === false) {
    const err = new Error(json.message ?? "Request failed");
    (err as any).status = res.status;
    (err as any).code = json.error?.code;
    (err as any).details = json.error?.details;
    throw err;
  }

  return json as T;
}

// Example: login flow
async function login(phoneNumber: string, otpCode: string) {
  await apiFetch("/auth/login", {
    method: "POST",
    body: JSON.stringify({ phoneNumber }),
  });

  const res = await apiFetch<{ data: { accessToken: string; user: { userId: string; role: string } } }>(
    "/auth/login/otpCode",
    { method: "POST", body: JSON.stringify({ phoneNumber, otpCode }) }
  );
  accessToken = res.data.accessToken;
  return res.data.user;
}

// Refresh the access token when it expires (15m)
async function refresh() {
  const res = await apiFetch<{ data: { accessToken: string } }>("/auth/refresh", { method: "POST" });
  accessToken = res.data.accessToken;
}
```

Notes for frontend implementation:
- Always send `credentials: "include"` so the `refreshToken` cookie is stored/sent.
- Attach `Authorization: Bearer <accessToken>` to protected endpoints.
- When a protected call returns `401`, try `POST /auth/refresh` once, then retry.
- For `POST /product/:productId/image`, build a `FormData` and append files under the field name `images` (repeat the field for multiple files); do not set `Content-Type` manually.
- For bulk create, send a JSON array as the body to `POST /product`, `POST /category`, `POST /province`, `POST /city`, or `POST /shipping-method`.
- After creating an order, redirect the browser to `data.paymentUrl`.
- Enum values are case-sensitive: `"SHipping"` (capital S, capital H, lowercase ipping), `"DisLike"`, `"Percent"`, `"Fixed"`, roles `"User"` / `"Admin"`.

---

## 16. Quick endpoint index

| Method | Path | Auth |
|---|---|---|
| GET | `/health` | Public |
| POST | `/auth/login` | Public |
| POST | `/auth/login/otpCode` | Public |
| POST | `/auth/refresh` | Cookie |
| GET | `/auth/logout` | Auth |
| GET | `/user` | Auth |
| GET | `/user/:userId` | Auth |
| GET | `/product` | Optional auth |
| GET | `/product/:productId` | Public |
| GET | `/product/slug/:slug` | Public |
| POST | `/product` | Public |
| POST | `/product/:productId/image` | Public |
| DELETE | `/product/:productId/image/:imageId` | Public |
| PATCH | `/product/:productId/image/:imageId/main` | Public |
| PATCH | `/product/:productId` | Public |
| DELETE | `/product/:productId` | Public |
| POST | `/product/:productId/variant` | Public |
| PATCH | `/product/:productId/variant/:variantId` | Public |
| DELETE | `/product/:productId/variant/:variantId` | Public |
| PATCH | `/product/:productId/isActive` | Public |
| PATCH | `/product/:productId/:variantId/isActive` | Public |
| GET | `/category` | Public |
| POST | `/category` | Public |
| DELETE | `/category/:categoryId` | Public |
| POST | `/category/:categoryId/product/:productId` | Public |
| DELETE | `/category/:categoryId/product/:productId` | Public |
| GET | `/product/comment/good` | Public |
| GET | `/product/comment/admin/all` | Admin |
| GET | `/product/comment/admin/product/:productId` | Admin |
| POST | `/product/comment/:commentId/reply` | Admin |
| PATCH | `/product/comment/admin/:commentId/check` | Admin |
| DELETE | `/product/comment/admin/:commentId` | Admin |
| POST | `/product/comment` | Auth |
| PUT | `/product/comment/:commentId` | Auth |
| DELETE | `/product/comment/:commentId` | Auth |
| POST | `/product/comment/:commentId/like` | Auth |
| POST | `/product/comment/:commentId/dislike` | Auth |
| POST | `/favorite/:productId` | Auth |
| GET | `/favorite` | Auth |
| GET | `/cart` | Auth |
| POST | `/cart` | Auth |
| PATCH | `/cart/:cartId` | Auth |
| DELETE | `/cart/:cartId` | Auth |
| DELETE | `/cart` | Auth |
| POST | `/order` | Auth |
| GET | `/order` | Auth |
| GET | `/order/all` | Admin |
| GET | `/order/:orderId` | Auth (owner/Admin) |
| PATCH | `/order/:orderId/cancel` | Auth (owner) |
| PATCH | `/order/:orderId/status` | Admin |
| GET | `/order/payment/callback` | Public |
| GET | `/shipping-method` | Optional auth |
| GET | `/shipping-method/:shippingId` | Optional auth |
| POST | `/shipping-method` | Admin |
| PATCH | `/shipping-method/:shippingId` | Admin |
| DELETE | `/shipping-method/:shippingId` | Admin |
| GET | `/discount` | Admin |
| GET | `/discount/:discountId` | Admin |
| POST | `/discount` | Admin |
| PATCH | `/discount/:discountId` | Admin |
| DELETE | `/discount/:discountId` | Admin |
| GET | `/province` | Optional auth |
| GET | `/province/:provinceId` | Optional auth |
| POST | `/province` | Admin |
| PATCH | `/province/:provinceId` | Admin |
| DELETE | `/province/:provinceId` | Admin |
| GET | `/city` | Optional auth |
| GET | `/city/:cityId` | Optional auth |
| POST | `/city` | Admin |
| PATCH | `/city/:cityId` | Admin |
| DELETE | `/city/:cityId` | Admin |
