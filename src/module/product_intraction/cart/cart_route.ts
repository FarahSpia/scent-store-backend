import express from "express";
const cart_route = express.Router();

import cart_controller from "./cart_controller.ts";
import { validate } from "../../../middleware/response_hanlder.ts";
import { authenticate } from "../../../middleware/authenticate.ts";
import { addToCartSchema, updateCartItemSchema, cartIdSchema } from "./cart_validate.ts";

cart_route.get("/", authenticate, cart_controller.getUserCart);
cart_route.post("/", authenticate, validate(addToCartSchema), cart_controller.postCartItem);
cart_route.patch("/:cartId", authenticate, validate(updateCartItemSchema), cart_controller.editCartItem);
cart_route.delete("/:cartId", authenticate, validate(cartIdSchema), cart_controller.removeCartItemCtrl);
cart_route.delete("/", authenticate, cart_controller.clearUserCart);

export { cart_route };
