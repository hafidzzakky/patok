-- Initial environments. New ones are added via the admin page / API, not by editing this file.
INSERT INTO groups (slug, name) VALUES ('minerva', 'Minerva'), ('eva', 'EVA');

INSERT INTO environments (name, group_id, namespace)
SELECT 'dev-00' || n, (SELECT id FROM groups WHERE slug = 'minerva'), 'dev-00' || n
FROM generate_series(1, 5) AS n;

INSERT INTO environments (name, group_id, namespace)
SELECT 'dev-eva-00' || n, (SELECT id FROM groups WHERE slug = 'eva'), 'dev-eva-00' || n
FROM generate_series(1, 5) AS n;
