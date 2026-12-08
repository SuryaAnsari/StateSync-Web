# StateSync Web (`SNH-WD-01`) — Websites That Resume Themselves

**StateSync Studio** is a cross-device, offline-resilient web workspace built with **Node.js, Express, WebSockets (`ws`), HTML, CSS, Vanilla JavaScript, IndexedDB, and MySQL 8.0**. Rather than restoring only saved database records, it continuously captures and reconstructs a user's exact **operational state** across devices, browser crashes, tab closures, and offline/online transitions.

---

## Problem Solved

Modern web apps lose working context when users switch devices, lose internet, reload after crashes, or leave workflows half-finished. **StateSync Web** reconstructs the exact session state—including scroll offsets, focused inputs, caret position, unsaved widget edits, temporary KPI calculations, active workflow stage, permissions, and unfinished modal wizards.

---

## Core Capabilities

### 1. 8-Dimensional Operational State Capture
Tracked in real time by [stateEngine.js](public/js/stateEngine.js):
1. **UI Position:** Canvas/inspector scroll offsets (`canvasScrollTop`, `canvasScrollLeft`, `inspectorScrollTop`) and zoom level.
2. **Unsaved Work:** Dirty widget edits (`title`, `metric`, `value`, `delta`, `color`, `span`), dashboard title, and working notes (`dirty` badges).
3. **Workflow Stage:** Multi-stage progression (`1: Data & Permissions` → `2: Canvas & Widgets` → `3: Formula Scratchpad` → `4: Review & Publish`).
4. **Selected Components & Focus:** Selected widget ID, active inspector tab (`config` / `state`), focused element (`focusedField`), and text selection caret (`caretStart`, `caretEnd`).
5. **Temporary Calculations:** Live KPI formula scratchpad evaluated safely via a custom recursive-descent arithmetic parser ([formulaParser.js](public/js/formulaParser.js)) with variable inputs and scenario boost slider.
6. **Navigation State:** Active view (`designer`, `preview`, `audit`), search query, and widget category filter (`all`, `kpi`, `bar`, `table`).
7. **Permissions Context:** Role enforcement (`owner`, `editor`, `viewer`) verified against MySQL (`workspace_permissions`).
8. **Partially Completed Actions:** 3-step **Add Widget Wizard** (`partialAction`) preserving modal open state, active step (`1`–`3`), and half-entered form inputs.

### 2. Offline Resilience & Crash Recovery
- Per-device isolated **IndexedDB** storage (`snapshots` + `outbox` object stores keyed by `${workspaceId}::${deviceId}` in [offlineStore.js](public/js/offlineStore.js), with `localStorage` fallback).
- Built-in **Chaos Simulator** controls (`Go Offline` / `Go Online & Sync`, `Simulate Crash`, `Reset`) to verify recovery from hard reloads and sudden disconnections.

### 3. Cross-Device Synchronization & 3-Way Conflict Resolution
- Real-time synchronization over REST + WebSockets ([syncClient.js](public/js/syncClient.js) and [server.js](server.js)).
- Server-side 3-way field-level merge ([conflictEngine.js](services/conflictEngine.js)):
  - **Disjoint offline edits** (e.g., Laptop A edits Widget 1 while Tablet B edits Widget 3) **auto-merge cleanly** without conflicts.
  - **Viewport/selection diffs** auto-resolve silently without interrupting the user.
  - **Overlapping semantic edits** return HTTP `409 Conflict` and open the interactive **Resolve Conflicting Edits** modal ([conflictModal.js](public/js/conflictModal.js)), letting the user pick *Keep Mine*, *Keep Remote*, or enter a custom merged value, logged to `conflict_logs` in MySQL.

---

## Architecture

