// Runs a command, tees output to a UTF-8 log, and appends a reliable "EXIT=<code>" marker.
// Usage: node scripts/run-logged.mjs <logfile> <command...>
// A bare file name (e.g. `unit.log`) is written to logs/ (git-ignored), so command output never
// lands in the project root. A path with a directory is used as given; parent folders are created.
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import path from "node:path";

const [name, ...cmd] = process.argv.slice(2);
if (!name || !cmd.length) {
  process.stderr.write("Usage: node scripts/run-logged.mjs <logfile> <command...>\n");
  process.exit(2);
}
const log = path.dirname(name) === "." ? path.join("logs", name) : name;
mkdirSync(path.dirname(log), { recursive: true });
const out = createWriteStream(log, { encoding: "utf8" });
const p = spawn(cmd.join(" "), { shell: true, env: process.env });
p.stdout.pipe(out, { end: false });
p.stderr.pipe(out, { end: false });
p.on("close", (code) => {
  out.end(`\nEXIT=${code}\n`);
  process.exit(code ?? 1);
});
