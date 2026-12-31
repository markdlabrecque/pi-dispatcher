## [Unreleased]

### Changed

- A delegated session starts on the calling session's machine when that machine has the project's folder and may be used
  there; else where the project says.

## [0.2.0]

### Added

- A `send({ session, prompt })` tool, with its switch on the Dispatcher's Settings: gives a session the caller started
  more work, queued as a follow-up when it is busy.
- The next finish after a send is reported to the caller once; several sends before it give one report.

## [0.1.0]

### Added

- First version.
- A Dispatcher is added at Root on install, so every session has the tools.
- Disable here closes a project to dispatching into it; a dispatched session can't dispatch further.
- A delegated session's final answer is sent back to the session that started it.
