# Dispatcher

Lets a session's agent start a session with a prompt in another project, with no role there.

## Install

In Pi Roam (built against 1.11.0):

```sh
pi-roam plugin install git:github.com/markdlabrecque/pi-dispatcher
```

Its server code runs with access to all of your Pi's data, so read it first.

## Use

An Admin adds it with **+ New → Dispatcher**. Where it is added decides who gets it: in a session, that session only; in
a project or at Root, every session below. The main agent then has, under `mark__dispatcher__dispatcher`:

- `projects()`: the projects it may delegate to (every project that is not Private or has it disabled).
- `delegate({ project, name, prompt })`: makes a session there from the project's session defaults and sends it the
  prompt. Answers `{ session }` at once. When that session finishes, its final answer is sent to the caller, which
  wakes it.
- `result({ session })`: that session's newest answer, only for sessions the caller started.

Each tool has a switch on the Dispatcher's Settings.

## What it grants

The server makes and prompts the session as trusted code, so the role check does not apply. Anyone who can send to a
session with a Dispatcher can start agent work in any project that is not Private. Only an Admin can add, switch, move
or remove one.

## Limits

- **Disable here** on a project closes it both ways: its sessions dispatch nothing and nothing is dispatched into it.
  This applies to a Dispatcher that reaches the project (added at Root or above it).
- A dispatched session can't dispatch further.
- A session is reported once, the first time it goes idle, fails or is stopped. Later work in it is not sent: the caller
  reads it with `result`.
- A server crash between making the session and recording it can leave an empty session behind.
