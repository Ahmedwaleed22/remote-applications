# Lifecycle

Activation registers contributions once. A drawer, panel or popup can mount
many times, including in another project. Read the current context on each
mount and keep mutable state local to that mount. Keep visibility predicates
cheap and synchronous.

The static check rejects top-level `let` and `var`, async mount properties
and missing cleanup pairs. Keep timer and observer handles in named variables
or properties. Match `clearInterval`, `clearTimeout` and `disconnect` to that
handle in the same file. Pair global window and document listeners by target,
event and callback or use an abort signal. A matching call alone cannot prove
that a particular close or failure path runs it. Check those paths in tests.

1. Mount synchronously and return cleanup immediately. Start asynchronous work
   inside the mount so the host can close the surface before the first reply.
2. Disable actions until data is ready and prevent duplicate submissions.
   Preserve input on failure and show a useful recovery action.
3. On cleanup, mark the mount closed, abort requests where supported, clear
   timers, disconnect observers and remove listeners. Release resources owned
   by the mount. Follow the host's documented registration lifetime separately.
4. Ignore stale success, failure and finally callbacks. For overlapping loads
   on a live surface also check a request generation or cancel the previous load.
5. Exercise close, reopen and project switches with delayed replies. Verify
   that no old reply overwrites a new project or a newer edit.

See the [Code Server controller](../../../applications/c/code-server/ui/scripts/settings/controller.js)
for one request at a time and the [Git History drawer](../../../applications/g/git-history/ui/scripts/history/controller.js)
for cleanup of a session, watcher and view.
