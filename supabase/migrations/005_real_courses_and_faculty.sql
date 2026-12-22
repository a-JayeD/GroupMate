-- =====================================================================
-- ProjectMate — replace the example courses and faculty
--
-- This file is idempotent: it is safe to run more than once.
--
-- Prepares a database that was filled with the old example data. Run
-- supabase/seed.sql afterwards to add the real courses and faculty.
-- Example rows that match a real one are renamed, so groups that use them keep
-- their course and preferences. On a new database only the first part matters.
-- =====================================================================

-- Most courses have no short name, so the code is optional and the name identifies the course.
ALTER TABLE courses ALTER COLUMN course_code DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'courses_course_name_key') THEN
    ALTER TABLE courses ADD CONSTRAINT courses_course_name_key UNIQUE (course_name);
  END IF;
END;
$$;

-- The old course codes were examples.
UPDATE courses SET course_code = 'DBMS' WHERE course_code = 'CSE 3521';
UPDATE courses SET course_code = NULL   WHERE course_code = 'CSE 4325';
UPDATE courses SET course_code = 'SAD'  WHERE course_code = 'CSE 3411';
UPDATE courses SET course_code = 'AOOP' WHERE course_code = 'CSE 2118';

UPDATE courses SET maximum_group_size = 5;

UPDATE faculties   SET faculty_name    = 'Mahmudul Hasan (MahHsn)' WHERE faculty_name    = 'Dr. Mahmudul Hasan';
UPDATE supervisors SET supervisor_name = 'Mahmudul Hasan (MahHsn)' WHERE supervisor_name = 'Dr. Mahmudul Hasan';

DELETE FROM supervisors WHERE supervisor_name IN ('Dr. Farhana Haque', 'Dr. Tanvir Ahmed', 'Dr. Shirin Akter');
DELETE FROM faculties WHERE faculty_name IN (
  'Dr. Farhana Haque', 'Dr. Tanvir Ahmed', 'Ms. Sadia Karim', 'Mr. Rafiqul Islam',
  'Ms. Nadia Chowdhury', 'Mr. Imran Hossain', 'Dr. Shirin Akter'
);
