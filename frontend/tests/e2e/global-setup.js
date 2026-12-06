import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export default async function globalSetup() {
  const backendDirectory = fileURLToPath(
    new URL("../../../backend/", import.meta.url),
  );

  const environment = {
    ...process.env,
    DJANGO_SETTINGS_MODULE: "config.settings_e2e",
    DJANGO_DEBUG: "true",
    NEXAMIND_E2E_DB_NAME: "nexamind_e2e_db",
  };

  if (environment.NEXAMIND_E2E_DB_NAME !== "nexamind_e2e_db") {
    throw new Error("Refusing to migrate a non-E2E database.");
  }

  execFileSync(
    process.env.PYTHON ?? "python",
    [
      "manage.py",
      "migrate",
      "--noinput",
      "--settings=config.settings_e2e",
    ],
    {
      cwd: backendDirectory,
      env: environment,
      stdio: "inherit",
    },
  );
}
