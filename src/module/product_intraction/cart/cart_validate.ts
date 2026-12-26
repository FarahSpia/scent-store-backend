import z from "zod";

const cartIdParams = z.object({
  cartId: z
    .string()
    .uuid()
    .min(1)
    .refine((v) => ![":cartId", ""].includes(v), "bad request,please fill feild"),
});

export const cartIdSchema = { params: cartIdParams };

export const addToCartSchema = {
  body: z.object({
    productId: z.string().uuid(),
    variantId: z.string().uuid(),
    quantity: z.number().int().min(1).max(20).default(1),
  }),
};

export const updateCartItemSchema = {
  params: cartIdParams,
  body: z.object({
    quantity: z.number().int().min(1).max(20),
  }),
};

export type AddToCartBody = z.infer<typeof addToCartSchema.body>;
export type UpdateCartItemBody = z.infer<typeof updateCartItemSchema.body>;
