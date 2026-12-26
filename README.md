# Dyntick

~ A simple yet functional space to study. ~

Dyntick is a student-made study full dashboard with a Pomodoro timer and an activity tracker.

## Why

The project started from personal needs and exlopration of html/typescript language.

At some point I thought that maybe other people would take advantage of this tool to stay productive.

## Preview

<details open>
<summary>Dyntick screenshots</summary>

![Dyntick 4.3.0 Dashboard tab in the dark theme](docs/screenshots/dashboard-v4.3.0-dark.png)

*Dashboard · Dark theme · Dyntick 4.3.0*

![Dyntick 4.3.0 Pomodoro tab in the light theme](docs/screenshots/pomodoro-v4.3.0-light.png)

*Pomodoro · Light theme · Dyntick 4.3.0*

![Dyntick 4.3.0 Pomodoro tab in the dark theme](docs/screenshots/pomodoro-v4.3.0-dark.png)

*Pomodoro · Dark theme · Dyntick 4.3.0*

![Dyntick 4.3.0 Activity tab in the dark theme](docs/screenshots/activity-v4.3.0-dark.png)

*Activity · Dark theme · Dyntick 4.3.0*

</details>

[Screenshots from previous versions](docs/screenshots)

## Features

### Dashboard

- See completed exams, average and weighted grades, and grade trends. Estimate a graduation base when using grades out of 30.
- Browse and edit exams from the monthly calendar and agenda, with a warning when multiple exams share a date.

### Pomodoro

- Customize focus and break durations from 1 to 180 minutes and set one to six focus sessions per cycle. The default is 25 minutes of focus, a 5-minute short break, and a 15-minute long break after four focus sessions.
- Expand the timer to full screen and follow your progress on the interactive cycle map.
- Choose separately whether breaks and focus sessions start automatically. Enable sound alerts or desktop notifications, and preview both from Settings.

### Activity

- Browse a yearly study heatmap and review focus sessions and breaks by day.
- Explore monthly focus-time charts, study blocks, and typical study hours.
- Track monthly study stats, daily streaks, and seed-to-flower milestones.

### Planning

- Plan exams by academic year and session. Drag exams between sections or reorder them within a section.
- Choose your grading scale and credit system, including US semester credits.
- Track completed exams, compare session workloads, and see the next exam's countdown, date, session, and credits.

### Settings and onboarding

- Follow the interactive setup tour or restart it from Settings with a press and hold.
- Personalize the welcome message with your name. Preferences save automatically as you edit.
- Adjust or mute all Dyntick sounds in General settings. Sound and volume are saved for this browser.
- Choose your default Activity and Planning years, date and time formats, and whether the week starts on Monday or Sunday.
- Use English by default or save Italian, German, or Spanish as your language. Switching languages preserves active and paused timers.

### Sync and accessibility

- Share the timer, preferences, and persistent study history across devices using the same Dyntick installation.
- Choose a light, dark, or system theme. Dyntick respects your device's reduced-motion preference.
- Switch pages with the left and right arrow keys or H and L. In Pomodoro, use Space to start or pause the timer and R to reset it. See Settings for the full list and when each shortcut applies.

## Install

