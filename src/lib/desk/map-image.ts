const PAINT = ["fill", "stroke", "stroke-width", "stroke-linejoin", "stroke-linecap", "opacity", "fill-opacity", "stroke-opacity"];

function bake(source: Element, target: Element) {
  if (source instanceof SVGElement && target instanceof SVGElement) {
    const style = getComputedStyle(source);
    for (const prop of PAINT) {
      const value = style.getPropertyValue(prop);
      if (value && value !== "none") target.setAttribute(prop, value);
    }
  }
  const sources = [...source.children];
  const targets = [...target.children];
  sources.forEach((child, index) => {
    const next = targets[index];
    if (next) bake(child, next);
  });
}

export async function renderMapImage(
  svg: SVGSVGElement,
  markers: { x: number; y: number }[],
): Promise<{ png: Blob; jpeg: Blob }> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  bake(svg, clone);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const box = svg.viewBox.baseVal;
  const width = box?.width || 960;
  const height = box?.height || 500;
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  const xml = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = await loadImage(url);
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser could not draw the map.");
    const ocean = getComputedStyle(svg).getPropertyValue("--color-bg").trim() || getComputedStyle(document.documentElement).backgroundColor || "#0d1117";
    ctx.fillStyle = ocean || "#0d1117";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--color-accent").trim() || "#58a6ff";
    for (const marker of markers) {
      if (marker.x < 0 || marker.y < 0 || marker.x > width || marker.y > height) continue;
      ctx.beginPath();
      ctx.fillStyle = accent;
      ctx.arc(marker.x * scale, marker.y * scale, 7 * scale * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#f4fbff";
      ctx.stroke();
    }
    const png = await toBlob(canvas, "image/png");
    const jpeg = await toBlob(canvas, "image/jpeg");
    return { png, jpeg };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The map image could not be drawn."));
    image.src = url;
  });
}

function toBlob(canvas: HTMLCanvasElement, type: "image/png" | "image/jpeg"): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The map image could not be saved."))), type, 0.92);
  });
}
