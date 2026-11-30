export const VESTAS_BLUE = "#004484";
export const VESTAS_BLUE_RGB: [number, number, number] = [0, 68, 132];

export type Logo = { data: string; width: number; height: number };

let cachedLogo: Promise<Logo | undefined> | undefined;

// O arquivo tem margens grandes; o recorte mantém apenas a marca para alinhar no cabeçalho.
export function loadLogo() {
  cachedLogo ??= (async () => {
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/vestas-logo.png`);
      if (!response.ok) throw new Error("logo");
      const bitmap = await createImageBitmap(await response.blob());
      const scale = bitmap.width / 900;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(880 * scale);
      canvas.height = Math.round(180 * scale);
      const context = canvas.getContext("2d");
      context?.drawImage(bitmap, 10 * scale, 160 * scale, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      // O arquivo tem fundo branco opaco; o canal vermelho vira transparência para o logo funcionar em fundos escuros.
      const pixels = context?.getImageData(0, 0, canvas.width, canvas.height);
      if (context && pixels) {
        for (let index = 0; index < pixels.data.length; index += 4) {
          pixels.data[index + 3] = 255 - pixels.data[index];
          pixels.data[index] = VESTAS_BLUE_RGB[0]; pixels.data[index + 1] = VESTAS_BLUE_RGB[1]; pixels.data[index + 2] = VESTAS_BLUE_RGB[2];
        }
        context.putImageData(pixels, 0, 0);
      }
      return { data: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height };
    } catch { cachedLogo = undefined; return undefined; }
  })();
  return cachedLogo;
}
