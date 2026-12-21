# MCU Coder on Vercel

Deploy first, connect the AI later. Until you add an API key, the site opens normally and the
Generate button shows: "The AI isn't connected yet."

## Files (keep this exact structure in GitHub)
```
api/generate.js      <- the backend (hides your API key)
public/index.html    <- the website
boards.json
package.json
vercel.json
.gitignore
```
`README.md` and `.env.example` are optional.

## Step 1: Upload to GitHub
1. Sign up at github.com. Tap **+** > **New repository**, name it `mcu-coder`, create it.
2. Upload `boards.json`, `package.json`, `vercel.json` and `.gitignore` with **Add file > Upload files**.
3. Folders: on a computer, drag the `api` and `public` folders into the upload page.
   On a phone, use **Add file > Create new file**, type `api/generate.js` as the name, paste the file contents, commit.
   Repeat with `public/index.html`.
4. Never upload real API keys.

## Step 2: Deploy on Vercel (free Hobby plan)
1. Go to vercel.com and sign up with GitHub.
2. Tap **Add New > Project**, import `mcu-coder`.
3. **Framework Preset:** Other. Leave build and output settings empty. Tap **Deploy**.
4. In about a minute you get a link like `https://mcu-coder.vercel.app`.
   Check the site opens. Generating shows "AI isn't connected yet" until Step 3.

Check Vercel's terms: the Hobby plan is meant for personal, non-commercial projects.

## Step 3: Connect the AI (whenever you are ready)
In Vercel open your project > **Settings > Environment Variables** and add ONE of:

| Provider | Variables |
|---|---|
| Claude (paid credits) | `AI_PROVIDER` = `claude`, `ANTHROPIC_API_KEY` = your key |
| Gemini (free tier, with limits; check Google's current terms) | `AI_PROVIDER` = `gemini`, `GEMINI_API_KEY` = your key |

Then go to **Deployments**, open the latest one, tap **Redeploy**. Variables only apply to new deployments.

Optional variables: `DAILY_LIMIT_PER_IP` (default 10), `CLAUDE_MODEL`, `GEMINI_MODEL`, `MAX_TASK_CHARS`.
Model names change over time. If you get an error, check the provider's current model list.

## Using GitHub Pages for the page
GitHub Pages can only host the page, not the backend, and it must never contain an API key.
Option: keep the backend on Vercel and put the page on GitHub Pages.
1. In `public/index.html` set `const API_BASE = "https://your-project.vercel.app";`
2. In Vercel add `ALLOWED_ORIGIN` = `https://yourname.github.io` and redeploy.
Simplest is to use the Vercel link for both.

## Cost and safety notes
- The per-IP daily limit is a soft guard (serverless instances do not share memory). For a strict limit add Upstash Redis or Vercel KV.
- Set spending limits with your AI provider and watch usage in the first week.
- Test every board with real hardware. The AI can make mistakes, so users must check wiring and voltage.

## If something goes wrong
- **404 on the home page:** confirm `public/index.html` exists with that exact path.
- **"The AI isn't connected yet":** add the variables in Step 3 and redeploy.
- **"The AI service refused the request":** wrong key, no credits or quota, or a wrong model name.
- **Timeouts:** the function is set to 60 seconds in `vercel.json`. Your plan may cap it lower.
