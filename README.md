# High Score

A practice site for timed SAT mock tests: two adaptive modules per section, a break, a calculator, exam lockdown, and a tutor admin page.

Independent practice site. Not affiliated with or endorsed by College Board. SAT is a trademark of College Board. All sample questions are original.

## What is where

- `/` is for students, who sign in with a code. `/admin` is for the tutor.
- `src/exam.js` holds the exam rules: checking a test, grading, choosing Module 2, the score report. Scores out of 1600, score ranges and performance bands are estimates and are labeled that way.
- `src/worker.js` is the server: sign-in, timing, saving answers, the admin API. Answers never leave the server before scores are released.
- `public/` holds the pages. `public/lockdown.js` keeps students in the test and records when they leave.

## How it is online

Cloudflare publishes this repository's `main` branch by itself (Workers & Pages, project `high-score`). Every push to `main` goes live within a few minutes, so do not push while students are taking a test.

- The database is the D1 database named in `wrangler.jsonc`. Publishing does not touch its contents.
- The admin user name and password are the secrets `ADMIN_USER` and `ADMIN_PASSWORD` (at least 12 characters), under Settings in the Cloudflare project. Keep the type "Secret": a plain variable is removed by the next publish. Changing the password signs everyone out.

To run your own copy on another Cloudflare account, create a D1 database, put its id in `wrangler.jsonc`, run `npx wrangler deploy`, and set the two secrets.

## Security

- This repository is public. Never put real test questions or answers in it. Add them in `/admin`, where only the database holds them.
- Whoever can push to `main` controls the site. Protect the GitHub and Cloudflare accounts with two-factor sign-in.
- A test belongs to the page that opened it last. Opening it on a second device is recorded as a violation and stops the first page.
- Wrong sign-ins are limited per network: 10 in 15 minutes for the admin, 300 for students, who may share one network.
- Older versions have no public address (`preview_urls` is off in `wrangler.jsonc`), because they would use the live database.
- `test/security.mjs` holds the attacks. Run it after every change to the server.

## Lockdown

The Violations tab in `/admin` lists every exit of every student: who, what happened, when, for how long and in which module. It updates by itself during a test, and an alert shows new exits on the other tabs.

A website can fill the screen, block shortcuts and record every exit. It cannot stop someone from switching apps. For that, use [Safe Exam Browser](https://safeexambrowser.org) (Windows, Mac, iPad): download the exam file under Settings in `/admin`, send it to students, and turn on "Required" next to the test. The site recognizes Safe Exam Browser by its name in the browser's user agent, which a determined student could fake.

## Calculator

In Math, the Calculator button opens the Desmos graphing calculator inside the test page. There is no second window, so students stay in the test.

Until a key is saved under Settings in `/admin`, the site uses the demo key printed in the [Desmos API documentation](https://www.desmos.com/api/v1.12/docs/index.html). Desmos provides that key for development and asks live sites to get their own from partnerships@desmos.com. It shows a "Desmos Trial Key" note on the calculator, and it can stop working at any time.

If Desmos does not load, students have no calculator. The site makes that visible: `/admin` checks the key and shows a warning, students are told before they start, and a failure during Math is recorded next to the student's result. Once loaded, Desmos stays in memory for the rest of the test.

## Work on it

    npm install
    cp .dev.vars.example .dev.vars   # then set ADMIN_PASSWORD
    npm run dev        # http://localhost:8787
    npm test
    node test/security.mjs   # attacks the local copy; see the first line of the file
