-- =====================================================================
-- ProjectMate — reference data
--
-- Safe to run more than once: existing rows are left untouched
-- (ON CONFLICT DO NOTHING). To change a value later, edit the row in the
-- Supabase Table Editor, or write an UPDATE statement.
--
-- To retire a course/term/faculty without breaking existing groups, set
-- active_status = false instead of deleting the row.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Courses
-- Course codes and group sizes are examples. Adjust them to match your
-- department's actual rules before launch.
-- ---------------------------------------------------------------------
INSERT INTO courses (course_code, course_name, description, is_fydp, maximum_group_size, active_status) VALUES
  ('FYDP',     'Final Year Design Project',              'Capstone project completed over multiple trimesters with a faculty supervisor.', true,  4, true),
  ('CSE 3521', 'Database Management System (DBMS)',       'Design and implement a database-backed application.',                          false, 5, true),
  ('CSE 4325', 'Microprocessor and Microcontroller',      'Hardware and embedded systems project.',                                       false, 5, true),
  ('CSE 3411', 'System Analysis and Design (SAD)',        'Analyse requirements and design an information system.',                       false, 5, true),
  ('CSE 2118', 'Advanced Object-Oriented Programming (AOOP)', 'Build a medium-sized application using OOP principles.',                   false, 4, true)
ON CONFLICT (course_code) DO NOTHING;

-- ---------------------------------------------------------------------
-- Academic terms (trimesters)
-- start_date is used for ordering; the most recent active term that has
-- already started is pre-selected on the dashboard.
-- ---------------------------------------------------------------------
INSERT INTO academic_terms (term_name, start_date, active_status) VALUES
  ('Summer 2026', '2026-06-01', false),
  ('Fall 2026',   '2026-10-01', true),
  ('Spring 2027', '2027-01-15', true)
ON CONFLICT (term_name) DO NOTHING;

-- ---------------------------------------------------------------------
-- Faculty members
-- PLACEHOLDER DATA: these names are fictional examples.
-- Replace them with your department's real faculty list before launch.
-- ---------------------------------------------------------------------
INSERT INTO faculties (faculty_name, active_status) VALUES
  ('Dr. Farhana Haque',   true),
  ('Dr. Tanvir Ahmed',    true),
  ('Dr. Mahmudul Hasan',  true),
  ('Ms. Sadia Karim',     true),
  ('Mr. Rafiqul Islam',   true),
  ('Ms. Nadia Chowdhury', true),
  ('Mr. Imran Hossain',   true),
  ('Dr. Shirin Akter',    true)
ON CONFLICT (faculty_name) DO NOTHING;

-- ---------------------------------------------------------------------
-- FYDP supervisors (linked to their faculty record)
-- PLACEHOLDER DATA: replace with your department's real supervisor list.
-- ---------------------------------------------------------------------
INSERT INTO supervisors (supervisor_name, faculty_id, active_status)
SELECT s.name, f.id, true
FROM (VALUES
  ('Dr. Farhana Haque'),
  ('Dr. Tanvir Ahmed'),
  ('Dr. Mahmudul Hasan'),
  ('Dr. Shirin Akter')
) AS s (name)
LEFT JOIN faculties f ON f.faculty_name = s.name
ON CONFLICT (supervisor_name) DO NOTHING;
