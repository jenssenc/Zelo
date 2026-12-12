/** Vite 环境下供 UIArc 官方区块使用的轻量图片适配，不修改 vendor 源码。 */
import type { ImgHTMLAttributes } from "react";

export interface NextImageShimProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src: string | { src: string };
  fill?: boolean;
  priority?: boolean;
  unoptimized?: boolean;
  quality?: number;
}

export default function Image({
  src,
  alt = "",
  fill,
  style,
  priority: _priority,
  unoptimized: _unoptimized,
  quality: _quality,
  ...rest
}: NextImageShimProps) {
  const resolved = typeof src === "string" ? src : src.src;
  const mergedStyle = fill
    ? { position: "absolute" as const, inset: 0, width: "100%", height: "100%", objectFit: "cover" as const, ...style }
    : style;
  return <img src={resolved} alt={alt} style={mergedStyle} {...rest} />;
}