```mermaid
flowchart LR
    subgraph ClientA["Device A (e.g. Laptop A)"]
        UI_A["StateSync Studio UI"]
        ENG_A["StateEngine"]
        IDB_A["IndexedDB (snapshots + outbox)"]
        UI_A <--> ENG_A
        ENG_A <--> IDB_A
    end

    subgraph ClientB["Device B (e.g. Tablet B)"]
        UI_B["StateSync Studio UI"]
        ENG_B["StateEngine & Reconstructor"]
        IDB_B["IndexedDB (snapshots + outbox)"]
        UI_B <--> ENG_B
        ENG_B <--> IDB_B
    end

    subgraph Backend["Node.js + Express + ws"]
        API["REST Sync / Session / Workspace API"]
        WS["WebSocket Hub (/ws)"]
        MERGE["3-Way Conflict Engine"]
        API --> MERGE
        WS --> MERGE
    end

    DB[("MySQL 8.0 (statesync_db)")]

    ENG_A <-->|"HTTP + WS"| Backend
    ENG_B <-->|"HTTP + WS"| Backend
    MERGE <--> DB
```

---

## Project Structure

```text
├── package.json
├── .env.example
├── server.js                      # Express static host, API routes, WebSocket hub
├── db/
│   ├── pool.js                    # MySQL connection pool & schema runner
│   ├── schema.sql                 # MySQL 8.0 tables for state, ops & conflicts
│   └── seed.js                    # Seeds demo users, devices & demo-q4-ops
├── routes/
│   ├── sessions.js                # User/device registration & permission updates
│   ├── workspaces.js              # Load snapshot, publish baseline, reset demo
│   └── sync.js                    # Revision sync, 3-way merge & conflict resolution
├── services/
│   └── conflictEngine.js          # Path flattener, diffing, 3-way merge & summaries
├── public/
│   ├── index.html                 # StateSync Studio UI
│   ├── css/styles.css             # Responsive Laptop & Tablet frame styling
│   └── js/
│       ├── app.js                 # UI controller & event bindings
│       ├── stateEngine.js         # 8-dimension capture & viewport/focus restoration
│       ├── offlineStore.js        # Per-device IndexedDB snapshot & outbox queue
│       ├── syncClient.js          # HTTP + WebSocket sync & reconnect flush
│       ├── conflictModal.js       # Side-by-side conflict resolution UI
│       └── formulaParser.js       # Safe recursive-descent math evaluator
└── tests/
    ├── conflictEngine.test.js     # Unit tests for 3-way merge & resume summaries
    ├── formulaParser.test.js      # Unit tests for arithmetic formula evaluator
    └── integration/
        └── api.integration.test.js # End-to-end REST + WebSocket + MySQL test
```

---

## Tech Stack

- **Backend:** Node.js, Express, `ws` (WebSockets), `mysql2`, `dotenv`, `cors`
- **Frontend:** HTML5, CSS3, Vanilla ES6 Modules, Browser `IndexedDB` API
- **Database:** MySQL 8.0 (`InnoDB`, JSON columns, transactional locking via `FOR UPDATE`)

---

## Prerequisites & Setup

### Prerequisites
- **Node.js** (v18+ or LTS installed)
- **MySQL 8.0** running locally (default `127.0.0.1:3306`)

### Installation

1. **Create `.env` from `.env.example`:**
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `.env` with your local MySQL credentials:
   ```env
   PORT=3000
   DB_HOST=127.0.0.1
   DB_PORT=3306
   DB_USER=root
   DB_PASSWORD=your_mysql_password
   DB_NAME=statesync_db
   ```

2. **Install npm packages & seed MySQL:**
   ```powershell
   npm.cmd install
   npm.cmd run db:seed
   ```
   *(In Windows PowerShell, `npm.cmd` avoids script-execution policy blocks on `npm.ps1`.)*

3. **Start the server:**
   ```powershell
   node server.js
   ```
   Open **http://localhost:3000** in your browser.

---

## MySQL Schema & API Reference

