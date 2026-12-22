/**
 * Reference data: courses, academic terms, faculty members, supervisors.
 * Maintained in the database (supabase/seed.sql) — never hardcoded in the frontend.
 */
const { query } = require('../db/pool');

async function listCourses() {
  const { rows } = await query(
    `SELECT id, course_code, course_name, description, is_fydp, maximum_group_size
       FROM courses WHERE active_status ORDER BY is_fydp DESC, course_name = 'Others', course_name`
  );
  return rows.map((r) => ({
    id: r.id,
    code: r.course_code,
    name: r.course_name,
    description: r.description,
    isFydp: r.is_fydp,
    maxGroupSize: r.maximum_group_size,
  }));
}

async function listTerms() {
  const { rows } = await query(
    `SELECT id, term_name, start_date, (start_date <= CURRENT_DATE) AS started
       FROM academic_terms WHERE active_status ORDER BY start_date DESC`
  );
  // Suggested default: the most recent term that has already started, otherwise the earliest upcoming one.
  const started = rows.find((r) => r.started);
  const fallback = rows[rows.length - 1];
  const defaultId = (started || fallback || {}).id ?? null;
  return rows.map((r) => ({ id: r.id, name: r.term_name, isDefault: r.id === defaultId }));
}

async function listFaculties() {
  const { rows } = await query('SELECT id, faculty_name FROM faculties WHERE active_status ORDER BY faculty_name');
  return rows.map((r) => ({ id: r.id, name: r.faculty_name }));
}

async function listSupervisors() {
  const { rows } = await query('SELECT id, supervisor_name, faculty_id FROM supervisors WHERE active_status ORDER BY supervisor_name');
  return rows.map((r) => ({ id: r.id, name: r.supervisor_name, facultyId: r.faculty_id }));
}

async function getCatalog() {
  const [courses, terms, faculties, supervisors] = await Promise.all([listCourses(), listTerms(), listFaculties(), listSupervisors()]);
  return { courses, terms, faculties, supervisors };
}

module.exports = { listCourses, listTerms, listFaculties, listSupervisors, getCatalog };
