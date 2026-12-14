import express from "express";
import dotenv from "dotenv";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import Database from "better-sqlite3";
import { randomBytes, createHash, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import nodemailer from "nodemailer";

dotenv.config();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const isProd = process.env.NODE_ENV === "production";
app.disable("x-powered-by");
app.set("trust proxy", isProd ? 1 : false);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "2mb" }));
app.use("/api/", rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false }));
const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 12, standardHeaders: true, legacyHeaders: false, message: { error: "Terlalu banyak percobaan. Coba lagi 15 menit." } });
const PORT = process.env.PORT || 3000;

const dbPath = process.env.DB_PATH || path.join(__dirname, "data", "iyounk.sqlite");
mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL, email_verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS account_tokens (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, purpose TEXT NOT NULL CHECK(purpose IN ('verify','reset')), expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN ('user','assistant')), content TEXT NOT NULL, provider TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_messages_user_id ON messages(user_id, id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
`);
// Safe schema upgrade for databases created by v1.1.
const userColumns = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
if (!userColumns.includes("email_verified")) db.exec("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1");
const scrypt = promisify(scryptCallback);
const hashToken = token => createHash("sha256").update(token).digest("hex");
const cookieName = "iyounk_sid";
const smtpReady = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && process.env.MAIL_FROM);
const mailer = smtpReady ? nodemailer.createTransport({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT||587),secure:String(process.env.SMTP_SECURE||"false")==="true",auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASS}}) : null;
const publicBase = (process.env.APP_BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
async function sendAccountMail(to, subject, text) { if (!mailer) return; await mailer.sendMail({from:process.env.MAIL_FROM,to,subject,text}); }
function issueAccountToken(userId,purpose) { const token=randomBytes(32).toString("base64url"); db.prepare("INSERT INTO account_tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,?,?)").run(hashToken(token),userId,purpose,Date.now()+(purpose==="verify"?86400000:3600000)); return token; }
function setSessionCookie(res, token, maxAge) {
  res.cookie(cookieName, token, { httpOnly: true, secure: isProd, sameSite: "lax", path: "/", maxAge });
}
function clearSessionCookie(res) { res.clearCookie(cookieName, { httpOnly: true, secure: isProd, sameSite: "lax", path: "/" }); }
async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `${salt.toString("hex")}:${Buffer.from(derived).toString("hex")}`;
}
async function verifyPassword(password, stored) {
  const [saltHex, hashHex] = String(stored).split(":");
  if (!saltHex || !hashHex) return false;
  const actual = Buffer.from(await scrypt(password, Buffer.from(saltHex, "hex"), 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }));
  const expected = Buffer.from(hashHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
function requireAuth(req, res, next) {
  const token = req.cookies?.[cookieName];
  if (!token) return res.status(401).json({ error: "Silakan login terlebih dahulu." });
  const session = db.prepare(`SELECT users.id, users.name, users.email, users.email_verified AS emailVerified FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>?`).get(hashToken(token), Date.now());
  if (!session) { clearSessionCookie(res); return res.status(401).json({ error: "Sesi berakhir. Silakan login kembali." }); }
  req.user = session;
  next();
}
// Tiny cookie parser avoids exposing session identifiers to frontend JavaScript.
app.use((req, _res, next) => {
  req.cookies = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("="); if (i > 0) req.cookies[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  next();
});
async function createSession(userId, res) {
  const token = randomBytes(32).toString("base64url");
  const maxAge = 7 * 24 * 60 * 60 * 1000;
  db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)").run(hashToken(token), userId, Date.now() + maxAge);
  setSessionCookie(res, token, maxAge);
}

app.post("/api/auth/register", authLimiter, async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    const cleanName = typeof name === "string" ? name.trim().slice(0, 50) : "";
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (cleanName.length < 2) return res.status(400).json({ error: "Nama minimal 2 karakter." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 190) return res.status(400).json({ error: "Format email tidak valid." });
    if (typeof password !== "string" || password.length < 10 || password.length > 200) return res.status(400).json({ error: "Kata sandi harus 10–200 karakter." });
    const passwordHash = await hashPassword(password);
    const result = db.prepare("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)").run(cleanName, cleanEmail, passwordHash);
    let verified = !mailer;
    if (mailer) { const token=issueAccountToken(result.lastInsertRowid,"verify"); await sendAccountMail(cleanEmail,"Verifikasi email IYOUNK MODS AI",`Halo ${cleanName}, verifikasi email melalui tautan ini:\n${publicBase}/api/auth/verify-email?token=${token}\nTautan berlaku 24 jam.`); }
    else db.prepare("UPDATE users SET email_verified=1 WHERE id=?").run(result.lastInsertRowid);
    await createSession(result.lastInsertRowid, res);
    res.status(201).json({ user: { id: result.lastInsertRowid, name: cleanName, email: cleanEmail, emailVerified: verified }, verificationRequired: !verified });
  } catch (err) {
    if (String(err.code).includes("SQLITE_CONSTRAINT_UNIQUE")) return res.status(409).json({ error: "Email sudah terdaftar. Silakan login." });
    console.error("register error:", err.message); res.status(500).json({ error: "Pendaftaran gagal." });
  }
});
app.post("/api/auth/login", authLimiter, async (req, res) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const user = db.prepare("SELECT id,name,email,password_hash,email_verified FROM users WHERE email=?").get(email);
    if (!user || !(await verifyPassword(password, user.password_hash))) return res.status(401).json({ error: "Email atau kata sandi salah." });
    if (mailer && !user.email_verified) return res.status(403).json({ error: "Email belum diverifikasi. Minta tautan verifikasi baru." });
    await createSession(user.id, res);
    res.json({ user: { id: user.id, name: user.name, email: user.email, emailVerified: Boolean(user.email_verified) } });
  } catch (err) { console.error("login error:", err.message); res.status(500).json({ error: "Login gagal." }); }
});
app.get("/api/auth/me", requireAuth, (req, res) => res.json({ user: req.user }));
app.get("/api/auth/verify-email", (req,res) => {
 const token=typeof req.query.token==="string"?req.query.token:"";
 const row=db.prepare("SELECT user_id FROM account_tokens WHERE token_hash=? AND purpose='verify' AND expires_at>?").get(hashToken(token),Date.now());
 if(!row) return res.status(400).send("Tautan verifikasi tidak valid atau kedaluwarsa. Minta tautan baru dari aplikasi.");
 db.prepare("UPDATE users SET email_verified=1 WHERE id=?").run(row.user_id); db.prepare("DELETE FROM account_tokens WHERE user_id=? AND purpose='verify'").run(row.user_id);
 res.send("Email berhasil diverifikasi. Kembali ke aplikasi IYOUNK MODS AI dan login.");
});
app.post("/api/auth/resend-verification",authLimiter,async(req,res)=>{const email=typeof req.body?.email==="string"?req.body.email.trim().toLowerCase():"";const u=db.prepare("SELECT id,name,email,email_verified FROM users WHERE email=?").get(email);if(mailer&&u&&!u.email_verified){db.prepare("DELETE FROM account_tokens WHERE user_id=? AND purpose='verify'").run(u.id);const token=issueAccountToken(u.id,"verify");await sendAccountMail(u.email,"Verifikasi email IYOUNK MODS AI",`Halo ${u.name}, verifikasi email:\n${publicBase}/api/auth/verify-email?token=${token}\nBerlaku 24 jam.`);}res.json({message:"Jika akun membutuhkan verifikasi, tautan akan dikirim ke email terdaftar."});});
app.post("/api/auth/forgot-password",authLimiter,async(req,res)=>{const email=typeof req.body?.email==="string"?req.body.email.trim().toLowerCase():"";const u=db.prepare("SELECT id,name,email FROM users WHERE email=?").get(email);if(mailer&&u){db.prepare("DELETE FROM account_tokens WHERE user_id=? AND purpose='reset'").run(u.id);const token=issueAccountToken(u.id,"reset");await sendAccountMail(u.email,"Reset kata sandi IYOUNK MODS AI",`Halo ${u.name}, buka tautan reset berikut:\n${publicBase}/reset-password.html?token=${token}\nBerlaku 1 jam. Abaikan jika bukan kamu.`);}res.json({message:"Jika email terdaftar dan layanan email aktif, tautan reset akan dikirim."});});
app.post("/api/auth/reset-password",authLimiter,async(req,res)=>{const token=typeof req.body?.token==="string"?req.body.token:"";const password=typeof req.body?.password==="string"?req.body.password:"";if(password.length<10||password.length>200)return res.status(400).json({error:"Kata sandi baru harus 10–200 karakter."});const row=db.prepare("SELECT user_id FROM account_tokens WHERE token_hash=? AND purpose='reset' AND expires_at>?").get(hashToken(token),Date.now());if(!row)return res.status(400).json({error:"Tautan reset tidak valid atau kedaluwarsa."});const h=await hashPassword(password);db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(h,row.user_id);db.prepare("DELETE FROM sessions WHERE user_id=?").run(row.user_id);db.prepare("DELETE FROM account_tokens WHERE user_id=? AND purpose='reset'").run(row.user_id);res.json({message:"Kata sandi berhasil diubah. Silakan login kembali."});});
app.patch("/api/account/profile",requireAuth,(req,res)=>{const name=typeof req.body?.name==="string"?req.body.name.trim().slice(0,50):"";if(name.length<2)return res.status(400).json({error:"Nama minimal 2 karakter."});db.prepare("UPDATE users SET name=? WHERE id=?").run(name,req.user.id);res.json({user:{...req.user,name}});});
app.post("/api/auth/logout", (req, res) => {
  const token = req.cookies?.[cookieName]; if (token) db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hashToken(token));
  clearSessionCookie(res); res.json({ ok: true });
});
app.get("/api/history", requireAuth, (req, res) => {
  const messages = db.prepare("SELECT role,content,provider,created_at AS createdAt FROM messages WHERE user_id=? ORDER BY id DESC LIMIT 100").all(req.user.id).reverse();
  res.json({ messages });
});
app.delete("/api/history", requireAuth, (req, res) => {
  db.prepare("DELETE FROM messages WHERE user_id=?").run(req.user.id); res.json({ ok: true });
});

function chooseProvider(task, requested) {
  if (requested && requested !== "Automatic") return requested;
  if (/code|coding|debug|program|javascript|python|html|apk|game/i.test(task)) return "Claude";
  if (/latest|news|current|today|real.?time|x/i.test(task)) return "Grok";
  return "OpenAI";
}
async function callOpenAICompatible({ baseURL, apiKey, model, messages }) {
  const r = await fetch(`${baseURL.replace(/\/$/, "")}/chat/completions`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ model, messages, stream: false }) });
  const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data?.error?.message || `Provider error ${r.status}`);
  return data?.choices?.[0]?.message?.content || "";
}
async function callClaude({ apiKey, model, messages }) {
  const system = messages.filter(m => m.role === "system").map(m => m.content).join("\n");
  const userMessages = messages.filter(m => m.role !== "system").map(m => ({ role: m.role, content: m.content }));
  const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model, max_tokens: 4096, ...(system ? { system } : {}), messages: userMessages }) });
  const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data?.error?.message || `Claude API error ${r.status}`);
  return (data.content || []).filter(x => x.type === "text").map(x => x.text).join("\n");
}
app.get("/api/health", (_req, res) => res.json({ status: "online", configured: { openai: Boolean(process.env.OPENAI_API_KEY), anthropic: Boolean(process.env.ANTHROPIC_API_KEY), xai: Boolean(process.env.XAI_API_KEY) } }));
app.post("/api/chat", requireAuth, async (req, res) => {
  if (mailer && !req.user.emailVerified) return res.status(403).json({ error: "Verifikasi email terlebih dahulu untuk menggunakan chat." });
  try {
    const { message, provider = "Automatic" } = req.body || {};
    if (typeof message !== "string" || !message.trim()) return res.status(400).json({ error: "Pesan tidak boleh kosong." });
    if (message.length > 30000) return res.status(413).json({ error: "Pesan terlalu panjang." });
    const selected = chooseProvider(message, provider);
    const prior = db.prepare("SELECT role,content FROM messages WHERE user_id=? ORDER BY id DESC LIMIT 12").all(req.user.id).reverse();
    const messages = [{ role: "system", content: "Kamu adalah IYOUNK MODS AI, asisten yang teliti, cepat, adaptif, dan ahli membantu coding. Jawab dalam bahasa pengguna. Untuk tugas kompleks, jelaskan langkah dan asumsi. Jangan mengaku telah menjalankan kode atau membuat file jika belum." }, ...prior, { role: "user", content: message.trim() }];
    let answer = "";
    if (selected === "Claude") {
      if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "ANTHROPIC_API_KEY belum diatur di server." });
      answer = await callClaude({ apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514", messages });
    } else if (selected === "Grok") {
      if (!process.env.XAI_API_KEY) return res.status(503).json({ error: "XAI_API_KEY belum diatur di server." });
      answer = await callOpenAICompatible({ baseURL: "https://api.x.ai/v1", apiKey: process.env.XAI_API_KEY, model: process.env.XAI_MODEL || "grok-3", messages });
    } else {
      if (!process.env.OPENAI_API_KEY) return res.status(503).json({ error: "OPENAI_API_KEY belum diatur di server." });
      answer = await callOpenAICompatible({ baseURL: "https://api.openai.com/v1", apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL || "gpt-4.1", messages });
    }
    const save = db.prepare("INSERT INTO messages(user_id,role,content,provider) VALUES(?,?,?,?)");
    const savePair = db.transaction(() => { save.run(req.user.id, "user", message.trim(), null); save.run(req.user.id, "assistant", answer, selected); });
    savePair();
    res.json({ answer, provider: selected });
  } catch (err) { console.error("chat error:", err.message); res.status(502).json({ error: "Gagal menghubungi model AI. Periksa konfigurasi provider." }); }
});

app.use(express.static(path.join(__dirname, "public")));
app.listen(PORT, "0.0.0.0", () => console.log(`IYOUNK MODS AI server listening on 0.0.0.0:${PORT}`));
