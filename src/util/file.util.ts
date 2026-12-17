import multer from "multer";
import { randomUUID } from "crypto";
import { PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { s3, s3Bucket } from "./s3-storage.ts"; // adjust path if needed
import { AppError } from "../middleware/response_hanlder.ts";

const ALLOWED: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

class ImageUploader {
  private readonly folderName: string;

  constructor(folderName: string) {
    this.folderName = folderName;
  }

  public uploader = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 10 },
    fileFilter: (_req, file, cb) => {
      if (!ALLOWED[file.mimetype]) {
        return cb(new AppError("Invalid image type", 400, "INVALID_FILE_TYPE"));
      }
      cb(null, true);
    },
  });

  public async uploadToS3(file: Express.Multer.File): Promise<string> {
    const ext = ALLOWED[file.mimetype];
    const key = `${this.folderName}/${randomUUID()}${ext}`;

    await s3.send(
      new PutObjectCommand({
        Bucket: s3Bucket,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
         ACL: "public-read",
      })
    );

    // Adjust to your exact ArvanCloud public URL format if different
    return `${process.env.S3_ENDPOINT}/${s3Bucket}/${key}`;
  }


    public async getUrl(file: Express.Multer.File): Promise<string> {
      const ext = ALLOWED[file.mimetype];
      const key = `${this.folderName}/${randomUUID()}${ext}`;
  
      await s3.send(
        new PutObjectCommand({
          Bucket: s3Bucket,
          Key: key,
          Body: file.buffer,
          ContentType: file.mimetype,
           ACL: "public-read",
        })
      );

    return `${process.env.S3_ENDPOINT}/${s3Bucket}/${key}`;
  }


  public async deleteByUrl(url: string): Promise<void> {
    const prefix = `${process.env.S3_ENDPOINT}/${s3Bucket}/`;
    const key = url.startsWith(prefix) ? url.slice(prefix.length) : url;

    await s3.send(
      new DeleteObjectCommand({
        Bucket: s3Bucket,
        Key: key,
      })
    );
  }
}

const productImageUpload = new ImageUploader("product");

export const productImage_Uploader = productImageUpload.uploader;

export const getProductImageUrl = (file: Express.Multer.File):Promise<string> =>
  productImageUpload.getUrl(file);

export const uploadProductImage = (file: Express.Multer.File) =>
  productImageUpload.uploadToS3(file);

export const deleteProductImageFile = (url: string) =>
  productImageUpload.deleteByUrl(url);
