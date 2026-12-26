import "dotenv/config"
import cors from "cors";
import type { Request,Response,RequestHandler } from "express";
// import {globalError_Middleware} from "./middleware/error_middleware.ts";
import { global_errorHandler } from "./middleware/response_hanlder.ts";
import express from "express";
import helmet from "helmet";
import cookieParser from 'cookie-parser';
import rateLimit from "express-rate-limit";
import {product_route} from "./module/product/product_route.ts"
import {cat_route} from "./module/category&collection/category_route.ts"
import {auth_route} from "./module/user/auth_route.ts";
import {user_route} from "./module/user/user_route.ts";
import { fav_route } from "./module/product_intraction/favorite/favorite_route.ts";
import { comment_route } from "./module/product_intraction/comment/comment_route.ts";
import { cart_route } from "./module/product_intraction/cart/cart_route.ts";
import { order_route } from "./module/order/order_route.ts";
import { shipping_route } from "./module/order_Dependencies/shipping_method/shipping_route.ts";
import { discount_route } from "./module/order_Dependencies/discount_code/discount_route.ts";
import { province_route } from "./module/order_Dependencies/province/province_route.ts";
import { city_route } from "./module/order_Dependencies/city/city_route.ts";

const app = express();
app.set("trust proxy", 1);
const port = process.env.PORT || 4000;

//////////////////////security
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }, // Allows frontend to load images
  })
)

app.use(
  cors({
    origin: process.env.FRONTEND_URL?.split(","), // Supports "http://localhost:3000,https://your-prod-site.com"
    credentials: true,
  })
);

app.use(cookieParser());
app.use(express.json());



// const limiter = rateLimit({
//   windowMs: 15 * 60 * 1000,
//   max: 100,
//   standardHeaders: true,
//   legacyHeaders: false,
//   message: { error: "Too many requests, please try again later." },
// });
// app.use(limiter);

/////////////////////////

app.use(express.json());
app.use("/uploads/product", express.static("src/uploads/product"));


app.use("/auth",auth_route);
app.use("/user",user_route);
app.use("/category",cat_route);
app.use("/product",product_route);
app.use("/product/comment",comment_route);
app.use("/favorite",fav_route);
app.use("/cart",cart_route);
app.use("/order",order_route);
app.use("/shipping-method",shipping_route);
app.use("/discount",discount_route);
app.use("/province",province_route);
app.use("/city",city_route);


app.get("/",(req:Request,res:Response)=>{

    res.status(200).send(`<style>body{background:gray} h1{color:white}</style><h1> scent Store backend: </h1></br><a href="https://scent-store-backend.onrender.com/health">health check</a>`);
});

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});




app.use(global_errorHandler);
app.listen(port,()=>console.log(`server is running on port:${port}`));
