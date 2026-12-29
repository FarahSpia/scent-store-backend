import express from "express";
const comment_route = express.Router();

import { productImage_Uploader } from "../../../util/file.util.ts";
import comment_controller from "./comment_controller.ts";
import { validate } from "../../../middleware/response_hanlder.ts";
import {
   commentIdSchema,
   editCommentSchema,
   createCommentSchema,
   listAllCommentsSchema,
   listProductCommentsSchema,
   goodCommentsSchema,
   replyCommentSchema,
   setCommentCheckSchema
} from "./comment_validate.ts";
import { authenticate } from "../../../middleware/authenticate.ts";
import { authorize } from "../../../middleware/authorize.ts";

// public
comment_route.get("/good",validate(goodCommentsSchema),comment_controller.getGoodComment);

// admin
comment_route.get("/admin",authenticate,authorize(["Admin"]),validate(listAllCommentsSchema),comment_controller.getAllComment);
comment_route.get("/admin/:productId",authenticate,authorize(["Admin"]),validate(listProductCommentsSchema),comment_controller.getCommentByProductId);
comment_route.delete("/admin/:commentId",authenticate,authorize(["Admin"]),validate(commentIdSchema),comment_controller.adminRemoveComment);
comment_route.patch("/admin/:commentId/check",authenticate,authorize(["Admin"]),validate(setCommentCheckSchema),comment_controller.editCommentCheck);
comment_route.post("/:commentId/reply",authenticate,authorize(["Admin"]),validate(replyCommentSchema),comment_controller.replyComment);

// user
comment_route.post("/",authenticate,validate(createCommentSchema),comment_controller.comment);
comment_route.delete("/:commentId",authenticate,validate(commentIdSchema),comment_controller.removeComment);
comment_route.put("/:commentId",authenticate,validate(editCommentSchema),comment_controller.editComment);
comment_route.post("/:commentId/like",authenticate,validate(commentIdSchema),comment_controller.likeComment);
comment_route.post("/:commentId/dislike",authenticate,validate(commentIdSchema),comment_controller.dislikeComment);


export {
    comment_route
}
