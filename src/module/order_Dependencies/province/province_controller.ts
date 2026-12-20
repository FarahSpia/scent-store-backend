import {prisma} from "../../../util/prisma.util.ts";
import { Prisma } from "../../../generated/prisma/client.ts";
import {redis} from "../../../util/redis.ts"
import type { Request,Response } from "express";
import {sendSuccess,AppError} from "../../../middleware/response_hanlder.ts";

import type {
  ListProvinceQuery,
  CreateProvinceBody,
  UpdateProvinceBody
} from "./province_validate.ts";


//logic

const sortMap: Record<ListProvinceQuery["sort"], Prisma.ProvinceOrderByWithRelationInput> = {
  name: { name: "asc" },
  newest: { createdAt: "desc" },
  oldest: { createdAt: "asc" },
};

const buildprovincesCacheKey = (q:  ListProvinceQuery): string => {
  const parts = [
    'provinces',
    `page:${q.page}`,
    `limit:${q.limit}`,
    q.search && `search:${q.search}`,
    q.sort && `sort:${q.sort}`,
    q.isActive !== undefined && `active:${q.isActive}`,
  ];
  return parts.filter(Boolean).join(':');
};


const clearprovincesCache = async (): Promise<void> => {
  try {
    const keys = await redis.keys('provinces:*');
    if (keys.length > 0) {
      await redis.del(keys);
    }
  } catch (error) {
    console.error(' Error clearing provinces cache:', error);
  }
};

const listProvince = async (q: ListProvinceQuery, isAdmin: boolean) => {

   const cacheKey = buildprovincesCacheKey(q);
        
        try {
          const cached = await redis.get(cacheKey);
          if (cached) {
            // console.log('Cache HIT:', cacheKey);
            return JSON.parse(cached) as { items: any[], total: number };
          }
          // console.log(' Cache MISS:', cacheKey);
        } catch (error) {
          console.error(' Redis GET error:', error);
        }

  const { page, limit, search, isActive, sort } = q;

  const where: Prisma.ProvinceWhereInput = {
    ...(search && { name: { contains: search, mode: "insensitive" } }),
    ...(isAdmin ? (isActive !== undefined && { isActive }) : { isActive: true }),
  };

  const [items, total] = await prisma.$transaction([
    prisma.province.findMany({
      where,
      orderBy: sortMap[sort],
      skip: (page - 1) * limit,
      take: limit,
      include: { _count: { select: { cities: true } } },
    }),
    prisma.province.count({ where }),
  ]);

  try {
    await redis.setEx(cacheKey, 300, JSON.stringify({items,total}));
    // console.log(' Cached:', cacheKey);
  } catch (error) {
    console.error(' Redis SET error:', error);
  }

  return { items, total };
};

const getProvinceById = async (provinceId: number, isAdmin: boolean) => {
  const p = await prisma.province.findUnique({
    where: { id: provinceId },
    include: {
      cities: {
        where: isAdmin ? {} : { isActive: true },
        orderBy: { name: "asc" },
      },
    },
  });
  if (!p || (!isAdmin && !p.isActive))
    throw new AppError("Province not found", 404, "PROVINCE_NOT_FOUND");
  return p;
};

const createProvinces = async (bodies: CreateProvinceBody[]) => {
  await clearprovincesCache();

  const prepared = bodies.map((body) => ({
    name: body.name.trim(),
    isActive: body.isActive,
  }));

  // reject duplicate names inside the batch before hitting the DB
  const seen = new Set<string>();
  for (const p of prepared) {
    if (seen.has(p.name)) throw new AppError("Province already exists", 409, "PROVINCE_EXISTS");
    seen.add(p.name);
  }

  // reject names that already exist in the DB
  const existing = await prisma.province.findFirst({
    where: { name: { in: [...seen] } },
    select: { id: true },
  });
  if (existing) throw new AppError("Province already exists", 409, "PROVINCE_EXISTS");

  try {
    return await prisma.$transaction(
      prepared.map((data) => prisma.province.create({ data }))
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new AppError("Province already exists", 409, "PROVINCE_EXISTS");
    throw e;
  }
};

const updateProvince = async (provinceId: number, body: UpdateProvinceBody) => {

  await clearprovincesCache();

  const p = await prisma.province.findUnique({ where: { id: provinceId }, select: { id: true } });
  if (!p) throw new AppError("Province not found", 404, "PROVINCE_NOT_FOUND");

  try {
    return await prisma.province.update({ where: { id: provinceId }, data: body });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new AppError("Province already exists", 409, "PROVINCE_EXISTS");
    throw e;
  }
};

const deleteProvince = async (provinceId: number) => {

  await clearprovincesCache();

  const p = await prisma.province.findUnique({ where: { id: provinceId }, select: { id: true } });
  if (!p) throw new AppError("Province not found", 404, "PROVINCE_NOT_FOUND");

  await prisma.province.delete({ where: { id: provinceId } });
};


//controller

const getAllProvince = async (req: Request, res: Response) => {
  const q = res.locals.query as ListProvinceQuery;
  const { items, total } = await listProvince(q, req.user?.role === "Admin");

  sendSuccess(res, items, {
    meta: { page: q.page, limit: q.limit, total, totalPage: Math.ceil(total / q.limit) },
  });
};

const getProvince = async (req: Request, res: Response) => {
  const provinceId = Number(req.params.provinceId);
  const data = await getProvinceById(provinceId, req.user?.role === "Admin");
  sendSuccess(res, data);
};

const postProvince = async (req: Request, res: Response) => {
  const body = req.body as CreateProvinceBody | CreateProvinceBody[];
  const isList = Array.isArray(body);
  const provinces = await createProvinces(isList ? body : [body]);
  sendSuccess(res, isList ? provinces : provinces[0], {
    statusCode: 201,
    message: isList ? "Provinces created" : "Province created",
  });
};

const editProvince = async (req: Request, res: Response) => {
  const provinceId = Number(req.params.provinceId);
  const data = await updateProvince(provinceId, req.body as UpdateProvinceBody);
  sendSuccess(res, data, { message: "Province updated" });
};

const removeProvince = async (req: Request, res: Response) => {
  const provinceId = Number(req.params.provinceId);
  await deleteProvince(provinceId);
  sendSuccess(res, null, { message: "Province deleted" });
};


export default {
    getAllProvince,
    getProvince,
    postProvince,
    editProvince,
    removeProvince
}
