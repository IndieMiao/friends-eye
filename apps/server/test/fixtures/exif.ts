/**
 * 测试用的“带定位的样例图”：先用 sharp 画一张普通 JPEG，再手工插入 EXIF（含 GPS 经纬度、机型、方向）
 * 和 XMP（含 GPS）两个 APP1 段。EXIF 是自己按 TIFF 格式拼的，不依赖被测的图片库去写元数据。
 * 同一个文件里的 readJpegMetadata 用来检查输入确实带定位、输出确实不带。
 */
import sharp from "sharp";

const TiffType = { Ascii: 2, Short: 3, Long: 4, Rational: 5 } as const;
type TiffType = (typeof TiffType)[keyof typeof TiffType];

interface IfdEntry {
  tag: number;
  type: TiffType;
  count: number;
  data: Buffer;
}

const ascii = (tag: number, value: string): IfdEntry => {
  const data = Buffer.from(`${value}\0`, "latin1");
  return { tag, type: TiffType.Ascii, count: data.length, data };
};
const short = (tag: number, value: number): IfdEntry => {
  const data = Buffer.alloc(2);
  data.writeUInt16LE(value);
  return { tag, type: TiffType.Short, count: 1, data };
};
const long = (tag: number, value: number): IfdEntry => {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(value);
  return { tag, type: TiffType.Long, count: 1, data };
};
const rationals = (tag: number, values: Array<[number, number]>): IfdEntry => {
  const data = Buffer.alloc(values.length * 8);
  values.forEach(([n, d], i) => {
    data.writeUInt32LE(n, i * 8);
    data.writeUInt32LE(d, i * 8 + 4);
  });
  return { tag, type: TiffType.Rational, count: values.length, data };
};

function ifdSize(entries: IfdEntry[]): number {
  const extra = entries.reduce((sum, e) => sum + (e.data.length > 4 ? e.data.length + (e.data.length % 2) : 0), 0);
  return 2 + entries.length * 12 + 4 + extra;
}

/** 按 TIFF 规则写一个 IFD，放在 offset 处；超过 4 字节的值放在紧跟其后的数据区。 */
function writeIfd(entries: IfdEntry[], offset: number): Buffer {
  const out = Buffer.alloc(ifdSize(entries));
  out.writeUInt16LE(entries.length, 0);
  let dataOffset = 2 + entries.length * 12 + 4;
  entries.forEach((entry, i) => {
    const at = 2 + i * 12;
    out.writeUInt16LE(entry.tag, at);
    out.writeUInt16LE(entry.type, at + 2);
    out.writeUInt32LE(entry.count, at + 4);
    if (entry.data.length <= 4) {
      entry.data.copy(out, at + 8);
    } else {
      out.writeUInt32LE(offset + dataOffset, at + 8);
      entry.data.copy(out, dataOffset);
      dataOffset += entry.data.length + (entry.data.length % 2);
    }
  });
  out.writeUInt32LE(0, 2 + entries.length * 12);
  return out;
}

export const SAMPLE_MAKE = "FeyTestCam";
/** 上海人民广场附近：北纬 31°14′、东经 121°28′。 */
export const SAMPLE_GPS = { latitude: [31, 14, 0], longitude: [121, 28, 0] } as const;

/** EXIF 段内容：IFD0 有机型、方向和指向 GPS IFD 的指针，GPS IFD 有经纬度。 */
export function buildExifPayload(orientation: number): Buffer {
  const header = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]);
  const gpsEntries = [
    ascii(0x0001, "N"),
    rationals(
      0x0002,
      SAMPLE_GPS.latitude.map((v) => [v, 1] as [number, number]),
    ),
    ascii(0x0003, "E"),
    rationals(
      0x0004,
      SAMPLE_GPS.longitude.map((v) => [v, 1] as [number, number]),
    ),
  ];
  const ifd0Without = [ascii(0x010f, SAMPLE_MAKE), short(0x0112, orientation), long(0x8825, 0)];
  const gpsOffset = 8 + ifdSize(ifd0Without);
  const ifd0 = [ascii(0x010f, SAMPLE_MAKE), short(0x0112, orientation), long(0x8825, gpsOffset)];
  const tiff = Buffer.concat([header, writeIfd(ifd0, 8), writeIfd(gpsEntries, gpsOffset)]);
  return Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
}

export function buildXmpPayload(): Buffer {
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="31,14.0N" exif:GPSLongitude="121,28.0E"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  return Buffer.concat([Buffer.from("http://ns.adobe.com/xap/1.0/\0", "latin1"), Buffer.from(xmp, "utf8")]);
}

function app1(payload: Buffer): Buffer {
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/**
 * 一张 width×height 的样例 JPEG，带 EXIF（GPS、机型、方向）和 XMP（GPS）。
 * orientation=6 表示相机竖拿：存储的像素是横的，看的时候要顺时针转 90°。
 */
export async function jpegWithLocation(width = 64, height = 32, orientation = 6): Promise<Buffer> {
  const plain = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } },
  })
    .jpeg()
    .toBuffer();
  // 插在 SOI（FFD8）之后。
  return Buffer.concat([
    plain.subarray(0, 2),
    app1(buildExifPayload(orientation)),
    app1(buildXmpPayload()),
    plain.subarray(2),
  ]);
}

export interface JpegMetadata {
  /** 全部 APPn 段的标记（0xE0–0xEF）和开头的标识。 */
  appSegments: Array<{ marker: number; id: string }>;
  ifd0Tags: number[];
  gpsTags: number[];
}

/** 逐段读 JPEG 头，列出 APP 段；有 EXIF 时再读出 IFD0 和 GPS IFD 里的标签。 */
export function readJpegMetadata(jpeg: Buffer): JpegMetadata {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("不是 JPEG");
  const result: JpegMetadata = { appSegments: [], ifd0Tags: [], gpsTags: [] };
  let at = 2;
  while (at + 4 <= jpeg.length) {
    if (jpeg[at] !== 0xff) throw new Error(`JPEG 段错位：${at}`);
    const marker = jpeg[at + 1] as number;
    if (marker === 0xda || marker === 0xd9) break; // 图像数据开始，后面没有元数据段了
    const length = jpeg.readUInt16BE(at + 2);
    const payload = jpeg.subarray(at + 4, at + 2 + length);
    if (marker >= 0xe0 && marker <= 0xef) {
      const id = payload.subarray(0, 29).toString("latin1").split("\0")[0] ?? "";
      result.appSegments.push({ marker, id });
      if (marker === 0xe1 && id === "Exif") Object.assign(result, readExifTags(payload.subarray(6)));
    }
    at += 2 + length;
  }
  return result;
}

function readExifTags(tiff: Buffer): { ifd0Tags: number[]; gpsTags: number[] } {
  const le = tiff.toString("latin1", 0, 2) === "II";
  const u16 = (o: number) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  const readIfd = (offset: number) => {
    const count = u16(offset);
    return Array.from({ length: count }, (_, i) => ({
      tag: u16(offset + 2 + i * 12),
      value: u32(offset + 10 + i * 12),
    }));
  };
  const ifd0 = readIfd(u32(4));
  const gpsPointer = ifd0.find((e) => e.tag === 0x8825);
  return { ifd0Tags: ifd0.map((e) => e.tag), gpsTags: gpsPointer ? readIfd(gpsPointer.value).map((e) => e.tag) : [] };
}
