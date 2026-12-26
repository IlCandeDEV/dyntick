import { Database } from "bun:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import { emptyActivity, mergeActivity, recordCompletion, type RecordedBreak, type StudyActivity } from "../src/activity.ts";
import { DEFAULT_SESSION_MONTHS, EXAM_SESSIONS, MAX_EXAM_CREDITS, recordExamResult, reorderExams, type Exam, type ExamAttempt, type ExamMonth, type ExamSession, type PlanningAction } from "../src/planning.ts";
import { snapshotVersion, type Action, type Snapshot } from "../src/protocol.ts";
import { parsePreferences, parseTimer } from "../src/storage.ts";
import {
  createTimer, DEFAULT_PREFERENCES, FIRST_ACTIVITY_YEAR, formatDisplayName, pauseTimer, resetTimer, scaleBreakDurations, selectMode,
  settleTimer, startNextAutomatically, startTimer, updateDurations, type Preferences, type TimerState,
} from "../src/timer.ts";

interface StateRow {
  instance_id: string;
  revision: number;
  initialized: number;
  preferences: string;
  timer: string;
}
interface CompletionRow { id: string; completed_at: number; minutes: number }
interface RequestRow { fingerprint: string }
interface SessionMonthsRow { session: ExamSession; months: string }
type ExamRow = Omit<Exam, "completed" | "attempts"> & { completed: 0 | 1 };
type ExamAttemptRow = ExamAttempt & { examId: string };

export class StateConflict extends Error {
  constructor(public state: Snapshot, public code = "conflict") { super(code); }
}

/** SQLite is authoritative: state transitions and their completion records commit together. */
export class StudyDatabase {
  private db: Database;

