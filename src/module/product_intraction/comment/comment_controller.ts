import {prisma} from "../../../util/prisma.util.ts";
import { Prisma } from "../../../generated/prisma/client.ts";

import type { Request,Response } from "express";
import {sendSuccess,AppError} from "../../../middleware/response_hanlder.ts";

import type {
    ListAllCommentsQuery,
    ListProductCommentsQuery,
    GoodCommentsQuery,
    ReplyCommentBody,
    SetCommentCheckBody
 } from "./comment_validate.ts";


//Logic

//likeDislikeLogic
const toBooleanReaction=(type: "Like" | "DisLike" | null)=> {
  return {
    isLiked: type === "Like",
    isDisliked: type === "DisLike",
  };
}

 const setReactionComment =async(commentId:string,userId:string,type:"Like" | "DisLike")=>{
 
    const key = { userId_commentId : { userId,commentId } }

  return await prisma.$transaction(async (tx) => {
       
    const existing = await tx.likeComment.findUnique({
      where: key,
    });
    
    let finalType : "Like" | "DisLike" | null;

    if (!existing) {
     
      await tx.likeComment.create({ data: { userId, commentId, type } });
      if (type === "Like") {
        await tx.comment.update({
          where: { id: commentId },
          data: { like: { increment: 1 } },
        });
      } else {
        await tx.comment.update({
          where: { id: commentId },
          data: { dislike: { increment: 1 } },
        });
    
      }
      finalType = type;
    } 
    
    else if (existing.type === type) {
     
      await tx.likeComment.delete({ where: key });
      if (type === "Like") {
        await tx.comment.update({
          where: { id: commentId },
          data: { like: { decrement: 1 } },
        });
      } else {
        await tx.comment.update({
          where: { id: commentId },
          data: { dislike: { decrement: 1 } },
        });
      }
      finalType = null;
    } 
    
    else {
     
      await tx.likeComment.update({
        where: key,
        data: { type },
      });
      if (type === "Like") {
        await tx.comment.update({
          where: { id: commentId },
          data: {
            like: { increment: 1 },
            dislike: { decrement: 1 },
          },
        });
      } else {
        await tx.comment.update({
          where: { id: commentId },
          data: {
            dislike: { increment: 1 },
            like: { decrement: 1 },
          },
        });
      }
      finalType = type;
    }

  
    
    return { ...toBooleanReaction(finalType)};
  });
}

interface commentRequest {
    productId:string,
    userId:string,
    content:string,
    rate:number
}

const addComment = async({productId,userId,content,rate}:commentRequest):Promise<void>=>{
    if(rate > 5 || rate < 1) throw new AppError("rate isnt valid",400);
    await prisma.comment.create({
        data:{
            productId,
            userId,
            content,
            rate
        }
    })
}

const deleteComment = async(commentId:string,userId:string):Promise<void>=>{
    const c = await prisma.comment.findFirst({where:{id:commentId,userId}});
    if(!c) throw new AppError("the comment not found",404,"COMMENT_NOT_FOUND");
    await prisma.comment.delete({where:{id:c.id}});
}

interface updateCommentRequest {
     commentId:string,
     userId:string,
     rate:number,
     content:string
}

const updateComment = async({commentId,userId,rate,content}:updateCommentRequest):Promise<void>=>{
     const c = await prisma.comment.findFirst({where:{id:commentId,userId}});
    if(!c) throw new AppError("the comment not found",404,"COMMENT_NOT_FOUND");

    await prisma.comment.update({
        where:{id:c.id},
        data:{
            productId:c.productId,
            userId,
            content:content,
            rate:rate,
        }
    })
}


const getGreateComment = async()=>{

}

const commentAdminInclude = {
  user: { select: { id: true, firstName: true, lastName: true, phoneNumber: true } },
  product: { select: { id: true, title: true, slug: true } },
  replies: {
    orderBy: { createdAt: "asc" as const },
    include: { author: { select: { id: true, firstName: true, lastName: true } } },
  },
} satisfies Prisma.CommentInclude;

