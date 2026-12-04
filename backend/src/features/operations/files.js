import { Router } from 'express';
import { createHash } from 'node:crypto';
import multer from 'multer';
import { create as contentDisposition } from 'content-disposition';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, name, objectId, publicRecord, read } from '../../http.js';
import { requirePermission } from '../../security/authorization.js';
import { notify } from './notifications.js';
import { description } from './schemas.js';
import {
  active,
  assertScope,
  cleanRecords,
  event,
  recordId,
  recordQuery,
  scopedRecord,
  scopeFields,
  scopeFilters,
} from './scope.js';
import { readMedia, removeMedia, storeMedia } from '../../services/media.js';

const metadata = z.strictObject({
  ...scopeFields,
  name,
  description,
  category: z.string().trim().max(80).default(''),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(20)
    .default([])
    .transform((items) => [
      ...new Set(items.map((item) => item.toLowerCase())),
    ]),
});
const changeMetadata = z.strictObject({
  name: name.optional(),
  description: z.string().trim().max(4000).optional(),
  category: z.string().trim().max(80).optional(),
  tags: metadata.shape.tags.optional(),
});
const listInput = scopeFilters.extend({
  archived: z.enum(['true', 'false']).default('false'),
});
const sharingInput = z.strictObject({ shared: z.boolean() });
const ingest = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 1,
    fields: 1,
    fieldSize: 8192,
    parts: 3,
  },
}).single('file');

function requireUpload(request, response, next) {
  ingest(request, response, (error) => {
    if (error)
      return next(
        new HttpError(
          error.code === 'LIMIT_FILE_SIZE' ? 413 : 400,
          'Upload one file up to 8 MB.',
          'INVALID_UPLOAD',
        ),
      );
    if (!request.file?.size)
      return next(
        new HttpError(400, 'Choose a non-empty file.', 'INVALID_UPLOAD'),
      );
    if (!supportedUpload(request.file))
      return next(
        new HttpError(
          415,
          'Upload a PDF, supported image, text, CSV, or Office document.',
          'UNSUPPORTED_FILE_TYPE',
        ),
      );
    next();
  });
}

function fileMetadata(value) {
  try {
    return JSON.parse(value);
  } catch {
    throw new HttpError(
      400,
      'Upload metadata is missing or invalid.',
      'INVALID_UPLOAD',
    );
  }
}

function previewType(bytes) {
  if (bytes.subarray(0, 5).toString('ascii') === '%PDF-')
    return 'application/pdf';
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
    return 'image/png';
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (['GIF89a', 'GIF87a'].includes(bytes.subarray(0, 6).toString('ascii')))
    return 'image/gif';
  if (
    bytes.subarray(0, 4).toString() === 'RIFF' &&
    bytes.subarray(8, 12).toString() === 'WEBP'
  )
    return 'image/webp';
  return null;
}

function supportedUpload(file) {
  const fileName = file.originalname.split(/[\\/]/).at(-1).toLowerCase();
  const extension = fileName.includes('.')
    ? fileName.slice(fileName.lastIndexOf('.'))
    : '';
  const detected = previewType(file.buffer);
  const imageAndPdfExtensions = {
    'application/pdf': ['.pdf'],
    'image/png': ['.png'],
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/gif': ['.gif'],
    'image/webp': ['.webp'],
  };
  if (detected)
    return imageAndPdfExtensions[detected]?.includes(extension) ?? false;
  if (['.txt', '.csv'].includes(extension))
    return (
      !file.buffer.includes(0) &&
      !file.buffer.toString('utf8').includes('\uFFFD')
    );
  const officeTypes = {
    '.docx': 'word/',
    '.xlsx': 'xl/',
    '.pptx': 'ppt/',
  };
  const expected = officeTypes[extension];
  return Boolean(
    expected &&
    file.buffer.subarray(0, 4).toString('hex') === '504b0304' &&
    file.buffer.includes(Buffer.from('[Content_Types].xml')) &&
    file.buffer.includes(Buffer.from(expected)),
  );
}

async function newVersion(blobs, request, module, fileId, number) {
  const file = request.file;
  const safeName = Array.from(file.originalname.split(/[\\/]/).at(-1)).filter(
    (char) => char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127,
  );
  const fileName = safeName.slice(0, 180).join('') || 'download';
  const record = {
    module,
    fileId,
    number,
    fileName,
    size: file.size,
    previewType: previewType(file.buffer),
    sha256: createHash('sha256').update(file.buffer).digest('hex'),
    createdAt: new Date(),
    uploadedBy: request.auth.user._id,
    ...(await storeMedia({
      bytes: file.buffer,
      fileName,
      folder: `/client-management/${module}/${fileId}`,
    })),
  };
  const { insertedId } = await blobs.insertOne(record);
  return insertedId;
}

