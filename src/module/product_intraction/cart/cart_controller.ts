import { prisma } from "../../../util/prisma.util.ts";
import { Prisma } from "../../../generated/prisma/client.ts";
import { redis } from "../../../util/redis.ts";
import type { Request, Response } from "express";
import { sendSuccess, AppError } from "../../../middleware/response_hanlder.ts";

import type { AddToCartBody, UpdateCartItemBody } from "./cart_validate.ts";

//logic

const CART_CACHE_TTL = 300;

const buildCartCacheKey = (userId: string): string => `cart:${userId}`;

const clearCartCache = async (userId: string): Promise<void> => {
  try {
    await redis.del(buildCartCacheKey(userId));
  } catch (error) {
    console.error(" Error clearing cart cache:", error);
  }
};

const cartItemInclude = {
  variant: {
    select: {
      id: true,
      productId: true,
      title: true,
      sku: true,
      volume: true,
      price: true,
      discount: true,
      stock: true,
      isActive: true,
      isDefault: true,
      product: {
        select: {
          id: true,
          title: true,
          slug: true,
          shortDescription: true,
          isActive: true,
          images: {
            where: { isMain: true },
            select: { id: true, url: true, alt: true },
          },
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

const getVariantForCart = async (productId: string, variantId: string) => {
  const variant = await prisma.productVariant.findUnique({
    where: { id: variantId },
    select: {
      id: true,
      productId: true,
      stock: true,
      isActive: true,
      product: { select: { id: true, isActive: true } },
    },
  });

  if (!variant || variant.productId !== productId)
    throw new AppError("Variant not found", 404, "VARIANT_NOT_FOUND");

  if (!variant.isActive || !variant.product.isActive)
    throw new AppError("Product or variant is not available", 400, "VARIANT_NOT_AVAILABLE");

  return variant;
};

const assertStock = (stock: number, quantity: number) => {
  if (stock < quantity)
    throw new AppError("Requested quantity is out of stock", 409, "OUT_OF_STOCK");
};

const formatCartItem = (item: Prisma.CartGetPayload<{ include: typeof cartItemInclude }>) => {
  const { variant } = item;
  const unitPrice = variant.price - (variant.discount ?? 0);

  return {
    id: item.id,
    quantity: item.quantity,
    variantId: item.variantId,
    productId: variant.productId,
    unitPrice,
    lineTotal: unitPrice * item.quantity,
    inStock: variant.isActive && variant.product.isActive && variant.stock >= item.quantity,
    variant: {
      id: variant.id,
      title: variant.title,
      sku: variant.sku,
      volume: variant.volume,
      price: variant.price,
      discount: variant.discount,
      stock: variant.stock,
      isActive: variant.isActive,
      isDefault: variant.isDefault,
    },
    product: {
      id: variant.product.id,
      title: variant.product.title,
      slug: variant.product.slug,
      shortDescription: variant.product.shortDescription,
      isActive: variant.product.isActive,
      image: variant.product.images[0] ?? null,
    },
  };
};

const getCart = async (userId: string) => {
  const cacheKey = buildCartCacheKey(userId);

  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached) as {
        items: ReturnType<typeof formatCartItem>[];
        totalItems: number;
        totalQuantity: number;
        subtotal: number;
      };
    }
  } catch (error) {
    console.error(" Redis GET error:", error);
  }

  const items = await prisma.cart.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    include: cartItemInclude,
  });

  const formatted = items.map(formatCartItem);
  const result = {
    items: formatted,
    totalItems: formatted.length,
    totalQuantity: formatted.reduce((sum, i) => sum + i.quantity, 0),
    subtotal: formatted.reduce((sum, i) => sum + i.lineTotal, 0),
  };

  try {
    await redis.setEx(cacheKey, CART_CACHE_TTL, JSON.stringify(result));
  } catch (error) {
    console.error(" Redis SET error:", error);
  }

  return result;
};

const addCartItem = async (userId: string, body: AddToCartBody) => {
  const { productId, variantId, quantity } = body;

  const variant = await getVariantForCart(productId, variantId);

  const existing = await prisma.cart.findUnique({
    where: { userId_variantId: { userId, variantId } },
  });

  const newQuantity = (existing?.quantity ?? 0) + quantity;
  assertStock(variant.stock, newQuantity);

  const item = await prisma.cart.upsert({
    where: { userId_variantId: { userId, variantId } },
    update: { quantity: newQuantity },
    create: { userId, variantId, quantity },
    include: cartItemInclude,
  });

  await clearCartCache(userId);
  return formatCartItem(item);
};

const updateCartItem = async (userId: string, cartId: string, body: UpdateCartItemBody) => {
  const item = await prisma.cart.findFirst({
    where: { id: cartId, userId },
    include: cartItemInclude,
  });

  if (!item) throw new AppError("Cart item not found", 404, "CART_ITEM_NOT_FOUND");

  if (!item.variant.isActive || !item.variant.product.isActive)
    throw new AppError("Product or variant is not available", 400, "VARIANT_NOT_AVAILABLE");

  assertStock(item.variant.stock, body.quantity);

  const updated = await prisma.cart.update({
    where: { id: item.id },
    data: { quantity: body.quantity },
    include: cartItemInclude,
  });

  await clearCartCache(userId);
  return formatCartItem(updated);
};

const removeCartItem = async (userId: string, cartId: string) => {
  const item = await prisma.cart.findFirst({
    where: { id: cartId, userId },
    select: { id: true },
  });

  if (!item) throw new AppError("Cart item not found", 404, "CART_ITEM_NOT_FOUND");

  await prisma.cart.delete({ where: { id: item.id } });
  await clearCartCache(userId);
};

const clearCart = async (userId: string) => {
  await prisma.cart.deleteMany({ where: { userId } });
  await clearCartCache(userId);
};

//controller

const getUserCart = async (req: Request, res: Response) => {
  const userId = req.user?.userId as string;
  const data = await getCart(userId);
  sendSuccess(res, data);
};

const postCartItem = async (req: Request, res: Response) => {
  const userId = req.user?.userId as string;
  const data = await addCartItem(userId, req.body as AddToCartBody);
  sendSuccess(res, data, { statusCode: 201, message: "Product added to cart" });
};

const editCartItem = async (req: Request, res: Response) => {
  const userId = req.user?.userId as string;
  const cartId = req.params.cartId as string;
  const data = await updateCartItem(userId, cartId, req.body as UpdateCartItemBody);
  sendSuccess(res, data, { message: "Cart item updated" });
};

const removeCartItemCtrl = async (req: Request, res: Response) => {
  const userId = req.user?.userId as string;
  const cartId = req.params.cartId as string;
  await removeCartItem(userId, cartId);
  sendSuccess(res, null, { message: "Product removed from cart" });
};

const clearUserCart = async (req: Request, res: Response) => {
  const userId = req.user?.userId as string;
  await clearCart(userId);
  sendSuccess(res, null, { message: "Cart cleared" });
};

export default {
  getUserCart,
  postCartItem,
  editCartItem,
  removeCartItemCtrl,
  clearUserCart,
};
