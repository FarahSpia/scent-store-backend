import {prisma} from "../../../util/prisma.util.ts";
import { Prisma } from "../../../generated/prisma/client.ts";
import {redis} from "../../../util/redis.ts"
import type { Request,Response } from "express";
import {sendSuccess,AppError} from "../../../middleware/response_hanlder.ts";

import type {
  ListShippingQuery,
  CreateShippingBody,
  UpdateShippingBody
} from "./shipping_validate.ts";


//logic

const sortMap: Record<ListShippingQuery["sort"], Prisma.ShippingMethodOrderByWithRelationInput> = {
  newest: { createdAt: "desc" },
  oldest: { createdAt: "asc" },
  price_asc: { price: "asc" },
  price_desc: { price: "desc" },
};

const buildshippingCacheKey = (q:   ListShippingQuery): string => {
  const parts = [
    'shipping',
    `page:${q.page}`,
    `limit:${q.limit}`,
    q.search && `search:${q.search}`,
    q.sort && `sort:${q.sort}`,
    q.isActive !== undefined && `active:${q.isActive}`,
  ];
  return parts.filter(Boolean).join(':');
};


const clearshippingCache = async (): Promise<void> => {
  try {
    const keys = await redis.keys('shipping:*');
    if (keys.length > 0) {
      await redis.del(keys);
    }
  } catch (error) {
    console.error(' Error clearing shipping cache:', error);
  }
};

const listShipping = async (q: ListShippingQuery, isAdmin: boolean) => {

   const cacheKey = buildshippingCacheKey(q);
           
           try {
             const cached = await redis.get(cacheKey);
             if (cached) {
              //  console.log('Cache HIT:', cacheKey);
               return JSON.parse(cached) as { items: any[], total: number };
             }
           //   console.log(' Cache MISS:', cacheKey);
           } catch (error) {
             console.error(' Redis GET error:', error);
           }

  const { page, limit, search, isActive, sort } = q;

  const where: Prisma.ShippingMethodWhereInput = {
    ...(search && { title: { contains: search, mode: "insensitive" } }),
    ...(isAdmin ? (isActive !== undefined && { isActive }) : { isActive: true }),
  };

  const [items, total] = await prisma.$transaction([
    prisma.shippingMethod.findMany({
      where,
      orderBy: sortMap[sort],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.shippingMethod.count({ where }),
  ]);

  try {
    await redis.setEx(cacheKey, 300, JSON.stringify({items,total}));
   //  console.log(' Cached:', cacheKey);
  } catch (error) {
    console.error(' Redis SET error:', error);
  }

  return { items, total };
};

const getShippingById = async (shippingId: string, isAdmin: boolean) => {
  const s = await prisma.shippingMethod.findUnique({ where: { id: shippingId } });
  if (!s || (!isAdmin && !s.isActive))
    throw new AppError("Shipping method not found", 404, "SHIPPING_METHOD_NOT_FOUND");
  return s;
};

const createShippings = async (bodies: CreateShippingBody[]) => {
  await clearshippingCache();

  const prepared = bodies.map((body) => ({
    title: body.title.trim(),
    description: body.description?.trim() || undefined,
    price: body.price,
    isActive: body.isActive,
  }));

  return prisma.$transaction(
    prepared.map((data) => prisma.shippingMethod.create({ data }))
  );
};

const updateShipping = async (shippingId: string, body: UpdateShippingBody) => {
  await clearshippingCache()
  const s = await prisma.shippingMethod.findUnique({ where: { id: shippingId }, select: { id: true } });
  if (!s) throw new AppError("Shipping method not found", 404, "SHIPPING_METHOD_NOT_FOUND");

  return prisma.shippingMethod.update({ where: { id: shippingId }, data: body });
};

const deleteShipping = async (shippingId: string) => {
  await clearshippingCache()
  const s = await prisma.shippingMethod.findUnique({ where: { id: shippingId }, select: { id: true } });
  if (!s) throw new AppError("Shipping method not found", 404, "SHIPPING_METHOD_NOT_FOUND");

  await prisma.shippingMethod.delete({ where: { id: shippingId } });
};


//controller

const getAllShipping = async (req: Request, res: Response) => {
  const q = res.locals.query as ListShippingQuery;
  const { items, total } = await listShipping(q, req.user?.role === "Admin");

  sendSuccess(res, items, {
    meta: { page: q.page, limit: q.limit, total, totalPage: Math.ceil(total / q.limit) },
  });
};

const getShipping = async (req: Request, res: Response) => {
  const shippingId = req.params.shippingId as string;
  const data = await getShippingById(shippingId, req.user?.role === "Admin");
  sendSuccess(res, data);
};

const postShipping = async (req: Request, res: Response) => {
  const body = req.body as CreateShippingBody | CreateShippingBody[];
  const isList = Array.isArray(body);
  const shippings = await createShippings(isList ? body : [body]);
  sendSuccess(res, isList ? shippings : shippings[0], {
    statusCode: 201,
    message: isList ? "Shipping methods created" : "Shipping method created",
  });
};

const editShipping = async (req: Request, res: Response) => {
  const shippingId = req.params.shippingId as string;
  const data = await updateShipping(shippingId, req.body as UpdateShippingBody);
  sendSuccess(res, data, { message: "Shipping method updated" });
};

const removeShipping = async (req: Request, res: Response) => {
  const shippingId = req.params.shippingId as string;
  await deleteShipping(shippingId);
  sendSuccess(res, null, { message: "Shipping method deleted" });
};


export default {
    getAllShipping,
    getShipping,
    postShipping,
    editShipping,
    removeShipping
}
