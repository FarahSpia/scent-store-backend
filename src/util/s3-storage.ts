import "dotenv/config";
import { S3Client } from "@aws-sdk/client-s3";
import { AppError } from "../middleware/response_hanlder.ts";

const { S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, S3_BUCKET } = process.env;

if (!S3_ENDPOINT || !S3_ACCESS_KEY || !S3_SECRET_KEY || !S3_BUCKET) {
  throw new  AppError("Missing required S3 environment variables",500,"S3_REQUIREMENt_ERROR");
}

export const s3Bucket = S3_BUCKET;

export const s3 = new S3Client({
  region: "default",
  endpoint: S3_ENDPOINT,
  credentials: {
    accessKeyId: S3_ACCESS_KEY,
    secretAccessKey: S3_SECRET_KEY,
  },
  // forcePathStyle: true, // uncomment if ArvanCloud gives DNS/signature issues
});
