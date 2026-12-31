# Dispatcher

Lets a session's agent start a session with a prompt in another project, with no role there.

## Install

In Pi Roam (built against 1.11.0):

```sh
pi-roam plugin install git:github.com/markdlabrecque/pi-dispatcher
```

Its server code runs with access to all of your Pi's data, so read it first.

## Use

Installing the plugin adds a Dispatcher at Root, so every session has it: there is nothing to set up. **Disable here** on
a project turns it off there. Each main agent has, under `mark__dispatcher__dispatcher`:

- `projects()`: the projects it may delegate to (every project that is not Private or has it disabled).
- `delegate({ project, name, prompt })`: makes a session there from the project's session defaults and sends it the
  prompt. The session works on your session's machine when that machine has the project's folder and you may use it
  there, else where the project says. Answers `{ session }` at once. When that session finishes, its final answer is sent to the caller, which
  wakes it.
- `send({ session, prompt })`: gives a session the caller started more work, while its project is open to the
  dispatcher and not Private; a busy session gets it as a follow-up. Answers `{ session }` at once. The next finish
  after a send is reported once, with the answer newer than the send; several sends before it give one report, and
  finishes nobody sent for are not reported.
- `result({ session })`: that session's newest answer, only for sessions the caller started.

Each tool has a switch on the Dispatcher's Settings.

## What it grants

The server makes and prompts the session as trusted code, so the role check does not apply. Anyone who can send to a
session with a Dispatcher can start agent work in any project that is not Private. **Installing the plugin grants this to every session.** Only an Admin
can add, switch, move or remove a Dispatcher.

## Limits

- **Disable here** on a project closes it both ways: its sessions dispatch nothing and nothing is dispatched into it.
  This applies to a Dispatcher that reaches the project (such as the one at Root).
- A dispatched session can't dispatch further.
- A session is reported the first time it goes idle, fails or is stopped, and then once for the next finish after each
  `send` (or several sends before it). Later work nobody sent for is not reported: the caller reads it with `result`.
- A send to a session whose project is closed, Private or gone is refused, and the reports still owed for that session
  are dropped.
- A server crash between making the session and recording it can leave an empty session behind.