const commentPublicInclude = {
  user: { select: { id: true, firstName: true, lastName: true } },
  product: {
    select: {
      id: true,
      title: true,
      slug: true,
      images: { where: { isMain: true }, select: { id: true, url: true, alt: true } },
    },
  },
  replies: {
    orderBy: { createdAt: "asc" as const },
    include: { author: { select: { id: true, firstName: true, lastName: true } } },
  },
} satisfies Prisma.CommentInclude;

type CommentSort = "rate_desc" | "rate_asc" | "newest" | "oldest";

const buildCommentOrderBy = (sort: CommentSort): Prisma.CommentOrderByWithRelationInput => {
  switch (sort) {
    case "rate_desc":
      return { rate: "desc" };
    case "rate_asc":
      return { rate: "asc" };
    case "oldest":
      return { createdAt: "asc" };
    default:
      return { createdAt: "desc" };
  }
};

const buildCommentWhere = (
  q: { check?: boolean; rate?: number; search?: string },
  productId?: string
): Prisma.CommentWhereInput => ({
  ...(productId && { productId }),
  ...(q.check !== undefined && { check: q.check }),
  ...(q.rate !== undefined && { rate: q.rate }),
  ...(q.search && { content: { contains: q.search, mode: "insensitive" } }),
});

const listAllComments = async (q: ListAllCommentsQuery) => {
  const { page, limit, sort } = q;
  const where = buildCommentWhere(q);

  const [items, total] = await prisma.$transaction([
    prisma.comment.findMany({
      where,
      orderBy: buildCommentOrderBy(sort),
      skip: (page - 1) * limit,
      take: limit,
      include: commentAdminInclude,
    }),
    prisma.comment.count({ where }),
  ]);

  return { items, total };
};

const listCommentsByProduct = async (productId: string, q: ListProductCommentsQuery) => {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { id: true },
  });
  if (!product) throw new AppError("Product not found", 404, "PRODUCT_NOT_FOUND");

  const { page, limit, sort } = q;
  const where = buildCommentWhere(q, productId);

  const [items, total] = await prisma.$transaction([
    prisma.comment.findMany({
      where,
      orderBy: buildCommentOrderBy(sort),
      skip: (page - 1) * limit,
      take: limit,
      include: commentAdminInclude,
    }),
    prisma.comment.count({ where }),
  ]);

  return { items, total };
};

const listGoodComments = async (q: GoodCommentsQuery) => {
  const { page, limit, rate=5, sort } = q;
  const where: Prisma.CommentWhereInput = {
    check: true,
    ...(rate !== undefined && { rate }),
  };

  const [items, total] = await prisma.$transaction([
    prisma.comment.findMany({
      where,
      orderBy: buildCommentOrderBy(sort),
      skip: (page - 1) * limit,
      take: limit,
      include: commentPublicInclude,
    }),
    prisma.comment.count({ where }),
  ]);

  return { items, total };
};

const replyToComment = async (commentId: string, adminId: string, body: ReplyCommentBody) => {
  const c = await prisma.comment.findUnique({ where: { id: commentId }, select: { id: true } });
  if (!c) throw new AppError("the comment not found", 404, "COMMENT_NOT_FOUND");

  return prisma.reply.create({
    data: { commentId, userId: adminId, message: body.message },
    include: { author: { select: { id: true, firstName: true, lastName: true } } },
  });
};

const adminDeleteComment = async (commentId: string): Promise<void> => {
  const c = await prisma.comment.findUnique({ where: { id: commentId }, select: { id: true } });
  if (!c) throw new AppError("the comment not found", 404, "COMMENT_NOT_FOUND");
  await prisma.comment.delete({ where: { id: c.id } });
};

