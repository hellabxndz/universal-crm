export const platformName = () => process.env.PLATFORM_NAME || "BLING Business OS";
export const PLATFORM_COLOR = "#14385c";

const channel = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16))) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};
const darken = (hex: string, f: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * f).toString(16).padStart(2, "0")).join("")}`;

/**
 * A customer can pick any color. The fill is used as chosen with whichever text color reads on it;
 * where the brand color is itself text on white, it is darkened until it meets WCAG AA (4.5:1).
 */
export function brandColors(color: string) {
  let ink = color;
  for (let f = 0.94; contrast(ink, "#ffffff") < 4.5 && f > 0; f -= 0.06) ink = darken(color, f);
  return { fill: color, onFill: contrast(color, "#ffffff") >= contrast(color, "#101820") ? "#ffffff" : "#101820", ink };
}
export const brandStyle = (color: string) => {
  const { fill, onFill, ink } = brandColors(color);
  return { "--brand": fill, "--on-brand": onFill, "--brand-ink": ink } as React.CSSProperties;
};
