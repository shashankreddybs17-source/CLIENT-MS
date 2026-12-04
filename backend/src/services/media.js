let client;

export function configureMedia(imagekit) {
  client = imagekit;
}

export async function storeMedia({ bytes, fileName, folder }) {
  if (!client) return { content: bytes };
  const uploaded = await client.upload({
    file: bytes,
    fileName,
    folder,
    useUniqueFileName: true,
    isPrivateFile: true,
  });
  return { imagekitFileId: uploaded.fileId, imagekitUrl: uploaded.url };
}

export async function readMedia(record) {
  if (record.content) {
    return Buffer.isBuffer(record.content)
      ? record.content
      : Buffer.from(record.content.value());
  }
  if (!client || !record.imagekitUrl) throw new Error('StoredMediaUnavailable');
  const url = client.url({
    src: record.imagekitUrl,
    signed: true,
    expireSeconds: 300,
  });
  const response = await fetch(url);
  if (!response.ok) throw new Error('StoredMediaUnavailable');
  return Buffer.from(await response.arrayBuffer());
}

export async function removeMedia(record) {
  if (client && record?.imagekitFileId) await client.deleteFile(record.imagekitFileId);
}
