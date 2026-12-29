-- Shapes the demo department for the overview. DEMO DATABASE ONLY: it rewrites
-- training records and deletes a leave of absence.
--
-- Run it once over a database scripts/screenshots/seed_demo_data.py has just
-- filled. It leaves Oakville as a department in ordinary order: most members
-- current, three who miss the drill behind on it, and Nadia Belhaj with none of
-- this month's drill hours yet.
SET @org = (SELECT id FROM organizations LIMIT 1);
SET @nadia = (SELECT id FROM users WHERE username = 'nbelhaj');
SET @cpr = (SELECT id FROM training_courses WHERE name = 'CPR / BLS Provider' LIMIT 1);
SET @month = DATE_FORMAT(CURDATE(), '%Y-%m-01');

-- Titles that describe the demo and not the drill.
UPDATE events SET title = TRIM(SUBSTRING_INDEX(title, '—', 1))
 WHERE title LIKE '%— In Progress' OR title LIKE '%— Attendance Pending';

-- One plain set of rules: monthly drill, yearly hours, a current CPR card.
UPDATE training_requirements SET active = 0 WHERE name = 'Quarterly Live Fire Drill';
UPDATE training_requirements SET required_courses = JSON_ARRAY(@cpr)
 WHERE name = 'CPR Certification Current';
UPDATE training_requirements SET include_current_month = 1
 WHERE name IN ('Monthly Company Drill', 'Annual Minimum Training Hours');
UPDATE compliance_profiles
   SET admin_hours_requirements = NULL,
       required_requirement_ids = (
         SELECT JSON_ARRAYAGG(id) FROM training_requirements
          WHERE name IN ('Monthly Company Drill', 'Annual Minimum Training Hours',
                         'CPR Certification Current'));

-- Everyone holds a CPR card; Rafael Duarte's has lapsed.
UPDATE training_records SET course_id = @cpr WHERE course_name = 'CPR / BLS Provider';
INSERT INTO training_records (id, organization_id, user_id, course_id, course_name,
       training_type, completion_date, expiration_date, hours_completed, status, passed)
SELECT UUID(), @org, u.id, @cpr, 'CPR / BLS Provider', 'certification',
       CURDATE() - INTERVAL 120 DAY, CURDATE() + INTERVAL 610 DAY, 4, 'completed', 1
  FROM users u
 WHERE u.status = 'active'
   AND NOT EXISTS (SELECT 1 FROM training_records r
                    WHERE r.user_id = u.id AND r.course_name = 'CPR / BLS Provider');
UPDATE training_records r JOIN users u ON u.id = r.user_id
   SET r.completion_date = CURDATE() - INTERVAL 752 DAY,
       r.expiration_date = CURDATE() - INTERVAL 22 DAY
 WHERE u.username = 'rduarte' AND r.course_name = 'CPR / BLS Provider';

-- Everyone else has the year's hours.
INSERT INTO training_records (id, organization_id, user_id, course_name, training_type,
       completion_date, hours_completed, status, passed)
SELECT UUID(), @org, u.id, 'Engine Company Operations', 'skills_practice',
       CURDATE() - INTERVAL 101 DAY, 24, 'completed', 1
  FROM users u
 WHERE u.status = 'active' AND u.username <> 'rduarte'
   AND COALESCE((SELECT SUM(r.hours_completed) FROM training_records r
                  WHERE r.user_id = u.id AND r.status = 'completed'
                    AND YEAR(r.completion_date) = YEAR(CURDATE())), 0) < 30;

-- Nadia starts the month at zero, with no leave of absence on the page.
UPDATE training_records SET completion_date = CURDATE() - INTERVAL 220 DAY
 WHERE user_id = @nadia AND completion_date >= @month;
DELETE FROM training_waivers WHERE user_id = @nadia;
DELETE FROM member_leaves_of_absence WHERE user_id = @nadia;

-- Engine 1 has one job done and one still due.
INSERT INTO apparatus_maintenance (id, organization_id, apparatus_id, maintenance_type_id,
       description, scheduled_date, due_date, is_completed)
SELECT UUID(), @org, a.id, t.id, 'Oil and filter change',
       CURDATE() + INTERVAL 15 DAY, CURDATE() + INTERVAL 24 DAY, 0
  FROM apparatus a JOIN apparatus_maintenance_types t ON t.name = 'Oil Change'
 WHERE a.unit_number = 'E-1' LIMIT 1;

-- Medical screenings are not part of this story.
UPDATE screening_requirements SET is_active = 0;