const setCommentCheck = async (commentId: string, body: SetCommentCheckBody) => {
  const c = await prisma.comment.findUnique({ where: { id: commentId }, select: { id: true } });
  if (!c) throw new AppError("the comment not found", 404, "COMMENT_NOT_FOUND");

  return prisma.comment.update({
    where: { id: c.id },
    data: { check: body.check },
    include: commentAdminInclude,
  });
}


//controller

const getGoodComment = async(req:Request,res:Response)=>{
    const q = res.locals.query as GoodCommentsQuery;
    const { items, total } = await listGoodComments(q);
    sendSuccess(res, items, {
      meta: {
        page: q.page,
        limit: q.limit,
        total,
        totalPage: Math.ceil(total / q.limit),
      },
    });
}

const getAllComment = async(req:Request,res:Response)=>{
    const q = res.locals.query as ListAllCommentsQuery;
    const { items, total } = await listAllComments(q);
    sendSuccess(res, items, {
      meta: {
        page: q.page,
        limit: q.limit,
        total,
        totalPage: Math.ceil(total / q.limit),
      },
    });
}

const getCommentByProductId = async(req:Request,res:Response)=>{
    const productId = req.params.productId as string;
    const q = res.locals.query as ListProductCommentsQuery;
    const { items, total } = await listCommentsByProduct(productId, q);
    sendSuccess(res, items, {
      meta: {
        page: q.page,
        limit: q.limit,
        total,
        totalPage: Math.ceil(total / q.limit),
      },
    });
}

const replyComment = async(req:Request,res:Response)=>{
    const commentId = req.params.commentId as string;
    const adminId = req.user?.userId as string;
    const data = await replyToComment(commentId, adminId, req.body as ReplyCommentBody);
    sendSuccess(res, data, { statusCode: 201, message: "reply created successfully" });
}

const adminRemoveComment = async(req:Request,res:Response)=>{
    const commentId = req.params.commentId as string;
    await adminDeleteComment(commentId);
    sendSuccess(res, null, { statusCode: 200, message: "comment removed successfully" });
}

const editCommentCheck = async(req:Request,res:Response)=>{
    const commentId = req.params.commentId as string;
    const data = await setCommentCheck(commentId, req.body as SetCommentCheckBody);
    sendSuccess(res, data, { message: data.check ? "comment shown" : "comment hidden" });
}


const comment = async(req:Request,res:Response)=>{
    const {productId,content,rate} = req.body;
    const userId = req.user?.userId as string;
    await addComment({productId,content,rate,userId});
    sendSuccess(res,null,{statusCode:200,message:"comment successfully"});

}

const removeComment = async(req:Request,res:Response)=>{
     const commentId = req.params.commentId as string;
     const userId = req.user?.userId as string;
     await deleteComment(commentId,userId);
     sendSuccess(res,null,{statusCode:200,message:"comment removed successfully"});
}

const editComment = async(req:Request,res:Response)=>{
      const commentId = req.params.commentId as string;
     const userId = req.user?.userId as string;
     const {content,rate} = req.body;
     await updateComment({commentId,userId,rate,content});
     sendSuccess(res,null,{statusCode:200,message:"comment edited successfully"})
}

const likeComment = async(req:Request,res:Response)=>{
     const commentId = req.params.commentId as string;
     const userId = req.user?.userId as string;
     const result = await setReactionComment(commentId,userId,"Like");
     const message = result.isLiked ? 'comment liked' : "like removed";
     sendSuccess(res,null,{message});
}

const dislikeComment = async(req:Request,res:Response)=>{
     const commentId = req.params.commentId as string;
     const userId = req.user?.userId as string;
     const result = await setReactionComment(commentId,userId,"DisLike");
     const message = result.isDisliked ? 'comment disliked' : "dislike removed";
     sendSuccess(res,null,{message});
}



 export default {
     addComment,
     likeComment,
     dislikeComment,
     editComment,
     removeComment,
     comment,
     getGoodComment,
     getAllComment,
     getCommentByProductId,
     replyComment,
     adminRemoveComment,
     editCommentCheck

}