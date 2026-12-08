# Dyntick

~ A simple yet functional space to study. ~

Dyntick is a student-made study full dashboard with a Pomodoro timer and an activity tracker.

## Why

The project started from personal needs and exlopration of html/typescript language.

At some point I thought that maybe other people would take advantage of this tool to stay productive.

## Preview

![Dyntick 4.0.0 Pomodoro tab in the light theme](docs/screenshots/pomodoro-v4.0.0-light.png)

*Pomodoro · Light theme · Dyntick 4.0.0*

![Dyntick 4.0.0 Pomodoro tab in the dark theme](docs/screenshots/pomodoro-v4.0.0-dark.png)

*Pomodoro · Dark theme · Dyntick 4.0.0*

![Dyntick 4.0.0 Activity tab in the dark theme](docs/screenshots/activity-v4.0.0-dark.png)

*Activity · Dark theme · Dyntick 4.0.0*


You can find old version preview screenshots in [this folder](docs/screenshots).


## Features

### Pomodoro timer: 
- Default 25-minute focus, 5-minute short break and 15-minute long break after four focus sessions
- Configurable duration for focus and breaks
- Sound alarm for timer
- Study cycle map to better manage study session
- Stats for every session
- Larger timer dial with centered digits and outer tick marks

### Activity:
- Activity tracker for session
- GitHub style calendar visualization
- Monthly focus-time chart with a seven-day average and an all-time daily high
- Activity history
- Monthly study stats, daily streaks and seed-to-flower milestones

### Planning:
- Exam planning and subdivision for each session/semester
- Automatic course credit calculation
- Exam dates, customizable session months and support for multiple credit systems
- Completed exams and an upcoming exam countdown with its date, session and credits
- Session workload labels and credit ranges based on the selected credit system

### Settings
- Default years for Activity and Planning and a year-first date format
- Hold-to-confirm actions and inline save confirmation

### Sync:
- Sync data across all devices that can reach your network

### Language:
- English (default)
- Italian (best)
- German
- Spanish

### Themes:
- System, light and dark themes

### Accessibility:
- Reduced motion support for ADHD people like me
- Reset settings to default
- Keyboard controls for faster switch between tabs (vim style)
- Automatic theme switch based on your pc mode





## Install

Here's a step by step guide to install and use Dyntick.

### STEP 1 - *Prerequisites*

Install Docker on your machine. Choose based on your OS.

|OS|Docker type|
|---|---|
|[MacOS](https://docs.docker.com/desktop/setup/install/mac-install/)|Docker Desktop|
|[Windows](https://docs.docker.com/desktop/setup/install/windows-install/)|Docker Desktop|
|[Linux](https://docs.docker.com/engine/install/)|Docker Engine|

Update Docker Desktop app if needed

### STEP 2 - *Install*

Create a folder for Dyntick install files on your server/homelab/pc (location not important)

```sh
mkdir -p location/you/like/
```

Copy [compose.yaml](compose.yaml) into the new folder:

```sh
curl -o compose.yaml https://raw.githubusercontent.com/IlCandeDEV/dyntick/refs/heads/main/compose.yaml
```

and run it with:

```sh
docker compose up -d
```



### STEP 3 - *Open*

Open you preferred Browser and open this link. Choose based on your Docker installation.

|Docker type|Link|
|---|---|
|Docker Desktop|http://127.0.0.1:8080|
|Docker Engine|http://SERVER_IP:8080|


If you are using Docker Engine just replace `SERVER_IP` with your machine ip.

### STEP 4 - *Optional*

To use a custom port, change the Compose port mapping section to:

```yaml
ports:
  - "CUSTOM_PORT:8080"
```

Replace `CUSTOM_PORT` with the port you want to use, then open `http://SERVER_IP:CUSTOM_PORT`.



## Your data and devices

Dyntick is made upon the privacy-first and local-first principle.
Personally I want my data private, without the need to rely on other people closed-source services. 



## Updating & versions

The footer shows the installed build and the latest public GitHub release. Your Dyntick server checks GitHub for release information and caches the result. The timer and stored activity remain available when that check is offline.

The default Compose follows the latest stable image. To update:

```sh
docker compose up -d --build --wait
```

The `--wait` option waits until the container is healthy. Updates happen when you run Compose; there is no background updater. Unchanged image layers are reused.

For a specific release:

```sh
DYNTICK_VERSION=2.0.0 docker compose up -d --build --wait
```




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

If you want to inspect the source code, here's a quick reference:

| Area | Source |
| --- | --- |
| Main interface and navigation | [src/App.tsx](src/App.tsx), [src/StudyPages.tsx](src/StudyPages.tsx) |
| Shared client state and timer logic | [src/usePomodoro.ts](src/usePomodoro.ts), [src/timer.ts](src/timer.ts), [src/protocol.ts](src/protocol.ts) |
| Bun HTTP API and SQLite persistence | [server/app.ts](server/app.ts), [server/db.ts](server/db.ts), [server/index.ts](server/index.ts) |
| Legacy data import and activity records | [src/storage.ts](src/storage.ts), [src/activity.ts](src/activity.ts) |
| Locally generated sound | [src/audio.ts](src/audio.ts) |
| Translations | [src/i18n.ts](src/i18n.ts) |
| Container and persistent volume | [Dockerfile](Dockerfile), [compose.yaml](compose.yaml) |
| Dependency versions and lockfile | [package.json](package.json), [bun.lock](bun.lock) |
| Tests and build/release automation | [tests](tests), [.github/workflows](.github/workflows) |



## License

Dyntick's application code, documentation and build scripts use the [PolyForm Noncommercial License 1.0.0](LICENSE). You can inspect the code and use, modify and redistribute it for the purposes permitted by that license, including personal study and qualifying noncommercial uses. Commercial use outside those permitted purposes requires separate permission from the copyright holder.

This is a **source-available, noncommercial project**. It is not offered under an OSI-approved open-source license. Dependencies and fonts retain their own licenses; the application license does not replace their terms. Font notices are included in [public/fonts](public/fonts).

### Commercial distribution

The following commercial distribution term is planned for future releases. Each published release is governed by the license shipped with it.

> Selling, reselling, charging for access to, or distributing Dyntick for commercial purposes requires prior written permission from the copyright holder. This restriction applies to both original and modified copies.


© 2026-2026 IlCandeDEV
