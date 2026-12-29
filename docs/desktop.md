# Desktop app

Kahya also runs as a desktop app on macOS, Windows and Linux. The app is a window around the same server the command line starts; it adds no features of its own apart from keeping itself up to date.

## How it is put together

| File                        | Job                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------- |
| `desktop/main.js`           | Opens the window, shows Kahya's page in it, stops the server when the app quits        |
| `desktop/server-process.js` | Uses the Kahya that answers on the port, or starts one and waits for it                |
| `desktop/starting.html`     | What the window shows until the server answers                                         |
| `desktop/updates.js`        | Looks for a new release, downloads and installs it when the user says so               |
| `desktop/preload.cjs`       | Gives the page a few named calls, for updates and choosing a folder, and nothing else  |
| `public/js/desktop.js`      | The line at the foot of the menu that shows the version and the next step of an update |
| `src/server.js`             | Builds and starts Kahya; used by `src/main.js` and so by the app                       |

- **The server is a process of its own.** The app starts `src/main.js` and waits until it answers. In the packaged app it runs on the app's own Node, for which the database module is built when the app is packaged; from a checkout (`make desktop`, or `npm run desktop`) it runs on the Node of the machine. If a Kahya already answers on the port, the app only opens its window.
- **The window comes first.** It says that Kahya is starting until the server answers, so a slow start is not an icon with nothing behind it. A start that fails shows the server's last lines.
- **A Kahya the app did not start** may be older than the app, for example one left running in a terminal, and then the page asks for things that server does not have. Every answer of the server names its version (`X-Kahya-Version`). When it differs from the app's, the app says so and offers to quit or to go on; it never stops a process it did not start. From a checkout the version only changes with a release, so after `git pull` stop the running server yourself.
- **The server's output** is written to `server.log` in the Kahya home (`~/.kahya`), because an app opened from the Dock has no terminal. From a checkout it also goes to the terminal.
- **The name in the Dock** comes from the bundle of the program that runs. From a checkout that is Electron's, so on macOS `dev/desktop.js` starts Electron from a copy named Kahya in `node_modules/.cache/kahya`.
- **The same data.** The app reads the same environment variables and uses `~/.kahya` like the command line, so both show the same workspaces and use the same containers. There is one Kahya per computer: `npm start` next to a running one prints its address and ends, and the app opens its window on it. If that server goes away while the window is open, the app starts one itself.
- **Quitting** asks the server to stop, which ends running tasks properly, and waits for it. This is the server the app started; a browser that used it loses it too. Start Kahya with `npm start` or `kahya install` first if it should outlive the window.
- **A page that crashes** is loaded again, at most three times a minute, and the reason is written to `server.log`.
- **The agent image** cannot be built with `make` from an app, so the page offers to build it when it is missing (`AgentImage`, `POST /api/image/build`).
- **Only Kahya's page** is shown in the window. Any other link opens in the browser.

The app needs Docker, and `git` for projects that are git repositories, as the command line does.

## Updates

The app asks the project's GitHub releases for a newer version when it starts and every six hours (`electron-updater`). The page shows each step and the user takes it: **Download**, then **Restart to update**. From a checkout there is nothing to update; `git pull` is the update.

| System  | Installer                  | Updates itself              |
| ------- | -------------------------- | --------------------------- |
| Windows | NSIS installer             | Yes                         |
| Linux   | AppImage                   | Yes                         |
| macOS   | dmg, and a zip for updates | Only when the app is signed |

macOS installs an update only into an app that is signed with a Developer ID. The release workflow has no certificate, so the app gets an ad-hoc signature (`"identity": "-"` in `package.json`): enough for macOS to run it, not enough to update it. On macOS the page therefore offers **Get it**, which opens the release page. Without any signature a downloaded app is called damaged on Apple Silicon and cannot be opened at all, so keep the ad-hoc one until there is a certificate.

To sign properly, add the certificate to the repository's secrets as `CSC_LINK` and `CSC_KEY_PASSWORD`, remove `CSC_IDENTITY_AUTO_DISCOVERY` from the workflow, and remove `identity` and `hardenedRuntime` from the `mac` settings in `package.json`.

**First start on macOS.** Gatekeeper stops an app that Apple has not checked. Open Kahya once, close the message, then choose **Open Anyway** under System Settings, Privacy & Security. Or take the download mark off in a terminal: `xattr -dr com.apple.quarantine /Applications/Kahya.app`.

## Making a release

1. Set the new version in `package.json` and commit.
2. Tag it and push the tag: `git tag v0.3.0 && git push origin v0.3.0`.
3. `.github/workflows/release.yml` builds the installers on macOS, Windows and Linux and attaches them to a draft release.
4. Look at the draft on GitHub and publish it. Installed apps offer the update from then on.

`npm run dist` builds the installer for the system it runs on, into `dist/`. It rebuilds the database module for the app, so run `npm rebuild better-sqlite3` before the tests afterwards.

## Not verified

The app was run on macOS from a checkout and as a package built on the same machine: it starts the server, shows the page and stops the server on quit. The installers from the release workflow, the first start of a downloaded app past Gatekeeper, the update itself, and Windows and Linux as a whole have not been run yet. On Windows, paths of project folders and Docker's named pipe are the places to look first.
