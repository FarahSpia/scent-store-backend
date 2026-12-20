import {prisma} from "../../../util/prisma.util.ts";
import { Prisma } from "../../../generated/prisma/client.ts";
import {redis} from "../../../util/redis.ts";
import type { Request,Response } from "express";
import {sendSuccess,AppError} from "../../../middleware/response_hanlder.ts";

import type {
  ListCityQuery,
  CreateCityBody,
  UpdateCityBody
} from "./city_validate.ts";


//logic

const sortMap: Record<ListCityQuery["sort"], Prisma.CityOrderByWithRelationInput> = {
  name: { name: "asc" },
  newest: { createdAt: "desc" },
  oldest: { createdAt: "asc" },
};

const assertProvince = async (provinceId: number) => {
  const p = await prisma.province.findUnique({ where: { id: provinceId }, select: { id: true } });
  if (!p) throw new AppError("Province not found", 404, "PROVINCE_NOT_FOUND");
};

const buildCitiesCacheKey = (q: ListCityQuery): string => {
  const parts = [
    'cities',
    `page:${q.page}`,
    `limit:${q.limit}`,
    q.search && `search:${q.search}`,
    q.sort && `sort:${q.sort}`,
    q.isActive !== undefined && `active:${q.isActive}`,
    q.provinceId && `parentId:${q.provinceId}`,
  ];
  return parts.filter(Boolean).join(':');
};


const clearCitiesCache = async (): Promise<void> => {
  try {
    const keys = await redis.keys('cities:*');
    if (keys.length > 0) {
      await redis.del(keys);
    }
  } catch (error) {
    console.error(' Error clearing cities cache:', error);
  }
};

const listCity = async (q: ListCityQuery, isAdmin: boolean) => {

  const cacheKey = buildCitiesCacheKey(q);
      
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

  const { page, limit, search, provinceId, isActive, sort } = q;

  const where: Prisma.CityWhereInput = {
    ...(search && { name: { contains: search, mode: "insensitive" } }),
    ...(provinceId && { provinceId }),
    ...(isAdmin ? (isActive !== undefined && { isActive }) : { isActive: true, province: { isActive: true } }),
  };

  const [items, total] = await prisma.$transaction([
    prisma.city.findMany({
      where,
      orderBy: sortMap[sort],
      skip: (page - 1) * limit,
      take: limit,
      include: { province: { select: { id: true, name: true } } },
    }),
    prisma.city.count({ where }),
  ]);

  try {
    await redis.setEx(cacheKey, 300, JSON.stringify({items,total}));
    // console.log(' Cached:', cacheKey);
  } catch (error) {
    console.error(' Redis SET error:', error);
  }

  return { items, total };
};

const getCityById = async (cityId: number, isAdmin: boolean) => {

  const c = await prisma.city.findUnique({
    where: { id: cityId },
    include: { province: { select: { id: true, name: true, isActive: true } } },
  });
  if (!c || (!isAdmin && (!c.isActive || !c.province.isActive)))
    throw new AppError("City not found", 404, "CITY_NOT_FOUND");
  return c;
};

const createCities = async (bodies: CreateCityBody[]) => {
  await clearCitiesCache();

  const prepared = bodies.map((body) => ({
    name: body.name.trim(),
    provinceId: body.provinceId,
    isActive: body.isActive,
  }));

  // every province referenced in the batch must exist
  const provinceIds = [...new Set(prepared.map((c) => c.provinceId))];
  const provincesCount = await prisma.province.count({ where: { id: { in: provinceIds } } });
  if (provincesCount !== provinceIds.length)
    throw new AppError("Province not found", 404, "PROVINCE_NOT_FOUND");

  // reject duplicate (provinceId, name) pairs inside the batch
  const seen = new Set<string>();
  for (const c of prepared) {
    const key = `${c.provinceId}:${c.name}`;
    if (seen.has(key)) throw new AppError("City already exists in this province", 409, "CITY_EXISTS");
    seen.add(key);
  }

  try {
    return await prisma.$transaction(
      prepared.map((data) => prisma.city.create({ data }))
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new AppError("City already exists in this province", 409, "CITY_EXISTS");
    throw e;
  }
};

const updateCity = async (cityId: number, body: UpdateCityBody) => {

  await clearCitiesCache();

  const c = await prisma.city.findUnique({ where: { id: cityId }, select: { id: true } });
  if (!c) throw new AppError("City not found", 404, "CITY_NOT_FOUND");

  if (body.provinceId) await assertProvince(body.provinceId);

  try {
    return await prisma.city.update({ where: { id: cityId }, data: body });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new AppError("City already exists in this province", 409, "CITY_EXISTS");
    throw e;
  }
};

const deleteCity = async (cityId: number) => {

  await clearCitiesCache();

  const c = await prisma.city.findUnique({ where: { id: cityId }, select: { id: true } });
  if (!c) throw new AppError("City not found", 404, "CITY_NOT_FOUND");

  await prisma.city.delete({ where: { id: cityId } });
};


//controller

const getAllCity = async (req: Request, res: Response) => {
  const q = res.locals.query as ListCityQuery;
  const { items, total } = await listCity(q, req.user?.role === "Admin");

  sendSuccess(res, items, {
    meta: { page: q.page, limit: q.limit, total, totalPage: Math.ceil(total / q.limit) },
  });
};

const getCity = async (req: Request, res: Response) => {
  const cityId = Number(req.params.cityId);
  const data = await getCityById(cityId, req.user?.role === "Admin");
  sendSuccess(res, data);
};

const postCity = async (req: Request, res: Response) => {
  const body = req.body as CreateCityBody | CreateCityBody[];
  const isList = Array.isArray(body);
  const cities = await createCities(isList ? body : [body]);
  sendSuccess(res, isList ? cities : cities[0], {
    statusCode: 201,
    message: isList ? "Cities created" : "City created",
  });
};

const editCity = async (req: Request, res: Response) => {
  const cityId = Number(req.params.cityId);
  const data = await updateCity(cityId, req.body as UpdateCityBody);
  sendSuccess(res, data, { message: "City updated" });
};

const removeCity = async (req: Request, res: Response) => {
  const cityId = Number(req.params.cityId);
  await deleteCity(cityId);
  sendSuccess(res, null, { message: "City deleted" });
};


export default {
    getAllCity,
    getCity,
    postCity,
    editCity,
    removeCity
}