  constructor(path: string, private now: () => number = Date.now) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path, { create: true, strict: true });
    if (path !== ":memory:") chmodSync(path, 0o600);
    try {
      this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
      this.db.transaction(() => {
        const version = this.db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
        if (version > 19) throw new Error("This database needs a newer version of Dyntick.");
        // Version 2 had a 12-credit CHECK constraint that SQLite cannot widen in place.
        if (version === 2) this.db.exec("ALTER TABLE exams RENAME TO exams_v2;");
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS study_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            instance_id TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 0,
            initialized INTEGER NOT NULL DEFAULT 0,
            preferences TEXT NOT NULL,
            timer TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS completions (
            id TEXT PRIMARY KEY,
            completed_at INTEGER NOT NULL,
            minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 180)
          );
          CREATE TABLE IF NOT EXISTS cycle_breaks (
            completion_id INTEGER PRIMARY KEY,
            start_at INTEGER NOT NULL,
            end_at INTEGER NOT NULL CHECK (end_at > start_at)
          );
          CREATE TABLE IF NOT EXISTS requests (
            id TEXT PRIMARY KEY,
            fingerprint TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS exams (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            academic_year INTEGER NOT NULL CHECK (academic_year BETWEEN 1000 AND 9998),
            session TEXT CHECK (session IN ('winter', 'summer', 'resit'))
          );
          CREATE TABLE IF NOT EXISTS session_months (
            session TEXT PRIMARY KEY NOT NULL CHECK (session IN ('winter', 'summer', 'resit')),
            months TEXT NOT NULL
          );
        `);
        if (version < 3) {
          this.db.exec(`
            ALTER TABLE exams ADD COLUMN credits INTEGER NOT NULL DEFAULT 0
              CHECK (typeof(credits) = 'integer' AND credits BETWEEN 0 AND ${MAX_EXAM_CREDITS});
          `);
          if (version === 2) this.db.exec(`
            INSERT INTO exams (rowid, id, name, academic_year, session, credits)
              SELECT rowid, id, name, academic_year, session, credits FROM exams_v2;
            DROP TABLE exams_v2;
          `);
          this.db.query("UPDATE study_state SET preferences = json_insert(preferences, '$.creditSystem', ?)")
            .run(DEFAULT_PREFERENCES.creditSystem);
        }
        if (version < 4) {
          this.db.exec("ALTER TABLE exams ADD COLUMN exam_date TEXT;");
        }
        if (version < 5) {
          this.db.query("UPDATE study_state SET preferences = json_insert(preferences, '$.dateFormat', ?)")
            .run(DEFAULT_PREFERENCES.dateFormat);
        }
        if (version < 6) {
          this.db.exec(`
            UPDATE study_state SET preferences = json_insert(preferences, '$.activityYear', NULL);
          `);
        }
        if (version < 7) {
          this.db.query(`
            UPDATE study_state SET preferences = json_set(preferences, '$.activityYear', NULL)
            WHERE json_extract(preferences, '$.activityYear') < ?
          `).run(FIRST_ACTIVITY_YEAR);
        }
        if (version < 8) {
          this.db.exec(`
            ALTER TABLE exams ADD COLUMN completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1));
          `);
        }
        if (version < 9) {
          this.db.exec(`
            UPDATE study_state SET preferences = json_insert(preferences, '$.planningYear', NULL);
          `);
        }
        if (version < 10) {
          this.db.query("UPDATE study_state SET preferences = json_insert(preferences, '$.hourFormat', ?)")
            .run(DEFAULT_PREFERENCES.hourFormat);
        }
        if (version < 11) {
          this.db.exec(`
            UPDATE study_state SET preferences = json_insert(preferences, '$.durationProportions', NULL);
          `);
        }
        if (version < 12) {
          this.db.exec("ALTER TABLE exams ADD COLUMN grade TEXT;");
        }
        if (version < 13) {
          // Keep the historical grade entry behavior for databases predating this preference.
          this.db.query("UPDATE study_state SET preferences = json_insert(preferences, '$.gradeSystem', ?)")
            .run("free");
        }
        if (version < 14) {
          this.db.exec(`
            UPDATE study_state SET preferences = json_insert(preferences, '$.notificationsEnabled', json('false'));
            PRAGMA user_version = 14;
          `);
        }
        if (version < 15) {
          const columns = this.db.query<{ name: string }, []>("PRAGMA table_info(cycle_breaks)").all();
          if (!columns.some(({ name }) => name === "mode")) {
            this.db.exec("ALTER TABLE cycle_breaks ADD COLUMN mode TEXT CHECK (mode IN ('shortBreak', 'longBreak'));");
          }
          this.db.exec("PRAGMA user_version = 15;");
        }
        if (version < 16) {
          const columns = this.db.query<{ name: string }, []>("PRAGMA table_info(exams)").all();
          if (!columns.some(({ name }) => name === "display_order")) {
            this.db.exec(`
              ALTER TABLE exams ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;
              UPDATE exams SET display_order = rowid;
            `);
          }
          this.db.exec("CREATE INDEX IF NOT EXISTS exams_display_order ON exams(display_order); PRAGMA user_version = 16;");
        }
        if (version < 17) {
          this.db.query(`UPDATE study_state SET preferences = json_insert(preferences,
            '$.autoStartBreaks', json('false'), '$.autoStartFocus', json('false'), '$.weekStart', ?)`)
            .run(DEFAULT_PREFERENCES.weekStart);
          this.db.exec("PRAGMA user_version = 17;");
        }
        if (version < 18) {
          this.db.exec(`
            CREATE TABLE IF NOT EXISTS exam_attempts (
              id TEXT NOT NULL,
              exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
              attempt_date TEXT NOT NULL,
              outcome TEXT NOT NULL CHECK (outcome IN ('passed', 'notPassed')),
              grade TEXT,
              PRIMARY KEY (exam_id, id)
            );
            CREATE INDEX IF NOT EXISTS exam_attempts_by_exam ON exam_attempts(exam_id, attempt_date);
            PRAGMA user_version = 18;
          `);
        }
        if (version < 19) {
          this.db.exec(`
            CREATE TABLE IF NOT EXISTS exam_day_notes (
              date TEXT PRIMARY KEY NOT NULL,
              text TEXT NOT NULL
            );
            PRAGMA user_version = 19;
          `);
        }
        this.db.query("INSERT OR IGNORE INTO study_state (id, instance_id, preferences, timer) VALUES (1, ?, ?, ?)")
          .run(crypto.randomUUID(), JSON.stringify(DEFAULT_PREFERENCES), JSON.stringify(createTimer(DEFAULT_PREFERENCES)));
      }).immediate();
    } catch (error) { this.db.close(); throw error; }
  }

  close() { this.db.close(); }
  health() { this.db.query("SELECT 1 FROM study_state WHERE id = 1").get(); }

  private row(): StateRow {
    return this.db.query<StateRow, []>("SELECT instance_id, revision, initialized, preferences, timer FROM study_state WHERE id = 1").get()!;
  }

  private preferences(row: StateRow): Preferences {
    const preferences = JSON.parse(row.preferences) as Preferences;
    preferences.displayName = formatDisplayName(preferences.displayName ?? DEFAULT_PREFERENCES.displayName);
    return preferences;
  }

  private activity(): StudyActivity {
    const rows = this.db.query<CompletionRow, []>("SELECT id, completed_at, minutes FROM completions ORDER BY completed_at, id").all();
    return { version: 1, entries: Object.fromEntries(rows.map((row) => [row.id, {
      id: row.id, completedAt: row.completed_at, minutes: row.minutes,
    }])) };
  }

  private credit(timer: TimerState) {
    const completion = timer.lastFocusCompletion;
    if (completion) this.db.query("INSERT OR IGNORE INTO completions (id, completed_at, minutes) VALUES (?, ?, ?)")
      .run(completion.id, completion.completedAt, completion.minutes);
  }

  private save(row: StateRow, timer: TimerState, preferences: Preferences, initialized = row.initialized) {
    this.credit(timer);
    this.db.query("UPDATE study_state SET revision = revision + 1, initialized = ?, preferences = ?, timer = ? WHERE id = 1")
      .run(initialized, JSON.stringify(preferences), JSON.stringify(timer));
  }

  private settle(timestamp: number) {
    const row = this.row();
    const timer = JSON.parse(row.timer) as TimerState;
    if (timer.endAt === null) return row;
    const settled = settleTimer(timer, timestamp);
    if (settled === timer) return row;
    if (timer.mode !== "focus") {
      this.db.query("INSERT INTO cycle_breaks (completion_id, start_at, end_at, mode) VALUES (?, ?, ?, ?)")
        .run(settled.completionId, timer.endAt - timer.durationMs, timer.endAt, timer.mode);
    }
    const preferences = this.preferences(row);
    this.save(row, startNextAutomatically(settled, preferences, timer.endAt, timestamp), preferences);
    return this.row();
  }

  private snapshot(timestamp: number, row = this.row()): Snapshot {
    const sessionMonths = { ...DEFAULT_SESSION_MONTHS };
    for (const { session, months } of this.db.query<SessionMonthsRow, []>("SELECT session, months FROM session_months").all()) {
      sessionMonths[session] = JSON.parse(months) as ExamMonth[];
    }
    const noteRows = this.db.query<{ date: string; text: string }, []>("SELECT date, text FROM exam_day_notes").all();
    return { schemaVersion: 2, instanceId: row.instance_id, revision: row.revision,
      initialized: row.initialized === 1, serverNow: timestamp,
      preferences: this.preferences(row), timer: JSON.parse(row.timer), activity: this.activity(),
      cycleBreaks: this.db.query<RecordedBreak, []>("SELECT start_at AS startAt, end_at AS endAt, mode FROM cycle_breaks ORDER BY completion_id").all(),
      exams: this.exams(),
      examDayNotes: Object.fromEntries(noteRows.map(({ date, text }) => [date, text])),
      sessionMonths };
  }

  read(): Snapshot;
  read(knownVersion: string | null): Snapshot | Pick<Snapshot, "serverNow">;
  read(knownVersion: string | null = null) {
    return this.db.transaction(() => {
      const timestamp = this.now();
      const row = this.settle(timestamp);
      if (knownVersion === snapshotVersion(row.instance_id, row.revision)) return { serverNow: timestamp };
      return this.snapshot(timestamp, row);
    }).immediate();
  }

  assertInstance(instanceId: string): void {
    const current = this.db.query<{ instance_id: string }, []>("SELECT instance_id FROM study_state WHERE id = 1").get();
    if (current?.instance_id !== instanceId) throw new StateConflict(this.read(), "instance_changed");
  }

  private duplicate(requestId: string, fingerprint: string): boolean {
    const previous = this.db.query<RequestRow, [string]>("SELECT fingerprint FROM requests WHERE id = ?").get(requestId);
    if (previous && previous.fingerprint !== fingerprint) {
      throw new StateConflict(this.snapshot(this.now()), "request_reused");
    }
    return Boolean(previous);
  }

  private remember(requestId: string, fingerprint: string) {
    this.db.query("INSERT INTO requests (id, fingerprint) VALUES (?, ?)").run(requestId, fingerprint);
  }

  private saveSessionMonths(session: ExamSession, months: readonly ExamMonth[]) {
    this.db.query("INSERT INTO session_months (session, months) VALUES (?, ?) ON CONFLICT(session) DO UPDATE SET months = excluded.months")
      .run(session, JSON.stringify(months));
  }

  private exams(): Exam[] {
    const attemptsByExam = new Map<string, ExamAttempt[]>();
    for (const { examId, ...attempt } of this.db.query<ExamAttemptRow, []>(`
      SELECT id, exam_id AS examId, attempt_date AS date, outcome, grade
      FROM exam_attempts ORDER BY exam_id, attempt_date, rowid
    `).all()) {
      const attempts = attemptsByExam.get(examId) ?? [];
      attempts.push(attempt);
      attemptsByExam.set(examId, attempts);
    }
    return this.db.query<ExamRow, []>(`SELECT id, name, academic_year AS academicYear, session, credits,
      exam_date AS examDate, completed, grade FROM exams ORDER BY display_order`).all()
      .map(({ completed, ...exam }) => {
        const attempts = attemptsByExam.get(exam.id);
        return { ...exam, completed: completed === 1, ...(attempts ? { attempts } : {}) };
      });
  }

  private saveExamAttempt(exam: Exam) {
    const attempt = exam.attempts?.at(-1);
    if (!attempt) return;
    this.db.query(`INSERT INTO exam_attempts (id, exam_id, attempt_date, outcome, grade)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(exam_id, id) DO UPDATE SET
      attempt_date = excluded.attempt_date, outcome = excluded.outcome, grade = excluded.grade`)
      .run(attempt.id, exam.id, attempt.date, attempt.outcome, attempt.grade);
  }

  private changePlanning(action: PlanningAction): boolean {
    switch (action.type) {
      case "exam.create": {
        const draft = { credits: 0, examDate: null, completed: false, grade: null, ...action.exam };
        const exam = action.result ? recordExamResult(draft, action.result) : draft;
        if (!exam) return false;
        const { id, name, academicYear, session, credits, examDate, completed, grade } = exam;
        const created = this.db.query(`INSERT INTO exams (id, name, academic_year, session, credits, exam_date, completed, grade, display_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(display_order), 0) + 1 FROM exams)) ON CONFLICT(id) DO NOTHING`)
          .run(id, name, academicYear, session, credits, examDate, Number(completed), grade).changes > 0;
        if (created && action.result) this.saveExamAttempt(exam);
        return created;
      }
      case "exam.update": {
        if (action.result) {
          const current = this.exams().find(({ id }) => id === action.id);
          const exam = current && recordExamResult({ ...current, ...action.patch }, action.result);
          if (!exam) return false;
          this.db.query("UPDATE exams SET name = ?, session = ?, credits = ?, exam_date = ?, completed = ?, grade = ? WHERE id = ?")
            .run(exam.name, exam.session, exam.credits, exam.examDate, Number(exam.completed), exam.grade, exam.id);
          this.saveExamAttempt(exam);
          return true;
        }
        const { name, session, credits, examDate, completed, grade } = action.patch;
        return this.db.query(`UPDATE exams SET name = COALESCE(?, name), session = CASE WHEN ? THEN ? ELSE session END,
          credits = COALESCE(?, credits), exam_date = CASE WHEN ? THEN ? ELSE exam_date END,
          completed = COALESCE(?, completed), grade = CASE WHEN ? THEN ? ELSE grade END WHERE id = ?`)
          .run(name ?? null, session === undefined ? 0 : 1, session ?? null, credits ?? null,
            examDate === undefined ? 0 : 1, examDate ?? null, completed === undefined ? null : Number(completed),
            grade === undefined ? 0 : 1, grade ?? null, action.id).changes > 0;
      }
      case "exam.reorder": {
        const rows = this.exams();
        const reordered = reorderExams(rows, action.id, action.beforeId);
        if (reordered === rows) return false;
        const positions = this.db.query<{ position: number }, []>(
          "SELECT display_order AS position FROM exams ORDER BY display_order",
        ).all();
        const update = this.db.query("UPDATE exams SET display_order = ? WHERE id = ?");
        reordered.forEach((row, index) => {
          if (row !== rows[index]) update.run(positions[index].position, row.id);
        });
        return true;
      }
      case "exam.delete":
        return this.db.query("DELETE FROM exams WHERE id = ?").run(action.id).changes > 0;
      case "agenda.note":
        if (action.text) {
          this.db.query(`INSERT INTO exam_day_notes (date, text) VALUES (?, ?)
            ON CONFLICT(date) DO UPDATE SET text = excluded.text`).run(action.date, action.text);
        } else {
          this.db.query("DELETE FROM exam_day_notes WHERE date = ?").run(action.date);
        }
        return true;
      case "session.months":
        this.saveSessionMonths(action.session, action.months);
        return true;
    }
  }

  action(requestId: string, revision: number, action: Action): Snapshot {
    const fingerprint = new Bun.CryptoHasher("sha256").update(JSON.stringify({ revision, action })).digest("hex");
    // A conflict is returned after settling, so expiry is durable even for a stale command.
    const result: { state?: Snapshot; conflict?: Snapshot } = this.db.transaction(() => {
      const timestamp = this.now();
      const row = this.settle(timestamp);
      if (this.duplicate(requestId, fingerprint)) return { state: this.snapshot(timestamp, row) };
      if (row.revision !== revision) return { conflict: this.snapshot(timestamp, row) };
      if (action.type === "exam.create" || action.type === "exam.update" || action.type === "exam.reorder" ||
        action.type === "exam.delete" || action.type === "session.months" || action.type === "agenda.note") {
        if (!this.changePlanning(action)) return { conflict: this.snapshot(timestamp) };
        this.db.query("UPDATE study_state SET revision = revision + 1 WHERE id = 1").run();
        this.remember(requestId, fingerprint);
        return { state: this.snapshot(timestamp) };
      }
      let timer = JSON.parse(row.timer) as TimerState;
      let preferences = this.preferences(row);
      switch (action.type) {
        case "start": timer = startTimer(timer, preferences, timestamp); break;
        case "pause": timer = pauseTimer(timer, timestamp); break;
        case "reset": timer = resetTimer(timer, preferences); break;
        case "mode": timer = selectMode(timer, action.mode, preferences); break;
        case "preferences":
          preferences = { ...preferences, ...action.patch };
          if (preferences.durationProportions) {
            Object.assign(preferences, scaleBreakDurations(preferences.focusMinutes, preferences.durationProportions));
          }
          timer = updateDurations(timer, preferences);
          if (action.sessionMonths) {
            for (const session of EXAM_SESSIONS) this.saveSessionMonths(session, action.sessionMonths[session]);
          }
          break;
      }
      this.save(row, timer, preferences, 1);
      this.remember(requestId, fingerprint);
      return { state: this.snapshot(timestamp) };
    }).immediate();
    if (result.conflict) throw new StateConflict(result.conflict);
    return result.state!;
  }

  importLegacy(requestId: string, payload: { preferences?: unknown; timer?: unknown; activity?: StudyActivity }): Snapshot {
    const fingerprint = "import:" + new Bun.CryptoHasher("sha256").update(JSON.stringify(payload)).digest("hex");
    return this.db.transaction(() => {
      const timestamp = this.now();
      const row = this.settle(timestamp);
      if (this.duplicate(requestId, fingerprint)) return this.snapshot(timestamp, row);
      let preferences = this.preferences(row);
      let timer = JSON.parse(row.timer) as TimerState;
      const legacyPreferences = payload.preferences ? parsePreferences(JSON.stringify(payload.preferences)) : preferences;
      const legacyTimer = payload.timer ? parseTimer(JSON.stringify(payload.timer), legacyPreferences, timestamp) : null;
      if (!row.initialized) {
        preferences = legacyPreferences;
        timer = legacyTimer ?? createTimer(preferences);
      }
      let incoming = mergeActivity(emptyActivity(), payload.activity ?? emptyActivity());
      // A later device may have closed before its expired focus reached local history.
      // Import that earned completion without replacing the live shared timer.
      if (legacyTimer?.lastFocusCompletion) incoming = recordCompletion(incoming, legacyTimer.lastFocusCompletion);
      // Match legacy browser union rules without allowing a duplicate to increase credit.
      for (const completion of Object.values(incoming.entries)) {
        this.db.query(`INSERT INTO completions (id, completed_at, minutes) VALUES (?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET completed_at = excluded.completed_at, minutes = excluded.minutes
          WHERE excluded.completed_at < completions.completed_at OR
            (excluded.completed_at = completions.completed_at AND excluded.minutes < completions.minutes)`)
          .run(completion.id, completion.completedAt, completion.minutes);
      }
      this.save(row, timer, preferences, 1);
      this.remember(requestId, fingerprint);
      return this.snapshot(timestamp);
    }).immediate();
  }
}
