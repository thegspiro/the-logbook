-- What the shorts' own screens need, on top of ../overview-home-page/demo.sql.
-- DEMO DATABASE ONLY. Safe to run twice.
--
-- Nadia Belhaj has no seat tomorrow, so that she can take the open one. She rides
-- Engine 2 today, so that the truck check she fails goes to that shift's officer.
-- That is the Chief, whose sign-in code capture.mjs has.
SET @nadia = (SELECT id FROM users WHERE username = 'nbelhaj');
SET @today = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '-05:00'));
SET @shift = (SELECT s.id FROM shifts s JOIN apparatus a ON a.id = s.apparatus_id
               WHERE a.unit_number = 'E-2' AND s.shift_date = @today LIMIT 1);

DELETE sa FROM shift_assignments sa JOIN shifts s ON s.id = sa.shift_id
 WHERE sa.user_id = @nadia
   AND s.shift_date BETWEEN @today AND DATE_ADD(@today, INTERVAL 1 DAY);
INSERT INTO shift_assignments (id, organization_id, shift_id, user_id, position)
SELECT UUID(), organization_id, id, @nadia, 'firefighter' FROM shifts WHERE id = @shift;
UPDATE shifts SET shift_officer_id = (SELECT id FROM users WHERE username = 'chief')
 WHERE id = @shift;
UPDATE check_template_items SET name = 'Flashlight' WHERE name = 'Hand light';

-- The school that asks for the truck.
UPDATE event_requests SET outreach_type = 'fire_safety_demo'
 WHERE organization_name = 'Oakville Elementary PTA';
