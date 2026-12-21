// MCU Coder backend (Vercel serverless function).
// Your API key lives only in Vercel's Environment Variables, never in the page.
const DATA = require("../boards.json");
const BOARDS = DATA.boards;
const WIRE_FMT = DATA.wire_fmt;

const env = (k, d) => process.env[k] || d;
const DAILY_LIMIT = parseInt(env("DAILY_LIMIT_PER_IP", "10"), 10);
const MAX_TASK = parseInt(env("MAX_TASK_CHARS", "600"), 10);
const MAX_TOKENS = parseInt(env("MAX_TOKENS", "4000"), 10);

const SYSTEM =
  "You are MCU Coder, an expert embedded engineer. You only help with microcontroller projects " +
  "(Arduino, ESP32, ESP8266, Raspberry Pi Pico and similar). If the request is not about a microcontroller " +
  "project, reply with one short sentence saying you can only help with microcontroller projects, and output nothing else.";

function provider() {
  const p = (env("AI_PROVIDER", "")).toLowerCase();
  if (p === "claude" || p === "gemini") return p;
  if (process.env.ANTHROPIC_API_KEY) return "claude";
  if (process.env.GEMINI_API_KEY) return "gemini";
  return "";
}

// Best-effort per-IP daily limit. Serverless instances do not share memory, so this is only a soft guard.
// For a strict limit, add a shared store (Upstash Redis or Vercel KV) later.
const usage = new Map();
function allow(ip) {
  const day = new Date().toISOString().slice(0, 10);
  const u = usage.get(ip);
  if (!u || u.day !== day) { usage.set(ip, { day, n: 1 }); if (usage.size > 20000) usage.clear(); return true; }
  if (u.n >= DAILY_LIMIT) return false;
  u.n++; return true;
}

function buildPrompt(board, task, previous, change) {
  const b = BOARDS[board];
  const pins = [...new Set(b.left.concat(b.right))];
  let p =
    "Write a complete, compilable Arduino sketch (C++) for the board below.\n\n" +
    "Board: " + board + "\nBoard facts: " + b.facts + "\n\nRules:\n" +
    "- Output ONE fenced ```cpp code block with the full sketch, then plain-text sections titled 'Materials' and 'Wiring and setup'. " +
    "'Materials' is a bulleted list of every part needed with exact details: quantity, exact model or part number, key specs (voltage, current, " +
    "resistor values in ohms with wattage, capacitor values, pin count), and a common alternative where one exists. Include the board, breadboard, " +
    "jumper wires, and power supply. 'Wiring and setup' covers: pin connections, required libraries (with Library Manager names), board package to install, and any voltage warnings.\n" +
    "- Use correct pins and voltage levels for this board.\n" +
    "- Right after the code block, output ONE fenced ```json block describing the wiring diagram in the exact format given below (the page draws it). " +
    "'from' must be exactly one of the board pin labels listed below. Each wire joins one board pin to one component pin. Include power and ground wires, " +
    "put series resistors in the wire label, use at most 8 components, valid JSON only. Add short comments in the code.\n" +
    "- Prefer non-blocking code (millis) when it makes sense. Never invent libraries.\n" +
    "- If the request is unsafe (mains voltage, batteries, motors) add a brief safety note.\n\n" +
    "Wiring JSON format: " + WIRE_FMT + "\nBoard pin labels (use EXACTLY these in 'from'): " + pins.join(", ") + "\n\nUser request: " + task;
  if (previous && change) {
    p += "\n\nYour previous answer:\n" + previous + "\n\nChange request: " + change +
      "\nReturn the complete updated answer in exactly the same format (cpp code block, json wiring block, then Materials and Wiring and setup).";
  }
  return p;
}

function cors(res) {
  const o = process.env.ALLOWED_ORIGIN; // optional: set to your GitHub Pages address, e.g. https://name.github.io
  if (o) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
}
function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(obj));
}

function claudeRequest(prompt) {
  return fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY || "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: env("CLAUDE_MODEL", "claude-sonnet-5-5"), max_tokens: MAX_TOKENS, stream: true, system: SYSTEM, messages: [{ role: "user", content: prompt }] }),
  });
}
const claudePick = (o) => (o.type === "content_block_delta" && o.delta && o.delta.text) || "";

function geminiRequest(prompt) {
  const model = env("GEMINI_MODEL", "gemini-2.5-flash");
  return fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":streamGenerateContent?alt=sse", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY || "" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: MAX_TOKENS },
    }),
  });
}
const geminiPick = (o) => ((o.candidates && o.candidates[0] && o.candidates[0].content && o.candidates[0].content.parts) || []).map((p) => p.text || "").join("");

async function pipeSSE(up, res, pick) {
  const reader = up.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const d = line.slice(5).trim();
      if (!d || d === "[DONE]") continue;
      try { const t = pick(JSON.parse(d)); if (t) res.write(t); } catch (e) { /* ignore partial lines */ }
    }
  }
}

module.exports = async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const board = body.board, task = String(body.task || "").trim();
  const previous = body.previous ? String(body.previous).slice(0, 20000) : "";
  const change = body.change ? String(body.change).trim().slice(0, 400) : "";

  if (!BOARDS[board]) return send(res, 400, { error: "Unknown board." });
  if (!task) return send(res, 400, { error: "Describe what you want the board to do first." });
  if (task.length > MAX_TASK) return send(res, 400, { error: "Please keep your request under " + MAX_TASK + " characters." });

  const prov = provider();
  if (!prov) return send(res, 503, { error: "The AI isn't connected yet. The site owner still needs to add an API key." });

  const ip = ((req.headers["x-forwarded-for"] || "").split(",")[0] || (req.socket && req.socket.remoteAddress) || "unknown").trim();
  if (!allow(ip)) return send(res, 429, { error: "You've reached today's free limit. Please come back tomorrow." });

  let up;
  try { up = await (prov === "gemini" ? geminiRequest : claudeRequest)(buildPrompt(board, task, previous, change)); }
  catch (e) { return send(res, 502, { error: "Could not reach the AI service. Please try again." }); }
  if (!up.ok) return send(res, 502, { error: "The AI service refused the request. The site owner should check the API key, credits or quota." });

  res.statusCode = 200;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("X-Accel-Buffering", "no");
  try { await pipeSSE(up, res, prov === "gemini" ? geminiPick : claudePick); }
  catch (e) { res.write("\n\nThe AI service had a problem. Please try again in a moment."); }
  res.end();
};
