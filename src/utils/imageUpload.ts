const MAX_DATA_URL_LENGTH = 340_000;

export async function compressImageFileToDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Selecione uma imagem PNG, JPEG ou WebP.');
  }
  if (file.size > 5_000_000) {
    throw new Error('A imagem selecionada excede 5 MB.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Falha ao ler o arquivo de imagem.'));
    };
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo de imagem.'));
    reader.readAsDataURL(file);
  });

  if (rawDataUrl.length <= MAX_DATA_URL_LENGTH && /^data:image\/(png|jpeg|jpg|webp);base64,/.test(rawDataUrl)) {
    return rawDataUrl;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Não foi possível processar a imagem enviada.'));
    image.src = rawDataUrl;
  });

  const maxSide = 640;
  const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Não foi possível redimensionar a imagem neste navegador.');
  }
  ctx.drawImage(img, 0, 0, width, height);

  for (const quality of [0.82, 0.68, 0.52]) {
    const compressed = canvas.toDataURL('image/jpeg', quality);
    if (compressed.length <= MAX_DATA_URL_LENGTH) {
      return compressed;
    }
  }

  throw new Error('A imagem ficou muito grande após compressão. Escolha uma foto menor.');
}