export function fileRoutes(db) {
  const router = Router();
  const blobs = db.collection('fileVersions');
  for (const module of ['files', 'documents']) {
    const records = db.collection(module);
    const permit = (action) => requirePermission(db, module, action);
    const path = '/' + module;
    const one = (request, action) =>
      scopedRecord(db, request, module, module, action, {
        _id: recordId(request),
      });
    const archivedOne = (request, action) =>
      scopedRecord(db, request, module, module, action, {
        _id: recordId(request),
        archivedAt: { $type: 'date' },
      });
    router.get(path, permit('view'), async (request, response) => {
      const { archived, ...filters } = read(listInput, request.query);
      const rows = await records
        .find(
          await recordQuery(db, request.auth, module, 'view', {
            ...filters,
            archivedAt: archived === 'true' ? { $type: 'date' } : null,
          }),
        )
        .sort({ updatedAt: -1 })
        .limit(250)
        .toArray();
      response.json(cleanRecords(rows));
    });
    router.get(path + '/:id', permit('view'), async (request, response) =>
      response.json(publicRecord(await one(request, 'view'))),
    );
    router.post(
      path + '/:id/sharing',
      permit('share'),
      async (request, response) => {
        const record = await one(request, 'share');
        const { shared } = read(sharingInput, request.body);
        const updated = await records.findOneAndUpdate(
          { _id: record._id, updatedAt: record.updatedAt, ...active },
          { $set: { shared, updatedAt: new Date() } },
          { returnDocument: 'after' },
        );
        if (!updated)
          throw new HttpError(
            409,
            'File changed. Refresh and try again.',
            'FILE_CHANGED',
          );
        await event(db, request, module, shared ? 'share' : 'unshare', updated);
        response.json(publicRecord(updated));
      },
    );
    router.get(
      path + '/:id/versions',
      permit('view'),
      async (request, response) => {
        const record = await one(request, 'view');
        const versions = await blobs
          .find({ fileId: record._id, module }, { projection: { content: 0 } })
          .sort({ number: -1 })
          .toArray();
        response.json(cleanRecords(versions));
      },
    );
    router.get(
      path + '/:id/versions/:version/:mode',
      permit('view'),
      async (request, response) => {
        const record = await one(request, 'view');
        const { version, mode } = read(
          z.object({
            version: objectId,
            mode: z.enum(['preview', 'download']),
          }),
          request.params,
        );
        const file = await blobs.findOne({
          _id: version,
          fileId: record._id,
          module,
        });
        if (!file)
          throw new HttpError(404, 'File version not found.', 'NOT_FOUND');
        if (mode === 'preview' && !file.previewType)
          throw new HttpError(
            415,
            'Preview is unavailable for this file type.',
            'PREVIEW_UNAVAILABLE',
          );
        await event(db, request, module, mode, record);
        response.set({
          'Content-Type':
            mode === 'preview' ? file.previewType : 'application/octet-stream',
          'Content-Disposition': contentDisposition(file.fileName, {
            type: mode === 'preview' ? 'inline' : 'attachment',
          }),
          'Content-Security-Policy': "sandbox; default-src 'none'",
          'X-Content-Type-Options': 'nosniff',
        });
        response.send(await readMedia(file));
      },
    );
    router.post(
      path,
      permit('create'),
      requireUpload,
      async (request, response) => {
        const fields = read(metadata, fileMetadata(request.body.metadata));
        await assertScope(db, request, module, 'create', fields);
        const id = new ObjectId();
        const version = await newVersion(blobs, request, module, id, 1);
        const now = new Date();
        const record = {
          _id: id,
          ...fields,
          shared: false,
          lastVersion: 1,
          createdAt: now,
          updatedAt: now,
          createdBy: request.auth.user._id,
        };
        try {
          await records.insertOne(record);
        } catch (error) {
          const storedVersion = await blobs.findOne({ _id: version });
          await Promise.all([
            blobs.deleteOne({ _id: version }),
            removeMedia(storedVersion),
          ]);
          throw error;
        }
        await event(db, request, module, 'upload', record);
        await notify(db, {
          module,
          record,
          key: 'upload/' + version,
          title: 'New upload: ' + record.name,
          actorId: request.auth.user._id,
        });
        response.status(201).json(publicRecord(record));
      },
    );
    router.post(
      path + '/:id/versions',
      permit('edit'),
      requireUpload,
      async (request, response) => {
        const record = await one(request, 'edit');
        const updated = await records.findOneAndUpdate(
          { _id: record._id, ...active },
          {
            $inc: { lastVersion: 1 },
            $set: { updatedAt: new Date(), shared: false },
          },
          { returnDocument: 'after' },
        );
        if (!updated)
          throw new HttpError(
            409,
            'File changed. Refresh and try again.',
            'FILE_CHANGED',
          );
        const version = await newVersion(
          blobs,
          request,
          module,
          record._id,
          updated.lastVersion,
        );
        await event(db, request, module, 'upload_version', record);
        await notify(db, {
          module,
          record,
          key: 'upload/' + version,
          title: 'New version: ' + record.name,
          actorId: request.auth.user._id,
        });
        response.status(201).json({ id: version });
      },
    );
    router.patch(path + '/:id', permit('edit'), async (request, response) => {
      const record = await one(request, 'edit');
      const fields = read(changeMetadata, request.body);
      await records.updateOne(
        { _id: record._id, ...active },
        { $set: { ...fields, updatedAt: new Date() } },
      );
      await event(db, request, module, 'edit', record);
      response.sendStatus(204);
    });
    router.post(
      path + '/:id/restore',
      permit('delete'),
      async (request, response) => {
        const record = await archivedOne(request, 'delete');
        const restored = await records.findOneAndUpdate(
          { _id: record._id, archivedAt: { $type: 'date' } },
          { $set: { archivedAt: null, updatedAt: new Date() } },
          { returnDocument: 'after' },
        );
        if (!restored)
          throw new HttpError(
            409,
            'File changed. Refresh and try again.',
            'FILE_CHANGED',
          );
        await event(db, request, module, 'restore', restored);
        response.json(publicRecord(restored));
      },
    );
    router.delete(
      path + '/:id',
      permit('delete'),
      async (request, response) => {
        const record = await one(request, 'delete');
        await records.updateOne(
          { _id: record._id },
          { $set: { archivedAt: new Date(), shared: false } },
        );
        await event(db, request, module, 'archive', record);
        response.sendStatus(204);
      },
    );
  }
  return router;
}
