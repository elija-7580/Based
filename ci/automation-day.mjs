// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Collect the result of scripts/automation-day.sh. A detached launch is not a pass.
// node ci/automation-day.mjs <expected-commit> <container-id> [--simulate|--pilot] > evidence.json
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const sources = ["page.created", "row.created", "capture.received", "calendar.event", "mail.received", "github.issue", "time"];

/** automation-day.ts verifies the identities of the runs, calls and MCP results.
 * Check every checkpoint from that single process, including its exit after cleanup. */
export function verifyDay(revision, mode, { exitCode, restarts, startedAt, finishedAt, log }) {
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.ok(["", "--pilot", "--simulate"].includes(mode));
  assert.equal(exitCode, 0, "Container did not exit successfully");
  assert.equal(restarts, 0, "Container restarted");
  const pilot = mode === "--pilot", simulated = mode === "--simulate";
  const rounds = pilot ? 1 : 24, interval = pilot ? 300_000 : 3_600_000;
  const rows = log.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(rows.length, 2 * rounds + 2, "Incomplete or repeated run");
  const first = rows[0], last = rows.at(-1);
  assert.equal(first.phase, "start");
  assert.equal(first.revision, revision);
  assert.equal(first.rounds, rounds);
  assert.equal(first.interval, interval);
  let time = Date.parse(startedAt);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.pilot, pilot);
    assert.equal(row.simulated, simulated);
    assert.ok(Date.parse(row.at) >= time, "Invalid checkpoint time");
    time = Date.parse(row.at);
    if (i === 0) continue;
    const number = Math.ceil(i / 2);
    if (row !== last) {
      assert.equal(row.phase, i % 2 ? "events" : "hour");
      assert.equal(row.number, number);
    }
    const total = row === last ? rounds * 7 : number * 7 - (i % 2);
    for (const key of ["expected", "done", "calls", "mcp"]) assert.equal(row[key], total, `${key} at checkpoint ${i}`);
    assert.equal(row.sent, 0);
  }
  assert.ok(Date.parse(finishedAt) >= time, "Invalid finish time");
  assert.equal(last.phase, simulated ? "simulation-complete" : "complete");
  assert.deepEqual(last.counts, Object.fromEntries(sources.map(key => [key, rounds])));
  assert.ok(Number.isSafeInteger(last.elapsedMs) && last.elapsedMs >= 0);
  if (!simulated) {
    assert.ok(last.elapsedMs >= rounds * interval, "Monotonic duration too short");
    assert.ok(Number.isSafeInteger(first.begin) && first.begin >= Date.parse(startedAt) &&
      first.begin <= Date.parse(first.at) && time - first.begin >= rounds * interval, "Wall time too short");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [revision, id, mode = ""] = process.argv.slice(2);
  assert.ok(process.argv.length <= 5 && ["", "--pilot", "--simulate"].includes(mode));
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.match(id, /^[0-9a-f]{64}$/);
  const docker = (...args) => execFileSync("docker", [...args, id], { encoding: "utf8" });
  const inspect = format => docker("inspect", "--type", "container", "--format", format).trim();
  const metadata = inspect('{{.Name}} {{.HostConfig.NetworkMode}} {{.HostConfig.ReadonlyRootfs}} {{range .Mounts}}{{if eq .Destination "/app"}}{{.RW}}{{end}}{{end}}');
  assert.equal(metadata, `/based-day${mode}-${revision.slice(0, 8)} none true false`);
  const exit = docker("wait").trim();
  assert.match(exit, /^\d+$/);
  const [startedAt, finishedAt, restarts] = inspect("{{.State.StartedAt}} {{.State.FinishedAt}} {{.RestartCount}}").split(" ");
  const evidence = { id, revision, mode: mode || "day", startedAt, finishedAt, restarts: Number(restarts),
    exitCode: Number(exit), log: docker("logs") };
  // Keep the original evidence even if the run was interrupted or cleanup failed.
  console.log(JSON.stringify(evidence, null, 2));
  verifyDay(revision, mode, evidence);
}
