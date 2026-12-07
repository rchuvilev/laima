# ADR 0003 — The GUI talks to the CLI through one `request` process

**Status:** accepted · **Date:** 2026-12-07

## Context

Neutralino's `os.spawnProcess(command)` takes a **string**, which the OS shell
parses. The GUI must run commands whose arguments are user-controlled: file
paths, globs, free-text instructions, recipe parameters. Concatenating any of
that into the command string would hand the user's shell a filename like
`; rm -rf /` — the exact class of bug the CLI eliminated at `runProcess` by
accepting only an argv array.

The specification (ARCHITECTURE.md §4, "Transport and events") anticipates this
and prescribes the shape: a fixed trusted CLI path plus a constant subcommand,
with user arguments passed as JSON through stdin.

Three alternatives were rejected:

- **One `spawnProcess` per command, arguments quoted into the string.** A
  correct POSIX quoter is easy; a correct quoter for *every* platform shell is
  not, and one mistake is arbitrary code execution. It also pays process
  start-up on every click.
- **A local HTTP server inside the CLI.** Forbidden by the spec ("no required
  daemon, HTTP service") and it adds a listening socket, an auth story and a
  port conflict for no gain.
- **Re-implementing the use cases in TypeScript inside the WebView.** This is
  the failure the whole architecture exists to prevent: two implementations of
  selection and persistence that drift apart.

## Decision

Add `laima request --stdin --format jsonl`: a long-lived process that reads one
JSON request per stdin line and dispatches it through **the same `Router` and
the same command objects** as the public CLI.

The GUI spawns exactly one of these, with a command string that never varies:

```
<shell-quoted trusted launcher> request --stdin --format jsonl
```

Only the launcher path is variable, and it comes from `LAIMA_CLI`, a packaged
binary beside the app, or the checkout — never from user input. Requests then
travel as data:

```jsonl
{"id":"q1","argv":["project","inspect","--project","/path with spaces"]}
{"id":"q2","cancel":"q1"}
```

Replies are `request.accepted` → zero or more run events → exactly one
`request.result` or `request.error`, all tagged with the request id and a
per-request monotonic `seq`.

`src/cli/commands/request.ts` is a framing layer only. It wraps each request in
an `Output` whose writer re-stamps the request id, so commands emit through the
normal `--format jsonl` contract and no command knows the transport exists.

## Consequences

- Shell injection is structurally impossible from the GUI, not merely avoided:
  there is no code path from user input into a command string. Proven by
  `tests/integration/script-and-transport.test.ts`, which sends
  `/tmp/$(id); rm -rf /` as a project path and asserts it comes back as an
  ordinary `E_NOT_FOUND` naming that literal directory.
- `shellJoin` still exists in the UI, for two narrow jobs: quoting the trusted
  launcher path, and rendering the copyable command the spec requires (U07).
  It is unit-tested against metacharacters, embedded quotes and the empty
  string, because "JSON.stringify is not shell escaping".
- Requests execute one at a time. The run engine already allows one heavy job
  per machine, and serial execution keeps cancellation unambiguous. Cancels are
  read while a request is in flight, so Stop works.
- **Windows is refused rather than half-supported.** The launcher quoting is
  POSIX-only; a plausible-looking `cmd.exe` quoter around a process launch is
  worse than an honest `E_UNAVAILABLE`.
- A request whose line fails validation is still answered under the id it
  carried. Answering under a generated id would leave the GUI's promise pending
  forever — a hang, which is worse than an error.
