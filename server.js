const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const multer = require("multer");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA = process.env.DATA_DIR || path.join(ROOT, "data");
const UPLOADS = process.env.UPLOADS_DIR || path.join(ROOT, "uploads");
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(UPLOADS, { recursive: true });

const db = new Database(path.join(DATA, "klepa.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
 email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, display_name TEXT NOT NULL,
 avatar TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS videos (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
 title TEXT NOT NULL, description TEXT DEFAULT '', filename TEXT NOT NULL,
 original_name TEXT, mime_type TEXT, thumbnail TEXT DEFAULT '',
 is_short INTEGER DEFAULT 0, comments_enabled INTEGER DEFAULT 1,
 views INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS reactions (
 user_id INTEGER NOT NULL, video_id INTEGER NOT NULL, value INTEGER NOT NULL,
 PRIMARY KEY(user_id, video_id)
);
CREATE TABLE IF NOT EXISTS comments (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
 video_id INTEGER NOT NULL, body TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS subscriptions (
 user_id INTEGER NOT NULL, channel_id INTEGER NOT NULL,
 PRIMARY KEY(user_id, channel_id)
);
`);

app.set("trust proxy", 1);
app.use(express.json({ limit: "2mb" }));
app.use(session({
  secret: process.env.SESSION_SECRET || "change-this-secret-before-deploying-klepa-klips",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7 * 86400000 }
}));
app.use("/uploads", express.static(UPLOADS));
app.use(express.static(path.join(ROOT, "public")));

const storage = multer.diskStorage({
 destination: (_, __, cb) => cb(null, UPLOADS),
 filename: (_, file, cb) => {
   const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, "").slice(0, 12);
   cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
 }
});
const upload = multer({
 storage,
 limits: { fileSize: 2 * 1024 * 1024 * 1024 },
 fileFilter: (_, file, cb) => {
   // Accept video containers even if the browser may not natively decode every codec.
   if (file.mimetype.startsWith("video/") || /\.(mp4|webm|mov|mkv|avi|m4v|mpeg|mpg|3gp)$/i.test(file.originalname)) cb(null, true);
   else cb(new Error("Выберите видеофайл."));
 }
});

const safeUser = u => u && ({ id:u.id, username:u.username, displayName:u.display_name, avatar:u.avatar, createdAt:u.created_at });
const currentUser = req => req.session.userId ? db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId) : null;
const auth = (req,res,next) => { if (!currentUser(req)) return res.status(401).json({error:"Войдите в аккаунт."}); next(); };
const videoQuery = `
SELECT v.*, u.username, u.display_name, u.avatar,
 (SELECT COUNT(*) FROM reactions r WHERE r.video_id=v.id AND r.value=1) likes,
 (SELECT COUNT(*) FROM reactions r WHERE r.video_id=v.id AND r.value=-1) dislikes,
 (SELECT COUNT(*) FROM comments c WHERE c.video_id=v.id) comments_count
FROM videos v JOIN users u ON u.id=v.user_id`;

app.post("/api/register", async (req,res) => {
 try {
  const {username,email,password,displayName} = req.body || {};
  if (!username || !email || !password || !displayName) return res.status(400).json({error:"Заполните все поля."});
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return res.status(400).json({error:"Логин: 3–24 символа, латиница, цифры и _."});
  if (password.length < 8) return res.status(400).json({error:"Пароль должен содержать минимум 8 символов."});
  const hash = await bcrypt.hash(password, 12);
  const info = db.prepare("INSERT INTO users(username,email,password,display_name) VALUES(?,?,?,?)").run(username.toLowerCase(), email.toLowerCase(), hash, displayName.slice(0,40));
  req.session.userId = info.lastInsertRowid;
  res.json({user:safeUser(currentUser(req))});
 } catch(e) { res.status(409).json({error:"Такой логин или email уже зарегистрирован."}); }
});
app.post("/api/login", async (req,res) => {
 const {login,password} = req.body || {};
 const u = db.prepare("SELECT * FROM users WHERE username=? OR email=?").get(String(login||"").toLowerCase(), String(login||"").toLowerCase());
 if (!u || !(await bcrypt.compare(password||"",u.password))) return res.status(401).json({error:"Неверный логин или пароль."});
 req.session.userId=u.id; res.json({user:safeUser(u)});
});
app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/healthz", (req, res) => res.status(200).json({ ok: true }));
app.get("/api/me",(req,res)=>res.json({user:safeUser(currentUser(req))}));

app.get("/api/videos",(req,res)=>{
 const sort=req.query.sort==="popular" ? "v.views DESC" : "v.created_at DESC";
 const shorts=req.query.shorts==="1";
 const rows=db.prepare(`${videoQuery} WHERE v.is_short=? ORDER BY ${sort} LIMIT 100`).all(shorts?1:0);
 res.json({videos:rows});
});
app.get("/api/videos/:id",(req,res)=>{
 const v=db.prepare(`${videoQuery} WHERE v.id=?`).get(req.params.id);
 if(!v) return res.status(404).json({error:"Видео не найдено."});
 db.prepare("UPDATE videos SET views=views+1 WHERE id=?").run(req.params.id);
 v.views += 1;
 const user=currentUser(req);
 const reaction=user ? db.prepare("SELECT value FROM reactions WHERE user_id=? AND video_id=?").get(user.id,v.id)?.value || 0 : 0;
 res.json({video:v,reaction});
});
app.post("/api/videos",auth,upload.single("video"),(req,res)=>{
 if(!req.file) return res.status(400).json({error:"Добавьте видеофайл."});
 const {title,description,isShort,commentsEnabled}=req.body;
 if(!title || !title.trim()) { fs.unlinkSync(req.file.path); return res.status(400).json({error:"Укажите название видео."}); }
 const info=db.prepare(`INSERT INTO videos(user_id,title,description,filename,original_name,mime_type,is_short,comments_enabled)
 VALUES(?,?,?,?,?,?,?,?)`).run(req.session.userId,title.trim().slice(0,120),(description||"").slice(0,3000),req.file.filename,req.file.originalname,req.file.mimetype,isShort==="true"?1:0,commentsEnabled==="false"?0:1);
 res.json({ok:true,id:info.lastInsertRowid});
});
app.post("/api/videos/:id/reaction",auth,(req,res)=>{
 const value=Number(req.body.value);
 if(![1,-1,0].includes(value)) return res.status(400).json({error:"Некорректная реакция."});
 const id=Number(req.params.id), user=req.session.userId;
 const old=db.prepare("SELECT value FROM reactions WHERE user_id=? AND video_id=?").get(user,id);
 if(value===0 || old?.value===value) db.prepare("DELETE FROM reactions WHERE user_id=? AND video_id=?").run(user,id);
 else db.prepare("INSERT INTO reactions(user_id,video_id,value) VALUES(?,?,?) ON CONFLICT(user_id,video_id) DO UPDATE SET value=excluded.value").run(user,id,value);
 res.json({ok:true});
});
app.get("/api/videos/:id/comments",(req,res)=>{
 const v=db.prepare("SELECT comments_enabled FROM videos WHERE id=?").get(req.params.id);
 if(!v) return res.status(404).json({error:"Видео не найдено."});
 if(!v.comments_enabled) return res.json({comments:[],disabled:true});
 const comments=db.prepare(`SELECT c.id,c.body,c.created_at,u.username,u.display_name,u.avatar FROM comments c JOIN users u ON u.id=c.user_id WHERE c.video_id=? ORDER BY c.created_at DESC LIMIT 200`).all(req.params.id);
 res.json({comments});
});
app.post("/api/videos/:id/comments",auth,(req,res)=>{
 const v=db.prepare("SELECT comments_enabled FROM videos WHERE id=?").get(req.params.id);
 if(!v) return res.status(404).json({error:"Видео не найдено."});
 if(!v.comments_enabled) return res.status(403).json({error:"Автор отключил комментарии."});
 const body=String(req.body.body||"").trim();
 if(!body || body.length>1000) return res.status(400).json({error:"Комментарий должен быть от 1 до 1000 символов."});
 db.prepare("INSERT INTO comments(user_id,video_id,body) VALUES(?,?,?)").run(req.session.userId,req.params.id,body);
 res.json({ok:true});
});
app.get("/api/channels/:username",(req,res)=>{
 const u=db.prepare("SELECT * FROM users WHERE username=?").get(String(req.params.username).toLowerCase());
 if(!u) return res.status(404).json({error:"Канал не найден."});
 const videos=db.prepare(`${videoQuery} WHERE v.user_id=? ORDER BY v.created_at DESC`).all(u.id);
 const subscribers=db.prepare("SELECT COUNT(*) n FROM subscriptions WHERE channel_id=?").get(u.id).n;
 res.json({channel:safeUser(u),videos,subscribers});
});
app.post("/api/channels/:id/subscribe",auth,(req,res)=>{
 const id=Number(req.params.id), me=req.session.userId;
 if(id===me) return res.status(400).json({error:"Нельзя подписаться на свой канал."});
 const old=db.prepare("SELECT 1 FROM subscriptions WHERE user_id=? AND channel_id=?").get(me,id);
 if(old) db.prepare("DELETE FROM subscriptions WHERE user_id=? AND channel_id=?").run(me,id);
 else db.prepare("INSERT OR IGNORE INTO subscriptions(user_id,channel_id) VALUES(?,?)").run(me,id);
 res.json({subscribed:!old});
});
app.get("/api/search",(req,res)=>{
 const q=`%${String(req.query.q||"").slice(0,80)}%`;
 const videos=db.prepare(`${videoQuery} WHERE v.title LIKE ? OR v.description LIKE ? OR u.username LIKE ? OR u.display_name LIKE ? ORDER BY v.created_at DESC LIMIT 50`).all(q,q,q,q);
 const channels=db.prepare("SELECT id,username,display_name,avatar FROM users WHERE username LIKE ? OR display_name LIKE ? LIMIT 20").all(q,q);
 res.json({videos,channels});
});
app.use((err,req,res,next)=>{ console.error(err); res.status(400).json({error:err.message||"Ошибка сервера."}); });
app.listen(PORT, "0.0.0.0", ()=>console.log(`Klepa Klips is running on port ${PORT}`));
