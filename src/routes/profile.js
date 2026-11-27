/**
 * /api/profile — view and edit the logged-in student's profile.
 */
const express = require('express');
const multer = require('multer');
const { config } = require('../config');
const students = require('../services/students');
const { detectImageType } = require('../services/storage');
const { uploadLimiter } = require('../middleware/security');
const { badRequest, HttpError } = require('../utils/httpError');

function createProfileRouter({ storage }) {
  const router = express.Router();

  // Files are kept in memory only long enough to forward them to Supabase Storage.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadBytes, files: 1, fields: 0 },
  });

  router.get('/', (req, res) => {
    res.json({ user: students.toPublicUser(req.user) });
  });

  router.put('/', async (req, res) => {
    const user = await students.updateProfile(req.user.id, req.body || {});
    res.json({ user: students.toPublicUser(user) });
  });

  router.post('/picture', uploadLimiter, upload.single('picture'), async (req, res) => {
    if (!storage) {
      throw new HttpError(503, 'Profile picture uploads are not configured on this server yet.', 'STORAGE_DISABLED');
    }
    if (!req.file) throw badRequest('Please choose an image to upload.');
    const type = detectImageType(req.file.buffer);
    if (!type) throw badRequest('Please upload a JPG, PNG or WebP image.');

    const url = await storage.uploadProfilePicture(req.user.id, req.file.buffer, type);
    const previous = req.user.profile_picture_url;
    const user = await students.setProfilePicture(req.user.id, url);
    if (previous && previous !== url) await storage.removeByUrl(previous);
    res.json({ user: students.toPublicUser(user) });
  });

  router.delete('/picture', async (req, res) => {
    const previous = req.user.profile_picture_url;
    const user = await students.setProfilePicture(req.user.id, null);
    if (storage && previous) await storage.removeByUrl(previous);
    res.json({ user: students.toPublicUser(user) });
  });

  return router;
}

module.exports = { createProfileRouter };
