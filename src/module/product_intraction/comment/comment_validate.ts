import z from "zod";


const commentIdParams = z.object({commentId:z.string().uuid().min(1).refine((v)=> ![":commentId",""].includes(v),"bad request,please fill feild")});

export const commentIdSchema = {params:commentIdParams};


export const editCommentSchema = {
    params:commentIdParams,
    body:z.object({
        content:z.string().min(5),
        rate:z.number().int().positive().min(1).max(5),
    })
}

export const createCommentSchema = {
    body:z.object({
        content:z.string().min(5),
        rate:z.number().int().positive().min(1).max(5),
        productId:z.string().uuid().min(1)
    })
}

const boolFromString = z.enum(["true", "false"]).transform((v) => v === "true");

const commentListQueryBase = {
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    rate: z.coerce.number().int().min(1).max(5).optional(),
    check: boolFromString.optional(),
    search: z.string().trim().min(1).optional(),
};

export const listAllCommentsSchema = {
    query: z.object({
        ...commentListQueryBase,
        sort: z.enum(["rate_desc", "rate_asc", "newest", "oldest"]).default("newest"),
    }),
};

export const listProductCommentsSchema = {
    params: z.object({ productId: z.string().uuid() }),
    query: z.object({
        ...commentListQueryBase,
        sort: z.enum(["rate_desc", "rate_asc", "newest", "oldest"]).default("newest"),
    }),
};

export const goodCommentsSchema = {
    query: z.object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        rate: z.coerce.number().int().min(1).max(5).optional(),
        sort: z.enum(["newest", "oldest"]).default("newest"),
    }),
};

export const replyCommentSchema = {
    params: commentIdParams,
    body: z.object({
        message: z.string().trim().min(1).max(1000),
    }),
};

export const setCommentCheckSchema = {
    params: commentIdParams,
    body: z.object({
        check: z.boolean(),
    }),
};

export type ListAllCommentsQuery = z.infer<typeof listAllCommentsSchema.query>;
export type ListProductCommentsQuery = z.infer<typeof listProductCommentsSchema.query>;
export type GoodCommentsQuery = z.infer<typeof goodCommentsSchema.query>;
export type ReplyCommentBody = z.infer<typeof replyCommentSchema.body>;
export type SetCommentCheckBody = z.infer<typeof setCommentCheckSchema.body>;
