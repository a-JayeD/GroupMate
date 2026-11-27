/**
 * Reference data endpoints: /api/courses, /api/terms, /api/faculties,
 * /api/supervisors and a combined /api/catalog (one request for the UI).
 */
const express = require('express');
const catalog = require('../services/catalog');

const router = express.Router();

router.get('/catalog', async (req, res) => res.json(await catalog.getCatalog()));
router.get('/courses', async (req, res) => res.json({ courses: await catalog.listCourses() }));
router.get('/terms', async (req, res) => res.json({ terms: await catalog.listTerms() }));
router.get('/faculties', async (req, res) => res.json({ faculties: await catalog.listFaculties() }));
router.get('/supervisors', async (req, res) => res.json({ supervisors: await catalog.listSupervisors() }));

module.exports = router;
