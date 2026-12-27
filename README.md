# Job Craft

Resume and cover letter studio. Users sign in with Google, keep one master profile of true career facts, paste a job description, and get a tailored, ATS-friendly one-page resume and cover letter that they can edit directly on the page. Everything a user owns lives in their own browser.

## Try it

The app is live at **https://jobcraft.duckdns.org/**. Sign in with Google and follow the setup guide.

## How it fits together

- **Sign-in:** Google OAuth (authorization code + PKCE), completed by the server. The browser only holds a signed `httpOnly` session cookie. Sessions last 30 days and renew every time they are used.
- **User data is client-side:** the master profile, the four prompts, settings and predefined resumes are stored in the browser's IndexedDB (database `jobcraft:<email>`), so different accounts in one browser stay separate. The server sends them back only as part of each request. **Back up my data** and **Restore from backup** (Profile & prompts menu) export and import everything as one JSON file. The app asks the browser to keep the data persistent, but clearing site data removes it, so back up.
- **The server stores nothing about the user.** Previews are short-lived in-memory working copies, each owned by the user who made it. Saving a PDF, Word file or cover letter writes it into the **save folder** the user picked in setup (File System Access API: Chrome and Edge; the browser grants access to the folder, and only its name, never its full path, is visible). A file with the same name that the app did not write is never overwritten (`-2`, `-3`); saving the same draft again replaces its own file. Other browsers use their normal Downloads folder. The folder can be changed or removed from **Profile & prompts → Save folder**.
- **AI engines:** Groq (default, `openai/gpt-oss-120b`), Gemini, OpenAI and Claude use keys set on the server; `DEFAULT_AI_PROVIDER` picks which one new users start on (set it to `openai` locally, leave it unset in production for Groq). **Bring your own key** lets a user use their own account, choose the provider, and pick a model from a list of strong reasoning models (the first is the recommended default; any other model id can be typed): the key is kept in a signed `httpOnly` cookie that only this server receives, never in the database and never readable by page scripts. The engine is chosen per request with the `X-AI-Provider` header.
- **Tracked applications:** with tracking on, Save PDF / Save Word also stores a zlib-compressed copy of the resume and its job description in DynamoDB (key `applicationID`, `userEmail` from the session). Saving a tracked resume again replaces its record. The AI also returns the company and role from the job description, shown in the tracked list.

## Setup

1. Python 3.11+, then `pip install -r requirements.txt`. WeasyPrint needs native libraries on some platforms: https://doc.courtbouillon.org/weasyprint/stable/first_steps.html
2. Copy `.env.example` to `.env` and fill it in:
   - **Google sign-in:** in Google Cloud Console create an OAuth client of type *Web application*. Add the authorized redirect URI `<PUBLIC_BASE_URL>/auth/callback` (for local use `http://localhost:8000/auth/callback`). Put the client id and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
   - **`SESSION_SECRET`:** a long random string. Without it everyone is signed out on every restart.
   - **AI keys:** set the keys for the engines you offer (`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) and, optionally, `DEFAULT_AI_PROVIDER` and the `*_MODEL` overrides. An engine without a key is shown as unavailable; users can still bring their own.
   - **Tracking:** `SNAPSHOT_TABLE_ARN` and AWS credentials. The identity needs `dynamodb:PutItem`, `GetItem`, `DeleteItem` and `Scan` on the table, whose partition key is the string `applicationID`.
3. Run `uvicorn app:app --reload` and open `http://localhost:8000`.

## First run

A slide-by-slide setup opens with a short developer note (`static/developer-note.html`, also reachable from the landing page via "Why I built this"), then asks for the AI engine, the master profile (with a "Create it with AI" instruction users can paste into any AI chat), the resume, predefined-resume, cover letter and job match prompts (all pre-filled with defaults from `prompts/`), where to save files, and whether to track resumes. Defaults come from the separate `defaults/` folder (`*.md` prompts and `profile_template.json`). The files in `prompts/` are the original, personally tuned prompts: the app does not read or change them, and each prompt slide has an **Import from file** button for bringing one in. Setup can be re-run from **Profile & prompts → Setup guide**.

The final slide lists every choice with a pencil to go back and edit it (Save and return brings you straight back). Confirmations and rename boxes use the app's own themed dialogs (`dialogs.js`), not the browser's. Picking a save folder is confirmed in a themed dialog first; the browser's own permission prompt for folder access is controlled by the browser and cannot be restyled.

Your own prompt text is sent to the model exactly as written. The company and role tags used by the tracked list are requested in the input payload (`extra_output_fields`), never by editing a prompt. Saved file names start with the optional **File names start with** setting (Profile & prompts → Save folder), defaulting to the profile name.

## Profile & prompts menu

Three groups. **Prompts:** resume, predefined resume, cover letter, job match. **Settings:** master profile, predefined resumes, save folder (shows the folder chosen), AI engine (shows the engine in use), tracked applications, create profile with AI, and the setup guide, which opens one popup listing everything chosen during setup with a pencil on each row and a tracking switch. **Data backup:** Back up and Restore on one line, each with an icon.

## Writing and editing

- **Compose** builds a resume from the master profile with the resume prompt. Starting from a **predefined resume** switches the button to **Rewrite** and uses the predefined-resume prompt: more weight on experience, quantified non-repeating bullets, supported JD skills added, two projects (three only if needed), one refinement pass when keyword coverage is under 90, and a warning when the result passes one page. Only the highest degree is kept.
- **Load a .docx** loads any Job Craft Word export for editing; an unreadable file is rejected with the reason.
- The preview is the PDF template, editable in place. Hover for **×** (delete) and **⠿** (drag to reorder sections, entries, bullets, skill rows, credentials), use the round **+** at the bottom of a section to add an entry, and the **Sections** panel to add a section back. Undo is offered after deletes and moves.
- The job match panel estimates fit with AI (`Scan master profile`, `Scan edited resume`) and re-scores keyword coverage after edits.
- The line under the save buttons shows whether tracking is on and whether the tracked copy is current.

## Keeping personal data out of git

`.gitignore` keeps out `.env`, the whole `data/` folder (local only, the app reads nothing from it), saved resumes (`*.docx`, `*.pdf`), backups and the author's own `prompts/`. The shipped samples live in `defaults/`.

## Layout

- `app.py` routes and sign-in gate, `auth.py` Google OAuth and sessions, `ai_providers.py` engines and bring-your-own-key, `ai_service.py` prompts and resume logic, `tracking.py` DynamoDB storage.
- `static/` browser app: `store.js` (IndexedDB), `app.js` (editor), `folder.js` (save folder), `tracking.js`, `settings.js`, `onboarding.js`, `landing.html`.
- `templates/` shared resume and cover letter layout used by both the preview and the PDF.

## Limitations

- AI output needs human review. Employers, dates, degrees, project metadata, contact fields and credential issuers are restored from the profile after generation; prompts forbid invented facts and numbers but cannot guarantee it.
- The tracked list uses a filtered table scan: fine for hundreds of items, wasteful beyond that. A global secondary index on `userEmail` would replace it.
- Bring-your-own-key cookies are signed, not encrypted. They are only sent to this server over the user's own connection; use HTTPS in production.
- The model lists in `ai_providers.py` are best-effort and change often; check each provider's model docs and update them. Any model id can also be typed in by a user bringing their own key.
