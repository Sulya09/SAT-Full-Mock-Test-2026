# High Score

A practice site for timed SAT mock tests: two adaptive modules per section, a break, a calculator, exam lockdown, and a tutor admin page.

Independent practice site. Not affiliated with or endorsed by College Board. SAT is a trademark of College Board. All sample questions are original.

## What is where

- `/` is for students, who sign in with a code. `/admin` is for the tutor.
- `src/exam.js` holds the exam rules: checking a test, grading, choosing Module 2, the score report.
- `src/worker.js` is the server: sign-in, timing, saving answers, the admin API. Answers never leave the server before scores are released.
- `public/` holds the pages. `public/lockdown.js` keeps students in the test and records when they leave.

## Put it online (free Cloudflare account)

1. Open [the deploy page](https://deploy.workers.cloudflare.com/?url=https://github.com/Sulya09/SAT-Full-Mock-Test-2026) and sign in to Cloudflare. It makes a copy of this repository in your GitHub account and creates the database.
2. Fill in `ADMIN_USER` and `ADMIN_PASSWORD` (at least 12 characters) and deploy. You can change both later in the Worker's settings. Changing the password signs everyone out.
3. Open `/admin` on the new address, add students, and open a test.

## Lockdown

A website can fill the screen, block shortcuts and record every exit. It cannot stop someone from switching apps. For that, use [Safe Exam Browser](https://safeexambrowser.org) (Windows, Mac, iPad): download the exam file under Settings in `/admin`, send it to students, and turn on "Required" next to the test. The site recognizes Safe Exam Browser by its name in the browser's user agent, which a determined student could fake.

## Calculator

Students get a built-in graphing calculator until a Desmos API key is saved under Settings in `/admin`.

## Work on it

    npm install
    cp .dev.vars.example .dev.vars   # then set ADMIN_PASSWORD
    npm run dev        # http://localhost:8787
    npm test
    node test/security.mjs   # attacks the local copy; see the first line of the file
