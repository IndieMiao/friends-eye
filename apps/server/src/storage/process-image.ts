import type { PhotoVariant } from "@friends-eye/shared";
import sharp, { type Metadata } from "sharp";
import { ApiFailure } from "../domain/errors.js";

export interface ImageLimits {
  maxPixels: number;
  longEdge: number;
  thumbLongEdge: number;
}

export interface ProcessedImage {
  files: Record<PhotoVariant, Buffer>;
  full: { width: number; height: number };
  thumb: { width: number; height: number };
}

/** 手机拍照和相册常见的格式；HEIC 要看 sharp 自带的 libvips 能不能解，解不了按不支持处理。 */
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "webp", "heif", "avif", "gif", "tiff"]);

const unsupported = () => new ApiFailure(415, "unsupported_image", "这张图片的格式不支持，请换一张 JPEG 或 PNG");

export const photoTooLarge = (message = "照片太大了") => new ApiFailure(413, "photo_too_large", message);
const tooManyPixels = () => photoTooLarge("照片像素太多了");

/**
 * 服务器不信任客户端，统一再处理一遍（FEY-C-2 方案 3.1）：
 * 按 EXIF 方向转正 → 缩到长边不超过 longEdge → 输出 JPEG。
 * sharp 输出时默认不写任何元数据，EXIF（含 GPS、机型）、XMP、IPTC、ICC 都会丢掉；
 * 颜色先转成 sRGB，不带 ICC 也显示正常。
 */
export async function processImage(input: Buffer, limits: ImageLimits): Promise<ProcessedImage> {
  const options = { limitInputPixels: limits.maxPixels, failOn: "error" as const };
  let metadata: Metadata;
  try {
    metadata = await sharp(input, options).metadata();
  } catch {
    throw unsupported();
  }
  if (!metadata.format || !ACCEPTED_FORMATS.has(metadata.format)) throw unsupported();
  if ((metadata.width ?? 0) * (metadata.height ?? 0) > limits.maxPixels) throw tooManyPixels();

  try {
    const full = await sharp(input, options)
      .autoOrient()
      .resize({ width: limits.longEdge, height: limits.longEdge, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .toColourspace("srgb")
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    const thumb = await sharp(full.data)
      .resize({ width: limits.thumbLongEdge, height: limits.thumbLongEdge, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return {
      files: { full: full.data, thumb: thumb.data },
      full: { width: full.info.width, height: full.info.height },
      thumb: { width: thumb.info.width, height: thumb.info.height },
    };
  } catch {
    throw unsupported();
  }
}
