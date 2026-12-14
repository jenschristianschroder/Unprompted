-- As schema owner, after provisioning a separate login named unprompted_app.
-- Assign credentials securely outside this file. Never give the app the owner's URL.
grant usage on schema public to unprompted_app;
grant select on library, public_notebooks, open_letters to unprompted_app;
grant select, insert, update on writers to unprompted_app;
grant select, insert, update, delete on pieces, sessions, limits to unprompted_app;
grant select, insert on writing_days, letters, reports to unprompted_app;