### Tables (`db/schema.sql`)
- `users` — Demo users (`alice`, `bob`)
- `devices` — Registered device profiles (`laptop-a`, `tablet-b`, `desktop-c`)
- `workspaces` — Workspace metadata, `current_revision`, and `published_data`
- `workspace_permissions` — Per-user role (`owner`, `editor`, `viewer`)
- `state_snapshots` — Full versioned operational state JSON & resume summary
- `state_operations` — Granular field-level mutation history
- `conflict_logs` — Auto-merged and user-resolved conflict audit records

### Endpoints
| Method & Endpoint | Purpose |
| :--- | :--- |
| `GET /api/health` | Verifies server & MySQL connectivity |
| `GET /api/sessions/users` | Lists demo users, roles, and registered devices |
| `POST /api/sessions/devices/register` | Registers/updates active device profile |
| `POST /api/sessions/permissions` | Updates user workspace role (`owner`/`editor`/`viewer`) |
| `GET /api/workspaces/:id` | Loads workspace, latest snapshot, role, operations, conflicts & summary |
| `POST /api/workspaces/:id/publish` | Clears dirty flags and commits draft baseline to `published_data` |
| `POST /api/workspaces/:id/reset` | Resets `demo-q4-ops` back to baseline `Rev #1` |
| `POST /api/sync/:workspaceId` | Pushes snapshot; performs fast sync, 3-way auto-merge, or returns `409 Conflict` |
| `POST /api/sync/:workspaceId/resolve` | Saves resolved conflict fields & logs resolution in `conflict_logs` |
| `WS /ws` | Real-time workspace state, permission, and reset broadcasts |

---

## Demo & Manual Testing Guide

Open **http://localhost:3000** and walk through these scenarios:

1. **Operational State & Unfinished Workflow Capture:**
   - Scroll down the canvas (watch **Scroll Y** in **Operational Telemetry**).
   - Select **Monthly Recurring Revenue** and edit its **Widget Title** in **Widget Config** (creates an **Unsaved Draft**).
   - Switch to **3 Formula Scratchpad** and move the **Scenario Boost** slider.
   - Click **+ Add Widget Wizard**, advance to **Step 2 of 3**, and enter a partial **Metric Name** without finishing.
   - Open the right-hand **Live State Tree** tab to inspect the live JSON state.
2. **Offline Resilience & Crash Recovery:**
   - Click **Go Offline** (`Offline · Queued` appears).
   - Enter **Current Value** in the open Step 2 wizard, then click **Simulate Crash** (hard reload).
   - Confirm the page restores straight from **IndexedDB** back to **Step 2 of 3** with your half-typed inputs, scroll offset, and **Session Reconstructed Automatically** banner intact.
   - Click **Go Online & Sync** to flush queued changes to MySQL.
3. **Cross-Device Handover (`Laptop A` → `Tablet B`):**
   - Click **+ Open Tablet B Tab**.
   - Tablet B displays the **Session Reconstructed Automatically** banner summarizing your title, stage, unsaved widget edits, calculation output, scroll offset, and open wizard. Click **Restore Exact Scroll & Focus**.
4. **Conflict Resolution:**
   - Put Laptop A offline (**Go Offline**), select **Monthly Recurring Revenue**, and set **Widget Title** to `"Laptop A MRR"`.
   - On Tablet B (online), edit the same widget's **Widget Title** to `"Tablet B MRR"`.
   - Click **Go Online & Sync** on Laptop A → **Resolve Conflicting Edits** opens side-by-side. Choose **Keep Mine**, **Keep Remote**, or a custom value, click **Apply & Sync Resolution**, and inspect **MySQL Audit Trail**.
5. **Permission-Aware Resume:**
   - Change the role dropdown to **`viewer (read-only)`** (or select **Bob Patel**) → editing and publishing lock immediately while the restored draft remains viewable. Click **Reset** to return to `Rev #1`.

---

## Automated Tests

```powershell
# Run unit tests (3-way merge engine & arithmetic formula parser)
node --test tests\*.test.js

# Run end-to-end integration test (requires running MySQL 8.0 and configured .env)
node --test tests\integration\*.test.js
```
