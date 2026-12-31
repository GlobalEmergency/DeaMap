import os from "os";
import path from "path";

/** Where /api/import/preview leaves the uploaded CSV files. */
export const IMPORT_UPLOADS_DIR = path.join(os.tmpdir(), "dea-imports");

/**
 * Valid paths are the files directly inside the uploads folder.
 */
export function isImportUpload(filePath: unknown): filePath is string {
  return (
    typeof filePath === "string" && path.dirname(path.resolve(filePath)) === IMPORT_UPLOADS_DIR
  );
}
