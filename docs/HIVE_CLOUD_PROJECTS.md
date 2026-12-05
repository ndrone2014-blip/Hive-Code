# Hive cloud projects

Projects live on the Hive Code server, so they open on any device.

- **Storage**: on free hosting, file contents are stored in Postgres (`STORAGE_BACKEND=database`, Neon), because
  Render's free disk is wiped on every restart. Self-hosted installs can use the local disk.
- **Limits** (admin-configurable): 50 projects, 25 MB per project, 1 MB per file, 100 MB storage per user.
- **History**: every save is kept in file history; snapshots can be taken, compared, downloaded and restored;
  deleted files can be restored.
- **Backups**: download a zip any time; Google Drive backup writes to a "Hive Code Backups" folder using the
  `drive.file` scope (Blocked by external configuration until the Google OAuth client is set up).
- **Sharing**: share a project as viewer or editor, or through a team. Only owners can change AI privacy and delete.
- **Project settings that travel with it**: run/test commands, deploy settings, environment variables (encrypted),
  AI privacy (`settings.ai`) and AI memory.
- **API keys from the API Hub** can be handed to a project; they become encrypted environment variables.

Not offered: unlimited storage, or always-on hosting for free. Free hosting sleeps after 15 minutes idle.
