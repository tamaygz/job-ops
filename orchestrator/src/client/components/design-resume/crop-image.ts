import type { Area } from "react-easy-crop";

// Long edge of the saved picture: sharp in print, small enough for the upload limit.
const MAX_OUTPUT_EDGE = 1024;

/** Bounding box of a w×h rectangle rotated by `rotation` degrees. */
export function rotatedSize(width: number, height: number, rotation: number) {
  const radians = (rotation * Math.PI) / 180;
  return {
    width:
      Math.abs(Math.cos(radians) * width) +
      Math.abs(Math.sin(radians) * height),
    height:
      Math.abs(Math.sin(radians) * width) +
      Math.abs(Math.cos(radians) * height),
  };
}

/** Scale (≤ 1) that keeps the cropped output within MAX_OUTPUT_EDGE. */
export function outputScale(area: Pick<Area, "width" | "height">): number {
  return Math.min(1, MAX_OUTPUT_EDGE / Math.max(area.width, area.height));
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load the image."));
    image.src = src;
  });
}

/**
 * Cut `area` (in source pixels, as reported by react-easy-crop's
 * onCropComplete) out of the image after rotating it, and return it as a File.
 */
export async function cropImageToFile(args: {
  src: string;
  area: Area;
  rotation: number;
  fileName: string;
  mimeType: "image/png" | "image/jpeg";
}): Promise<File> {
  const image = await loadImage(args.src);
  const bounds = rotatedSize(image.width, image.height, args.rotation);

  // Draw the rotated image on a canvas big enough to hold it…
  const rotated = document.createElement("canvas");
  rotated.width = Math.round(bounds.width);
  rotated.height = Math.round(bounds.height);
  const rotatedCtx = rotated.getContext("2d");
  if (!rotatedCtx) throw new Error("Canvas is not supported in this browser.");
  rotatedCtx.translate(rotated.width / 2, rotated.height / 2);
  rotatedCtx.rotate((args.rotation * Math.PI) / 180);
  rotatedCtx.drawImage(image, -image.width / 2, -image.height / 2);

  // …then copy the selected area, downscaled if it is very large.
  const scale = outputScale(args.area);
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.round(args.area.width * scale));
  output.height = Math.max(1, Math.round(args.area.height * scale));
  const outputCtx = output.getContext("2d");
  if (!outputCtx) throw new Error("Canvas is not supported in this browser.");
  outputCtx.imageSmoothingQuality = "high";
  outputCtx.drawImage(
    rotated,
    args.area.x,
    args.area.y,
    args.area.width,
    args.area.height,
    0,
    0,
    output.width,
    output.height,
  );

  const blob = await new Promise<Blob | null>((resolve) =>
    output.toBlob(resolve, args.mimeType, 0.92),
  );
  if (!blob) throw new Error("Could not create the cropped image.");
  return new File([blob], args.fileName, { type: args.mimeType });
}
