import {prisma} from "../../util/prisma.util.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import {redis} from "../../util/redis.ts"
import type { Request,Response } from "express";
import {sendSuccess,AppError} from "../../middleware/response_hanlder.ts";
import { slugify } from "../../util/slug.util.ts";
import { deleteProductImageFile,getProductImageUrl } from "../../util/file.util.ts";

import type { 
   createCategoryBody,
   listCategoriesQuery
 } from "./category_validate.ts";


//logic
const sortMap: Record<listCategoriesQuery["sort"], Prisma.CategoryOrderByWithRelationInput> = {
  newest: { createdAt: "desc" },
  oldest: { createdAt: "asc" },
  title: { title: "asc" },
};


const buildCategoriesCacheKey = (q: listCategoriesQuery): string => {
  const parts = [
    'categories',
    `page:${q.page}`,
    `limit:${q.limit}`,
    q.search && `search:${q.search}`,
    q.sort && `sort:${q.sort}`,
    q.isActive !== undefined && `active:${q.isActive}`,
    q.parentId && `parentId:${q.parentId}`,
  ];
  return parts.filter(Boolean).join(':');
};


const clearCategoriesCache = async (): Promise<void> => {
  try {
    const keys = await redis.keys('categories:*');
    if (keys.length > 0) {
      await redis.del(keys);
    }
  } catch (error) {
    console.error(' Error clearing products cache:', error);
  }
};


 const listCategories = async (query: listCategoriesQuery) => {

  const cacheKey = buildCategoriesCacheKey(query);
    
    try {
      const cached = await redis.get(cacheKey);
      if (cached) {
         console.log('Cache HIT:', cacheKey);
        return JSON.parse(cached) as { items: any[], total: number };
      }
       console.log(' Cache MISS:', cacheKey);
    } catch (error) {
      console.error(' Redis GET error:', error);
    }

  const { page, limit, search, parentId, root, isActive, sort } = query;

  const where: Prisma.CategoryWhereInput = {};

  if (search) {
    where.OR = [
      { title: { contains: search, mode: "insensitive" } },
      { slug: { contains: search, mode: "insensitive" } },
    ];
  }

  if (parentId) where.parentId = parentId;
  else if (root) where.parentId = null;

  if (isActive !== undefined) where.isActive = isActive;

  const [items, total] = await prisma.$transaction([
    prisma.category.findMany({
      where,
      orderBy: sortMap[sort],
      skip: (page - 1) * limit,
      take: limit,
      include: {
        _count: { select: { products: true, children: true } },
      },
    }),
    prisma.category.count({ where }),
  ]);
  
  try {
    await redis.setEx(cacheKey, 300, JSON.stringify({items,total}));
     console.log(' Cached:', cacheKey);
  } catch (error) {
    console.error(' Redis SET error:', error);
  }

  return {
    items,
    total
  };
};


const prepareCategoryCreate = (body: createCategoryBody) => {
  const title = body.title.trim();
  return {
    title,
    slug: slugify(title),
    description: body.description?.trim() || null,
    // imageUrl: body.imageUrl ?? null,
    parentId: body.parentId ?? null,
  };
};

const createCategories = async (bodies: createCategoryBody[]) => {
  await clearCategoriesCache();

  const prepared = bodies.map(prepareCategoryCreate);

  // reject duplicate slugs inside the batch before hitting the DB
  const seen = new Set<string>();
  for (const c of prepared) {
    if (seen.has(c.slug)) throw new AppError("category exits", 409, "CATEGORY_EXIST");
    seen.add(c.slug);
  }

  // reject slugs that already exist in the DB
  const existing = await prisma.category.findFirst({
    where: { slug: { in: [...seen] } },
    select: { id: true },
  });
  if (existing) throw new AppError("category exits", 409, "CATEGORY_EXIST");

  try {
    return await prisma.$transaction(
      prepared.map((data) => prisma.category.create({ data }))
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new AppError("category exits", 409, "CATEGORY_EXISTS");
    }
    throw e;
  }
}

const addProductToCategory = async(productId:string,categoryId:number)=>{
     await clearCategoriesCache();
     const [p,pc,c] = await prisma.$transaction([
        prisma.product.findFirst({where:{id:productId}}),
        prisma.productCategory.findFirst({where:{productId,categoryId}}),
        prisma.category.findFirst({where:{id:categoryId}})
     ])

     if(!p) throw new AppError("product not found",404,"PRODUCT_NOT_FOUND");
     if(!c) throw new AppError("category not found",404,"CATEGORY_NOT_FOUND");
     if(pc) throw new AppError("product aleardy added to category ",409,"PRODUCT_CATEGORY_NOT_EXIST");

    await prisma.productCategory.create({data:{productId,categoryId}});

}

const removeCategory = async(categoryId:number)=>{
  await clearCategoriesCache();
    const c = await prisma.category.findFirst({where:{id:categoryId}});
    if(!c) throw new AppError("category not found",404,"CATEGORY_NOT_FOUND");

    await prisma.category.delete({where:{id:c.id}});
}

const removeProductCategoryRelation = async(productId:string,categoryId:number)=>{
    await clearCategoriesCache();
    const pc = await prisma.productCategory.findFirst({where:{productId,categoryId}});
    if(!pc) throw new AppError("there is no productCategory relation",404,"PRODUCT_CATEGORY_NOT_FOUND");

    await prisma.productCategory.delete({where:{productId_categoryId:{productId,categoryId}}});

}

//controller



const postCategory = async(req:Request,res:Response)=>{
   const body = req.body as createCategoryBody | createCategoryBody[];
   const isList = Array.isArray(body);
   const categories = await createCategories(isList ? body : [body]);
   sendSuccess(res, isList ? categories : categories[0], {
      message: isList ? "categories created successfully" : "category created successfully",
   });
}

const getCategoryWithPagination = async (req: Request, res: Response) => {
    const q = res.locals.query as listCategoriesQuery;
    const {items,total} = await listCategories(q);
    sendSuccess(res,items,{statusCode:200,meta:{
       page:q.page,
       limit:q.limit,
       total,
       totalPage:Math.ceil(total/q.page)
    }})
};

const deleteCategory = async(req:Request,res:Response)=>{
   const {categoryId} = req.params as {categoryId:string};

   await removeCategory(Number(categoryId));

   sendSuccess(res,null,{statusCode:200,message:"category removed successfully"});
}

const deleteProductCategory = async(req:Request,res:Response)=>{
    const {productId,categoryId} = req.params as {productId:string,categoryId:string};
   await removeProductCategoryRelation(productId,Number(categoryId));

   sendSuccess(res,null,{message:"product removed from the category"});
}

const addProductToCat = async(req:Request,res:Response)=>{
    const {productId,categoryId} = req.params as {productId:string,categoryId:string};
     await addProductToCategory(productId,Number(categoryId));

    sendSuccess(res,null,{statusCode:200,message:"product added to category successfully"});
}

export default {
    getCategoryWithPagination,
    postCategory,
    addProductToCat,
    deleteProductCategory,
    deleteCategory
}