1. Install [Docker Desktop](https://docs.docker.com/desktop/) on macOS or Windows. On Linux, install [Docker Engine](https://docs.docker.com/engine/install/) and the [Docker Compose plugin](https://docs.docker.com/compose/install/linux/). Check that `docker compose version` works.
2. Create and enter a folder for Dyntick. Save the [Compose file from main](compose.yaml) as `compose.yaml` to follow the latest stable image, or use the [latest release attachment](https://github.com/IlCandeDEV/dyntick/releases/latest/download/compose.yaml) to pin the version you download.
3. Start Dyntick from that folder.

   ```sh
   docker compose up -d
   ```

4. Open `http://localhost:8080` on the machine running Docker, or `http://SERVER_IP:8080` from another device on your network. Replace `SERVER_IP` with the Docker host's address.

To use a different port, add `PORT=8081` to a `.env` file next to `compose.yaml`. Run Compose again and use port 8081 in your browser.

## Your data and devices

Dyntick is made upon the privacy-first and local-first principle.
Personally I want my data private, without the need to rely on other people closed-source services. 



## Updating & versions

The footer shows the installed build and the latest public release. The server caches release information from GitHub. The timer and stored activity remain available when that check is offline.

If your Compose file follows the latest stable image, run this from your Dyntick folder to update.

```sh
docker compose up -d --wait
```

Compose pulls the configured prebuilt image and waits for the container to become healthy. Updates happen when you run Compose.

To select a specific version, add the following to the `.env` file next to `compose.yaml` and run the same command.

```dotenv
DYNTICK_VERSION=4.2.0
```

The version stays pinned until you change the setting. The release attachment pins its own version. If you started with that file, set `DYNTICK_VERSION=latest` to follow stable releases.

## How to Backup the database

From the Compose folder, stop the service before copying its data, then start it again:

```sh
docker compose stop -t 30
docker compose cp dyntick:/data/. ./dyntick-backup
docker compose start
```

Use a new backup folder for each backup. Keep the complete copied folder, including any SQLite `-wal` or `-shm` files that are present, and store another copy outside the server.

To restore, keep Dyntick stopped while replacing its database files in the data volume. Restore a matching set of files; remove stale `-wal` and `-shm` files from the database being replaced. Preserve ownership `1000:1000` and restrictive file permissions so that the Bun user can access the restored data. Start the service only after the files and permissions are in place.



## Upgrade from Dyntick 1.x

**IF YOU ARE UPDATING FROM 1.x replace your old Compose file before starting version 2.0.0.** The 1.x Compose has a read-only filesystem and no database volume. Updating its image alone does not provide the persistent storage required by 2.0.0.

1. Keep a copy of your current Compose and replace it with the [new Compose](compose.yaml).
2. Keep the same project folder and your chosen host port, such as `"8090:8080"`.
3. Run `docker compose up -d --wait`.
4. Refresh Dyntick first in the original browser tab that holds the preferences and current timer you want to keep. Use the same address, protocol and port as before so that it can read its old browser storage.
5. Open the other browsers or devices that hold older study history to merge those records into the database.

Browser storage is tied to its original address. If the address or port has already changed, reopen the old address with the new application to import that browser's data. Dyntick cannot recover browser data that has been cleared or read storage from another device remotely.


## Uninstall 

You can uninstall Dyntick at any moment with:

```sh
docker compose down
```

then delete the folder.

## Project inspect

<pre>
dyntick/
├── <a href="src">src/</a>
│   ├── <a href="src/App.tsx">App.tsx</a>          # Main interface and navigation
│   ├── <a href="src/StudyPages.tsx">StudyPages.tsx</a>   # Application pages
│   ├── <a href="src/usePomodoro.ts">usePomodoro.ts</a>   # Shared client state and timer controls
│   ├── <a href="src/timer.ts">timer.ts</a>         # Timer and cycle logic
│   ├── <a href="src/protocol.ts">protocol.ts</a>      # API types shared by client and server
│   ├── <a href="src/storage.ts">storage.ts</a>       # Legacy browser data
│   ├── <a href="src/activity.ts">activity.ts</a>      # Study activity records
│   ├── <a href="src/audio.ts">audio.ts</a>         # Locally generated sound
│   └── <a href="src/i18n.ts">i18n.ts</a>          # Interface translations
├── <a href="server">server/</a>
│   ├── <a href="server/index.ts">index.ts</a>         # Bun server entry point
│   ├── <a href="server/app.ts">app.ts</a>           # HTTP API
│   └── <a href="server/db.ts">db.ts</a>            # SQLite persistence
├── <a href="tests">tests/</a>               # Automated tests
├── <a href=".github">.github/</a>
│   └── <a href=".github/workflows">workflows/</a>       # Build, verification and release workflows
├── <a href="Dockerfile">Dockerfile</a>           # Container build
├── <a href="compose.yaml">compose.yaml</a>         # Runtime service and persistent volume
├── <a href="package.json">package.json</a>         # Dependencies and commands
└── <a href="bun.lock">bun.lock</a>             # Locked dependency versions
</pre>



## License

Dyntick's application code, documentation and build scripts use the [PolyForm Noncommercial License 1.0.0](LICENSE). You can inspect the code and use, modify and redistribute it for the purposes permitted by that license, including personal study and qualifying noncommercial uses. Commercial use outside those permitted purposes requires separate permission from the copyright holder.

This is a **source-available, noncommercial project**. It is not offered under an OSI-approved open-source license. Dependencies and fonts retain their own licenses; the application license does not replace their terms. Font notices are included in [public/fonts](public/fonts).

### Commercial distribution

The following commercial distribution term is planned for future releases. Each published release is governed by the license shipped with it.

> Selling, reselling, charging for access to, or distributing Dyntick for commercial purposes requires prior written permission from the copyright holder. This restriction applies to both original and modified copies.


© 2026-2026 IlCandeDEV
